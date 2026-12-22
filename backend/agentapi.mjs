/**
 * 「她」的配置面：设定（AGENTS.md）读写 + 已装技能/MCP 工具清单。
 *
 * 安全取舍：
 * - 只碰 MYCLAW_AGENT_HOME 下的白名单文件，不接受任意路径。
 * - 保存前先备份（AGENTS.md.bak-时间戳），写临时文件再原子替换。
 * - 运行中的回合不接保存请求，避免改到一半的提示词。
 *
 * 目录解析顺序（不写死本机路径）：
 *   MYCLAW_AGENT_HOME → $FAIRY_HOME/chat-bot → 模块上三级/chat-bot → 当前工作目录
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const MAX_BYTES = 200_000;
const RUNTIME_LIMIT = 32_768; // 运行时只喂前 32KB，界面上要提示

const RELATED = ["memory.md", "小本本.md", "工具手册.md"];

function pickHome() {
    const candidates = [
        process.env.FAIRY_HOME && path.join(process.env.FAIRY_HOME, "chat-bot"),
        path.resolve(HERE, "..", "..", "..", "chat-bot"),
    ].filter(Boolean);
    for (const p of candidates) {
        try {
            if (fs.statSync(p).isDirectory()) return p;
        } catch { /* 不存在就下一个 */ }
    }
    return process.cwd();
}

const statOf = (file) => {
    try {
        const st = fs.statSync(file);
        return { bytes: st.size, updated_at: Math.round(st.mtimeMs) };
    } catch {
        return null;
    }
};

/** 极简 front matter：支持 name / description（含 > 折叠块）。 */
function parseFront(raw) {
    const out = {};
    const m = /^---\r?\n([\s\S]*?)\r?\n---/.exec(raw);
    if (!m) return out;
    const lines = m[1].split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
        const hit = /^([A-Za-z0-9_-]+):\s*(.*)$/.exec(lines[i]);
        if (!hit) continue;
        const key = hit[1].toLowerCase();
        let value = hit[2].trim();
        if (value === ">" || value === "|" || value === "") {
            const buf = [];
            while (i + 1 < lines.length && /^\s+/.test(lines[i + 1])) {
                buf.push(lines[++i].trim());
            }
            value = buf.join(" ").trim();
        } else if (value.length >= 2 &&
            ((value.startsWith("\"") && value.endsWith("\"")) || (value.startsWith("'") && value.endsWith("'")))) {
            value = value.slice(1, -1).trim();
        }
        if (value) out[key] = value;
    }
    return out;
}

function readSkills(home) {
    const roots = [
        { dir: path.join(home, ".codebuddy", "skills"), source: "CodeBuddy" },
        { dir: path.join(home, ".qoder", "skills"), source: "Qoder" },
        { dir: path.join(home, ".mcode-home", "skills"), source: "mcode" },
        { dir: path.join(home, ".myclaw", "novel-skills"), source: "NovelStudio" },
    ];
    const seen = new Set();
    const out = [];
    for (const root of roots) {
        let entries;
        try {
            entries = fs.readdirSync(root.dir, { withFileTypes: true });
        } catch {
            continue;
        }
        for (const ent of entries) {
            if (!ent.isDirectory() || seen.has(ent.name)) continue;
            const file = path.join(root.dir, ent.name, "SKILL.md");
            let raw;
            try {
                raw = fs.readFileSync(file, "utf-8");
            } catch {
                continue;
            }
            const meta = parseFront(raw);
            const st = statOf(file);
            seen.add(ent.name);
            out.push({
                name: meta.name || ent.name,
                description: String(meta.description || "").slice(0, 400),
                source: root.source,
                updated_at: st ? st.updated_at : 0,
            });
        }
    }
    return out.sort((a, b) => a.name.localeCompare(b.name));
}

function readMcp(home) {
    const files = [path.join(home, ".mcp.json"), path.join(home, ".qoder", "mcp.json")];
    const map = new Map();
    for (const file of files) {
        let cfg;
        try {
            cfg = JSON.parse(fs.readFileSync(file, "utf-8"));
        } catch {
            continue;
        }
        const servers = cfg.mcpServers || {};
        for (const [name, v] of Object.entries(servers)) {
            if (!v || map.has(name)) continue;
            const transport = String(v.type || (v.url ? "http" : "stdio"));
            let target = "";
            if (v.url) {
                try {
                    target = new URL(String(v.url)).host;
                } catch {
                    target = "远程";
                }
            } else if (v.command) {
                target = path.basename(String(v.command)).replace(/\.(exe|cmd|bat)$/i, "");
            }
            map.set(name, { name, transport, target });
        }
    }
    return [...map.values()].sort((a, b) => a.name.localeCompare(b.name));
}

function backups(persona) {
    try {
        return fs.readdirSync(path.dirname(persona))
            .filter((n) => n.startsWith(path.basename(persona) + ".bak-"))
            .sort()
            .reverse()
            .slice(0, 8);
    } catch {
        return [];
    }
}

export function createAgentApi({ log = () => {}, home = "" } = {}) {
    const HOME = home || process.env.MYCLAW_AGENT_HOME || pickHome();
    const PERSONA = process.env.MYCLAW_PERSONA_FILE || path.join(HOME, "AGENTS.md");

    function persona() {
        let content = "";
        try {
            content = fs.readFileSync(PERSONA, "utf-8");
        } catch (e) {
            if (e.code !== "ENOENT") throw e;
        }
        const st = statOf(PERSONA);
        return {
            path: PERSONA,
            exists: !!st,
            content,
            bytes: Buffer.byteLength(content, "utf-8"),
            limit: RUNTIME_LIMIT,
            max_edit: MAX_BYTES,
            updated_at: st ? st.updated_at : 0,
            backups: backups(PERSONA),
            related: RELATED.map((n) => {
                const s = statOf(path.join(HOME, n));
                return { name: n, ...(s || { bytes: 0, updated_at: 0 }) };
            }),
        };
    }

    function savePersona(content) {
        if (typeof content !== "string") throw new Error("内容必须是文本");
        const buf = Buffer.from(content, "utf-8");
        if (buf.length > MAX_BYTES) throw new Error(`内容太长（${buf.length} 字节），上限 ${MAX_BYTES}`);
        const dir = path.dirname(PERSONA);
        fs.mkdirSync(dir, { recursive: true });
        if (fs.existsSync(PERSONA)) {
            const stamp = new Date().toISOString().replace(/[-:T]/g, "").slice(0, 14);
            let backup = `${PERSONA}.bak-${stamp}`;
            let n = 1;
            // 同一秒内连存两次时不互相覆盖
            while (fs.existsSync(backup)) backup = `${PERSONA}.bak-${stamp}-${n++}`;
            fs.copyFileSync(PERSONA, backup);
        }
        const tmp = `${PERSONA}.tmp-${process.pid}-${Date.now()}`;
        try {
            fs.writeFileSync(tmp, buf, "utf-8");
            fs.renameSync(tmp, PERSONA);
        } finally {
            try { fs.rmSync(tmp, { force: true }); } catch { /* 已 rename 掉 */ }
        }
        log(`[myclaw] 设定已保存 ${buf.length} 字节`);
        return persona();
    }

    function inventory() {
        return {
            home: HOME,
            skills: readSkills(HOME),
            mcp: readMcp(HOME),
            updated_at: Date.now(),
        };
    }

    return { persona, savePersona, inventory };
}
