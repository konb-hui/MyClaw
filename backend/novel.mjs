/**
 * Novel Studio 领域服务：小说创作的业务逻辑与 AI 调度。
 *
 * 设计要点（对齐任务书第 2 部分）：
 * - 不另起 AI 后端、不为每部小说开 ACP session、不改宿主 server.mjs。
 * - AI 调用走注入的 ai runner：默认用当前配置的 OpenAI 兼容通道（brain.runtimeForTurn + runApiChat），
 *   宿主若将来要接 ACP，只需在 ctx.novelAi 注入实现，本模块不用改。
 * - 所有写操作在事务里落库；每次写作/修改都生成新版本，绝不覆盖原稿。
 * - 长任务可恢复：启动把卡在 running 的修改任务/章节标记回可重试状态。
 */
import * as ns from "./novel-store.mjs";
import * as nt from "./novel-tools.mjs";
import * as nl from "./novel-learning.mjs";
import * as ng from "./novel-growth.mjs";
import { tx } from "./db.mjs";
import { runApiChat } from "./brain.mjs";

const SYS = `你是「MyClaw 小说工作室」的创作助手。你与用户长期合作写小说：用户管创意与最终决定，你负责策划、写作、修改、研究、检查。
严格遵守：不要替用户决定已经确认的重要设定；不确定的设定作为「候选」提出而不是直接写入；输出用中文；只输出要求的内容，不要解释你的过程。`;

function buildDefaultAi(svc, log) {
    return async ({ system = SYS, prompt, maxChars = 8000, signal, model }) => {
        const brain = svc.brain;
        const rt = brain.runtimeForTurn();
        if (rt.kind === "error") throw Object.assign(new Error(rt.error), { status: 503 });
        if (rt.kind !== "api") {
            throw Object.assign(new Error("小说创作需要配置 OpenAI 兼容通道（当前是 CLI 通道，宿主回合不提供独立创作调用）"), { status: 503, code: "api_required" });
        }
        let text = "";
        const out = await runApiChat({
            baseUrl: rt.baseUrl, apiKey: rt.provider.apiKey, model: model || rt.model,
            messages: [{ role: "system", content: system }, { role: "user", content: prompt }],
            signal: signal || AbortSignal.timeout(300000),
            onDelta: (t) => { text += t; },
            onThought: () => {},
        });
        const final = String(out?.text || text || "").trim();
        if (!final) throw new Error("AI 没有返回内容");
        return final.slice(0, maxChars);
    };
}

export function createNovelService(svc, ctx = {}) {
    const db = svc.db;
    const log = ctx.log || (() => {});
    const ai = typeof ctx.novelAi === "function" ? ctx.novelAi : buildDefaultAi(svc, log);
    const emit = (eventType, novelId, payload) => {
        try { ns.emitNovelEvent(db, novelId, eventType, payload); } catch (e) { log(`[novel] 事件落库失败 ${eventType}: ${e.message}`); }
        try { ctx.broadcast?.({ type: `novel.${eventType}`, novel_id: novelId, ...(payload || {}) }); } catch { /* 广播失败不影响落库 */ }
    };

    // 启动恢复：不能让章节永久停在 writing、修改任务永久 running。
    const recovered = ns.recoverStaleNovel(db);
    if (recovered.revisionTasks || recovered.chapters) {
        log(`[novel] 启动恢复：${recovered.revisionTasks} 个修改任务、${recovered.chapters} 个章节回到可重试状态`);
    }

    /* ───────── 小说 CRUD ───────── */
    const list = (userId, opts) => ns.listNovels(db, { userId, ...opts });
    const get = (id, userId) => ns.getNovel(db, id, userId);
    const create = (userId, input) => {
        const novel = ns.createNovel(db, { userId, title: input.title, genre: input.genre, summary: input.summary });
        emit("created", novel.id, { title: novel.title });
        return novel;
    };
    const update = (id, userId, patch) => {
        const novel = ns.updateNovel(db, id, userId, patch);
        if (novel) emit("updated", novel.id, { title: novel.title });
        return novel;
    };
    const archive = (id, userId) => {
        const novel = ns.archiveNovel(db, id, userId);
        if (novel) emit("archived", novel.id, {});
        return novel;
    };
    const unarchive = (id, userId) => ns.unarchiveNovel(db, id, userId);
    const remove = (id, userId) => {
        const ok = ns.deleteNovel(db, id, userId);
        if (ok) emit("deleted", id, {});
        return ok;
    };

    /* ───────── 企划 ───────── */
    const bible = (novelId) => ns.latestBible(db, novelId);
    const bibles = (novelId) => ns.listBibles(db, novelId);
    const saveBible = (novelId, input) => {
        const b = tx(db, () => ns.addBible(db, novelId, input));
        emit("bible.updated", novelId, { version_no: b.version_no });
        return b;
    };
    /** AI 把讨论整理成企划（结构化 14 模块），生成候选版本等用户确认。 */
    async function organizeBible(novelId, discussion, { signal } = {}) {
        const prompt = `下面是一段用户与你就小说创意的讨论。请把它整理成结构化小说企划（用 JSON 输出），字段尽量齐全：
基本信息、核心创意、类型与目标读者、世界观、人物档案、人物关系、主线剧情、分卷大纲、章节大纲、时间线、伏笔与待回收线索、叙事视角、写作风格要求、用户明确禁止的写作方向。
对讨论中没有明确的信息，标记为「待定」，不要编造。只输出 JSON。

讨论：
${String(discussion || "").slice(0, 12000)}`;
        const raw = await ai({ prompt, maxChars: 20000, signal });
        let content;
        try { content = JSON.parse(raw); } catch { content = { raw, note: "AI 未返回合法 JSON，原文保存待整理" }; }
        const b = tx(db, () => ns.addBible(db, novelId, { content, changeNote: "AI 整理讨论", source: "ai" }));
        emit("bible.organized", novelId, { version_no: b.version_no });
        return b;
    }

    /* ───────── 人物 / 关系 / 大纲 ───────── */
    const characters = (novelId) => ns.listCharacters(db, novelId);
    const saveCharacter = (novelId, input) => ns.upsertCharacter(db, novelId, input);
    const removeCharacter = (novelId, id) => ns.deleteCharacter(db, id, novelId);
    const relations = (novelId) => ns.listRelations(db, novelId);
    const saveRelation = (novelId, input) => ns.upsertRelation(db, novelId, input);
    const removeRelation = (novelId, id) => ns.deleteRelation(db, id, novelId);
    const outlines = (novelId) => ns.listOutlines(db, novelId);
    const saveOutline = (novelId, input) => ns.upsertOutline(db, novelId, input);
    const removeOutline = (novelId, id) => ns.deleteOutline(db, id, novelId);

    /* ───────── 章节 ───────── */
    const chapters = (novelId) => ns.listChapters(db, novelId);
    const chapter = (novelId, id) => ns.getChapter(db, id, novelId);
    const createChapter = (novelId, input) => ns.createChapter(db, novelId, input);
    const updateChapter = (novelId, id, patch) => ns.updateChapter(db, id, novelId, patch);
    const archiveChapter = (novelId, id) => ns.archiveChapter(db, id, novelId);

    /* ───────── 版本 ───────── */
    const versions = (novelId, chapterId) => ns.listVersions(db, chapterId, novelId);
    const version = (novelId, id) => ns.getVersion(db, id, novelId);

    /** 用户手动编辑正文：生成 user_edit 版本，绝不覆盖原稿。 */
    function editChapter(novelId, chapterId, content) {
        const ch = ns.getChapter(db, chapterId, novelId);
        if (!ch) return null;
        const cur = ch.current_version_id ? ns.getVersion(db, ch.current_version_id, novelId) : null;
        const v = tx(db, () => ns.addVersion(db, novelId, chapterId, {
            content: String(content ?? ""),
            source: "user_edit",
            reason: "用户手动编辑",
            parentVersionId: cur?.id || null,
        }));
        nl.captureFeedback(db, novelId, {
            kind: "manual_edit", chapter_id: chapterId,
            content: `第 ${ch.chapter_no} 章手动改写：${String(content ?? "").slice(0, 300)}`,
        });
        emit("chapter.updated", novelId, { chapter_id: chapterId, version_no: v.version_no });
        return v;
    }

    /** 恢复旧版本：不删除任何新版本，只生成一个 source='restore' 的新版本。 */
    function restoreVersion(novelId, chapterId, versionId) {
        const target = ns.getVersion(db, versionId, novelId);
        if (!target || target.chapter_id !== chapterId) return null;
        const v = tx(db, () => ns.addVersion(db, novelId, chapterId, {
            content: target.content, source: "restore", reason: `恢复自 v${target.version_no}`,
            parentVersionId: target.id, summary: target.summary,
        }));
        nl.captureFeedback(db, novelId, {
            kind: "rejected", chapter_id: chapterId,
            content: `恢复第 ${(ns.getChapter(db, chapterId, novelId)?.chapter_no) || "?"} 章的 v${target.version_no}，相当于放弃后续版本`,
        });
        emit("version.restored", novelId, { chapter_id: chapterId, version_no: v.version_no });
        return v;
    }

    /* ───────── AI 上下文：分层检索，不塞整本书 ───────── */
    function buildContext(novelId, chapterId) {
        const b = ns.latestBible(db, novelId);
        const bible = b?.content || {};
        const chars = ns.listCharacters(db, novelId).slice(0, 24);
        const outlines = ns.listOutlines(db, novelId).slice(0, 60);
        const cur = chapterId ? ns.getChapter(db, chapterId, novelId) : null;
        const prev = cur ? ns.listChapters(db, novelId).filter((c) => c.chapter_no < cur.chapter_no).slice(-2) : [];
        const prevSummaries = prev.map((c) => {
            const v = c.current_version_id ? ns.getVersion(db, c.current_version_id, novelId) : null;
            return v?.summary ? `第${c.chapter_no}章：${v.summary}` : null;
        }).filter(Boolean);
        const recent = chapterId ? ns.listVersions(db, chapterId, novelId).slice(0, 1) : [];
        const excerpt = recent[0]?.content ? recent[0].content.slice(-400) : "";
        return { bible, chars, outlines, cur, prevSummaries, excerpt };
    }

    function contextText(novelId, chapterId) {
        const c = buildContext(novelId, chapterId);
        const pick = (o, keys) => keys.map((k) => (o[k] ? `${k}：${typeof o[k] === "string" ? o[k] : JSON.stringify(o[k])}` : "")).filter(Boolean).join("\n");
        return [
            "【小说企划（当前生效）】", pick(c.bible, ["基本信息", "核心创意", "世界观", "主线剧情", "叙事视角", "写作风格要求", "用户明确禁止的写作方向"]),
            "【人物档案】", c.chars.map((x) => `${x.name}（${x.role || "角色"}）：${JSON.stringify(x.profile)}`).join("\n"),
            "【分卷/章节大纲】", c.outlines.map((x) => `${x.kind === "volume" ? "卷" : "章"}·${x.title}：${x.content || ""}`).join("\n"),
            "【前文摘要】", c.prevSummaries.join("\n"),
            "【当前章节大纲】", c.cur?.outline || c.cur?.title || "（无）",
            "【正文最近片段（衔接用）】", c.excerpt || "（无）",
            "【启用的小说 Skill】", nt.activeSkillNames(db, novelId).join("、") || "（无）",
        ].join("\n");
    }

    /* ───────── AI 章节写作 ───────── */
    async function writeChapter(novelId, chapterId, { signal } = {}) {
        const novel = ns.getNovel(db, novelId);
        const ch = ns.getChapter(db, chapterId, novelId);
        if (!novel || !ch) throw Object.assign(new Error("小说或章节不存在"), { status: 404 });

        const task = ns.createRevisionTask(db, novelId, chapterId, { mode: "write" });
        ns.updateChapter(db, chapterId, novelId, { status: "writing" });
        ns.updateRevisionTask(db, task.id, novelId, { status: "running", progress: 10 });
        emit("revision.started", novelId, { chapter_id: chapterId, task_id: task.id, kind: "write" });

        const prompt = `请按下面的小说设定与章节大纲，写出这一章的正文。
要求：连贯、有画面感、符合写作风格与视角；不要违反「用户明确禁止的写作方向」；不要复述本提示词；直接输出正文。

${contextText(novelId, chapterId)}
【本章标题】${ch.title || "（无标题）"}
【本章大纲】${ch.outline || "（无大纲，按主线合理推进）"}

写完后，另起一段以「===AI_META===」开头，用 JSON 给出：本章摘要、新增人物或设定候选、重要剧情事件、新增伏笔、需后续回收的线索、连贯性检查。只输出正文与该段 JSON。`;

        try {
            const raw = await ai({ prompt, maxChars: 30000, signal });
            const cut = raw.indexOf("===AI_META===");
            const content = (cut >= 0 ? raw.slice(0, cut) : raw).trim();
            let changeNote = null;
            if (cut >= 0) {
                const metaRaw = raw.slice(cut + "===AI_META===".length).trim();
                try { changeNote = JSON.parse(metaRaw.replace(/^```(?:json)?|```$/g, "").trim()); } catch { changeNote = { raw: metaRaw }; }
            }
            const result = tx(db, () => {
                const v = ns.addVersion(db, novelId, chapterId, {
                    content, source: "ai_initial", reason: "AI 初次创作",
                    summary: changeNote?.摘要 || changeNote?.summary || null, changeNote,
                });
                ns.updateChapter(db, chapterId, novelId, { status: "review", current_version_id: v.id });
                ns.updateRevisionTask(db, task.id, novelId, { status: "done", progress: 100, result_version_id: v.id });
                return v;
            });
            const nv = ns.getNovel(db, novelId);
            if (nv) ns.updateNovel(db, novelId, nv.user_id, { status: "writing" });
            nt.syncMeta(db, novelId, chapterId, ch.chapter_no, changeNote);
            emit("revision.completed", novelId, { chapter_id: chapterId, task_id: task.id, version_no: result.version_no });
            return { ok: true, task, version: result };
        } catch (e) {
            // 失败保留已有正文/版本，章节回到 review 而不是卡在 writing。
            ns.updateChapter(db, chapterId, novelId, { status: "review" });
            ns.updateRevisionTask(db, task.id, novelId, { status: "failed", error: e.message || String(e) });
            emit("revision.failed", novelId, { chapter_id: chapterId, task_id: task.id, error: e.message });
            nl.captureFeedback(db, novelId, { kind: "ai_failure", chapter_id: chapterId, content: `AI 写章失败：${e.message || String(e)}` });
            log(`[novel] 章节写作失败 ${novelId}/${chapterId}: ${e.message}`);
            return { ok: false, task: ns.getRevisionTask(db, task.id, novelId), error: e.message || String(e) };
        }
    }

    /* ───────── 批注 ───────── */
    const annotations = (novelId, chapterId) => ns.listAnnotations(db, novelId, { chapterId });
    const annotation = (novelId, id) => ns.getAnnotation(db, id, novelId);
    const createAnnotation = (novelId, input) => ns.createAnnotation(db, novelId, input);
    const updateAnnotation = (novelId, id, patch) => ns.updateAnnotation(db, id, novelId, patch);
    const deleteAnnotation = (novelId, id) => ns.deleteAnnotation(db, id, novelId);
    /** 用户对 AI 修改结果的接受/拒绝，进入学习反馈，不把单次意见升为永久规则。 */
    function reviewAnnotation(novelId, id, decision) {
        const a = ns.updateAnnotation(db, id, novelId, { status: decision });
        if (!a) return null;
        if (decision === "accepted" || decision === "rejected") {
            nl.captureFeedback(db, novelId, {
                kind: decision, chapter_id: a.chapter_id,
                content: `${decision === "accepted" ? "接受" : "拒绝"}了对「${a.quote.slice(0, 80)}」的修改：${a.opinion || ""}`,
            });
        }
        emit("review.completed", novelId, { annotation_id: id, decision });
        return a;
    }

    /** 稳定锚点定位：优先版本+段落序号，其次原文片段，最后前后文夹逼。 */
    function locate(content, anno) {
        const paras = content.split(/\n+/);
        if (Number.isInteger(anno.paragraph_index) && paras[anno.paragraph_index] != null && paras[anno.paragraph_index].includes(anno.quote)) {
            return { start: content.indexOf(paras[anno.paragraph_index]), end: -1, para: anno.paragraph_index };
        }
        let start = content.indexOf(anno.quote);
        if (start >= 0) return { start, end: start + anno.quote.length, para: -1 };
        if (anno.anchor_before) {
            const p = content.indexOf(anno.anchor_before);
            if (p >= 0) {
                const s = p + anno.anchor_before.length;
                if (anno.anchor_after) {
                    const e = content.indexOf(anno.anchor_after, s);
                    if (e >= 0) return { start: s, end: e, para: -1 };
                }
                return { start: s, end: s + anno.quote.length, para: -1 };
            }
        }
        return null;
    }

    const MODE_INSTRUCTION = {
        local: "只重写用户选中的这部分，尽量不改变其他任何正文。",
        polish: "整章润色：保留剧情与设定，优化语言、节奏、情绪、描写。",
        restructure: "剧情重构：先给出重构方案供用户确认，不要直接改正文。",
        custom: "严格遵照用户提出的修改要求。",
    };

    /** 应用批注修改：生成新版本 + 差异 + AI 理由；绝不覆盖原稿。 */
    async function applyAnnotation(novelId, annoId, { signal } = {}) {
        const anno = ns.getAnnotation(db, annoId, novelId);
        if (!anno) throw Object.assign(new Error("批注不存在"), { status: 404 });
        const ch = ns.getChapter(db, anno.chapter_id, novelId);
        if (!ch) throw Object.assign(new Error("章节不存在"), { status: 404 });
        const base = anno.target_version_id ? ns.getVersion(db, anno.target_version_id, novelId) : null;
        const current = ch.current_version_id ? ns.getVersion(db, ch.current_version_id, novelId) : null;
        const target = base || current;
        if (!target) throw Object.assign(new Error("找不到目标版本"), { status: 404 });

        const task = ns.createRevisionTask(db, novelId, ch.id, { annotationId: annoId, mode: anno.mode });
        ns.updateRevisionTask(db, task.id, novelId, { status: "running", progress: 10 });
        ns.updateAnnotation(db, annoId, novelId, { status: "applying", revision_task_id: task.id });
        emit("revision.started", novelId, { chapter_id: ch.id, task_id: task.id, annotation_id: annoId, kind: "revision" });

        const loc = locate(target.content, anno);
        const prompt = `你在修改一段小说正文。用户选中了一段并给出意见，请按要求修改。

${contextText(novelId, ch.id)}
【修改模式】${anno.mode}：${MODE_INSTRUCTION[anno.mode] || MODE_INSTRUCTION.custom}
【用户意见】${anno.opinion}
【选中的原文】
${anno.quote}
【该段所在完整正文（供理解上下文）】
${target.content.slice(0, 12000)}

请输出：
1) 修改后的完整正文（整段输出，不要省略未改部分；若用户要求给出方案而非改文，则只输出方案）。
2) 另起一段以「===AI_META===」开头，用 JSON 给出：修改理由、连贯性检查、是否只改动了目标片段。只输出正文与该段 JSON。`;

        try {
            const raw = await ai({ prompt, maxChars: 30000, signal });
            const cut = raw.indexOf("===AI_META===");
            const newContent = (cut >= 0 ? raw.slice(0, cut) : raw).trim();
            let meta = null;
            if (cut >= 0) {
                const metaRaw = raw.slice(cut + "===AI_META===".length).trim();
                try { meta = JSON.parse(metaRaw.replace(/^```(?:json)?|```$/g, "").trim()); } catch { meta = { raw: metaRaw }; }
            }
            const isPlan = /方案|建议/.test(anno.opinion) && anno.mode === "restructure" && /方案/.test(newContent);
            if (isPlan) {
                ns.updateAnnotation(db, annoId, novelId, { status: "applied", ai_result: { plan: newContent, meta } });
                ns.updateRevisionTask(db, task.id, novelId, { status: "done", progress: 100 });
                emit("review.completed", novelId, { chapter_id: ch.id, task_id: task.id, plan: true });
                return { ok: true, plan: newContent, meta, task };
            }
            // 局部修改安全闸：AI 漏掉或改写了目标之外的段落时拒绝保存，原稿不动。
            if (anno.mode === "local") {
                const oldParas = target.content.split(/\n+/).map((s) => s.trim()).filter(Boolean);
                const others = loc?.para >= 0 ? oldParas.filter((_, i) => i !== loc.para) : [];
                const kept = others.filter((p) => newContent.includes(p)).length;
                if (others.length > 0 && kept < others.length * 0.8) {
                    const err = "局部修改误改了选中段落之外的正文，已拒绝保存";
                    ns.updateAnnotation(db, annoId, novelId, { status: "failed" });
                    ns.updateRevisionTask(db, task.id, novelId, { status: "failed", error: err });
                    emit("revision.failed", novelId, { chapter_id: ch.id, task_id: task.id, error: err });
                    return { ok: false, error: err, task };
                }
            }
            const diff = simpleDiff(target.content, newContent);
            const result = tx(db, () => {
                const v = ns.addVersion(db, novelId, ch.id, {
                    content: newContent, source: anno.mode === "local" ? "ai_local" : anno.mode === "polish" ? "ai_polish" : "ai_restructure",
                    reason: `批注修改：${anno.opinion.slice(0, 80)}`,
                    parentVersionId: target.id, annotationId: annoId, taskId: task.id,
                    changeNote: { meta, mode: anno.mode, quote: anno.quote },
                });
                ns.updateAnnotation(db, annoId, novelId, { status: "applied", ai_result: { version_id: v.id, meta, diff } });
                ns.updateRevisionTask(db, task.id, novelId, { status: "done", progress: 100, result_version_id: v.id });
                return v;
            });
            emit("revision.completed", novelId, { chapter_id: ch.id, task_id: task.id, version_no: result.version_no });
            return { ok: true, version: result, diff, meta, task };
        } catch (e) {
            ns.updateAnnotation(db, annoId, novelId, { status: "failed" });
            ns.updateRevisionTask(db, task.id, novelId, { status: "failed", error: e.message || String(e) });
            emit("revision.failed", novelId, { chapter_id: ch.id, task_id: task.id, error: e.message });
            nl.captureFeedback(db, novelId, { kind: "ai_failure", chapter_id: ch.id, content: `批注修改失败：${e.message || String(e)}` });
            log(`[novel] 批注修改失败 ${novelId}/${annoId}: ${e.message}`);
            return { ok: false, error: e.message || String(e), task };
        }
    }

    /* ───────── Phase 2：Skill / 连贯性 / 伏笔 / 时间线 / 摘要 ───────── */
    const skills = () => nt.listSkills(db);
    const recommendedSkills = () => nt.recommendedSkills(db);
    const installSkill = (input) => nt.installSkill(db, input);
    const toggleSkill = (id, enabled) => nt.setSkillEnabled(db, id, enabled);
    const uninstallSkill = (id) => nt.uninstallSkill(db, id);
    const upgradeSkill = (id) => nt.upgradeSkill(db, id);
    const consistencyReports = (novelId) => nt.listConsistencyReports(db, novelId);
    const consistencyCheck = (novelId, chapterId) => nt.runConsistencyCheck(db, novelId, ai, { chapterId });
    const foreshadows = (novelId, status) => nt.listForeshadows(db, novelId, status);
    const addForeshadow = (novelId, input) => nt.addForeshadow(db, novelId, input);
    const setForeshadowStatus = (novelId, id, status) => nt.setForeshadowStatus(db, novelId, id, status);
    const timeline = (novelId) => nt.listTimeline(db, novelId);
    const addTimelineEvent = (novelId, input) => nt.addTimelineEvent(db, novelId, input);
    const summarize = (novelId, chapterId) => nt.summarizeChapter(db, novelId, chapterId, ai);

    /* ───────── Phase 3：研究与学习 ───────── */
    const researchList = (novelId) => nl.listResearch(db, novelId);
    const addResearch = (novelId, input) => nl.addResearch(db, novelId, input);
    const deleteResearch = (novelId, id, approved) => nl.deleteResearch(db, novelId, id, approved);
    const analyzeResearch = (novelId, id) => nl.analyzeResearch(db, novelId, id, ai);
    const techniques = (novelId, category) => nl.listTechniques(db, novelId, category);
    const addTechnique = (novelId, input) => nl.addTechnique(db, novelId, input);
    const deleteTechnique = (novelId, id, approved) => nl.deleteTechnique(db, novelId, id, approved);
    const feedback = (novelId, kind) => nl.listFeedback(db, novelId, kind);
    const captureFeedback = (novelId, input) => nl.captureFeedback(db, novelId, input);
    const learning = (novelId, category) => nl.listLearning(db, novelId, category);
    const extractLearning = (novelId) => nl.extractLearning(db, novelId, ai);
    const setLearningStatus = (novelId, id, status, approved) => nl.setLearningStatus(db, novelId, id, status, approved);
    const rollbackLearning = (novelId, id, reason) => nl.rollbackLearning(db, novelId, id, reason);
    const draftSkillImprovement = (novelId) => nl.draftSkillImprovement(db, novelId, ai);
    const applySkillImprovement = (novelId, id, approved) => nl.applySkillImprovement(db, novelId, id, approved);
    const runSkillTests = (skillName) => nl.runSkillTests(db, skillName);
    const learningOverview = (novelId) => nl.overview(db, novelId);

    /* ───────── Phase 4：质量评估 / Skill 自测 / 模型对比 / Dreaming / 成长记录 ───────── */
    const qualityReports = (novelId, chapterId) => ng.qualityReports(db, novelId, chapterId);
    const evaluateQuality = (novelId, chapterId) => ng.evaluateChapterQuality(db, novelId, chapterId, ai);
    const runSkillTestSuite = (skillName) => ng.runSkillTestSuite(db, skillName);
    const runAllSkillTests = () => ng.runAllSkillTests(db);
    const skillTestHistory = (skillName) => ng.skillTestHistory(db, skillName);
    const comparisons = (novelId) => ng.comparisons(db, novelId);
    const getComparison = (novelId, id) => ng.getComparison(db, novelId, id);
    const compareModels = (novelId, input) => ng.compareModels(db, novelId, input, ai, ctx.novelCompareAi);
    const selectComparisonItem = (novelId, cid, itemId, approved) => ng.selectComparisonItem(db, novelId, cid, itemId, approved);
    const dreamingLogs = (novelId) => ng.dreamingLogs(db, novelId);
    const runDreaming = (novelId) => ng.runDreaming(db, novelId, ai);
    const growthOverview = (novelId) => ng.growthOverview(db, novelId);
    const growthSnapshots = (novelId) => ng.growthSnapshots(db, novelId);
    const saveGrowthSnapshot = (novelId) => ng.saveGrowthSnapshot(db, novelId);

    return {
        ai, emit,
        list, get, create, update, archive, unarchive, remove,
        bible, bibles, saveBible, organizeBible,
        characters, saveCharacter, removeCharacter,
        relations, saveRelation, removeRelation,
        outlines, saveOutline, removeOutline,
        chapters, chapter, createChapter, updateChapter, editChapter, archiveChapter,
        versions, version, restoreVersion, writeChapter,
        annotations, annotation, createAnnotation, updateAnnotation, deleteAnnotation, applyAnnotation, reviewAnnotation,
        skills, recommendedSkills, installSkill, toggleSkill, uninstallSkill, upgradeSkill,
        consistencyReports, consistencyCheck,
        foreshadows, addForeshadow, setForeshadowStatus,
        timeline, addTimelineEvent, summarize,
        researchList, addResearch, deleteResearch, analyzeResearch,
        techniques, addTechnique, deleteTechnique,
        feedback, captureFeedback, learning, extractLearning, setLearningStatus, rollbackLearning,
        draftSkillImprovement, applySkillImprovement, runSkillTests, learningOverview,
        qualityReports, evaluateQuality, runSkillTestSuite, runAllSkillTests, skillTestHistory,
        comparisons, getComparison, compareModels, selectComparisonItem,
        dreamingLogs, runDreaming, growthOverview, growthSnapshots, saveGrowthSnapshot,
        revisionTask: (novelId, id) => ns.getRevisionTask(db, id, novelId),
        events: (novelId, afterId) => ns.listNovelEvents(db, novelId, { afterId }),
    };
}

/** 极简行级差异：返回 { added, removed }，供 UI 显示，不做字符级 diff。 */
function simpleDiff(before, after) {
    const a = new Set(before.split(/\n+/).map((s) => s.trim()).filter(Boolean));
    const b = new Set(after.split(/\n+/).map((s) => s.trim()).filter(Boolean));
    return {
        added: [...b].filter((x) => !a.has(x)).slice(0, 50),
        removed: [...a].filter((x) => !b.has(x)).slice(0, 50),
    };
}
