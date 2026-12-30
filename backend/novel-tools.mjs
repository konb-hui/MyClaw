/**
 * Novel Studio Phase 2：小说 Skill 库、连贯性检查、伏笔追踪、时间线、自动摘要。
 *
 * 约束：
 * - Skill 目录固定落在 HOME/.myclaw/novel-skills，路径全部经白名单与 resolve 校验，防目录穿越；
 * - 纯文本 Skill 与可执行插件严格区分，可执行必须显式批准，绝不静默执行；
 * - 停用 Skill 时同步从磁盘移除，现有 Agent 的 inventory 扫描即不再发现它；
 * - 连贯性检查只生成报告，绝不自动改正文。
 */
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import * as ns from "./novel-store.mjs";
import { tx } from "./db.mjs";
import { styleLocalChecks, STYLE_PROMPT, STYLE_AI_FOCUS } from "./style.mjs";

const now = () => Date.now();
const newId = () => crypto.randomUUID();
const j = (v) => (v == null ? null : JSON.stringify(v));
const uj = (v, fallback = null) => {
    if (v == null || v === "") return fallback;
    try { return JSON.parse(v); } catch { return fallback; }
};

export const skillHome = () => process.env.MYCLAW_NOVEL_SKILLS_HOME
    || path.join(process.env.USERPROFILE || os.homedir(), ".myclaw", "novel-skills");

/** 11 个推荐小说 Skill（纯文本，无可执行代码）。 */
export const RECOMMENDED_SKILLS = [
    { name: "novel-planner", version: "1.0.0", description: "把创意讨论整理成 14 项结构化小说企划", scenario: "开书、改企划、确认主线", input_format: "讨论记录 / 修改意见", output_format: "结构化 JSON 企划", steps: ["提取已有设定", "空缺标待定不编造", "生成企划新版本"], rules: ["不得覆盖已确认设定", "禁止方向单列"] },
    { name: "world-builder", version: "1.0.0", description: "设计世界观规则、势力与能力体系", scenario: "搭建或修订世界观", input_format: "企划与题材", output_format: "规则清单 + 候选变更", steps: ["列核心规则", "检查规则间冲突", "输出候选"], rules: ["重要设定需用户确认"] },
    { name: "character-designer", version: "1.0.0", description: "塑造人物性格、动机、弧光与关系", scenario: "新增人物、补人物档案", input_format: "人物定位与剧情", output_format: "人物档案 JSON", steps: ["定目标与矛盾", "补外貌/性格/口头禅", "检查关系网"], rules: ["候选设定不直接写入"] },
    { name: "plot-architect", version: "1.0.0", description: "设计主线、分卷与章节大纲", scenario: "分卷、排章、调整节奏", input_format: "企划与前文摘要", output_format: "分卷/章节大纲", steps: ["拆冲突节点", "分配伏笔与回收", "标出章节目标"], rules: ["偏离已确认大纲需提示"] },
    { name: "chapter-writer", version: "1.0.0", description: "按企划、大纲与分层上下文写章节正文", scenario: "AI 章节创作", input_format: "企划/大纲/人物/前文摘要/风格", output_format: "正文 + AI_META", steps: ["读分层上下文", "按视角与风格成文", "附摘要与候选设定"], rules: ["不塞整本小说", "不违反禁止方向"] },
    { name: "dialogue-editor", version: "1.0.0", description: "优化对白，贴合人物口吻与信息控制", scenario: "对话生硬、人物串味", input_format: "选中片段与人物档案", output_format: "改写片段 + 理由", steps: ["核对人物语气", "检查信息是否越界", "给出改写"], rules: ["只改目标片段"] },
    { name: "prose-editor", version: "1.0.0", description: "整章润色语言、节奏、情绪与描写", scenario: "整章润色", input_format: "整章正文与风格要求", output_format: "润色稿 + 修改理由", steps: ["保留剧情设定", "优化句式与节奏", "输出连贯性检查"], rules: ["不得改变已确认剧情"] },
    { name: "continuity-checker", version: "1.0.0", description: "检查人物、时间线、世界观、道具与大纲矛盾", scenario: "审阅章节或全书", input_format: "企划/人物/大纲/正文/伏笔", output_format: "分级审查报告", steps: ["逐项比对设定", "分级列出疑点", "给修复建议"], rules: ["只出报告不改正文"] },
    { name: "foreshadowing-tracker", version: "1.0.0", description: "追踪伏笔埋设与回收，防止遗忘", scenario: "长篇连载", input_format: "章节 meta 与伏笔表", output_format: "伏笔状态与待回收提醒", steps: ["提取新伏笔", "匹配回收线索", "标出超期未回收"], rules: ["不自动判为已回收"] },
    { name: "novel-reviewer", version: "1.0.0", description: "从结构、节奏、人物弧光角度审读章节", scenario: "定稿前审阅", input_format: "章节正文与大纲", output_format: "审稿意见", steps: ["核对章节目标", "评估节奏与钩子", "列可操作建议"], rules: ["建议与硬错误分开"] },
    { name: "novel-researcher", version: "1.0.0", description: "从合法可用资料中提炼可迁移的写作技法", scenario: "技法研究", input_format: "公版/开放授权/自有资料", output_format: "技法卡，不复制原文", steps: ["核对授权状态", "提炼技法", "存结构化技法卡"], rules: ["不绕过付费墙/DRM", "不仿写在世作者独特文风"] },
];

function safeName(name) {
    const s = String(name || "").trim();
    return /^[a-z][a-z0-9-]{1,60}$/.test(s) ? s : null;
}

/** 只允许在小说 Skill 根目录内操作，且解析后必须仍在根目录之内。 */
function skillDir(name) {
    const n = safeName(name);
    if (!n) throw Object.assign(new Error("Skill 名称非法（只允许小写字母、数字和连字符）"), { status: 400 });
    const home = skillHome();
    const dir = path.resolve(home, n);
    const root = path.resolve(home) + path.sep;
    if (!dir.startsWith(root)) throw Object.assign(new Error("非法 Skill 路径"), { status: 400 });
    return dir;
}

function skillDoc(s) {
    return [
        "---",
        `name: ${s.name}`,
        `version: ${s.version || "1.0.0"}`,
        `description: ${String(s.description || "").replace(/[\r\n]/g, " ").slice(0, 400)}`,
        `source: ${s.source || "builtin"}`,
        "---",
        "",
        `# ${s.name}`,
        "",
        s.description || "",
        "",
        `适用场景：${s.scenario || "小说创作"}`,
        `输入：${s.input_format || "小说上下文"}`,
        `输出：${s.output_format || "文本"}`,
        "",
        "## 执行步骤",
        ...(Array.isArray(s.steps) ? s.steps.map((x, i) => `${i + 1}. ${x}`) : []),
        "",
        "## 检查规则",
        ...(Array.isArray(s.rules) ? s.rules.map((x) => `- ${x}`) : []),
    ].join("\n");
}

function writeSkillFile(name, s) {
    const dir = skillDir(name);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, "SKILL.md"), skillDoc(s), "utf-8");
}

function removeSkillFile(name) {
    const dir = skillDir(name);
    if (!fs.existsSync(dir)) return;
    for (const f of fs.readdirSync(dir)) {
        const p = path.resolve(dir, f);
        if (!p.startsWith(path.resolve(dir) + path.sep)) continue;
        fs.rmSync(p, { recursive: true, force: true });
    }
    fs.rmdirSync(dir);
}

/* ───────────── Skill ───────────── */

function skillRow(r) {
    return {
        id: r.id, novel_id: r.novel_id, name: r.name, version: r.version,
        description: r.description, source: r.source, source_path: r.source_path,
        manifest: uj(r.manifest, {}), enabled: !!r.enabled,
        permission: r.permission, approved: !!r.approved, installed_at: r.installed_at,
    };
}

export function listSkills(db) {
    return db.prepare("SELECT * FROM novel_skills ORDER BY name").all().map(skillRow);
}

export function recommendedSkills(db) {
    const installed = new Map(listSkills(db).filter((s) => !s.novel_id).map((s) => [s.name, s]));
    return RECOMMENDED_SKILLS.map((s) => ({
        ...s, source: "builtin", permission: "text", installed: installed.has(s.name),
        installed_id: installed.get(s.name)?.id || null,
        enabled: installed.get(s.name)?.enabled ?? false,
    }));
}

/** 返回当前参与小说任务（写章/修改/检查）的启用 Skill 名。 */
export function activeSkillNames(db, novelId = null) {
    const rows = db.prepare("SELECT name, novel_id FROM novel_skills WHERE enabled = 1").all();
    const seen = new Set();
    for (const r of rows) if (!r.novel_id || r.novel_id === novelId) seen.add(r.name);
    return [...seen].sort();
}

/* ───────────── 按任务挑选并读取启用 Skill 的实际内容 ───────────── */

/** 各任务默认相关的内置 Skill（只挑相关的，不把全部 Skill 塞进 Prompt）。 */
const TASK_SKILL_MAP = {
    write: ["chapter-writer"],
    local: ["dialogue-editor", "prose-editor"],
    polish: ["prose-editor", "dialogue-editor"],
    restructure: ["plot-architect", "novel-reviewer"],
    custom: ["chapter-writer", "prose-editor"],
    organize: ["novel-planner", "world-builder", "character-designer", "plot-architect"],
    consistency: ["continuity-checker", "foreshadowing-tracker"],
    research: ["novel-researcher"],
};

const CREATIVE_TASKS = new Set(["write", "local", "polish", "restructure", "custom"]);
const TASK_KEYWORDS = {
    write: /写章|章节创作|正文|写作|小说创作|章节/,
    local: /局部|改写|段落|对话|句子/,
    polish: /润色|文笔|语言|文风|修饰/,
    restructure: /重构|大纲|结构|剧情/,
    custom: /修改|改写|写作/,
    organize: /企划|大纲|设定|人物|世界观|策划/,
    consistency: /连贯|一致性|伏笔|审核|审稿/,
    research: /研究|技法|资料|学习/,
};

export const SKILL_PROMPT_LIMITS = { maxSkills: 5, perSkillChars: 1600, totalChars: 5000 };

function safeReadSkillFile(row) {
    const candidates = [];
    if (row.source_path && typeof row.source_path === "string") candidates.push(path.resolve(row.source_path));
    try { candidates.push(path.join(skillDir(row.name), "SKILL.md")); } catch { /* 非法名字直接跳过 */ }
    const root = path.resolve(skillHome()) + path.sep;
    for (const file of candidates) {
        if (!file.startsWith(root)) continue;
        try {
            const st = fs.statSync(file);
            if (st.isFile() && st.size > 0) return fs.readFileSync(file, "utf-8");
        } catch { /* 文件不存在则尝试下一个 */ }
    }
    return "";
}

function skillContentFromRow(row) {
    const raw = safeReadSkillFile(row);
    if (raw.trim()) return raw.trim();
    // 文件不在时退回结构化 manifest，仍能把规则注入 Prompt；但不会凭空编造内容。
    const m = uj(row.manifest, {}) || {};
    const lines = [row.description || ""];
    if (m.scenario) lines.push(`适用场景：${m.scenario}`);
    if (Array.isArray(m.steps) && m.steps.length) lines.push("执行步骤：", ...m.steps.map((x, i) => `${i + 1}. ${x}`));
    if (Array.isArray(m.rules) && m.rules.length) lines.push("检查规则：", ...m.rules.map((x) => `- ${x}`));
    return lines.filter(Boolean).join("\n").trim();
}

function isSkillRelevant(row, task) {
    const mapped = TASK_SKILL_MAP[task] || [];
    if (mapped.includes(row.name)) return true;
    const known = RECOMMENDED_SKILLS.some((s) => s.name === row.name);
    if (known) return false;
    const m = uj(row.manifest, {}) || {};
    const tasks = Array.isArray(m.tasks) ? m.tasks : Array.isArray(m.task_types) ? m.task_types : null;
    if (tasks) return tasks.includes(task);
    const hay = `${row.name || ""} ${row.description || ""} ${m.scenario || ""}`;
    const re = TASK_KEYWORDS[task];
    if (re && re.test(hay)) return true;
    return CREATIVE_TASKS.has(task);
}

/**
 * 按当前任务挑选启用 Skill 并读取真实内容（SKILL.md 优先，manifest 兜底）。
 * - 全局（novel_id NULL）与作品专属（novel_id = 当前作品）都支持；同名时作品专属优先。
 * - 只注入与任务相关的 Skill，并限制数量与字符预算，避免把全部 Skill 无限塞进 Prompt。
 */
export function selectedSkillsForTask(db, novelId, task = "write") {
    const rows = db.prepare(
        "SELECT * FROM novel_skills WHERE enabled = 1 AND (novel_id IS NULL OR novel_id = ?)"
    ).all(novelId || null);
    const byName = new Map();
    for (const r of rows) {
        const prev = byName.get(r.name);
        // 作品专属覆盖全局同名 Skill；全局仅在没有专属时保留。
        if (!prev || (r.novel_id && !prev.novel_id)) byName.set(r.name, r);
    }
    const mappedOrder = TASK_SKILL_MAP[task] || [];
    const candidates = [...byName.values()]
        .filter((r) => isSkillRelevant(r, task))
        .map((r) => ({
            row: r,
            rank: mappedOrder.includes(r.name) ? mappedOrder.indexOf(r.name) : mappedOrder.length + (r.novel_id ? 0 : 1),
            content: skillContentFromRow(r),
        }))
        .filter((x) => x.content.length > 0)
        .sort((a, b) => a.rank - b.rank || a.row.name.localeCompare(b.row.name));
    const out = [];
    let total = 0;
    for (const c of candidates) {
        if (out.length >= SKILL_PROMPT_LIMITS.maxSkills) break;
        const content = c.content.slice(0, SKILL_PROMPT_LIMITS.perSkillChars);
        if (total + content.length > SKILL_PROMPT_LIMITS.totalChars) continue;
        total += content.length;
        out.push({
            name: c.row.name,
            scope: c.row.novel_id ? "novel" : "global",
            version: c.row.version || "",
            description: c.row.description || "",
            content,
            source_path: c.row.source_path || null,
        });
    }
    return out;
}

/** 渲染成 Prompt 段落（带全局/作品专属标记与实际规则内容）。 */
export function skillsPromptSection(db, novelId, task = "write") {
    const skills = selectedSkillsForTask(db, novelId, task);
    if (!skills.length) return "";
    return skills.map((s) => {
        const label = s.scope === "novel" ? "作品专属" : "全局";
        return `—— Skill「${s.name}」（${label}${s.version ? " v" + s.version : ""}）——\n${s.content}`;
    }).join("\n\n");
}

export function installSkill(db, input = {}) {
    const name = safeName(input.name);
    if (!name) throw Object.assign(new Error("Skill 名称非法"), { status: 400 });
    const isRecommended = RECOMMENDED_SKILLS.find((s) => s.name === name);
    const manifest = input.manifest && typeof input.manifest === "object" ? input.manifest : (isRecommended?.steps ? { steps: isRecommended.steps, rules: isRecommended.rules, scenario: isRecommended.scenario, input_format: isRecommended.input_format, output_format: isRecommended.output_format } : {});
    // 任何可执行入口都必须显式批准；不批准就拒绝，绝不静默执行。
    const executable = input.permission === "executable" || !!(manifest.entry || manifest.script || manifest.command);
    if (executable && !input.approved) {
        throw Object.assign(new Error("可执行 Skill / 插件需要用户显式批准后才能安装"), { status: 403, code: "approval_required" });
    }
    // 只允许本工作室自己的目录作为来源，阻止指向其他 Skill 目录或覆盖非小说 Skill。
    if (input.source_path) {
        const resolved = path.resolve(String(input.source_path));
        if (!resolved.startsWith(path.resolve(skillHome()) + path.sep)) {
            throw Object.assign(new Error("非法 Skill 来源路径，禁止读取或覆盖外部目录"), { status: 403, code: "invalid_path" });
        }
    }
    const source = input.source || (isRecommended ? "builtin" : "third_party");
    const record = {
        name,
        version: String(input.version || isRecommended?.version || "1.0.0").slice(0, 40),
        description: String(input.description || isRecommended?.description || "").slice(0, 400),
        source,
        source_path: path.join(skillHome(), name, "SKILL.md"),
        manifest,
        permission: executable ? "executable" : "text",
        approved: executable ? !!input.approved : false,
        novel_id: input.novel_id || null,
    };
    const row = tx(db, () => {
        const cur = record.novel_id
            ? db.prepare("SELECT id FROM novel_skills WHERE name = ? AND novel_id = ?").get(name, record.novel_id)
            : db.prepare("SELECT id FROM novel_skills WHERE name = ? AND novel_id IS NULL").get(name);
        const id = cur?.id || newId();
        db.prepare(`INSERT INTO novel_skills
            (id, novel_id, name, version, description, source, source_path, manifest, enabled, permission, approved, installed_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?)
            ON CONFLICT(id) DO UPDATE SET version=excluded.version, description=excluded.description,
              source=excluded.source, source_path=excluded.source_path, manifest=excluded.manifest,
              enabled=1, permission=excluded.permission, approved=excluded.approved, installed_at=excluded.installed_at`)
            .run(id, record.novel_id, record.name, record.version, record.description, record.source,
                record.source_path, j(record.manifest), record.permission, record.approved ? 1 : 0, now());
        return skillRow(db.prepare("SELECT * FROM novel_skills WHERE id = ?").get(id));
    });
    if (!executable) writeSkillFile(name, { ...record, scenario: manifest.scenario, steps: manifest.steps, rules: manifest.rules, input_format: manifest.input_format, output_format: manifest.output_format });
    return row;
}

export function setSkillEnabled(db, id, enabled) {
    const r = db.prepare("SELECT * FROM novel_skills WHERE id = ?").get(id);
    if (!r) return null;
    db.prepare("UPDATE novel_skills SET enabled = ? WHERE id = ?").run(enabled ? 1 : 0, id);
    const enabledRows = db.prepare("SELECT * FROM novel_skills WHERE name = ? AND enabled = 1 ORDER BY novel_id IS NOT NULL DESC").all(r.name);
    if (enabledRows.length) {
        const active = enabledRows[0];
        if (active.permission !== "executable") writeSkillFile(active.name, { name: active.name, version: active.version, description: active.description, source: active.source, ...uj(active.manifest, {}) });
    } else if (r.permission !== "executable") {
        removeSkillFile(r.name);
    }
    return skillRow(db.prepare("SELECT * FROM novel_skills WHERE id = ?").get(id));
}

export function uninstallSkill(db, id) {
    const r = db.prepare("SELECT * FROM novel_skills WHERE id = ?").get(id);
    if (!r) return false;
    db.prepare("DELETE FROM novel_skills WHERE id = ?").run(id);
    const enabledRows = db.prepare("SELECT * FROM novel_skills WHERE name = ? AND enabled = 1 ORDER BY novel_id IS NOT NULL DESC").all(r.name);
    if (enabledRows.length) {
        const active = enabledRows[0];
        if (active.permission !== "executable") writeSkillFile(active.name, { name: active.name, version: active.version, description: active.description, source: active.source, ...uj(active.manifest, {}) });
    } else if (r.permission !== "executable") {
        try { removeSkillFile(r.name); } catch { /* 文件已不在也算卸载成功 */ }
    }
    return true;
}

export function upgradeSkill(db, id) {
    const r = db.prepare("SELECT * FROM novel_skills WHERE id = ?").get(id);
    if (!r) return null;
    const latest = RECOMMENDED_SKILLS.find((s) => s.name === r.name);
    if (!latest) return skillRow(r);
    return installSkill(db, { name: r.name, novel_id: r.novel_id || null, version: latest.version, description: latest.description, source: "builtin" });
}

/* ───────────── 伏笔 / 时间线 ───────────── */

export function listForeshadows(db, novelId, status = null) {
    const where = status ? "novel_id = ? AND status = ?" : "novel_id = ?";
    const args = status ? [novelId, status] : [novelId];
    return db.prepare(`SELECT * FROM novel_foreshadows WHERE ${where} ORDER BY created_at DESC`).all(...args).map((r) => ({
        id: r.id, novel_id: r.novel_id, chapter_id: r.chapter_id, title: r.title, detail: r.detail,
        status: r.status, target_chapter_no: r.target_chapter_no, created_at: r.created_at, updated_at: r.updated_at,
    }));
}

export function addForeshadow(db, novelId, input = {}) {
    const title = String(input.title || "").trim().slice(0, 200);
    if (!title) throw Object.assign(new Error("伏笔内容不能为空"), { status: 400 });
    const at = now(), id = newId();
    db.prepare(`INSERT INTO novel_foreshadows (id, novel_id, chapter_id, title, detail, status, target_chapter_no, created_at, updated_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .run(id, novelId, input.chapter_id || null, title, input.detail || null, input.status || "open",
            input.target_chapter_no ?? null, at, at);
    return listForeshadows(db, novelId).find((x) => x.id === id);
}

export function setForeshadowStatus(db, novelId, id, status) {
    if (!["open", "resolved", "abandoned"].includes(status)) throw Object.assign(new Error("无效伏笔状态"), { status: 400 });
    const r = db.prepare("UPDATE novel_foreshadows SET status = ?, updated_at = ? WHERE id = ? AND novel_id = ?").run(status, now(), id, novelId);
    return r.changes > 0;
}

/** 从版本 change_note（AI 写作/修改的 meta）提取伏笔与时间线候选，去重落库。 */
export function syncMeta(db, novelId, chapterId, chapterNo, changeNote) {
    if (!changeNote || typeof changeNote !== "object") return { foreshadows: 0, timeline: 0 };
    const norm = (v) => {
        if (Array.isArray(v)) return v.map((x) => String(typeof x === "object" ? (x.title || x.内容 || JSON.stringify(x)) : x).trim()).filter(Boolean);
        if (typeof v === "string" && v.trim()) return [v.trim()];
        return [];
    };
    const pick = (...keys) => {
        for (const k of keys) {
            const got = norm(changeNote[k]);
            if (got.length) return got;
        }
        return [];
    };
    const pickAll = (...keys) => keys.flatMap((k) => norm(changeNote[k]));
    let f = 0, t = 0;
    tx(db, () => {
        for (const title of pick("新增伏笔", "foreshadows", "伏笔")) {
            const exists = db.prepare("SELECT 1 FROM novel_foreshadows WHERE novel_id = ? AND title = ?").get(novelId, title);
            if (exists) continue;
            db.prepare(`INSERT INTO novel_foreshadows (id, novel_id, chapter_id, title, status, created_at, updated_at)
                        VALUES (?, ?, ?, ?, 'open', ?, ?)`).run(newId(), novelId, chapterId, title.slice(0, 200), now(), now());
            f++;
        }
        for (const title of pickAll("重要剧情事件", "events", "时间线", "timeline")) {
            const exists = db.prepare("SELECT 1 FROM novel_timeline_events WHERE novel_id = ? AND title = ?").get(novelId, title);
            if (exists) continue;
            db.prepare(`INSERT INTO novel_timeline_events (id, novel_id, chapter_id, chapter_no, title, created_at)
                        VALUES (?, ?, ?, ?, ?, ?)`).run(newId(), novelId, chapterId, chapterNo ?? null, title.slice(0, 300), now());
            t++;
        }
    });
    return { foreshadows: f, timeline: t };
}

export function listTimeline(db, novelId) {
    return db.prepare("SELECT * FROM novel_timeline_events WHERE novel_id = ? ORDER BY chapter_no, created_at").all(novelId).map((r) => ({
        id: r.id, novel_id: r.novel_id, chapter_id: r.chapter_id, chapter_no: r.chapter_no,
        event_time: r.event_time, title: r.title, detail: r.detail, created_at: r.created_at,
    }));
}

export function addTimelineEvent(db, novelId, input = {}) {
    const title = String(input.title || "").trim().slice(0, 300);
    if (!title) throw Object.assign(new Error("事件名称不能为空"), { status: 400 });
    const id = newId();
    db.prepare(`INSERT INTO novel_timeline_events (id, novel_id, chapter_id, chapter_no, event_time, title, detail, created_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
        .run(id, novelId, input.chapter_id || null, input.chapter_no ?? null, input.event_time || null, title, input.detail || null, now());
    return listTimeline(db, novelId).find((x) => x.id === id);
}

/* ───────────── 连贯性检查（只报告，不改正文） ───────────── */

const LEVELS = ["error", "high_risk", "needs_confirm", "suggestion"];

export function listConsistencyReports(db, novelId, limit = 10) {
    return db.prepare("SELECT * FROM novel_consistency_reports WHERE novel_id = ? ORDER BY created_at DESC LIMIT ?")
        .all(novelId, limit).map((r) => ({
            id: r.id, novel_id: r.novel_id, chapter_id: r.chapter_id, scope: r.scope,
            items: uj(r.items, []), summary: uj(r.summary, {}), created_at: r.created_at,
        }));
}

/** 本地确定性规则：不依赖模型，先抓能确定的结构性问题。 */
function localChecks(ctx) {
    const items = [];
    const open = ctx.foreshadows.filter((f) => f.status === "open");
    const maxCh = ctx.chapters.length ? Math.max(...ctx.chapters.map((c) => c.chapter_no)) : 0;
    for (const f of open) {
        if (f.chapter_no && maxCh - f.chapter_no >= 6) {
            items.push({
                level: "needs_confirm", category: "伏笔遗忘",
                location: `第 ${f.chapter_no} 章埋下`,
                description: `伏笔「${f.title}」已过 ${maxCh - f.chapter_no} 章仍未回收`,
                suggestion: "确认是长线伏笔，还是安排回收；检查不会自动改正文",
            });
        }
    }
    for (const ch of ctx.chapters) {
        if (ch.status === "approved" && !ch.current_version_id) {
            items.push({ level: "error", category: "版本状态", location: `第 ${ch.chapter_no} 章`, description: "章节标为已确认但没有正文版本", suggestion: "重新写作或改回待写状态" });
        }
    }
    const times = ctx.timeline.filter((t) => t.event_time);
    for (let i = 1; i < times.length; i++) {
        if (times[i].chapter_no != null && times[i - 1].chapter_no != null && times[i].chapter_no < times[i - 1].chapter_no) {
            items.push({ level: "suggestion", category: "时间线", location: `第 ${times[i].chapter_no} 章`, description: `时间标记「${times[i].event_time}」出现在较早章节「${times[i - 1].event_time}」之后却章节号更靠前`, suggestion: "核对是否为倒叙，或调整时间标记" });
        }
    }
    return items;
}

/* ───────── 连贯性任务（检查 / 修订，进度落库供 App 轮询） ───────── */

function jobDto(r) {
    return {
        id: r.id, novel_id: r.novel_id, kind: r.kind, chapter_id: r.chapter_id, report_id: r.report_id,
        status: r.status, stage: r.stage, progress: r.progress, message: r.message, error: r.error,
        result: uj(r.result, null), created_at: r.created_at, updated_at: r.updated_at,
    };
}

export function createConsistencyJob(db, novelId, kind, { chapterId = null, reportId = null } = {}) {
    const id = newId(), at = now();
    db.prepare(`INSERT INTO novel_consistency_jobs (id, novel_id, kind, chapter_id, report_id, status, stage, progress, message, created_at, updated_at)
                VALUES (?, ?, ?, ?, ?, 'queued', '准备中', 0, NULL, ?, ?)`)
        .run(id, novelId, kind, chapterId, reportId, at, at);
    return getConsistencyJob(db, novelId, id);
}

export function getConsistencyJob(db, novelId, id) {
    const r = db.prepare("SELECT * FROM novel_consistency_jobs WHERE id = ? AND novel_id = ?").get(id, novelId);
    return r ? jobDto(r) : null;
}

export function listConsistencyJobs(db, novelId, limit = 6) {
    return db.prepare("SELECT * FROM novel_consistency_jobs WHERE novel_id = ? ORDER BY created_at DESC LIMIT ?")
        .all(novelId, limit).map(jobDto);
}

export function updateConsistencyJob(db, id, patch) {
    const sets = [], args = [];
    for (const k of ["status", "stage", "progress", "message", "error", "report_id", "result"]) {
        if (patch[k] !== undefined) { sets.push(`${k} = ?`); args.push(k === "result" ? j(patch[k]) : patch[k]); }
    }
    if (!sets.length) return;
    sets.push("updated_at = ?"); args.push(now());
    db.prepare(`UPDATE novel_consistency_jobs SET ${sets.join(", ")} WHERE id = ?`).run(...args, id);
}

const pickAiItems = (raw, levelFallback = "needs_confirm") => {
    let arr;
    try { arr = JSON.parse(String(raw || "").replace(/^```(?:json)?|```$/g, "").trim()); } catch { return null; }
    if (!Array.isArray(arr)) return null;
    const out = [];
    for (const x of arr) {
        if (!x || typeof x !== "object" || !x.description) continue;
        out.push({
            level: LEVELS.includes(x.level) ? x.level : levelFallback,
            category: String(x.category || "连贯性").slice(0, 60),
            location: String(x.location || "").slice(0, 120),
            description: String(x.description).slice(0, 600),
            suggestion: String(x.suggestion || "").slice(0, 600),
        });
    }
    return out;
};

/** 生成审查报告；AI 不可用时仍返回本地规则结果，不编造语义判断。分两段 AI 审查以提供真实进度。 */
export async function runConsistencyCheck(db, novelId, ai, { chapterId = null, onProgress = () => {} } = {}) {
    const novel = ns.getNovel(db, novelId);
    if (!novel) throw Object.assign(new Error("小说不存在"), { status: 404 });
    onProgress("收集企划、人物、大纲与正文", 8, null);
    const chapters = ns.listChapters(db, novelId);
    const bible = ns.latestBible(db, novelId)?.content || {};
    const chars = ns.listCharacters(db, novelId);
    const relations = ns.listRelations(db, novelId);
    const outlines = ns.listOutlines(db, novelId);
    const foreshadows = listForeshadows(db, novelId);
    const timeline = listTimeline(db, novelId);
    const scope = chapterId ? "chapter" : "novel";
    const targets = chapterId ? chapters.filter((c) => c.id === chapterId) : chapters.slice(-8);
    const snippets = targets.map((c) => {
        const v = c.current_version_id ? ns.getVersion(db, c.current_version_id, novelId) : null;
        return `第${c.chapter_no}章《${c.title || "无题"}》大纲：${c.outline || "（无）"}\n正文摘要：${v?.summary || "（无）"}\n正文片段：${(v?.content || "").slice(0, 1500)}`;
    }).join("\n\n");

    await Promise.resolve();
    onProgress("本地规则检查", 22, "版本状态 / 伏笔超期 / 时间线顺序 / 文风体检");
    const items = localChecks({ chapters, foreshadows, timeline });
    for (const c of targets) {
        const v = c.current_version_id ? ns.getVersion(db, c.current_version_id, novelId) : null;
        if (v?.content) {
            items.push(...styleLocalChecks({ chapterNo: c.chapter_no, title: c.title, content: v.content }));
        }
    }
    const contextBlock = `【企划】${JSON.stringify(bible).slice(0, 4000)}
【人物】${chars.map((c) => `${c.name}(${c.role || ""}):${JSON.stringify(c.profile)}`).join("\n").slice(0, 3000)}
【关系】${relations.map((r) => `${r.relation}`).join("、").slice(0, 1000)}
【大纲】${outlines.map((o) => `${o.kind}:${o.title}:${o.content || ""}`).join("\n").slice(0, 3000)}
【未回收伏笔】${foreshadows.filter((f) => f.status === "open").map((f) => f.title).join("、")}
【待审章节】
${snippets.slice(0, 10000)}`;
    const phases = [
        {
            stage: "AI 审查设定与大纲（第一段）", progress: 42, label: "设定/人物/大纲",
            focus: "检查项：人物性格前后矛盾、人物关系突变、人物掌握不应知道的信息、偏离已确认大纲、世界观规则被违反。",
        },
        {
            stage: "AI 审查正文与时间线（第二段）", progress: 64, label: "正文/时间线/伏笔",
            focus: "检查项：能力体系不一致、时间线矛盾、地理位置不合理、道具丢失或重复、伏笔被遗忘、正文细节与已确认设定冲突、前后句自相矛盾（如已认出人却说没认出）。",
        },
        {
            stage: "AI 审查文风与表达（第三段）", progress: 78, label: "文风/表达",
            focus: STYLE_AI_FOCUS,
            extra: STYLE_PROMPT,
        },
    ];
    const aiErrors = [];
    for (const ph of phases) {
        onProgress(ph.stage, ph.progress, "模型正在返回结果，可能要等一会儿");
        try {
            const raw = await ai({
                task: "consistency-check", outputConstraint: "只输出 JSON 数组，不解释，不修改正文。",
                prompt: `你是小说连贯性审查员。只输出 JSON 数组，不要解释，不要修改正文。
按下面四类分级检查：error（确定错误）、high_risk（高风险疑点）、needs_confirm（需要用户确认）、suggestion（普通建议）。
${ph.focus}
每项格式：{"level":"...","category":"...","location":"...","description":"...","suggestion":"..."}
${ph.extra ? `\n${ph.extra}` : ""}
没有发现就输出 []。

${contextBlock}`,
                maxChars: 6000,
            });
            const parsed = pickAiItems(raw);
            if (parsed) items.push(...parsed);
            else aiErrors.push(`${ph.label}：AI 返回的不是合法 JSON 数组`);
        } catch (e) {
            aiErrors.push(`${ph.label}：${e.message || String(e)}`);
        }
    }
    onProgress("整理检查报告", 90, null);
    const counts = { error: 0, high_risk: 0, needs_confirm: 0, suggestion: 0 };
    for (const x of items) {
        x.status = x.status || "open";
        counts[x.level] = (counts[x.level] || 0) + 1;
    }
    const aiError = aiErrors.length ? aiErrors.join("；") : null;
    const mode = !aiError ? "ai+local" : (aiErrors.length >= phases.length ? "local_only" : "partial");
    const id = newId(), at = now();
    db.prepare(`INSERT INTO novel_consistency_reports (id, novel_id, chapter_id, scope, items, summary, created_at)
                VALUES (?, ?, ?, ?, ?, ?, ?)`)
        .run(id, novelId, chapterId, scope, j(items), j({ counts, aiError, mode }), at);
    onProgress("检查完成", 100, null);
    return {
        id, novel_id: novelId, chapter_id: chapterId, scope, items,
        summary: { counts, aiError, mode }, created_at: at,
    };
}

/** 异步启动检查任务：立刻返回任务行，后台跑并持续更新阶段/进度与报告 ID。 */
export function startConsistencyCheck(db, novelId, ai, { chapterId = null, log = () => {} } = {}) {
    const novel = ns.getNovel(db, novelId);
    if (!novel) throw Object.assign(new Error("小说不存在"), { status: 404 });
    const job = createConsistencyJob(db, novelId, "check", { chapterId });
    const run = async () => {
        try {
            updateConsistencyJob(db, job.id, { status: "running", stage: "收集企划、人物、大纲与正文", progress: 5 });
            const report = await runConsistencyCheck(db, novelId, ai, {
                chapterId,
                onProgress: (stage, progress, message) => updateConsistencyJob(db, job.id, {
                    status: "running", stage, progress: Math.min(95, progress), message: message || null,
                }),
            });
            updateConsistencyJob(db, job.id, {
                status: "done", stage: "检查完成", progress: 100, message: null, report_id: report.id, error: null,
                result: { report_id: report.id, counts: report.summary.counts, mode: report.summary.mode, ai_error: report.summary.aiError || null },
            });
        } catch (e) {
            log(`[novel] 连贯性检查任务失败 ${novelId}/${job.id}: ${e.message}`);
            updateConsistencyJob(db, job.id, { status: "failed", stage: "检查失败", error: e.message || String(e), message: null });
        }
    };
    setImmediate(() => { run().catch(() => {}); });
    return getConsistencyJob(db, novelId, job.id);
}

/** 把检查报告里的某一条标为已忽略/已处理（open | ignored | resolved | manual）。 */
export function markConsistencyItem(db, novelId, reportId, index, status) {
    if (!["open", "ignored", "resolved", "manual"].includes(status)) throw Object.assign(new Error("状态不合法"), { status: 400 });
    const row = db.prepare("SELECT * FROM novel_consistency_reports WHERE id = ? AND novel_id = ?").get(reportId, novelId);
    if (!row) throw Object.assign(new Error("检查报告不存在"), { status: 404 });
    const items = uj(row.items, []);
    if (!Number.isInteger(index) || index < 0 || index >= items.length) throw Object.assign(new Error("检查项不存在"), { status: 404 });
    const prev = items[index] || {};
    const next = { ...prev, status, status_updated_at: now() };
    if (status === "open") { delete next.manual_reason; delete next.last_error; }
    items[index] = next;
    db.prepare("UPDATE novel_consistency_reports SET items = ? WHERE id = ?").run(j(items), row.id);
    const fresh = db.prepare("SELECT * FROM novel_consistency_reports WHERE id = ?").get(row.id);
    return {
        id: fresh.id, novel_id: fresh.novel_id, chapter_id: fresh.chapter_id, scope: fresh.scope,
        items: uj(fresh.items, []), summary: uj(fresh.summary, {}), created_at: fresh.created_at,
    };
}

/** 删除检查报告中的某一条目：只删这一条并重算分级计数，不改正文与历史版本。 */
export function deleteConsistencyItem(db, novelId, reportId, index) {
    const row = db.prepare("SELECT * FROM novel_consistency_reports WHERE id = ? AND novel_id = ?").get(reportId, novelId);
    if (!row) throw Object.assign(new Error("检查报告不存在"), { status: 404 });
    const items = uj(row.items, []);
    if (!Number.isInteger(index) || index < 0 || index >= items.length) throw Object.assign(new Error("检查项不存在"), { status: 404 });
    items.splice(index, 1);
    const counts = { error: 0, high_risk: 0, needs_confirm: 0, suggestion: 0 };
    for (const x of items) counts[x?.level] = (counts[x?.level] || 0) + 1;
    const summary = { ...uj(row.summary, {}), counts };
    db.prepare("UPDATE novel_consistency_reports SET items = ?, summary = ? WHERE id = ?").run(j(items), j(summary), row.id);
    const fresh = db.prepare("SELECT * FROM novel_consistency_reports WHERE id = ?").get(row.id);
    return {
        id: fresh.id, novel_id: fresh.novel_id, chapter_id: fresh.chapter_id, scope: fresh.scope,
        items: uj(fresh.items, []), summary: uj(fresh.summary, {}), created_at: fresh.created_at,
    };
}

/** 供修订任务回写报告条目状态与结果。 */
export function patchConsistencyItems(db, reportId, patches) {
    const row = db.prepare("SELECT * FROM novel_consistency_reports WHERE id = ?").get(reportId);
    if (!row) return null;
    const items = uj(row.items, []);
    for (const [idx, patch] of Object.entries(patches || {})) {
        const i = Number(idx);
        if (items[i]) items[i] = { ...items[i], ...patch, status_updated_at: now() };
    }
    db.prepare("UPDATE novel_consistency_reports SET items = ? WHERE id = ?").run(j(items), row.id);
    return true;
}

/** 自动摘要：落回当前版本 summary，并同步伏笔/时间线候选；绝不生成新版本覆盖正文。 */
export async function summarizeChapter(db, novelId, chapterId, ai) {
    const ch = ns.getChapter(db, chapterId, novelId);
    if (!ch) throw Object.assign(new Error("章节不存在"), { status: 404 });
    const v = ch.current_version_id ? ns.getVersion(db, ch.current_version_id, novelId) : null;
    if (!v) throw Object.assign(new Error("这一章还没有正文"), { status: 404 });
    const raw = await ai({
        task: "organize", outputConstraint: "只输出任务要求的 JSON。",
        prompt: `请为下面这章小说正文生成结构化摘要，只输出 JSON：
{"摘要":"120字以内","重要剧情事件":["..."],"新增伏笔":["..."],"时间线":["..."]}
没有的项目给空数组。不要复制大段原文。

【第${ch.chapter_no}章 ${ch.title || ""}】
${v.content.slice(0, 12000)}`,
        maxChars: 4000,
    });
    let meta = {};
    try { meta = JSON.parse(raw.replace(/^```(?:json)?|```$/g, "").trim()); } catch { meta = { 摘要: raw.slice(0, 200) }; }
    const summary = String(meta.摘要 || meta.summary || "").slice(0, 500) || null;
    if (summary) db.prepare("UPDATE novel_versions SET summary = ? WHERE id = ?").run(summary, v.id);
    const synced = syncMeta(db, novelId, ch.id, ch.chapter_no, meta);
    return { summary, meta, synced, versionId: v.id };
}
