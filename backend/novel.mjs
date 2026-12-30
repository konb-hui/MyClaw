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
import crypto from "node:crypto";
import * as ns from "./novel-store.mjs";
import * as nt from "./novel-tools.mjs";
import * as nl from "./novel-learning.mjs";
import * as ng from "./novel-growth.mjs";
import * as nm from "./novel-memory.mjs";
import { tx } from "./db.mjs";
import { runApiChat } from "./brain.mjs";
import { wrapNovelAi, literaryStatus, resolveNovelProfile, literaryRequestRecords } from "./literary.mjs";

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
    // Literary Engine：所有小说 AI 入口（含注入子模块的 ai）统一经 Prompt Compiler 组装；
    // API 与宿主注入的 ACP 通道收到同样的已组装请求。普通聊天不经此层。
    const rawAi = typeof ctx.novelAi === "function" ? ctx.novelAi : buildDefaultAi(svc, log);
    const resolveProfile = (novelId) => resolveNovelProfile(ns.getNovel(db, novelId));
    const ai = wrapNovelAi(rawAi, { log, channel: typeof ctx.novelAi === "function" ? "acp-injected" : "api", resolveProfile });
    const compareAi = typeof ctx.novelCompareAi === "function" ? wrapNovelAi(ctx.novelCompareAi, { log, channel: "compare", resolveProfile }) : null;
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
        const novel = ns.createNovel(db, { userId, title: input.title, genre: input.genre, summary: input.summary, literary_profile: input.literary_profile || null });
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
        const raw = await ai({ prompt, maxChars: 20000, signal, task: "organize", novelId, outputConstraint: "只输出任务要求的 JSON，不输出解释。" });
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
            const raw = await ai({ prompt, maxChars: 30000, signal, task: "write-chapter", novelId, outputConstraint: "直接输出正文，另起一段以「===AI_META===」开头给出 JSON 元信息；不解释过程，不复述提示词。" });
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
            const inside = cands.filter((c) => c.start >= para.start && c.end <= para.end);
            // 选区允许跨多段：从该段开始、延伸到后面段落里的整段匹配也算候选
            const fromHere = quote.includes("\n") ? cands.filter((c) => c.start >= para.start && c.start < para.end) : [];
            cands = inside.length ? inside : fromHere;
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

    /** 应用批注修改：生成新版本 + 差异 + AI 理由；绝不覆盖原稿。asyncMode=true 时立刻返回 task，后台继续跑并可轮询进度。 */
    async function applyAnnotation(novelId, annoId, { signal, branchFromStale = false, asyncMode = false } = {}) {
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
${localRule}
【用户意见】${anno.opinion}
【选中的原文】
${anno.quote}
【该段所在完整正文（供理解上下文）】
${target.content.slice(0, 12000)}

请输出：
1) 修改后的完整正文（整段输出，不要省略未改部分；若用户要求给出方案而非改文，则只输出方案）。
2) 另起一段以「===AI_META===」开头，用 JSON 给出：修改理由、连贯性检查、是否只改动了目标片段。只输出正文与该段 JSON。`;

        const runCore = async () => {
        let progress = 12;
        const heartbeat = setInterval(() => {
            progress = Math.min(80, progress + 5);
            try { ns.updateRevisionTask(db, task.id, novelId, { progress }); } catch { /* 任务行可能已被清理 */ }
        }, 1200);
        heartbeat.unref?.();
        const stopHeartbeat = () => clearInterval(heartbeat);
        try {
            ns.updateRevisionTask(db, task.id, novelId, { progress: 15 });
            const raw = await ai({ prompt, maxChars: 30000, signal, task: anno.mode === "polish" ? "polish" : "rewrite", novelId, outputConstraint: "输出修改后的完整正文（或任务要求的方案），另起一段以「===AI_META===」开头给出 JSON；局部修改时选区外逐字保留。" });
            stopHeartbeat();
            ns.updateRevisionTask(db, task.id, novelId, { progress: 88 });
            const cut = raw.indexOf("===AI_META===");
            const rawContent = cut >= 0 ? raw.slice(0, cut) : raw;
            const newContent = rawContent.trim();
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
            // 原文末尾带空行时 trim 会破坏后缀逐字符比对，因此优先验收原始返回，再退回去空白版本。
            let finalContent = newContent;
            if (anno.mode === "local") {
                let verdict = validateLocalRewrite(target.content, rawContent, loc);
                finalContent = rawContent;
                if (!verdict.ok) {
                    verdict = validateLocalRewrite(target.content, newContent, loc);
                    finalContent = newContent;
                }
                if (!verdict.ok) {
                    ns.updateAnnotation(db, annoId, novelId, { status: "failed", ai_result: { error: verdict.error, code: verdict.code, meta } });
                    ns.updateRevisionTask(db, task.id, novelId, { status: "failed", error: verdict.error });
                    emit("revision.failed", novelId, { chapter_id: ch.id, task_id: task.id, code: verdict.code, error: verdict.error });
                    log(`[novel] 局部修改安全闸拒收 ${novelId}/${ch.id}: ${verdict.code}`);
                    return { ok: false, code: verdict.code, error: verdict.error, task, task_id: task.id };
                }
            }
            const diff = simpleDiff(target.content, finalContent);
            ns.updateRevisionTask(db, task.id, novelId, { progress: 92 });
            const result = tx(db, () => {
                const v = ns.addVersion(db, novelId, ch.id, {
                    content: finalContent, source: anno.mode === "local" ? "ai_local" : anno.mode === "polish" ? "ai_polish" : "ai_restructure",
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
            stopHeartbeat();
            ns.updateAnnotation(db, annoId, novelId, { status: "failed", ai_result: { error: e.message || String(e), code: e.code || "failed" } });
            ns.updateRevisionTask(db, task.id, novelId, { status: "failed", error: e.message || String(e) });
            emit("revision.failed", novelId, { chapter_id: ch.id, task_id: task.id, error: e.message });
            nl.captureFeedback(db, novelId, { kind: "ai_failure", chapter_id: ch.id, content: `批注修改失败：${e.message || String(e)}` });
            log(`[novel] 批注修改失败 ${novelId}/${annoId}: ${e.message}`);
            return { ok: false, code: e.code || "failed", error: e.message || String(e), task, task_id: task.id };
        }
        };
        if (asyncMode) {
            setImmediate(() => { runCore().catch(() => {}); });
            return { ok: true, pending: true, task, task_id: task.id };
        }
        return runCore();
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

    /**
     * 常识与逻辑专项审查（七维）：真实业务入口。
     * 流程：审查（读章节全文+上下文+人物/世界观）→ 列问题（落报告，status=open）
     * → 作者逐项确认（markConsistencyItem 标 confirmed）→ 才能经 startConsistencyFix 改正式正文。
     * 本函数绝不修改正文。
     */
    async function commonsenseReview(novelId, chapterId, { signal } = {}) {
        const novel = ns.getNovel(db, novelId);
        if (!novel) throw Object.assign(new Error("小说不存在"), { status: 404 });
        const ch = chapterId ? ns.getChapter(db, chapterId, novelId) : null;
        if (chapterId && !ch) throw Object.assign(new Error("章节不存在"), { status: 404 });
        const chapters = ns.listChapters(db, novelId);
        const target = ch || chapters.filter((c) => c.current_version_id).slice(-1)[0];
        if (!target?.current_version_id) throw Object.assign(new Error("没有可审查的章节正文"), { status: 400 });
        const version = ns.getVersion(db, target.current_version_id, novelId);
        const prev = chapters.filter((c) => c.chapter_no < target.chapter_no && c.current_version_id).slice(-1)[0];
        const prevVersion = prev ? ns.getVersion(db, prev.current_version_id, novelId) : null;
        const prompt = `请对下面这一章做常识与逻辑专项审查，覆盖七个维度：物件、现实生活、人物行为、时间、空间、因果、人物认知。
只审查、列问题，绝不修改正文。输出一个 JSON 对象：{"dimensions":[{"dimension":"物件","status":"issues|clear|unknown","note":"该维度结论说明"}, ...七个维度各一条，缺一不可...],"items":[每个问题含 dimension（七维之一）、location（位置）、quote（对应原文短引）、description（问题描述）、impact（可能影响）、suggestion（修改建议）、severity（error|high_risk|needs_confirm|suggestion）]}。
status 含义：issues=发现问题（items 中须有该维度条目）；clear=已审查未发现问题；unknown=材料不足无法判断。漏报任一维度视为审查不完整。不要解释，只输出 JSON。

${contextText(novelId, target.id, { task: "commonsense-review", taskText: `${target.title || ""} ${target.outline || ""}` })}
【上一章结尾（衔接上下文）】
${prevVersion ? prevVersion.content.slice(-1500) : "（无）"}
【本章标题】${target.title || "（无标题）"}
【本章正文】
${version.content.slice(0, 30000)}`;
        const raw = await ai({ prompt, maxChars: 16000, signal, task: "commonsense-review", novelId,
            outputConstraint: "只输出 JSON 对象 {dimensions:[七维各一条 status],items:[问题条目]}，不解释，绝不修改正文。" });
        let parsed = null;
        try { parsed = JSON.parse(String(raw || "").replace(/^```(?:json)?|```$/g, "").trim()); } catch { parsed = null; }
        // 兼容旧数组格式，但无 dimensions 声明即视为七维全部未覆盖（不完整）
        const rawItems = Array.isArray(parsed) ? parsed : (Array.isArray(parsed?.items) ? parsed.items : null);
        if (!rawItems) throw Object.assign(new Error("AI 审查结果不是合法 JSON，未生成报告，正文未改动"), { status: 502 });
        const DIMS = ["物件", "现实生活", "人物行为", "时间", "空间", "因果", "人物认知"];
        // 异常条目一律统计并使报告不完整，绝不静默丢弃后标记完整：
        // 非对象、缺 description、缺 dimension、维度非法都算无效条目。
        const isValidItem = (x) => x && typeof x === "object" && !Array.isArray(x)
            && typeof x.description === "string" && x.description.trim() && DIMS.includes(x.dimension);
        const invalidItems = rawItems.filter((x) => !isValidItem(x));
        const items = rawItems.filter(isValidItem).map((x) => ({
            dimension: x.dimension,
            category: `常识·${x.dimension}`,
            level: ["error", "high_risk", "needs_confirm", "suggestion"].includes(x.severity) ? x.severity : "needs_confirm",
            severity: ["error", "high_risk", "needs_confirm", "suggestion"].includes(x.severity) ? x.severity : "needs_confirm",
            location: String(x.location || `第 ${target.chapter_no} 章`).slice(0, 160),
            quote: String(x.quote || "").slice(0, 300),
            description: String(x.description).slice(0, 800),
            impact: String(x.impact || "").slice(0, 500),
            suggestion: String(x.suggestion || "").slice(0, 800),
            status: "open",
        }));
        // 七维完整性：每维必须有明确状态；漏报/非法状态/声称 clear 却有条目/声称 issues 却无条目
        // 一律降为 unknown 并标记报告不完整，提醒作者人工检查，绝不冒充完整审查。
        const declared = new Map();
        let duplicateDimensions = 0;
        for (const d of (Array.isArray(parsed?.dimensions) ? parsed.dimensions : [])) {
            if (d && DIMS.includes(d.dimension) && ["issues", "clear", "unknown"].includes(d.status)) {
                if (declared.has(d.dimension)) { duplicateDimensions++; continue; } // 重复声明：保留首条并标记不完整
                declared.set(d.dimension, { status: d.status, note: String(d.note || "").slice(0, 300) });
            }
        }
        const dimensionStatus = DIMS.map((dim) => {
            const n = items.filter((x) => x.dimension === dim).length;
            const d = declared.get(dim);
            let status, note = d?.note || "";
            if (!d) { status = "unknown"; note = "模型未报告该维度，需作者人工检查"; }
            else if (d.status === "clear" && n > 0) { status = "issues"; note = note || "模型声明无问题但给出了条目，按发现问题记录"; }
            else if (d.status === "issues" && n === 0) { status = "unknown"; note = "模型声明有问题但未给出条目，需作者人工检查"; }
            else status = d.status;
            if (status === "unknown" && !note) note = "无法判断，需作者人工检查";
            return { dimension: dim, status, note, item_count: n };
        });
        const needsManual = dimensionStatus.filter((d) => d.status === "unknown").map((d) => d.dimension);
        const complete = needsManual.length === 0 && invalidItems.length === 0 && duplicateDimensions === 0;
        const id = crypto.randomUUID();
        const counts = {};
        for (const x of items) counts[x.level] = (counts[x.level] || 0) + 1;
        const summary = { counts, mode: "commonsense-review", dimensions: DIMS,
            dimension_status: dimensionStatus, complete, needs_manual: needsManual,
            invalid_items: invalidItems.length, duplicate_dimensions: duplicateDimensions };
        db.prepare(`INSERT INTO novel_consistency_reports (id, novel_id, chapter_id, scope, items, summary, created_at)
                    VALUES (?, ?, ?, 'commonsense', ?, ?, ?)`)
            .run(id, novelId, target.id, JSON.stringify(items), JSON.stringify(summary), Date.now());
        emit("consistency.commonsense_reviewed", novelId, { report_id: id, chapter_id: target.id, items: items.length, complete });
        return { id, novel_id: novelId, chapter_id: target.id, scope: "commonsense", items, summary, created_at: Date.now() };
    }
    const consistencyJob = (novelId, id) => nt.getConsistencyJob(db, novelId, id);
    const startConsistencyCheck = (novelId, chapterId) => nt.startConsistencyCheck(db, novelId, ai, { chapterId, log });
    const markConsistencyItem = (novelId, reportId, index, status) => nt.markConsistencyItem(db, novelId, reportId, index, status);
    const deleteConsistencyItem = (novelId, reportId, index) => nt.deleteConsistencyItem(db, novelId, reportId, index);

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

    /** 检查项是否指向设定/大纲/人物档案等文档：这类走文档修订，而不是改章节正文。 */
    const DOC_LOCATION_RE = /人物档案|章节大纲|大纲条目|大纲|世界观|人物关系|主悬念|序章目标|章纲|时间线|关系红线|关系阶段|关系六阶段|关系锚点|设定|存在感/;
    function isDocumentItem(item) {
        return DOC_LOCATION_RE.test(String(item?.location || ""));
    }

    /** 把当前设定、人物档案、大纲与章节大纲整理成带定位编号的目录，供 AI 返回可校验的修改。 */
    function buildDocsCatalog(novelId) {
        const bible = ns.latestBible(db, novelId);
        const bibleContent = bible?.content || {};
        const chars = ns.listCharacters(db, novelId);
        const outlines = ns.listOutlines(db, novelId);
        const chapters = ns.listChapters(db, novelId);
        const lines = [];
        lines.push("【企划/设定（target=bible，field 填字段名）】");
        for (const [k, v] of Object.entries(bibleContent)) {
            lines.push(`- ${k}：${typeof v === "string" ? v : JSON.stringify(v)}`);
        }
        lines.push("\n【人物档案（target=character，ref 用 C 编号或角色名）】");
        chars.forEach((c, i) => lines.push(`C${i + 1} ${c.name}｜角色：${c.role || ""}｜档案：${JSON.stringify(c.profile || {})}`));
        lines.push("\n【大纲条目（target=outline，ref 用 O 编号或唯一标题）】");
        outlines.forEach((o, i) => lines.push(`O${i + 1} [${o.kind}] ${o.title}：${o.content || ""}`));
        lines.push("\n【章节标题与章节大纲（target=chapter，ref 填章号数字）】");
        for (const c of chapters) {
            lines.push(`第${c.chapter_no}章｜标题：${c.title || ""}｜章节大纲：${c.outline || ""}`);
        }
        return lines.join("\n").slice(0, 40000);
    }

    /** 对单个文本字段做替换：find 必须在字段中只出现一次；省略 find 表示整段替换。 */
    function replaceDocText(cur, edit, label) {
        const find = typeof edit.find === "string" ? edit.find : "";
        const rep = edit.replace;
        if (typeof cur === "string" && typeof rep === "string") {
            if (find) {
                const first = cur.indexOf(find);
                if (first < 0) throw new Error(`${label}：找不到要替换的原文片段`);
                if (cur.indexOf(find, first + 1) >= 0) throw new Error(`${label}：原文片段出现多次，无法唯一定位`);
                const next = cur.slice(0, first) + rep + cur.slice(first + find.length);
                if (!next.trim()) throw new Error(`${label}：修改后内容为空`);
                if (next === cur) throw new Error(`${label}：没有产生改动`);
                return next;
            }
            if (!rep.trim()) throw new Error(`${label}：替换内容为空`);
            if (rep === cur) throw new Error(`${label}：没有产生改动`);
            return rep;
        }
        if (find) throw new Error(`${label}：该字段不是纯文本，不能按片段替换`);
        if (rep == null || (typeof rep === "string" && !rep.trim())) throw new Error(`${label}：替换内容为空`);
        if (JSON.stringify(rep) === JSON.stringify(cur)) throw new Error(`${label}：没有产生改动`);
        return rep;
    }

    /**
     * 校验并应用 AI 对设定/人物档案/大纲/章节大纲的修改。
     * 全部编辑先校验，再在一个事务里落库；任意一条不合法则整条作废、不改任何文档。
     * 返回变更记录（旧值/新值），供报告与界面展示。
     */
    function applyDocEdits(novelId, edits) {
        const bibleRow = ns.latestBible(db, novelId);
        const bible = JSON.parse(JSON.stringify(bibleRow?.content || {}));
        let bibleChanged = false;
        const chars = ns.listCharacters(db, novelId);
        const charByRef = new Map(chars.map((c, i) => [`C${i + 1}`, c]));
        const charById = new Map(chars.map((c) => [c.id, { ...c, profile: JSON.parse(JSON.stringify(c.profile || {})), _dirty: false }]));
        const outlines = ns.listOutlines(db, novelId);
        const outlineByRef = new Map(outlines.map((o, i) => [`O${i + 1}`, o]));
        const outlineById = new Map(outlines.map((o) => [o.id, { ...o, _dirty: false }]));
        const chapters = ns.listChapters(db, novelId);
        const chapterById = new Map(chapters.map((c) => [c.id, { ...c, _dirty: false }]));
        const changes = [];
        for (const raw of edits) {
            const edit = raw && typeof raw === "object" ? raw : {};
            const target = String(edit.target || "");
            const field = String(edit.field || "");
            const reason = String(edit.reason || "").slice(0, 300);
            if (target === "bible") {
                if (!field || !(field in bible)) throw new Error(`找不到设定字段「${field}」`);
                const before = bible[field];
                const next = replaceDocText(before, edit, `设定·${field}`);
                bible[field] = next;
                bibleChanged = true;
                changes.push({ target: "bible", label: `企划·${field}`, field, old: typeof before === "string" ? before.slice(0, 2000) : JSON.stringify(before).slice(0, 2000), new: typeof next === "string" ? next.slice(0, 2000) : JSON.stringify(next).slice(0, 2000), reason });
                continue;
            }
            if (target === "character") {
                let ch = edit.ref ? charByRef.get(String(edit.ref)) : null;
                const name = String(edit.ref || edit.name || "").trim();
                if (!ch && name) {
                    const hits = chars.filter((c) => c.name === name);
                    if (hits.length === 1) ch = hits[0];
                    else if (hits.length > 1) throw new Error(`人物「${name}」重名，无法唯一定位`);
                }
                if (!ch) throw new Error(`找不到人物档案「${name || edit.ref || ""}」`);
                const state = charById.get(ch.id);
                if (!field) throw new Error("人物档案修改缺少 field");
                if (field === "name" || field === "role") {
                    const before = state[field] || "";
                    const next = replaceDocText(before, edit, `人物档案·${state.name}·${field}`);
                    state[field] = next; state._dirty = true;
                    changes.push({ target: "character", label: `人物档案·${ch.name}·${field}`, field, old: before, new: next, reason });
                } else {
                    const before = state.profile[field];
                    const hasKey = field in state.profile;
                    const cur = hasKey ? before : "";
                    const next = hasKey
                        ? replaceDocText(cur, edit, `人物档案·${ch.name}·${field}`)
                        : (String(edit.find || "") ? (() => { throw new Error(`人物档案「${ch.name}」没有字段「${field}」`); })() : replaceDocText(undefined, edit, `人物档案·${ch.name}·${field}`));
                    state.profile[field] = next; state._dirty = true;
                    changes.push({ target: "character", label: `人物档案·${ch.name}·${field}`, field, old: hasKey ? (typeof before === "string" ? before : JSON.stringify(before)).slice(0, 2000) : "", new: (typeof next === "string" ? next : JSON.stringify(next)).slice(0, 2000), reason });
                }
                continue;
            }
            if (target === "outline") {
                let o = edit.ref ? outlineByRef.get(String(edit.ref)) : null;
                const title = String(edit.ref || edit.title || "").trim();
                if (!o && title) {
                    const hits = outlines.filter((x) => x.title === title);
                    if (hits.length === 1) o = hits[0];
                    else if (hits.length > 1) throw new Error(`大纲标题「${title}」重名，无法唯一定位`);
                }
                if (!o) throw new Error(`找不到大纲条目「${title || edit.ref || ""}」`);
                const state = outlineById.get(o.id);
                const f = field || "content";
                if (f !== "title" && f !== "content") throw new Error(`大纲条目不支持修改字段「${f}」`);
                const before = state[f] || "";
                const next = replaceDocText(before, edit, `大纲·${state.title}·${f}`);
                state[f] = next; state._dirty = true;
                changes.push({ target: "outline", label: `大纲·${state.title}·${f === "title" ? "标题" : "内容"}`, field: f, old: before.slice(0, 2000), new: next.slice(0, 2000), reason });
                continue;
            }
            if (target === "chapter") {
                const no = Number(edit.ref ?? edit.chapter_no);
                const ch = chapters.find((c) => Number(c.chapter_no) === no);
                if (!ch) throw new Error(`找不到第 ${edit.ref ?? edit.chapter_no} 章`);
                const state = chapterById.get(ch.id);
                const f = field || "outline";
                if (f !== "title" && f !== "outline") throw new Error(`章节只支持修改标题或章节大纲，不支持「${f}」`);
                const before = state[f] || "";
                const next = replaceDocText(before, edit, `第${no}章·${f === "title" ? "标题" : "章节大纲"}`);
                state[f] = next; state._dirty = true;
                changes.push({ target: "chapter", label: `第${no}章·${f === "title" ? "标题" : "章节大纲"}`, field: f, old: before.slice(0, 2000), new: next.slice(0, 2000), reason });
                continue;
            }
            throw new Error(`未知的修改目标「${target}」`);
        }
        if (!changes.length) throw new Error("AI 没有给出可应用的修改");
        const changedChars = [...charById.values()].filter((c) => c._dirty);
        const changedOutlines = [...outlineById.values()].filter((o) => o._dirty);
        const changedChapters = [...chapterById.values()].filter((c) => c._dirty);
        tx(db, () => {
            if (bibleChanged) {
                ns.addBible(db, novelId, {
                    content: bible,
                    changeNote: `连贯性 AI 修订：${changes.map((c) => c.label).slice(0, 4).join("、")}`.slice(0, 300),
                    source: "ai",
                });
            }
            for (const c of changedChars) ns.upsertCharacter(db, novelId, { id: c.id, name: c.name, role: c.role, profile: c.profile });
            for (const o of changedOutlines) ns.upsertOutline(db, novelId, { id: o.id, title: o.title, content: o.content });
            for (const c of changedChapters) ns.updateChapter(db, c.id, novelId, { title: c.title, outline: c.outline });
        });
        if (bibleChanged) emit("bible.updated", novelId, { version_no: ns.latestBible(db, novelId)?.version_no });
        for (const c of changedChapters) emit("chapter.updated", novelId, { chapter_id: c.id, doc_only: true });
        emit("consistency.docs_fixed", novelId, { changes: changes.map((c) => c.label) });
        return changes;
    }

    /** 批量修订指向文档的检查项：一次 AI 调用给出结构化修改，逐条校验落库。 */
    async function fixDocItems(novelId, docItems) {
        const catalog = buildDocsCatalog(novelId);
        const itemLines = docItems.map(({ index, item }) =>
            `#${index}【${item.category || "连贯性"}｜${item.location || "未指明"}】${item.description || ""}${item.suggestion ? `\n建议：${item.suggestion}` : ""}`
        ).join("\n");
        const prompt = `你是小说设定与大纲修订编辑。下面是连贯性检查指出的问题，它们指向设定、人物档案、大纲或章节大纲。请直接修改对应文档，把问题解决掉。
要求：
- 只做最小必要修改，保留其他信息；不要改正文。
- 能通过修改文档消除矛盾就直接改；确实需要用户拍板且无法自行决定的，放进 unresolved 并写明原因。
- 每条修改必须带 item_index（问题编号）和 reason。
- find 必须逐字摘自当前字段原文，并在该字段中只出现一次；省略 find 表示用 replace 替换整个字段/条目。
- 只输出一个 JSON 对象，不要解释：
{"edits":[{"item_index":0,"target":"bible","field":"世界观","find":"原文","replace":"新文","reason":"..."}],"unresolved":[{"item_index":1,"reason":"..."}]}
目标写法：
- 企划/设定：{"target":"bible","field":"字段名","find":"...","replace":"..."}
- 人物档案：{"target":"character","ref":"C1 或 name 填角色名","field":"profile 里的键，或 name/role","find":"...","replace":"..."}
- 大纲条目：{"target":"outline","ref":"O1（或 title 填唯一标题）","field":"content 或 title","find":"...","replace":"..."}
- 章节标题/章节大纲：{"target":"chapter","ref":章号数字,"field":"outline 或 title","find":"...","replace":"..."}

【文档目录（当前最新）】
${catalog}
【检查项】
${itemLines}`;
        const raw = await ai({ prompt, maxChars: 16000, task: "rewrite", novelId, outputConstraint: "只输出任务要求的一个 JSON 对象，不输出解释；只做最小必要修改，不改正文。" });
        let parsed = null;
        try {
            const t = String(raw || "").replace(/^```(?:json)?\s*|\s*```$/g, "").trim();
            const s = t.indexOf("{"), e = t.lastIndexOf("}");
            parsed = JSON.parse(s >= 0 && e > s ? t.slice(s, e + 1) : t);
        } catch { parsed = null; }
        if (!parsed || typeof parsed !== "object" || !Array.isArray(parsed.edits)) {
            const err = "AI 返回的文档修改方案不是合法 JSON，未修改任何文档";
            const patches = {};
            for (const { index } of docItems) patches[index] = { status: "open", last_error: err, handled_at: Date.now() };
            return { ok: 0, patches, failed: docItems.map(({ index }) => ({ index, error: err })) };
        }
        const unresolved = new Map();
        if (Array.isArray(parsed.unresolved)) {
            for (const u of parsed.unresolved) if (u && Number.isInteger(Number(u.item_index))) unresolved.set(Number(u.item_index), String(u.reason || "需要用户确认").slice(0, 300));
        }
        const byItem = new Map();
        for (const ed of parsed.edits) {
            const idx = Number(ed?.item_index);
            if (!Number.isInteger(idx)) continue;
            if (!byItem.has(idx)) byItem.set(idx, []);
            byItem.get(idx).push(ed);
        }
        const patches = {};
        const failed = [];
        let ok = 0;
        for (const { index } of docItems) {
            const edits = byItem.get(index) || [];
            if (!edits.length) {
                const err = unresolved.get(index) ? `AI 未能自动修改：${unresolved.get(index)}` : "AI 没有给出可应用的修改";
                patches[index] = { status: "open", last_error: err, handled_at: Date.now() };
                failed.push({ index, error: err });
                continue;
            }
            try {
                const changes = applyDocEdits(novelId, edits);
                patches[index] = { status: "resolved", doc_changes: changes, handled_at: Date.now(), last_error: null };
                ok++;
            } catch (e) {
                const err = e.message || String(e);
                patches[index] = { status: "open", last_error: err, handled_at: Date.now() };
                failed.push({ index, error: err });
                log(`[novel] 文档修订失败 ${novelId} #${index}: ${err}`);
            }
        }
        return { ok, patches, failed };
    }

    /** 按检查报告修订正文：只针对选中条目，生成新版本，旧版本保留；异步任务返回进度可轮询。 */
    function startConsistencyFix(novelId, reportId, opts = {}) {
        const row = db.prepare("SELECT * FROM novel_consistency_reports WHERE id = ? AND novel_id = ?").get(reportId, novelId);
        if (!row) throw Object.assign(new Error("检查报告不存在"), { status: 404 });
        const report = { id: row.id, chapter_id: row.chapter_id, scope: row.scope, items: nt.listConsistencyReports(db, novelId, 100).find((r) => r.id === row.id)?.items || [] };
        // 作者确认闸：常识专项审查报告只有作者逐项标 confirmed 的条目才能进入改文流程；
        // 未确认条目绝不自动修改正式正文。
        if (report.scope === "commonsense") {
            const confirmed = report.items.map((it, i) => (it.status === "confirmed" ? i : -1)).filter((i) => i >= 0);
            const wanted = Array.isArray(opts.itemIndices) && opts.itemIndices.length ? opts.itemIndices.map(Number) : confirmed;
            const unconfirmed = wanted.filter((i) => report.items[i]?.status !== "confirmed");
            if (!confirmed.length || unconfirmed.length) {
                throw Object.assign(new Error("常识审查条目须经作者逐项确认（confirmed）后才能修改正式正文，未确认条目已拒绝"), { status: 403, code: "author_confirmation_required" });
            }
            opts = { ...opts, itemIndices: wanted };
        }
        const chapters = ns.listChapters(db, novelId);
        const requested = Array.isArray(opts.itemIndices) && opts.itemIndices.length
            ? opts.itemIndices.map(Number).filter((n) => Number.isInteger(n) && n >= 0 && n < report.items.length)
            : report.items.map((it, i) => ((it.status || "open") === "open" ? i : -1)).filter((i) => i >= 0);
        if (!requested.length) throw Object.assign(new Error("没有可处理的检查项"), { status: 400 });
        const forced = opts.chapterId ? chapters.find((c) => c.id === opts.chapterId) : null;
        const groups = new Map();
        const skipped = [];
        const docItems = [];
        for (const idx of [...new Set(requested)]) {
            const it = report.items[idx];
            if (!it || it.status === "ignored" || it.status === "resolved") continue;
            if (isDocumentItem(it)) { docItems.push({ index: idx, item: it }); continue; }
            const ch = forced || resolveItemChapter(chapters, report, it);
            if (!ch) { docItems.push({ index: idx, item: it }); continue; }
            if (!ch.current_version_id) { skipped.push({ index: idx, chapter_id: ch.id, chapter_no: ch.chapter_no, reason: `第 ${ch.chapter_no} 章还没有正文` }); continue; }
            if (!groups.has(ch.id)) groups.set(ch.id, { chapter: ch, items: [] });
            groups.get(ch.id).items.push({ index: idx, item: it });
        }
        const job = nt.createConsistencyJob(db, novelId, "fix", { chapterId: null, reportId });
        const groupList = [...groups.values()];
        const hasDocWork = docItems.length > 0;
        const totalUnits = groupList.length + (hasDocWork ? 1 : 0);
        const run = async () => {
            try {
                nt.updateConsistencyJob(db, job.id, { status: "running", stage: "整理待修订章节", progress: 6, message: null });
                const skippedPatches = {};
                for (const s of skipped) skippedPatches[s.index] = { status: "manual", manual_reason: s.reason, last_error: null, handled_at: Date.now() };
                if (!totalUnits) {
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
                const docResults = [];
                const patches = {};
                let done = 0;
                for (const g of groupList) {
                    done++;
                    const ch = ns.getChapter(db, g.chapter.id, novelId);
                    const cur = ch?.current_version_id ? ns.getVersion(db, ch.current_version_id, novelId) : null;
                    nt.updateConsistencyJob(db, job.id, {
                        status: "running", stage: `AI 修订第 ${g.chapter.chapter_no} 章`,
                        progress: 10 + Math.round(((done - 1) / totalUnits) * 76),
                        message: `（${done}/${totalUnits}）《${g.chapter.title || "无题"}》 · 模型返回可能要等一会儿`,
                    });
                    try {
                        if (!ch || !cur) throw new Error("这一章没有可修订的正文");
                        const issueLines = g.items.map((x, k) => `${k + 1}. 【${x.item.category || "连贯性"}｜${x.item.location || "未指明"}】${x.item.description}${x.item.suggestion ? `\n   建议：${x.item.suggestion}` : ""}`).join("\n");
                        const prompt = `你是小说连贯性修订编辑。下面是连贯性检查指出的问题，请据此修订这一章正文。
要求：只针对这些问题做最小必要修改；其余剧情、人物、篇幅尽量保持原样；不要扩写无关情节；不要违反企划与人物设定；直接输出修订后的完整正文，不要解释，不要输出 JSON 或标记。

${contextText(novelId, ch.id, { task: "polish", taskText: issueLines }).slice(0, 12000)}
【本章标题】${ch.title || "（无）"}
【需要修订的问题】
${issueLines}
【当前正文】
${cur.content.slice(0, 40000)}`;
                        const raw = await ai({ prompt, maxChars: 60000, task: "rewrite", novelId, outputConstraint: "直接输出修订后的完整正文，不解释，不输出 JSON 或标记；只针对列出的问题做最小必要修改。" });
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
                if (hasDocWork) {
                    nt.updateConsistencyJob(db, job.id, {
                        status: "running", stage: "AI 修订设定/大纲文档",
                        progress: 10 + Math.round((groupList.length / totalUnits) * 76),
                        message: `共 ${docItems.length} 条 · 模型返回可能要等一会儿`,
                    });
                    try {
                        const res = await fixDocItems(novelId, docItems);
                        Object.assign(patches, res.patches);
                        docResults.push({ ok: res.ok, item_indices: docItems.map((x) => x.index), failed: res.failed });
                    } catch (e) {
                        const msg = e.message || String(e);
                        for (const { index } of docItems) patches[index] = { status: "open", last_error: msg, handled_at: Date.now() };
                        docResults.push({ ok: 0, item_indices: docItems.map((x) => x.index), failed: docItems.map((x) => ({ index: x.index, error: msg })) });
                        log(`[novel] 文档修订任务失败 ${novelId}: ${msg}`);
                    }
                }
                Object.assign(patches, skippedPatches);
                nt.patchConsistencyItems(db, reportId, patches);
                const okCount = results.filter((r) => r.ok).length;
                const failed = results.filter((r) => !r.ok);
                const docOk = docItems.filter((x) => patches[x.index]?.status === "resolved").length;
                const docFailed = docItems.filter((x) => patches[x.index]?.status === "open");
                const successCount = okCount + docOk;
                const totalFailed = failed.length + docFailed.length;
                const updatedItems = Object.values(patches).filter((p) => p.status === "resolved").length;
                const msgParts = [];
                if (okCount) msgParts.push(`已修订 ${okCount} 章并生成新版本`);
                if (docOk) msgParts.push(`已修订 ${docOk} 条设定/大纲`);
                if (failed.length) msgParts.push(`${failed.length} 章���订失败`);
                if (docFailed.length) msgParts.push(`${docFailed.length} 条文档修改未完成`);
                if (skipped.length) msgParts.push(`${skipped.length} 条需手动处理`);
                const doneMsg = msgParts.length ? msgParts.join("，") : null;
                const firstError = failed[0]?.error || (docFailed[0] ? patches[docFailed[0].index]?.last_error : null) || null;
                nt.updateConsistencyJob(db, job.id, {
                    status: !successCount && totalFailed ? "failed" : "done",
                    stage: totalFailed ? (successCount ? "部分修订完成" : "修订失败") : (successCount ? "修订完成" : "没有可自动修订的内容"),
                    progress: 100,
                    error: !successCount && totalFailed ? firstError : null,
                    message: doneMsg,
                    result: { chapters: results, docs: docResults, skipped, updated_items: updatedItems, manual_items: skipped.length },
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
    const compareModels = (novelId, input) => ng.compareModels(db, novelId, input, ai, compareAi);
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
        ai, emit, literaryStatus,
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
        consistencyReports, consistencyCheck, commonsenseReview, literaryRequestRecords,
        consistencyJobs, consistencyJob, startConsistencyCheck, markConsistencyItem, deleteConsistencyItem, startConsistencyFix,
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
