/**
 * Novel Studio Phase 4：持续成长。
 *
 * 覆盖任务书 Phase 4 五块：
 * - 写作质量评估（确定性文本指标 + AI 维度评分，只出报告，绝不改正文）
 * - Skill 自动测试（确定性用例套件，可对比改进前后，结果留痕）
 * - 多模型写作对比（复用现有 API 通道，只切换模型名，不另起后端或 ACP session；采纳需批准）
 * - Dreaming 式后台整理（汇总反馈/质量/技法/学习/Skill，产出候选建议，不自动应用）
 * - 长期成长记录（指标汇总与历史快照，可看趋势）
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { skillHome } from "./novel-tools.mjs";
import { runSkillTests as basicSkillTests } from "./novel-learning.mjs";

const now = () => Date.now();
const newId = () => crypto.randomUUID();
const j = (v) => (v == null ? null : JSON.stringify(v));
const uj = (v, fallback = null) => {
    if (v == null || v === "") return fallback;
    try { return JSON.parse(v); } catch { return fallback; }
};
const fail = (status, message, code) => Object.assign(new Error(message), { status, code });

function parseJsonArray(raw) {
    try {
        const v = JSON.parse(String(raw).replace(/^```(?:json)?|```$/g, "").trim());
        return Array.isArray(v) ? v : [];
    } catch { return []; }
}
function parseJsonObject(raw) {
    try {
        const v = JSON.parse(String(raw).replace(/^```(?:json)?|```$/g, "").trim());
        return v && typeof v === "object" && !Array.isArray(v) ? v : null;
    } catch { return null; }
}
const clampScore = (n) => Math.max(1, Math.min(5, Math.round(Number(n) || 3)));

/* ───────────── 确定性文本指标 ───────────── */

export function textMetrics(text) {
    const s = String(text || "").trim();
    const chars = s.replace(/\s/g, "").length;
    const paras = s.split(/\n+/).map((x) => x.trim()).filter(Boolean);
    const sentences = s.split(/[。！？!?；;]+/).map((x) => x.trim()).filter(Boolean);
    const dialogues = s.match(/[“"「][^”"」]{1,200}[”"」]/g) || [];
    const avgSentence = sentences.length ? Math.round(chars / sentences.length) : 0;
    const maxPara = paras.length ? Math.max(...paras.map((p) => p.length)) : 0;
    const minPara = paras.length ? Math.min(...paras.map((p) => p.length)) : 0;
    // 重复句检测：长度 >= 12 的整句重复
    const seen = new Set(), repeated = [];
    for (const x of sentences) {
        if (x.length >= 12) {
            if (seen.has(x)) repeated.push(x.slice(0, 60));
            seen.add(x);
        }
    }
    // 高频实词（粗略按 2~4 字中文片段统计，仅作提示）
    const freq = new Map();
    for (const m of s.match(/[\u4e00-\u9fff]{2,4}/g) || []) {
        if (m.length === 2) freq.set(m, (freq.get(m) || 0) + 1);
    }
    const topWords = [...freq.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5).map(([w, n]) => ({ word: w, count: n }));
    return {
        chars,
        paragraphs: paras.length,
        sentences: sentences.length,
        dialogue_chars: dialogues.reduce((a, b) => a + b.length, 0),
        dialogue_ratio: chars ? Number((dialogues.reduce((a, b) => a + b.length, 0) / chars).toFixed(3)) : 0,
        avg_sentence_len: avgSentence,
        max_paragraph_len: maxPara,
        min_paragraph_len: minPara,
        paragraph_variance: paras.length > 1 ? maxPara - minPara : 0,
        repeated_sentences: repeated.slice(0, 5),
        top_words: topWords.filter((x) => x.count >= 4),
    };
}

function localQualityScore(m) {
    const issues = [];
    let score = 3.5;
    if (m.chars < 300) { score -= 0.8; issues.push("篇幅偏短，情节展开可能不足"); }
    if (m.chars > 6000) { score -= 0.3; issues.push("单章篇幅偏长，可考虑分场景"); }
    if (m.paragraphs < 3) { score -= 0.5; issues.push("段落数偏少，阅读节奏容易发闷"); }
    if (m.paragraph_variance > 600) { score -= 0.3; issues.push("段落长短落差很大，节奏可能不均"); }
    if (m.dialogue_ratio > 0.75) { score -= 0.4; issues.push("对话占比过高，场景与心理描写偏少"); }
    if (m.dialogue_ratio < 0.05 && m.chars > 800) { score -= 0.3; issues.push("几乎没有对话，可检查人物互动是否足够"); }
    if (m.repeated_sentences.length) { score -= 0.6; issues.push("检测到重复句，建议删改"); }
    if (m.avg_sentence_len > 70) { score -= 0.3; issues.push("平均句长偏长，可拆分长句"); }
    const overall = clampScore(score);
    return {
        overall,
        dimensions: {
            情节推进: clampScore(score + (m.chars >= 300 ? 0.5 : 0)),
            人物塑造: clampScore(score + (m.dialogue_ratio > 0.05 && m.dialogue_ratio < 0.7 ? 0.5 : 0)),
            节奏控制: clampScore(score + (m.paragraphs >= 3 && m.paragraph_variance <= 600 ? 0.5 : 0)),
            语言表达: clampScore(score - (m.repeated_sentences.length ? 1 : 0)),
            阅读体验: clampScore(score),
        },
        issues,
        suggestions: issues.length ? issues.map((x) => `针对「${x}」做一次局部修订`) : ["当前指标平稳，可继续关注伏笔与人物一致性"],
    };
}

/* ───────────── 写作质量评估 ───────────── */

function reportRow(r) {
    return {
        id: r.id, novel_id: r.novel_id, chapter_id: r.chapter_id, version_id: r.version_id,
        overall: r.overall, dimensions: uj(r.dimensions, {}), metrics: uj(r.metrics, {}),
        issues: uj(r.issues, []), suggestions: uj(r.suggestions, []), mode: r.mode, created_at: r.created_at,
    };
}

export function qualityReports(db, novelId, chapterId = null) {
    const where = chapterId ? "novel_id = ? AND chapter_id = ?" : "novel_id = ?";
    const args = chapterId ? [novelId, chapterId] : [novelId];
    return db.prepare(`SELECT * FROM novel_quality_reports WHERE ${where} ORDER BY created_at DESC LIMIT 100`).all(...args).map(reportRow);
}

/** 评估章节当前最新正文；只写评估报告，不触碰章节内容或版本。 */
export async function evaluateChapterQuality(db, novelId, chapterId, ai) {
    const ch = db.prepare("SELECT * FROM novel_chapters WHERE id = ? AND novel_id = ?").get(chapterId, novelId);
    if (!ch) throw fail(404, "章节不存在");
    const ver = db.prepare("SELECT * FROM novel_versions WHERE chapter_id = ? ORDER BY version_no DESC LIMIT 1").get(chapterId);
    const content = ver?.content || "";
    if (!content.trim()) throw fail(400, "这一章还没有正文，无法评估");
    const metrics = textMetrics(content);
    const base = localQualityScore(metrics);
    let assessment = base, mode = "local";
    try {
        const raw = await ai({
            task: "logic-review", novelId, outputConstraint: "只输出任务要求的一个 JSON 对象；只评估，不改写正文。",
            prompt: `你是小说写作质量评估员。只评估、不改写正文。请结合下列客观指标，输出一个 JSON 对象，不要输出其他内容：
{"overall":1到5的整数,"dimensions":{"情节推进":1到5,"人物塑造":1到5,"节奏控制":1到5,"语言表达":1到5,"阅读体验":1到5},"issues":["具体问题，最多5条"],"suggestions":["可执行建议，最多5条"]}
要求：具体问题须指出文中依据，不许泛泛而谈；不要复制大段原文，每条引用不超过 30 字。

章节标题：${ch.title || "未命名"}
客观指标：${JSON.stringify(metrics)}

正文（不超过 8000 字）：
${content.slice(0, 8000)}`,
            maxChars: 3000,
        });
        const obj = parseJsonObject(raw);
        if (obj && obj.dimensions) {
            assessment = {
                overall: clampScore(obj.overall || base.overall),
                dimensions: Object.fromEntries(["情节推进", "人物塑造", "节奏控制", "语言表达", "阅读体验"]
                    .map((k) => [k, clampScore(obj.dimensions[k] ?? base.dimensions[k])])),
                issues: (Array.isArray(obj.issues) ? obj.issues : []).map((x) => String(x).slice(0, 300)).slice(0, 8),
                suggestions: (Array.isArray(obj.suggestions) ? obj.suggestions : []).map((x) => String(x).slice(0, 300)).slice(0, 8),
            };
            mode = "ai+local";
        }
    } catch { /* 模型不可用时退回确定性评估 */ }
    const id = newId(), at = now();
    db.prepare(`INSERT INTO novel_quality_reports
        (id, novel_id, chapter_id, version_id, overall, dimensions, metrics, issues, suggestions, mode, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .run(id, novelId, chapterId, ver?.id || null, assessment.overall, j(assessment.dimensions), j(metrics),
            j(assessment.issues), j(assessment.suggestions), mode, at);
    return qualityReports(db, novelId, chapterId).find((r) => r.id === id);
}

/* ───────────── Skill 自动测试 ───────────── */

const runRow = (r) => ({
    id: r.id, skill_name: r.skill_name, passed: !!r.passed, score: r.score,
    checks: uj(r.checks, []), created_at: r.created_at,
});

export function skillTestHistory(db, skillName = null) {
    const where = skillName ? "skill_name = ?" : "1 = 1";
    const args = skillName ? [skillName] : [];
    return db.prepare(`SELECT * FROM novel_skill_test_runs WHERE ${where} ORDER BY created_at DESC LIMIT 100`).all(...args).map(runRow);
}

/** 在已有检查清单之上补自动用例：内容结构、技能目录、改进记录、可执行权限复检。 */
export function runSkillTestSuite(db, skillName) {
    const name = String(skillName || "").trim();
    if (!name) throw fail(400, "Skill 名不能为空");
    const base = basicSkillTests(db, name);
    const row = db.prepare("SELECT * FROM novel_skills WHERE name = ? AND enabled = 1 LIMIT 1").get(name);
    const manifest = uj(row?.manifest, {}) || {};
    const dir = path.join(skillHome(), name);
    let files = [], raw = "";
    try { files = fs.readdirSync(dir); } catch { /* 目录不存在 */ }
    try { raw = fs.readFileSync(path.join(dir, "SKILL.md"), "utf-8"); } catch { /* 没文件 */ }
    const checks = [
        ...base.checks,
        { name: "技能目录可访问", ok: files.length > 0, detail: files.length ? `${files.length} 个文件` : "目录缺失" },
        { name: "改进记录可回滚", ok: !manifest.improvements || Array.isArray(manifest.improvements), detail: `${(manifest.improvements || []).length} 条改进` },
        { name: "无未批准可执行脚本", ok: !row || row.permission !== "executable" || !!row.approved, detail: row?.permission || "text" },
        { name: "有验收依据", ok: /检查规则|执行步骤|测试|验收/.test(raw) || (Array.isArray(manifest.test_cases) && manifest.test_cases.length > 0), detail: "SKILL.md 规则或登记用例" },
    ];
    const passed = checks.filter((c) => c.ok).length;
    const score = Math.round((passed / checks.length) * 100);
    const id = newId(), at = now();
    db.prepare("INSERT INTO novel_skill_test_runs (id, skill_name, passed, score, checks, created_at) VALUES (?, ?, ?, ?, ?, ?)")
        .run(id, name, checks.every((c) => c.ok) ? 1 : 0, score, j(checks), at);
    return skillTestHistory(db, name).find((r) => r.id === id);
}

/** 对全部已安装并启用的小说 Skill 跑一遍自动测试。 */
export function runAllSkillTests(db) {
    const rows = db.prepare("SELECT name FROM novel_skills WHERE enabled = 1 ORDER BY name").all();
    const results = rows.map((r) => runSkillTestSuite(db, r.name));
    return {
        total: results.length,
        passed: results.filter((r) => r.passed).length,
        avg_score: results.length ? Math.round(results.reduce((a, r) => a + r.score, 0) / results.length) : 0,
        results,
    };
}

/* ───────────── 多模型写作对比 ───────────── */

const comparisonRow = (db, r) => ({
    id: r.id, novel_id: r.novel_id, chapter_id: r.chapter_id, prompt: r.prompt,
    note: r.note, created_at: r.created_at,
    items: db.prepare("SELECT * FROM novel_model_comparison_items WHERE comparison_id = ? ORDER BY created_at").all(r.id).map((i) => ({
        id: i.id, comparison_id: i.comparison_id, model: i.model, ok: !!i.ok,
        content: i.content, metrics: uj(i.metrics, {}), error: i.error, created_at: i.created_at,
    })),
});

export function comparisons(db, novelId) {
    return db.prepare("SELECT * FROM novel_model_comparisons WHERE novel_id = ? ORDER BY created_at DESC LIMIT 50")
        .all(novelId).map((r) => comparisonRow(db, r));
}

export function getComparison(db, novelId, id) {
    const r = db.prepare("SELECT * FROM novel_model_comparisons WHERE id = ? AND novel_id = ?").get(id, novelId);
    return r ? comparisonRow(db, r) : null;
}

/**
 * 对同一段创作要求跑多个模型并留档。只调用现有 API 通道，切换 model 参数，
 * 不另起 AI 后端、不新建 ACP session；任何模型失败都不影响其他模型与已有正文。
 */
export async function compareModels(db, novelId, input, ai, compareAi = null) {
    const models = [...new Set((Array.isArray(input.models) ? input.models : [])
        .map((x) => String(x || "").trim()).filter(Boolean))].slice(0, 4);
    if (!models.length) throw fail(400, "至少填一个候选模型名");
    const chapterId = input.chapter_id || null;
    const ch = chapterId ? db.prepare("SELECT title, outline FROM novel_chapters WHERE id = ? AND novel_id = ?").get(chapterId, novelId) : null;
    const prompt = String(input.prompt || "").trim().slice(0, 2000)
        || (ch ? `按下面大纲写《${ch.title || "未命名"}》的一段试写正文（300~600 字）：\n${ch.outline || "无大纲"}` : "写一段 300 字的小说试写片段");
    const cid = newId(), at = now();
    db.prepare("INSERT INTO novel_model_comparisons (id, novel_id, chapter_id, prompt, note, created_at) VALUES (?, ?, ?, ?, ?, ?)")
        .run(cid, novelId, chapterId, prompt, input.note ? String(input.note).slice(0, 500) : null, at);
    const runner = typeof compareAi === "function" ? compareAi : ai;
    for (const model of models) {
        let content = null, error = null;
        try {
            const out = await runner({ model, prompt, maxChars: 6000, task: "write-chapter", novelId });
            content = String(out || "").trim();
            if (!content) error = "模型没有返回内容";
        } catch (e) { error = String(e?.message || e).slice(0, 400); }
        db.prepare(`INSERT INTO novel_model_comparison_items (id, comparison_id, model, ok, content, metrics, error, created_at)
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
            .run(newId(), cid, model.slice(0, 120), content && !error ? 1 : 0, content,
                j(content ? textMetrics(content) : {}), error, now());
    }
    return getComparison(db, novelId, cid);
}

/** 用户明确批准后，才把对比中的某一份试写存为该章的新版本；不覆盖原稿。 */
export function selectComparisonItem(db, novelId, comparisonId, itemId, approved = false) {
    if (!approved) throw fail(403, "采用对比结果写入正文需要你明确批准", "approval_required");
    const cmp = getComparison(db, novelId, comparisonId);
    if (!cmp) return null;
    const item = cmp.items.find((x) => x.id === itemId);
    if (!item || !item.ok || !item.content) throw fail(400, "这份对比结果不可用");
    if (!cmp.chapter_id) throw fail(400, "这次对比没有关联章节，不能写入版本");
    const ch = db.prepare("SELECT * FROM novel_chapters WHERE id = ? AND novel_id = ?").get(cmp.chapter_id, novelId);
    if (!ch) throw fail(404, "章节不存在");
    const last = db.prepare("SELECT MAX(version_no) AS n FROM novel_versions WHERE chapter_id = ?").get(ch.id);
    const vid = newId(), at = now();
    db.prepare(`INSERT INTO novel_versions
        (id, novel_id, chapter_id, version_no, content, word_count, source, reason, change_note, created_at)
        VALUES (?, ?, ?, ?, ?, ?, 'ai_compare', ?, ?, ?)`)
        .run(vid, novelId, ch.id, (last?.n || 0) + 1, item.content, item.content.length,
            `采用对比结果（模型 ${item.model}）`, j({ comparison_id: comparisonId, item_id: itemId, model: item.model }), at);
    db.prepare("UPDATE novel_chapters SET status = 'review', updated_at = ? WHERE id = ?").run(at, ch.id);
    return { version_id: vid, chapter_id: ch.id, model: item.model };
}

/* ───────────── Dreaming 式后台整理 ───────────── */

const dreamRow = (r) => ({
    id: r.id, novel_id: r.novel_id, mode: r.mode, summary: r.summary,
    suggestions: uj(r.suggestions, []), stats: uj(r.stats, {}), created_at: r.created_at,
});

export function dreamingLogs(db, novelId) {
    return db.prepare("SELECT * FROM novel_dreaming_logs WHERE novel_id = ? ORDER BY created_at DESC LIMIT 50")
        .all(novelId).map(dreamRow);
}

/** 后台整理：只读汇总，产出候选建议；不自动改正文、不自动应用经验、不覆盖 Skill。 */
export async function runDreaming(db, novelId, ai) {
    const stats = growthOverview(db, novelId);
    const recentFeedback = db.prepare("SELECT kind, content FROM novel_feedback WHERE novel_id = ? ORDER BY created_at DESC LIMIT 20").all(novelId);
    const recentIssues = db.prepare("SELECT issues, overall FROM novel_quality_reports WHERE novel_id = ? ORDER BY created_at DESC LIMIT 5").all(novelId);
    const candidates = db.prepare("SELECT category, content FROM novel_learning_logs WHERE novel_id = ? AND status = 'candidate' ORDER BY created_at DESC LIMIT 10").all(novelId);
    const skills = db.prepare("SELECT name FROM novel_skills WHERE enabled = 1 ORDER BY name LIMIT 12").all();
    const material = { stats, recent_feedback: recentFeedback, quality_issues: recentIssues, pending_learning: candidates, enabled_skills: skills };
    let suggestions = [], summary = "", mode = "local";
    try {
        const raw = await ai({
            task: "plot", novelId, outputConstraint: "只输出 JSON 对象，只读归纳，不改任何正文或设定。",
            prompt: `你是小说工作室的后台整理助手（Dreaming）。只做只读归纳，输出 JSON 对象，不要改任何正文或设定：
{"summary":"一段话概括这段时间的创作状态","suggestions":[{"kind":"quality|learning|consistency|skill","content":"候选建议，须可由用户批准后才执行","reason":"依据"}]}
要求：最多 5 条建议；每条必须写明依据；不许把一次意见升成永久规则，不许建议自动覆盖正文或核心 Skill。

整理材料：
${JSON.stringify(material).slice(0, 10000)}`,
            maxChars: 3000,
        });
        const obj = parseJsonObject(raw);
        if (obj && Array.isArray(obj.suggestions)) {
            summary = String(obj.summary || "").slice(0, 600);
            suggestions = obj.suggestions.filter((x) => x && x.content).slice(0, 5).map((x) => ({
                kind: ["quality", "learning", "consistency", "skill"].includes(x.kind) ? x.kind : "quality",
                content: String(x.content).slice(0, 400),
                reason: String(x.reason || "").slice(0, 300),
                status: "candidate",
            }));
            mode = "ai";
        }
    } catch { /* 模型不可用，给确定性整理 */ }
    if (!suggestions.length) {
        const pending = candidates.length;
        const lowQuality = recentIssues.filter((x) => (x.overall || 0) <= 2).length;
        summary = summary || `累计 ${stats.chapters} 章、${stats.total_chars} 字，${pending} 条经验待确认。`;
        suggestions = [
            pending ? { kind: "learning", content: `有 ${pending} 条学习候选待你审阅，确认前不会参与创作`, reason: "学习日志中存在 candidate 条目", status: "candidate" } : null,
            lowQuality ? { kind: "quality", content: `最近 ${lowQuality} 次质量评估偏低，可优先做一次针对性修订`, reason: "质量报告 overall ≤ 2", status: "candidate" } : null,
            stats.pending_foreshadows ? { kind: "consistency", content: `还有 ${stats.pending_foreshadows} 条伏笔未回收，可检查章节排布`, reason: "伏笔追踪表统计", status: "candidate" } : null,
            { kind: "skill", content: "可跑一次 Skill 自动测试套件，确认已装 Skill 状态正常", reason: "后台例行整理", status: "candidate" },
        ].filter(Boolean);
    }
    const id = newId(), at = now();
    db.prepare("INSERT INTO novel_dreaming_logs (id, novel_id, mode, summary, suggestions, stats, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)")
        .run(id, novelId, mode, summary, j(suggestions), j({ chapters: stats.chapters, total_chars: stats.total_chars, feedback_total: stats.feedback_total }), at);
    return dreamingLogs(db, novelId).find((x) => x.id === id);
}

/* ───────────── 长期成长记录 ───────────── */

export function growthOverview(db, novelId) {
    const one = (sql, ...args) => db.prepare(sql).get(...args)?.n || 0;
    const versions = db.prepare("SELECT COUNT(*) AS n FROM novel_versions WHERE novel_id = ?").get(novelId).n;
    const chars = db.prepare("SELECT COALESCE(SUM(LENGTH(content)), 0) AS n FROM novel_versions v WHERE v.novel_id = ? AND v.version_no = (SELECT MAX(version_no) FROM novel_versions v2 WHERE v2.chapter_id = v.chapter_id)").get(novelId).n;
    const quality = db.prepare("SELECT overall, created_at FROM novel_quality_reports WHERE novel_id = ? ORDER BY created_at").all(novelId);
    const skillRuns = db.prepare("SELECT score, passed, created_at FROM novel_skill_test_runs ORDER BY created_at DESC LIMIT 50").all();
    const learning = db.prepare("SELECT status, COUNT(*) AS n FROM novel_learning_logs WHERE novel_id = ? GROUP BY status").all(novelId);
    const byStatus = Object.fromEntries(learning.map((r) => [r.status, r.n]));
    return {
        chapters: one("SELECT COUNT(*) AS n FROM novel_chapters WHERE novel_id = ? AND archived_at IS NULL", novelId),
        total_chars: chars,
        versions,
        annotations: one("SELECT COUNT(*) AS n FROM novel_annotations WHERE novel_id = ?", novelId),
        feedback_total: one("SELECT COUNT(*) AS n FROM novel_feedback WHERE novel_id = ?", novelId),
        techniques: one("SELECT COUNT(*) AS n FROM novel_techniques WHERE novel_id = ?", novelId),
        research_sources: one("SELECT COUNT(*) AS n FROM novel_research_sources WHERE novel_id = ?", novelId),
        pending_foreshadows: one("SELECT COUNT(*) AS n FROM novel_foreshadows WHERE novel_id = ? AND status = 'open'", novelId),
        learning_by_status: byStatus,
        quality_count: quality.length,
        quality_avg: quality.length ? Number((quality.reduce((a, r) => a + r.overall, 0) / quality.length).toFixed(2)) : null,
        quality_trend: quality.slice(-12).map((r) => ({ overall: r.overall, created_at: r.created_at })),
        skill_test_count: skillRuns.length,
        skill_test_avg: skillRuns.length ? Math.round(skillRuns.reduce((a, r) => a + r.score, 0) / skillRuns.length) : null,
        dreaming_count: one("SELECT COUNT(*) AS n FROM novel_dreaming_logs WHERE novel_id = ?", novelId),
        comparison_count: one("SELECT COUNT(*) AS n FROM novel_model_comparisons WHERE novel_id = ?", novelId),
    };
}

export function growthSnapshots(db, novelId) {
    return db.prepare("SELECT * FROM novel_growth_snapshots WHERE novel_id = ? ORDER BY created_at DESC LIMIT 60")
        .all(novelId).map((r) => ({ id: r.id, novel_id: r.novel_id, stats: uj(r.stats, {}), created_at: r.created_at }));
}

export function saveGrowthSnapshot(db, novelId) {
    const stats = growthOverview(db, novelId);
    const last = growthSnapshots(db, novelId)[0];
    if (last && last.created_at > now() - 60_000) return last; // 避免一分钟重复打点
    const id = newId(), at = now();
    db.prepare("INSERT INTO novel_growth_snapshots (id, novel_id, stats, created_at) VALUES (?, ?, ?, ?)")
        .run(id, novelId, j(stats), at);
    return { id, novel_id: novelId, stats, created_at: at };
}
