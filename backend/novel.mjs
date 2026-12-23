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
import * as nm from "./novel-memory.mjs";
import { tx } from "./db.mjs";
import { runApiChat } from "./brain.mjs";

const SYS = `你是「MyClaw 小说工作室」的创作助手。你与用户长期合作写小说：用户管创意与最终决定，你负责策划、写作、修改、研究、检查。
严格遵守：不要替用户决定已经确认的重要设定；不确定的设定作为「候选」提出而不是直接写入；输出用中文；只输出要求的内容，不要解释你的过程。`;

function buildDefaultAi(svc, log) {
    return async ({ system = SYS, prompt, maxChars = 8000, signal, model }) => {
        const brain = svc.brain;
        const rt = brain.runtimeForNovel();
        if (rt.kind === "error") throw Object.assign(new Error(rt.error), { status: 503, code: "api_required" });
        if (rt.kind !== "api") {
            throw Object.assign(new Error("小说创作需要 OpenAI 兼容通道：可在设置里给小说单独选一个 API，或把对话通道切到 OpenAI 协议（当前是 CLI 通道，宿主回合不提供独立创作调用）"), { status: 503, code: "api_required" });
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

    // 长篇小说记忆系统：Phase 1（与模型无关，本地 SQLite；提取任务与正文保存解耦）
    const memory = nm.createMemoryService({ db, ai, log, emit, autoRun: ctx.memoryAutoRun !== false });
    const notifyMemory = (novelId, chapterId, versionId) => {
        try { memory.onVersionSaved(novelId, chapterId, versionId); } catch (e) { log(`[novel] 记忆入队失败（不影响正文）: ${e.message}`); }
    };

    // 启动恢复：上次进程里没跑完的连贯性任务直接标失败，让用户能重试（检查/修订都不改正文）。
    try {
        db.prepare("UPDATE novel_consistency_jobs SET status = 'failed', stage = '服务重启中断', error = '服务重启，任务已中断，请重新发起', updated_at = ? WHERE status IN ('queued', 'running')")
            .run(Date.now());
    } catch (e) { log(`[novel] 恢复连贯性任务失败: ${e.message}`); }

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
        notifyMemory(novelId, chapterId, v.id);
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
        notifyMemory(novelId, chapterId, v.id);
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

    function contextText(novelId, chapterId, { task = "write", taskText = "" } = {}) {
        const c = buildContext(novelId, chapterId);
        const pick = (o, keys) => keys.map((k) => (o[k] ? `${k}：${typeof o[k] === "string" ? o[k] : JSON.stringify(o[k])}` : "")).filter(Boolean).join("\n");
        const skillSection = nt.skillsPromptSection(db, novelId, task);
        // 写作前按当前任务检索长篇小说记忆，组装成有限长度上下文；不塞整本小说。
        const memoryText = nm.buildMemoryContextText(db, novelId, {
            chapterId: chapterId || null,
            taskText: `${taskText} ${c.cur?.title || ""} ${c.cur?.outline || ""}`.trim(),
            budgetChars: nm.MEMORY_CONTEXT_DEFAULT_BUDGET,
        });
        return [
            "【小说企划（当前生效）】", pick(c.bible, ["基本信息", "核心创意", "世界观", "主线剧情", "叙事视角", "写作风格要求", "用户明确禁止的写作方向"]),
            "【人物档案】", c.chars.map((x) => `${x.name}（${x.role || "角色"}）：${JSON.stringify(x.profile)}`).join("\n"),
            "【分卷/章节大纲】", c.outlines.map((x) => `${x.kind === "volume" ? "卷" : "章"}·${x.title}：${x.content || ""}`).join("\n"),
            "【前文摘要】", c.prevSummaries.join("\n"),
            "【长篇小说记忆（按当前任务检索 · 正式事实必须遵守）】", memoryText || "（暂无记忆）",
            "【当前章节大纲】", c.cur?.outline || c.cur?.title || "（无）",
            "【正文最近片段（衔接用）】", c.excerpt || "（无）",
            "【已启用的小说 Skill（按本次任务筛选，必须遵守）】", skillSection || "（无）",
        ].join("\n");
    }

    /* ───────── AI 章节写作 ───────── */
    /** 创建写章任务并置章节为 writing；返回 task，供同步/异步两种入口复用。 */
    function beginWriteChapter(novelId, chapterId) {
        const novel = ns.getNovel(db, novelId);
        const ch = ns.getChapter(db, chapterId, novelId);
        if (!novel || !ch) throw Object.assign(new Error("小说或章节不存在"), { status: 404 });
        const task = ns.createRevisionTask(db, novelId, chapterId, { mode: "write" });
        ns.updateChapter(db, chapterId, novelId, { status: "writing" });
        ns.updateRevisionTask(db, task.id, novelId, { status: "running", progress: 10 });
        emit("revision.started", novelId, { chapter_id: chapterId, task_id: task.id, kind: "write" });
        return { novel, ch, task };
    }

    async function runWriteChapter(novelId, chapterId, task, prevStatus, { signal } = {}) {
        const ch = ns.getChapter(db, chapterId, novelId);
        if (!ch) {
            ns.updateRevisionTask(db, task.id, novelId, { status: "failed", error: "章节不存在" });
            return { ok: false, task_id: task.id, task: ns.getRevisionTask(db, task.id, novelId), error: "章节不存在" };
        }
        const prompt = `请按下面的小说设定与章节大纲，写出这一章的正文。
要求：连贯、有画面感、符合写作风格与视角；不要违反「用户明确禁止的写作方向」；遵守下面列出的小说 Skill 规则；不要复述本提示词；直接输出正文。

${contextText(novelId, chapterId, { task: "write", taskText: `${ch.title || ""} ${ch.outline || ""}` })}
【本章标题】${ch.title || "（无标题）"}
【本章大纲】${ch.outline || "（无大纲，按主线合理推进）"}

写完后，另起一段以「===AI_META===」开头，用 JSON 给出：本章摘要、新增人物或设定候选、重要剧情事件、新增伏笔、需后续回收的线索、连贯性检查。只输出正文与该段 JSON。`;

        try {
            const raw = await ai({ prompt, maxChars: 30000, signal });
            const cut = raw.indexOf("===AI_META===");
            const content = (cut >= 0 ? raw.slice(0, cut) : raw).trim();
            if (!content) throw new Error("AI 返回的正文为空");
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
            notifyMemory(novelId, chapterId, result.id);
            return { ok: true, task_id: task.id, task: ns.getRevisionTask(db, task.id, novelId), version: result };
        } catch (e) {
            // 失败保留旧版本/旧正文/current_version_id，并把章节恢复到写作前的状态（不误报成功）。
            const hasVersion = !!ch.current_version_id;
            const restore = prevStatus && prevStatus !== "writing" ? prevStatus : (hasVersion ? "review" : "outline");
            ns.updateChapter(db, chapterId, novelId, { status: restore });
            ns.updateRevisionTask(db, task.id, novelId, { status: "failed", error: e.message || String(e) });
            emit("revision.failed", novelId, { chapter_id: chapterId, task_id: task.id, error: e.message });
            nl.captureFeedback(db, novelId, { kind: "ai_failure", chapter_id: chapterId, content: `AI 写章失败：${e.message || String(e)}` });
            log(`[novel] 章节写作失败 ${novelId}/${chapterId}: ${e.message}`);
            return { ok: false, task_id: task.id, task: ns.getRevisionTask(db, task.id, novelId), error: e.message || String(e) };
        }
    }

    async function writeChapter(novelId, chapterId, { signal } = {}) {
        const { task, ch } = beginWriteChapter(novelId, chapterId);
        return await runWriteChapter(novelId, chapterId, task, ch.status, { signal });
    }

    /** HTTP 异步入口：立刻返回 revision task ID，后台继续跑；前端按 task 状态判成功/失败。 */
    function startWriteChapter(novelId, chapterId) {
        const { task, ch } = beginWriteChapter(novelId, chapterId);
        runWriteChapter(novelId, chapterId, task, ch.status).catch((e) => {
            log(`[novel] write 未捕获: ${e.message}`);
            try {
                ns.updateChapter(db, chapterId, novelId, { status: ch.current_version_id ? "review" : "outline" });
                ns.updateRevisionTask(db, task.id, novelId, { status: "failed", error: e.message || String(e) });
            } catch { /* 已尽力落失败态 */ }
        });
        return { task_id: task.id, task };
    }

    /* ───────── 批注 ───────── */
    const annotations = (novelId, chapterId) => ns.listAnnotations(db, novelId, { chapterId });
    const annotation = (novelId, id) => ns.getAnnotation(db, id, novelId);
    /** 新建批注：默认锁定到章节当前版本，校验目标版本归属，并保存选区起止位置。 */
    const createAnnotation = (novelId, input = {}) => {
        const ch = ns.getChapter(db, input.chapter_id, novelId);
        if (!ch) throw Object.assign(new Error("章节不存在"), { status: 404 });
        let targetVersionId = input.target_version_id || ch.current_version_id || null;
        if (targetVersionId) {
            const v = ns.getVersion(db, targetVersionId, novelId);
            if (!v || v.chapter_id !== ch.id) throw Object.assign(new Error("目标版本不存在或不属于该章节"), { status: 400, code: "invalid_version" });
        }
        const quote = String(input.quote || "");
        if (!quote.trim()) throw Object.assign(new Error("原文片段不能为空"), { status: 400 });
        let selStart = Number.isInteger(input.selection_start) ? input.selection_start : null;
        let selEnd = Number.isInteger(input.selection_end) ? input.selection_end : null;
        if (selStart != null || selEnd != null) {
            if (selStart == null || selEnd == null || selStart < 0 || selEnd <= selStart) {
                throw Object.assign(new Error("选区起止位置不合法"), { status: 400, code: "invalid_selection" });
            }
            const target = targetVersionId ? ns.getVersion(db, targetVersionId, novelId) : null;
            if (!target || target.content.slice(selStart, selEnd) !== quote) {
                throw Object.assign(new Error("选区位置与原文片段不一致"), { status: 400, code: "invalid_selection" });
            }
        }
        return ns.createAnnotation(db, novelId, {
            ...input,
            target_version_id: targetVersionId,
            selection_start: selStart,
            selection_end: selEnd,
        });
    };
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

    /* ───────── 选区定位（段落口径与 App 一致：忽略空行，只数非空段落） ───────── */

    /** 把正文切成非空段落并记录字符偏移；空行不占段落序号。 */
    function splitParagraphs(content) {
        const text = String(content ?? "");
        const out = [];
        const re = /[^\n]+/g;
        let m;
        while ((m = re.exec(text))) {
            const raw = m[0];
            const trimmed = raw.trim();
            if (!trimmed) continue;
            const lead = raw.indexOf(trimmed);
            const start = m.index + lead;
            out.push({ index: out.length, start, end: start + trimmed.length, text: trimmed });
        }
        return out;
    }

    function findAllOccurrences(content, needle) {
        const out = [];
        if (!needle) return out;
        let i = 0;
        while ((i = content.indexOf(needle, i)) >= 0) {
            out.push({ start: i, end: i + needle.length });
            i += 1; // 允许重叠，保证重复文本都能被数出来
        }
        return out;
    }

    function paraIndexAt(paras, pos) {
        for (const p of paras) if (pos >= p.start && pos < p.end) return p.index;
        return -1;
    }

    /**
     * 定位批注选区在目标版本正文中的准确起止位置。
     * 1) 优先用保存的字符偏移（selection_start/selection_end）且原文完全一致；
     * 2) 否则按原文片段匹配，并用段落序号 + 前后文锚点消歧；
     * 3) 仍有多个候选（重复文本等）无法唯一确定 → 返回 null，调用方必须拒绝局部修改。
     */
    function locate(content, anno) {
        const s = String(content ?? "");
        const quote = String(anno?.quote ?? "");
        if (!quote.trim()) return null;
        const paras = splitParagraphs(s);
        const sl = anno?.selection_start, se = anno?.selection_end;
        if (Number.isInteger(sl) && Number.isInteger(se) && sl >= 0 && se <= s.length && se > sl && s.slice(sl, se) === quote) {
            return { start: sl, end: se, para: paraIndexAt(paras, sl), unique: true, method: "offset" };
        }
        let cands = findAllOccurrences(s, quote);
        if (!cands.length) return null;
        if (Number.isInteger(anno?.paragraph_index)) {
            const para = paras[anno.paragraph_index];
            if (!para) return null;
            cands = cands.filter((c) => c.start >= para.start && c.end <= para.end);
            if (!cands.length) return null;
        }
        const before = typeof anno?.anchor_before === "string" && anno.anchor_before ? anno.anchor_before : "";
        const after = typeof anno?.anchor_after === "string" && anno.anchor_after ? anno.anchor_after : "";
        if (cands.length > 1 && (before || after)) {
            const anchored = cands.filter((c) => (!before || s.slice(0, c.start).endsWith(before)) && (!after || s.slice(c.end).startsWith(after)));
            if (anchored.length) cands = anchored;
        }
        if (cands.length !== 1) return null;
        const c = cands[0];
        return { start: c.start, end: c.end, para: paraIndexAt(paras, c.start), unique: true, method: "match" };
    }

    /** 局部修改安全校验：选区之外的正文必须逐字符保持原样，否则拒绝保存。 */
    function validateLocalRewrite(beforeContent, newContent, loc) {
        if (!loc || !loc.unique) return { ok: false, code: "selection_ambiguous", error: "无法唯一定位选区，已拒绝局部修改" };
        if (typeof newContent !== "string" || !newContent.trim()) {
            return { ok: false, code: "empty_result", error: "AI 返回的正文为空，已拒绝保存" };
        }
        const head = beforeContent.slice(0, loc.start);
        const tail = beforeContent.slice(loc.end);
        if (!newContent.startsWith(head)) {
            return { ok: false, code: "outside_prefix_changed", error: "局部修改改动了选区之前的正文，已拒绝保存" };
        }
        if (!newContent.endsWith(tail)) {
            return { ok: false, code: "outside_suffix_changed", error: "局部修改改动了选区之后的正文或遗漏了段落，已拒绝保存" };
        }
        if (newContent.length < head.length + tail.length) {
            return { ok: false, code: "outside_deleted", error: "局部修改删除了选区之外的正文，已拒绝保存" };
        }
        const replacement = newContent.slice(head.length, newContent.length - tail.length);
        if (!replacement.trim()) {
            return { ok: false, code: "empty_replacement", error: "局部修改把选区改成了空白，已拒绝保存" };
        }
        const original = beforeContent.slice(loc.start, loc.end);
        if (replacement === original) {
            return { ok: false, code: "no_change", error: "AI 没有改动选中的内容，已拒绝保存" };
        }
        return { ok: true, replacement };
    }

    const MODE_INSTRUCTION = {
        local: "只重写用户选中的这部分，尽量不改变其他任何正文。",
        polish: "整章润色：保留剧情与设定，优化语言、节奏、情绪、描写。",
        restructure: "剧情重构：先给出重构方案供用户确认，不要直接改正文。",
        custom: "严格遵照用户提出的修改要求。",
    };

    /** 应用批注修改：生成新版本 + 差异 + AI 理由；绝不覆盖原稿。 */
    async function applyAnnotation(novelId, annoId, { signal, branchFromStale = false } = {}) {
        const anno = ns.getAnnotation(db, annoId, novelId);
        if (!anno) throw Object.assign(new Error("批注不存在"), { status: 404 });
        const ch = ns.getChapter(db, anno.chapter_id, novelId);
        if (!ch) throw Object.assign(new Error("章节不存在"), { status: 404 });
        const current = ch.current_version_id ? ns.getVersion(db, ch.current_version_id, novelId) : null;
        let base = null;
        if (anno.target_version_id) {
            base = ns.getVersion(db, anno.target_version_id, novelId);
            if (!base) throw Object.assign(new Error("批注指向的目标版本不存在"), { status: 404, code: "invalid_version" });
        }
        const target = base || current;
        if (!target) throw Object.assign(new Error("找不到目标版本"), { status: 404 });

        // 旧版本批注冲突：目标版本已不是当前版本时，默认拒绝，绝不静默基于旧版本覆盖当前指针。
        if (current && target.id !== current.id && !branchFromStale) {
            const err = `目标版本已过期：批注基于 v${target.version_no}，章节当前已是 v${current.version_no}。请基于当前版本重新批注，或明确选择基于旧版本创建新分支。`;
            ns.updateAnnotation(db, annoId, novelId, {
                status: "conflict",
                ai_result: { conflict: true, code: "version_conflict", message: err, target_version_id: target.id, current_version_id: current.id },
            });
            emit("revision.conflict", novelId, { chapter_id: ch.id, annotation_id: annoId, target_version_id: target.id, current_version_id: current.id });
            return { ok: false, conflict: true, code: "version_conflict", error: err, target_version_id: target.id, current_version_id: current.id };
        }

        const loc = locate(target.content, anno);
        if (anno.mode === "local" && !loc) {
            const err = "无法唯一定位选区（原文片段重复出现、已变动或锚点不足），已拒绝局部修改";
            ns.updateAnnotation(db, annoId, novelId, { status: "failed", ai_result: { error: err, code: "selection_ambiguous" } });
            emit("revision.failed", novelId, { chapter_id: ch.id, annotation_id: annoId, code: "selection_ambiguous", error: err });
            return { ok: false, code: "selection_ambiguous", error: err };
        }

        const task = ns.createRevisionTask(db, novelId, ch.id, { annotationId: annoId, mode: anno.mode });
        ns.updateRevisionTask(db, task.id, novelId, { status: "running", progress: 10 });
        ns.updateAnnotation(db, annoId, novelId, { status: "applying", revision_task_id: task.id });
        emit("revision.started", novelId, { chapter_id: ch.id, task_id: task.id, annotation_id: annoId, kind: "revision" });

        const taskFor = anno.mode === "local" ? "local" : anno.mode === "polish" ? "polish" : anno.mode === "restructure" ? "restructure" : "custom";
        const localRule = anno.mode === "local"
            ? "【局部修改硬规则】只允许改写【选中的原文】这一处；必须输出修改后的完整正文，选区之外的每一个字符（包括标点、空行、段落顺序）必须原样保留，不得删除、缩写或改写。\n"
            : "";
        const prompt = `你在修改一段小说正文。用户选中了一段并给出意见，请按要求修改。

${contextText(novelId, ch.id, { task: taskFor, taskText: `${anno.opinion || ""} ${anno.quote || ""}` })}
【修改模式】${anno.mode}：${MODE_INSTRUCTION[anno.mode] || MODE_INSTRUCTION.custom}
${localRule}【用户意见】${anno.opinion}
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
                return { ok: true, plan: newContent, meta, task, task_id: task.id };
            }
            if (!newContent.trim()) {
                throw Object.assign(new Error("AI 返回的正文为空，已拒绝保存"), { code: "empty_result" });
            }
            // 局部修改严格安全闸：选区之外逐字符必须和原稿一致，不靠段落保留率。
            if (anno.mode === "local") {
                const verdict = validateLocalRewrite(target.content, newContent, loc);
                if (!verdict.ok) {
                    ns.updateAnnotation(db, annoId, novelId, { status: "failed", ai_result: { error: verdict.error, code: verdict.code, meta } });
                    ns.updateRevisionTask(db, task.id, novelId, { status: "failed", error: verdict.error });
                    emit("revision.failed", novelId, { chapter_id: ch.id, task_id: task.id, code: verdict.code, error: verdict.error });
                    log(`[novel] 局部修改安全闸拒收 ${novelId}/${ch.id}: ${verdict.code}`);
                    return { ok: false, code: verdict.code, error: verdict.error, task, task_id: task.id };
                }
            }
            const diff = simpleDiff(target.content, newContent);
            const result = tx(db, () => {
                const v = ns.addVersion(db, novelId, ch.id, {
                    content: newContent, source: anno.mode === "local" ? "ai_local" : anno.mode === "polish" ? "ai_polish" : "ai_restructure",
                    reason: `批注修改：${anno.opinion.slice(0, 80)}`,
                    parentVersionId: target.id, annotationId: annoId, taskId: task.id,
                    changeNote: {
                        meta, mode: anno.mode, quote: anno.quote,
                        ...(branchFromStale && base && current && base.id !== current.id ? { branch: true, branched_from_version_id: base.id, branched_from_version_no: base.version_no } : {}),
                    },
                });
                ns.updateAnnotation(db, annoId, novelId, { status: "applied", ai_result: { version_id: v.id, meta, diff, branch: !!(branchFromStale && base && current && base.id !== current.id) } });
                ns.updateRevisionTask(db, task.id, novelId, { status: "done", progress: 100, result_version_id: v.id });
                return v;
            });
            emit("revision.completed", novelId, { chapter_id: ch.id, task_id: task.id, version_no: result.version_no });
            notifyMemory(novelId, ch.id, result.id);
            return { ok: true, version: result, diff, meta, task, task_id: task.id };
        } catch (e) {
            ns.updateAnnotation(db, annoId, novelId, { status: "failed", ai_result: { error: e.message || String(e), code: e.code || "failed" } });
            ns.updateRevisionTask(db, task.id, novelId, { status: "failed", error: e.message || String(e) });
            emit("revision.failed", novelId, { chapter_id: ch.id, task_id: task.id, error: e.message });
            nl.captureFeedback(db, novelId, { kind: "ai_failure", chapter_id: ch.id, content: `批注修改失败：${e.message || String(e)}` });
            log(`[novel] 批注修改失败 ${novelId}/${annoId}: ${e.message}`);
            return { ok: false, code: e.code || "failed", error: e.message || String(e), task, task_id: task.id };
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
    const consistencyJobs = (novelId, limit) => nt.listConsistencyJobs(db, novelId, limit);
    const consistencyJob = (novelId, id) => nt.getConsistencyJob(db, novelId, id);
    const startConsistencyCheck = (novelId, chapterId) => nt.startConsistencyCheck(db, novelId, ai, { chapterId, log });
    const markConsistencyItem = (novelId, reportId, index, status) => nt.markConsistencyItem(db, novelId, reportId, index, status);

    /** 解析某条检查项指向的章节：优先报告自身章节，其次按 location/描述里的「第N章」或《标题》匹配。 */
    function resolveItemChapter(chapters, report, item) {
        if (report.chapter_id) {
            const direct = chapters.find((c) => c.id === report.chapter_id);
            if (direct) return direct;
        }
        const text = `${item.location || ""} ${item.description || ""}`;
        const m = /第\s*(\d+)\s*章/.exec(text);
        if (m) {
            const hit = chapters.find((c) => Number(c.chapter_no) === Number(m[1]));
            if (hit) return hit;
        }
        const t = /《([^》]+)》/.exec(item.location || "");
        if (t) {
            const hit = chapters.find((c) => (c.title || "").trim() === t[1].trim());
            if (hit) return hit;
        }
        return null;
    }

    /** 判断检查项是否只在说设定/大纲文档：这类不能靠改正文解决，标为需手动处理。 */
    function documentOnlyReason(item) {
        const loc = String(item?.location || "");
        if (/人物档案|章节大纲|大纲条目|世界观|人物关系|主悬念|序章目标|章纲|时间线|关系红线|关系阶段|关系六阶段|关系锚点/.test(loc)) {
            return "这条涉及设定/大纲文档，AI 不会改正文，请手动修改对应文档，或忽略";
        }
        return null;
    }

    /** 按检查报告修订正文：只针对选中条目，生成新版本，旧版本保留；异步任务返回进度可轮询。 */
    function startConsistencyFix(novelId, reportId, opts = {}) {
        const row = db.prepare("SELECT * FROM novel_consistency_reports WHERE id = ? AND novel_id = ?").get(reportId, novelId);
        if (!row) throw Object.assign(new Error("检查报告不存在"), { status: 404 });
        const report = { id: row.id, chapter_id: row.chapter_id, items: nt.listConsistencyReports(db, novelId, 100).find((r) => r.id === row.id)?.items || [] };
        const chapters = ns.listChapters(db, novelId);
        const requested = Array.isArray(opts.itemIndices) && opts.itemIndices.length
            ? opts.itemIndices.map(Number).filter((n) => Number.isInteger(n) && n >= 0 && n < report.items.length)
            : report.items.map((it, i) => ((it.status || "open") === "open" ? i : -1)).filter((i) => i >= 0);
        if (!requested.length) throw Object.assign(new Error("没有可处理的检查项"), { status: 400 });
        const forced = opts.chapterId ? chapters.find((c) => c.id === opts.chapterId) : null;
        const groups = new Map();
        const skipped = [];
        for (const idx of [...new Set(requested)]) {
            const it = report.items[idx];
            if (!it || it.status === "ignored" || it.status === "resolved" || it.status === "manual") continue;
            const docReason = documentOnlyReason(it);
            if (docReason) { skipped.push({ index: idx, reason: docReason }); continue; }
            const ch = forced || resolveItemChapter(chapters, report, it);
            if (!ch) { skipped.push({ index: idx, reason: "这条没有指向具体正文，请手动改设定/大纲或忽略" }); continue; }
            if (!ch.current_version_id) { skipped.push({ index: idx, chapter_id: ch.id, chapter_no: ch.chapter_no, reason: `第 ${ch.chapter_no} 章还没有正文` }); continue; }
            if (!groups.has(ch.id)) groups.set(ch.id, { chapter: ch, items: [] });
            groups.get(ch.id).items.push({ index: idx, item: it });
        }
        const job = nt.createConsistencyJob(db, novelId, "fix", { chapterId: null, reportId });
        const groupList = [...groups.values()];
        const run = async () => {
            try {
                nt.updateConsistencyJob(db, job.id, { status: "running", stage: "整理待修订章节", progress: 6, message: null });
                const skippedPatches = {};
                for (const s of skipped) skippedPatches[s.index] = { status: "manual", manual_reason: s.reason, last_error: null, handled_at: Date.now() };
                if (!groupList.length) {
                    if (skipped.length) nt.patchConsistencyItems(db, reportId, skippedPatches);
                    const msg = skipped.length
                        ? (skipped.length === 1 ? `1 条需手动处理：${skipped[0].reason}` : `${skipped.length} 条需手动处理：${skipped[0].reason} 等`)
                        : "没有可处理的项";
                    nt.updateConsistencyJob(db, job.id, {
                        status: "done", stage: "没有可自动修订的正文", progress: 100,
                        message: msg,
                        result: { chapters: [], skipped, updated_items: 0, manual_items: skipped.length, message: msg },
                    });
                    return;
                }
                const results = [];
                const patches = {};
                let done = 0;
                for (const g of groupList) {
                    done++;
                    const ch = ns.getChapter(db, g.chapter.id, novelId);
                    const cur = ch?.current_version_id ? ns.getVersion(db, ch.current_version_id, novelId) : null;
                    nt.updateConsistencyJob(db, job.id, {
                        status: "running", stage: `AI 修订第 ${g.chapter.chapter_no} 章`,
                        progress: 10 + Math.round(((done - 1) / groupList.length) * 76),
                        message: `（${done}/${groupList.length}）《${g.chapter.title || "无题"}》 · 模型返回可能要等一会儿`,
                    });
                    try {
                        if (!ch || !cur) throw new Error("这一章没有可修订的正文");
                        const issueLines = g.items.map((x, k) => `${k + 1}. 【${x.item.category || "连贯性"}｜${x.item.location || "未指明"}】${x.item.description}${x.item.suggestion ? `\n   建议：${x.item.suggestion}` : ""}`).join("\n");
                        const prompt = `你是小说连贯性修订编辑。下面是连贯性检查指出的问题，请据此修订这一章正文。
要求：只针对这些问题做最小必要修改；其余剧情、人物、文风、篇幅尽量保持原样；不要扩写无关情节；不要违反企划与人物设定；直接输出修订后的完整正文，不要解释，不要输出 JSON 或标记。

${contextText(novelId, ch.id, { task: "polish", taskText: issueLines }).slice(0, 12000)}
【本章标题】${ch.title || "（无）"}
【需要修订的问题】
${issueLines}
【当前正文】
${cur.content.slice(0, 40000)}`;
                        const raw = await ai({ prompt, maxChars: 60000 });
                        let content = String(raw || "").trim();
                        const metaCut = content.indexOf("===AI_META===");
                        if (metaCut >= 0) content = content.slice(0, metaCut).trim();
                        content = content.replace(/^```[a-zA-Z]*\n?/, "").replace(/\n?```$/, "").trim();
                        if (!content) throw new Error("AI 返回的正文为空，已拒绝保存");
                        if (content === cur.content.trim()) throw new Error("AI 没有改动正文，已拒绝生成新版本");
                        if (content.length < cur.content.length * 0.6) throw new Error(`AI 返回的正文明显变短（原 ${cur.content.length} 字 → ${content.length} 字），疑似截断，已拒绝保存`);
                        const v = tx(db, () => {
                            const created = ns.addVersion(db, novelId, ch.id, {
                                content, source: "ai_consistency_fix",
                                reason: `按连贯性检查修订：${g.items.map((x) => x.item.category || "连贯性").slice(0, 3).join("、")}`,
                            });
                            ns.updateChapter(db, ch.id, novelId, { status: "review", current_version_id: created.id });
                            return created;
                        });
                        for (const x of g.items) patches[x.index] = { status: "resolved", new_version_id: v.id, new_version_no: v.version_no, handled_chapter_no: g.chapter.chapter_no, handled_at: Date.now() };
                        notifyMemory(novelId, ch.id, v.id);
                        emit("consistency.fixed", novelId, { report_id: reportId, chapter_id: ch.id, version_no: v.version_no });
                        results.push({ chapter_id: ch.id, chapter_no: ch.chapter_no, title: ch.title || "", ok: true, version_id: v.id, version_no: v.version_no, item_indices: g.items.map((x) => x.index) });
                    } catch (e) {
                        const msg = e.message || String(e);
                        for (const x of g.items) patches[x.index] = { status: "open", last_error: msg, handled_at: Date.now() };
                        results.push({ chapter_id: g.chapter.id, chapter_no: g.chapter.chapter_no, title: g.chapter.title || "", ok: false, error: msg, item_indices: g.items.map((x) => x.index) });
                        log(`[novel] 连贯性修订失败 ${novelId}/${g.chapter.id}: ${msg}`);
                    }
                }
                Object.assign(patches, skippedPatches);
                nt.patchConsistencyItems(db, reportId, patches);
                const okCount = results.filter((r) => r.ok).length;
                const failed = results.filter((r) => !r.ok);
                const updatedItems = Object.values(patches).filter((p) => p.status === "resolved").length;
                let doneMsg = null;
                if (okCount && !failed.length) doneMsg = `已修订 ${okCount} 章并生成新版本${skipped.length ? `，另有 ${skipped.length} 条需手动处理` : ""}`;
                if (failed.length && okCount) doneMsg = `已修订 ${okCount} 章，${failed.length} 章失败${skipped.length ? `，${skipped.length} 条需手动处理` : ""}`;
                nt.updateConsistencyJob(db, job.id, {
                    status: !okCount && failed.length ? "failed" : "done",
                    stage: failed.length ? (okCount ? "部分修订完成" : "修订失败") : (okCount ? "修订完成" : "没有可自动修订的正文"),
                    progress: 100,
                    error: !okCount && failed.length ? failed[0].error : null,
                    message: doneMsg,
                    result: { chapters: results, skipped, updated_items: updatedItems, manual_items: skipped.length },
                });
            } catch (e) {
                log(`[novel] 连贯性修订任务异常 ${novelId}/${job.id}: ${e.message}`);
                nt.updateConsistencyJob(db, job.id, { status: "failed", stage: "修订失败", error: e.message || String(e), message: null });
            }
        };
        setImmediate(() => { run().catch(() => {}); });
        return nt.getConsistencyJob(db, novelId, job.id);
    }
    const foreshadows = (novelId, status) => nt.listForeshadows(db, novelId, status);
    const addForeshadow = (novelId, input) => nt.addForeshadow(db, novelId, input);
    const setForeshadowStatus = (novelId, id, status) => nt.setForeshadowStatus(db, novelId, id, status);
    const timeline = (novelId) => nt.listTimeline(db, novelId);
    const addTimelineEvent = (novelId, input) => nt.addTimelineEvent(db, novelId, input);
    const summarize = (novelId, chapterId) => nt.summarizeChapter(db, novelId, chapterId, ai);

    /* ───────── Phase 3：研究与学习 ───────── */
    const researchList = (novelId) => nl.listResearch(db, novelId);
    const addResearch = (novelId, input) => nl.addResearch(db, novelId, input);
    const confirmResearch = (novelId, id, opts) => nl.confirmResearch(db, novelId, id, opts);
    const deleteResearch = (novelId, id, approved) => nl.deleteResearch(db, novelId, id, approved);
    const analyzeResearch = (novelId, id, opts) => nl.analyzeResearch(db, novelId, id, ai, opts);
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

    /* ───────── Phase 5：长篇小说记忆系统 ───────── */
    const memoryOverview = (novelId) => nm.memoryOverview(db, novelId);
    const memoryItems = (novelId, opts) => nm.listMemoryItems(db, novelId, opts || {});
    const memoryCharacters = (novelId) => nm.memoryCharacters(db, novelId);
    const memoryEvents = (novelId) => nm.memoryEvents(db, novelId);
    const memoryForeshadowing = (novelId) => nm.memoryForeshadowing(db, novelId);
    const memorySearch = (novelId, q) => nm.naturalLanguageSearch(db, novelId, q);
    const memoryProposals = (novelId, opts) => nm.listProposals(db, novelId, opts || {});
    const memoryAcceptProposal = (novelId, pid, opts) => nm.acceptProposal(db, novelId, pid, opts || {});
    const memoryRejectProposal = (novelId, pid) => nm.rejectProposal(db, novelId, pid);
    const memoryConflicts = (novelId, opts) => nm.listConflicts(db, novelId, opts || {});
    const memoryResolveConflict = (novelId, cid, status) => nm.resolveConflict(db, novelId, cid, status);
    const memoryUpdateItem = (novelId, id, patch) => nm.updateMemoryItem(db, novelId, id, patch);
    const memoryRebuild = (novelId, opts) => memory.rebuild(novelId, opts || {});
    const memoryJobs = (novelId, opts) => memory.listJobs(novelId, opts || {});
    const memoryRetryJob = (novelId, id) => memory.retryJob(novelId, id);
    const memorySnapshots = (novelId) => memory.snapshots(novelId);
    const memoryContext = (novelId, opts) => nm.buildMemoryContext(db, novelId, opts || {});
    const drainMemoryJobs = () => memory.drainAll();
    const memoryRelations = (novelId, opts) => nm.listMemoryRelations(db, novelId, opts || {});

    return {
        ai, emit,
        closeMemory: () => memory.close(),
        list, get, create, update, archive, unarchive, remove,
        bible, bibles, saveBible, organizeBible,
        characters, saveCharacter, removeCharacter,
        relations, saveRelation, removeRelation,
        outlines, saveOutline, removeOutline,
        chapters, chapter, createChapter, updateChapter, editChapter, archiveChapter,
        versions, version, restoreVersion, writeChapter, startWriteChapter,
        annotations, annotation, createAnnotation, updateAnnotation, deleteAnnotation, applyAnnotation, reviewAnnotation,
        skills, recommendedSkills, installSkill, toggleSkill, uninstallSkill, upgradeSkill,
        consistencyReports, consistencyCheck,
        consistencyJobs, consistencyJob, startConsistencyCheck, markConsistencyItem, startConsistencyFix,
        foreshadows, addForeshadow, setForeshadowStatus,
        timeline, addTimelineEvent, summarize,
        researchList, addResearch, confirmResearch, deleteResearch, analyzeResearch,
        techniques, addTechnique, deleteTechnique,
        feedback, captureFeedback, learning, extractLearning, setLearningStatus, rollbackLearning,
        draftSkillImprovement, applySkillImprovement, runSkillTests, learningOverview,
        qualityReports, evaluateQuality, runSkillTestSuite, runAllSkillTests, skillTestHistory,
        comparisons, getComparison, compareModels, selectComparisonItem,
        dreamingLogs, runDreaming, growthOverview, growthSnapshots, saveGrowthSnapshot,
        memoryOverview, memoryItems, memoryCharacters, memoryEvents, memoryForeshadowing,
        memorySearch, memoryProposals, memoryAcceptProposal, memoryRejectProposal,
        memoryConflicts, memoryResolveConflict, memoryUpdateItem, memoryRebuild, memoryJobs,
        memoryRetryJob, memorySnapshots, memoryContext, memoryRelations, drainMemoryJobs,
        memory,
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
