/**
 * Novel Studio Phase 3：小说研究中心、技法卡库、用户反馈提取与持续学习。
 *
 * 底线（任务书第 10/11/19 部分）：
 * - 研究资料只收合法来源，记录作者、URL、授权状态；单次摘录 ≤3000 字，结果存结构化技法卡，不复制整本正文；
 * - 不仿写在世作者独特文风，不绕过付费墙/DRM；
 * - 单次批注不升级为永久规则，四类知识分开存，新归纳一律 candidate；
 * - 核心 Skill 覆盖、权限变更、删除重要资料必须显式批准；所有变更留审计且可回滚。
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { skillHome } from "./novel-tools.mjs";

const now = () => Date.now();
const newId = () => crypto.randomUUID();
const j = (v) => (v == null ? null : JSON.stringify(v));
const uj = (v, fallback = null) => {
    if (v == null || v === "") return fallback;
    try { return JSON.parse(v); } catch { return fallback; }
};

const LICENSES = ["public_domain", "open_license", "user_provided", "fair_use", "unknown"];
const FEEDBACK_KINDS = ["annotation", "accepted", "rejected", "manual_edit", "rating", "ai_failure", "skill_result"];
const CATEGORIES = ["preference", "work_specific", "chapter_temp", "general"];
const STATUSES = ["candidate", "approved", "applied", "rejected"];

const fail = (status, message, code) => Object.assign(new Error(message), { status, code });

function parseJsonArray(raw) {
    try {
        const v = JSON.parse(raw.replace(/^```(?:json)?|```$/g, "").trim());
        return Array.isArray(v) ? v : [];
    } catch { return []; }
}

/* ───────────── 研究资料 ───────────── */

function researchRow(r) {
    return {
        id: r.id, novel_id: r.novel_id, name: r.name, author: r.author,
        source_url: r.source_url, license_status: r.license_status, rights_note: r.rights_note,
        legal_confirmed: !!r.legal_confirmed,
        findings: uj(r.findings, {}), created_at: r.created_at,
    };
}

/** 递归收集 findings 里的所有文本字段，避免用嵌套对象/数组绕过 3000 字摘录限制。 */
export function collectResearchText(value, out = []) {
    if (typeof value === "string") out.push(value);
    else if (Array.isArray(value)) for (const x of value) collectResearchText(x, out);
    else if (value && typeof value === "object") {
        for (const [k, v] of Object.entries(value)) {
            // 只对值计数；键名不是摘录内容
            void k;
            collectResearchText(v, out);
        }
    }
    return out;
}

export function researchTextLength(findings) {
    return collectResearchText(findings).reduce((n, s) => n + s.length, 0);
}

export function listResearch(db, novelId) {
    return db.prepare("SELECT * FROM novel_research_sources WHERE novel_id = ? ORDER BY created_at DESC").all(novelId).map(researchRow);
}

export function getResearch(db, novelId, id) {
    const r = db.prepare("SELECT * FROM novel_research_sources WHERE id = ? AND novel_id = ?").get(id, novelId);
    return r ? researchRow(r) : null;
}

export function addResearch(db, novelId, input = {}) {
    const name = String(input.name || "").trim().slice(0, 200);
    if (!name) throw fail(400, "资料名不能为空");
    const licenseStatus = LICENSES.includes(input.license_status) ? input.license_status : "unknown";
    const task = String(input.research_task || "").trim().slice(0, 1000);
    const excerpt = String(input.excerpt || "").trim().slice(0, 3000);
    if (String(input.excerpt || "").trim().length > 3000) {
        throw fail(403, "单次摘录不得超过 3000 字：研究中心只存合法摘录与结构化技法卡，不复制整本正文", "copyright_guard");
    }
    const findings = (input.findings && typeof input.findings === "object") ? input.findings : {
        研究任务: task || "提炼可迁移的写作技法",
        合法摘录: excerpt || null,
        授权提示: licenseStatus === "unknown" ? "授权状态未确认，仅可记录元数据，勿分析受版权保护内容" : null,
    };
    // 所有文本字段（含嵌套对象/数组）都计入 3000 字上限，不能只查顶层 excerpt。
    if (researchTextLength(findings) > 3000) {
        throw fail(403, "单次摘录不得超过 3000 字（含 findings 内所有文本字段）：研究中心只存合法摘录与结构化技法卡，不复制整本正文", "copyright_guard");
    }
    const legalConfirmed = input.legal_confirmed === true;
    const id = newId(), at = now();
    db.prepare(`INSERT INTO novel_research_sources
        (id, novel_id, name, author, source_url, license_status, rights_note, legal_confirmed, findings, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .run(id, novelId, name, input.author ? String(input.author).slice(0, 160) : null,
            input.source_url ? String(input.source_url).slice(0, 800) : null,
            licenseStatus, input.rights_note ? String(input.rights_note).slice(0, 1000) : null,
            legalConfirmed ? 1 : 0, j(findings), at);
    return getResearch(db, novelId, id);
}

/** 用户明确确认这份资料的合法使用（授权不明时必须先确认，之后才允许 AI 分析）。 */
export function confirmResearch(db, novelId, id, { approved = false, note = "" } = {}) {
    if (!approved) throw fail(403, "确认合法使用需要你明确批准", "approval_required");
    const row = db.prepare("SELECT * FROM novel_research_sources WHERE id = ? AND novel_id = ?").get(id, novelId);
    if (!row) return null;
    const extra = String(note || "").slice(0, 300);
    const rights = [row.rights_note || "", extra ? `用户确认合法使用：${extra}` : "用户确认合法使用"].filter(Boolean).join("；").slice(-1000);
    db.prepare("UPDATE novel_research_sources SET legal_confirmed = 1, rights_note = ? WHERE id = ? AND novel_id = ?").run(rights, id, novelId);
    return getResearch(db, novelId, id);
}

export function deleteResearch(db, novelId, id, approved = false) {
    if (!approved) throw fail(403, "删除研究资料属于重要资料操作，需要你明确批准", "approval_required");
    return db.prepare("DELETE FROM novel_research_sources WHERE id = ? AND novel_id = ?").run(id, novelId).changes > 0;
}

/** 从合法资料提炼技法卡；只输出结构化技法，不复制原文。 */
export async function analyzeResearch(db, novelId, sourceId, ai, opts = {}) {
    let s = getResearch(db, novelId, sourceId);
    if (!s) throw fail(404, "研究资料不存在");
    // 授权不明时后端硬拦截：默认禁止分析内容，用户明确确认后才能继续。
    if (s.license_status === "unknown" && !s.legal_confirmed) {
        if (opts.legalConfirmed === true) {
            s = confirmResearch(db, novelId, sourceId, { approved: true, note: opts.note || "分析前由用户确认" });
        } else {
            throw fail(403, "这份资料授权状态未确认，默认禁止 AI 分析内容；请先由用户确认合法使用后再分析", "rights_unconfirmed");
        }
    }
    const f = s.findings || {};
    const excerpt = String(f.合法摘录 || f.excerpt || "").slice(0, 3000);
    const prompt = `你是小说技法研究员。只研究合法可用资料，只提炼可迁移的写作方法，不复制或改述具体情节与原文，不把任何在世作者的独特文风作为仿写目标。
资料名：${s.name}
作者/来源：${s.author || "—"} / ${s.source_url || "本地或用户提供"}
授权状态：${s.license_status}${s.rights_note ? "（" + s.rights_note + "）" : ""}
研究任务：${f.研究任务 || "提炼可迁移的写作技法"}
资料摘录（仅限合法范围，3000 字内）：
${excerpt || "（无摘录，仅基于资料名称与授权信息给出研究方向，不编造具体内容）"}

请只输出 JSON 数组，每项：
{"title":"技法名","category":"开篇/人物/冲突/情绪/悬念/伏笔/节奏/对话/视角/世界观呈现/章节结尾/信息控制","content":"可迁移的做法，不含原文情节","applicable":"适用场景"}
没有足够依据就输出 []。`;
    const raw = await ai({ prompt, maxChars: 6000, task: "plot", novelId, outputConstraint: "按任务要求输出，不复制具体情节与原文。" });
    const cards = parseJsonArray(raw).filter((c) => c && c.title && c.content).slice(0, 12).map((c) => ({
        title: String(c.title).slice(0, 120),
        category: String(c.category || "写作技法").slice(0, 60),
        content: String(c.content).slice(0, 1200),
        applicable: String(c.applicable || "").slice(0, 400),
    }));
    const created = [];
    for (const c of cards) {
        const id = newId(), at = now();
        db.prepare(`INSERT INTO novel_techniques (id, novel_id, source_id, title, category, content, applicable, created_at)
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
            .run(id, novelId, sourceId, c.title, c.category, c.content, c.applicable, at);
        created.push({ id, novel_id: novelId, source_id: sourceId, ...c, created_at: at });
    }
    const findings = { ...f, 分析时间: now(), 技法卡数: created.length, 提炼说明: "仅存结构化技法卡，未复制正文" };
    db.prepare("UPDATE novel_research_sources SET findings = ? WHERE id = ?").run(j(findings), sourceId);
    return { source: getResearch(db, novelId, sourceId), techniques: created };
}

/* ───────────── 技法卡库 ───────────── */

function techRow(r) {
    return {
        id: r.id, novel_id: r.novel_id, source_id: r.source_id, title: r.title,
        category: r.category, content: r.content, applicable: r.applicable, created_at: r.created_at,
    };
}

export function listTechniques(db, novelId, category = null) {
    const where = category ? "novel_id = ? AND category = ?" : "novel_id = ?";
    const args = category ? [novelId, category] : [novelId];
    return db.prepare(`SELECT * FROM novel_techniques WHERE ${where} ORDER BY created_at DESC`).all(...args).map(techRow);
}

export function addTechnique(db, novelId, input = {}) {
    const title = String(input.title || "").trim().slice(0, 120);
    const content = String(input.content || "").trim().slice(0, 1200);
    if (!title || !content) throw fail(400, "技法卡的标题和内容不能为空");
    const id = newId(), at = now();
    db.prepare(`INSERT INTO novel_techniques (id, novel_id, source_id, title, category, content, applicable, created_at)
                VALUES (?, ?, NULL, ?, ?, ?, ?, ?)`)
        .run(id, novelId, title, String(input.category || "写作技法").slice(0, 60), content,
            input.applicable ? String(input.applicable).slice(0, 400) : null, at);
    return listTechniques(db, novelId).find((x) => x.id === id);
}

export function deleteTechnique(db, novelId, id, approved = false) {
    const r = db.prepare("SELECT * FROM novel_techniques WHERE id = ? AND novel_id = ?").get(id, novelId);
    if (!r) return false;
    if (!approved) throw fail(403, "技法卡属于重要资料，需要你明确批准才能删除", "approval_required");
    return db.prepare("DELETE FROM novel_techniques WHERE id = ? AND novel_id = ?").run(id, novelId).changes > 0;
}

/* ───────────── 用户反馈 ───────────── */

function feedbackRow(r) {
    return { id: r.id, novel_id: r.novel_id, chapter_id: r.chapter_id, kind: r.kind, content: r.content, created_at: r.created_at };
}

export function listFeedback(db, novelId, kind = null) {
    const where = kind ? "novel_id = ? AND kind = ?" : "novel_id = ?";
    const args = kind ? [novelId, kind] : [novelId];
    return db.prepare(`SELECT * FROM novel_feedback WHERE ${where} ORDER BY created_at DESC LIMIT 200`).all(...args).map(feedbackRow);
}

export function captureFeedback(db, novelId, input = {}) {
    const kind = FEEDBACK_KINDS.includes(input.kind) ? input.kind : "rating";
    const content = String(input.content || "").trim().slice(0, 2000);
    if (!content) return null;
    const id = newId(), at = now();
    db.prepare("INSERT INTO novel_feedback (id, novel_id, chapter_id, kind, content, created_at) VALUES (?, ?, ?, ?, ?, ?)")
        .run(id, novelId, input.chapter_id || null, kind, content, at);
    return { id, novel_id: novelId, chapter_id: input.chapter_id || null, kind, content, created_at: at };
}

/* ───────────── 持续学习 ───────────── */

function logRow(r) {
    return {
        id: r.id, novel_id: r.novel_id, category: r.category, status: r.status,
        content: r.content, audit: uj(r.audit, {}), created_at: r.created_at,
    };
}

export function listLearning(db, novelId, category = null) {
    const where = category ? "novel_id = ? AND category = ?" : "novel_id = ?";
    const args = category ? [novelId, category] : [novelId];
    return db.prepare(`SELECT * FROM novel_learning_logs WHERE ${where} ORDER BY created_at DESC LIMIT 200`).all(...args).map(logRow);
}

function insertLearning(db, novelId, category, content, audit) {
    const id = newId(), at = now();
    db.prepare(`INSERT INTO novel_learning_logs (id, novel_id, category, status, content, audit, created_at)
                VALUES (?, ?, ?, 'candidate', ?, ?, ?)`)
        .run(id, novelId, category, String(content).slice(0, 2000), j({ ...audit, created_at: at }), at);
    return listLearning(db, novelId).find((x) => x.id === id);
}

/** 确定性归纳：不依赖模型也能给出候选，且严格按样本量分级，绝不升永久规则。 */
function heuristicLearning(db, novelId, feedback) {
    const out = [];
    const byKind = {};
    for (const f of feedback) (byKind[f.kind] ||= []).push(f);
    const rejected = byKind.rejected || [];
    if (rejected.length >= 3) {
        out.push({
            category: "preference",
            content: `近 ${rejected.length} 次拒绝了 AI 修改，建议先给出方案再动笔（候选，需多次验证）`,
            evidence: rejected.map((x) => x.id),
            confidence: "low",
        });
    }
    const byChapter = {};
    for (const f of feedback) if (f.chapter_id) (byChapter[f.chapter_id] ||= []).push(f);
    for (const [cid, list] of Object.entries(byChapter)) {
        if (list.length >= 2) {
            out.push({
                category: "chapter_temp",
                content: `该章累计 ${list.length} 条意见，仅适用于本章，不上升为全书规则：${list[0].content.slice(0, 100)}`,
                evidence: list.map((x) => x.id),
                confidence: "low",
                chapter_id: cid,
            });
        }
    }
    return out;
}

/** 从批注、接受/拒绝、手动改写、评价、失败原因归纳四类知识；新条目一律 candidate。 */
export async function extractLearning(db, novelId, ai) {
    const feedback = listFeedback(db, novelId);
    const annotations = db.prepare("SELECT * FROM novel_annotations WHERE novel_id = ? ORDER BY created_at DESC LIMIT 50").all(novelId);
    const all = [
        ...feedback.map((f) => `[${f.kind}] ${f.content}`),
        ...annotations.map((a) => `[annotation:${a.status}] 「${a.quote.slice(0, 80)}」→ ${a.opinion}`),
    ].slice(0, 120);
    if (!all.length) return { logs: [], note: "还没有可提炼的反馈" };

    let items = [], mode = "ai";
    try {
        const raw = await ai({
            task: "organize", novelId, outputConstraint: "只输出 JSON 数组。",
            prompt: `你是小说创作学习引擎。从下面的用户反馈中归纳四类知识，只输出 JSON 数组：
A preference（用户长期写作偏好，至少 3 次同类反馈才允许提出，措辞必须可证伪，不许写成永久绝对规则）
B work_specific（这部小说专属的风格与约束）
C chapter_temp（某个章节的临时修改意见，不得上升全书）
D general（经过多次验证的通用写作经验）
字段：{"category":"preference|work_specific|chapter_temp|general","content":"简明结论","evidence":"依据摘要","confidence":"low|medium|high"}
宁可少写，不许把一次批注当永久规则，不许把一次失败当永远无效。

反馈：
${all.join("\n").slice(0, 12000)}`,
            maxChars: 6000,
        });
        const arr = parseJsonArray(raw);
        items = arr.filter((x) => x && x.content && CATEGORIES.includes(x.category)).slice(0, 12).map((x) => ({
            category: x.category,
            content: String(x.content).slice(0, 600),
            evidence: String(x.evidence || "").slice(0, 400),
            confidence: ["low", "medium", "high"].includes(x.confidence) ? x.confidence : "low",
        }));
    } catch (e) {
        mode = "heuristic";
        items = heuristicLearning(db, novelId, feedback);
    }
    // 安全闸：样本不足或低置信度强制标 candidate，且永不自动 applied。
    const logs = items.map((x) => insertLearning(db, novelId, x.category, x.content, {
        kind: "feedback_extract", mode, evidence: x.evidence, confidence: x.confidence,
        feedback_ids: feedback.slice(0, 30).map((f) => f.id), chapter_id: x.chapter_id || null,
        guard: "candidate_only_requires_approval",
    }));
    return { logs, mode };
}

export function setLearningStatus(db, novelId, id, status, approved = false) {
    if (!STATUSES.includes(status)) throw fail(400, "无效的学习状态");
    const r = db.prepare("SELECT * FROM novel_learning_logs WHERE id = ? AND novel_id = ?").get(id, novelId);
    if (!r) return null;
    if (status === "applied" && !approved) throw fail(403, "把经验应用到创作需要你明确批准", "approval_required");
    const audit = uj(r.audit, {});
    audit.history = [...(audit.history || []), { action: "status", from: r.status, to: status, at: now() }];
    db.prepare("UPDATE novel_learning_logs SET status = ?, audit = ? WHERE id = ?").run(status, j(audit), id);
    return listLearning(db, novelId).find((x) => x.id === id);
}

/** 回滚不删除记录，只标 rejected 并留审计快照。 */
export function rollbackLearning(db, novelId, id, reason = "") {
    const r = db.prepare("SELECT * FROM novel_learning_logs WHERE id = ? AND novel_id = ?").get(id, novelId);
    if (!r) return null;
    const audit = uj(r.audit, {});
    audit.history = [...(audit.history || []), {
        action: "rollback", from: r.status, to: "rejected", at: now(),
        reason: String(reason).slice(0, 300), snapshot: { content: r.content, category: r.category },
    }];
    db.prepare("UPDATE novel_learning_logs SET status = 'rejected', audit = ? WHERE id = ?").run(j(audit), id);
    return listLearning(db, novelId).find((x) => x.id === id);
}

/** 生成 Skill 改进草稿，附改进前测试结果，不自动覆盖任何 Skill。 */
export async function draftSkillImprovement(db, novelId, ai) {
    const feedback = listFeedback(db, novelId);
    const evidence = feedback.filter((f) => ["ai_failure", "rejected", "skill_result", "rating"].includes(f.kind));
    if (!evidence.length) return { logs: [], note: "还没有足够反馈用于生成 Skill 改进草稿" };
    const baseline = runSkillTests(db, "chapter-writer");
    let items = [];
    try {
        const raw = await ai({
            task: "suggest", novelId, outputConstraint: "只输出 JSON 数组，绝不直接修改 Skill 或正文。",
            prompt: `你是小说 Skill 维护助手。根据反馈提出 Skill 改进草稿，只输出 JSON 数组，绝不直接改文件：
{"skill_name":"已有 Skill 名","issue":"发现的问题","suggestion":"可执行的改进建议","test_case":"验证方法"}
一次只提可小步验证的改动，涉及核心 Skill 覆盖或权限变更必须注明需人工批准。

反馈：
${evidence.slice(0, 60).map((f) => `[${f.kind}] ${f.content}`).join("\n").slice(0, 10000)}`,
            maxChars: 4000,
        });
        items = parseJsonArray(raw).filter((x) => x && x.issue && x.suggestion).slice(0, 6);
    } catch { items = []; }
    const logs = items.map((x) => insertLearning(db, novelId, "general",
        `${String(x.skill_name || "skill").slice(0, 60)}：${String(x.issue).slice(0, 200)} → ${String(x.suggestion).slice(0, 400)}`,
        {
            kind: "skill_improvement_draft", skill_name: String(x.skill_name || "").slice(0, 60),
            test_case: String(x.test_case || "").slice(0, 400),
            baseline_tests: baseline.checks,
            guard: "approval_required_before_core_skill_change",
        }));
    return { logs, baseline };
}

/** 应用已批准的改进草稿：只更新小说 Skill 的 manifest 元数据，核心 Skill 仍留给人工审阅。 */
export function applySkillImprovement(db, novelId, id, approved = false) {
    if (!approved) throw fail(403, "应用 Skill 改进草稿需要你明确批准", "approval_required");
    const r = db.prepare("SELECT * FROM novel_learning_logs WHERE id = ? AND novel_id = ?").get(id, novelId);
    if (!r) return null;
    const audit = uj(r.audit, {});
    if (audit.kind !== "skill_improvement_draft") throw fail(400, "这条记录不是 Skill 改进草稿");
    const skill = db.prepare("SELECT * FROM novel_skills WHERE name = ?").get(audit.skill_name || "");
    if (!skill) {
        const l = setLearningStatus(db, novelId, id, "approved", true);
        return { log: l, applied: false, note: "这是核心 Skill，不会自动覆盖；已标记为批准，等你人工审阅后再改" };
    }
    const manifest = uj(skill.manifest, {});
    const prev = JSON.stringify(manifest);
    manifest.improvements = [...(manifest.improvements || []), { content: r.content, at: now() }].slice(-10);
    db.prepare("UPDATE novel_skills SET manifest = ? WHERE id = ?").run(j(manifest), skill.id);
    audit.rollback = { skill_id: skill.id, manifest_before: prev };
    audit.history = [...(audit.history || []), { action: "apply_improvement", at: now() }];
    db.prepare("UPDATE novel_learning_logs SET status = 'applied', audit = ? WHERE id = ?").run(j(audit), id);
    return { log: listLearning(db, novelId).find((x) => x.id === id), applied: true, note: "已记入该小说 Skill 的改进清单，可随时回滚" };
}

/** 已有 Skill 测试：确定性检查清单，可对比改进前后。 */
export function runSkillTests(db, skillName) {
    const name = String(skillName || "").trim();
    const row = db.prepare("SELECT * FROM novel_skills WHERE name = ? AND enabled = 1 LIMIT 1").get(name);
    const file = path.join(skillHome(), name, "SKILL.md");
    let raw = "";
    try { raw = fs.readFileSync(file, "utf-8"); } catch { /* 没文件也算检查项 */ }
    const checks = [
        { name: "已安装且启用", ok: !!row, detail: row ? `v${row.version || "1.0"}` : "未安装或未启用" },
        { name: "有可读的 SKILL.md", ok: !!raw, detail: raw ? `${raw.length} 字节` : "文件不存在" },
        { name: "含描述", ok: !!row?.description || /^description:/m.test(raw), detail: "用途说明" },
        { name: "含执行步骤或规则", ok: !!(row && Array.isArray(uj(row.manifest, {})?.steps) && uj(row.manifest, {}).steps.length > 0) || /执行步骤|检查规则/.test(raw), detail: "步骤/规则" },
        { name: "权限合规", ok: !row || row.permission !== "executable" || !!row.approved, detail: row?.permission || "text" },
    ];
    return { skill: name, passed: checks.every((c) => c.ok), checks };
}

export function overview(db, novelId) {
    const feedback = listFeedback(db, novelId);
    const logs = listLearning(db, novelId);
    const byKind = {}, byCategory = {}, byStatus = {};
    for (const f of feedback) byKind[f.kind] = (byKind[f.kind] || 0) + 1;
    for (const l of logs) {
        byCategory[l.category] = (byCategory[l.category] || 0) + 1;
        byStatus[l.status] = (byStatus[l.status] || 0) + 1;
    }
    return {
        feedback_total: feedback.length,
        feedback_by_kind: byKind,
        learning_by_category: byCategory,
        learning_by_status: byStatus,
        research_total: db.prepare("SELECT COUNT(*) AS n FROM novel_research_sources WHERE novel_id = ?").get(novelId).n,
        techniques_total: db.prepare("SELECT COUNT(*) AS n FROM novel_techniques WHERE novel_id = ?").get(novelId).n,
        pending_approvals: logs.filter((l) => l.status === "candidate").length,
        skill_drafts: logs.filter((l) => uj(l.audit, {})?.kind === "skill_improvement_draft").length,
    };
}
