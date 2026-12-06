/**
 * 从 bridge 的 config.json 里读出市面上已经装好的 CLI，转成大脑可切换的预设。
 *
 * 目的：手机上不用再填命令和参数——列表里点一下就换通道。
 * 只收录命令文件确实存在的预设，避免切过去起不来。
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));

/**
 * bridge 配置解析顺序（不写死本机路径）：
 *   MYCLAW_BRIDGE_CONFIG → $FAIRY_HOME/wechat-acp-bridge/config.json → 模块上三级/wechat-acp-bridge/config.json
 */
function configPath() {
    const candidates = [
        process.env.MYCLAW_BRIDGE_CONFIG,
        process.env.FAIRY_HOME && path.join(process.env.FAIRY_HOME, "wechat-acp-bridge", "config.json"),
        path.resolve(HERE, "..", "..", "..", "wechat-acp-bridge", "config.json"),
    ].filter(Boolean);
    for (const p of candidates) {
        try {
            if (fs.statSync(p).isFile()) return p;
        } catch { /* 下一个 */ }
    }
    return candidates[0] || "";
}

const asArgs = (raw) => {
    if (Array.isArray(raw)) return raw.map(String).filter(Boolean);
    try {
        const parsed = JSON.parse(raw || "[]");
        return Array.isArray(parsed) ? parsed.map(String).filter(Boolean) : [];
    } catch {
        return [];
    }
};

const modelOf = (args) => {
    for (let i = 0; i < args.length - 1; i++) {
        if (/^(-m|--model)$/i.test(String(args[i]))) return String(args[i + 1]);
    }
    return "";
};

const exists = (p) => {
    try { return !!p && fs.statSync(p).isFile(); } catch { return false; }
};

/** 只挑「能直接喂给 acp-cli-adapter」的 preset。 */
const WANTED = [
    { key: "codebuddy", id: "preset-codebuddy", name: "CodeBuddy" },
    { key: "opencode", id: "preset-opencode", name: "OpenCode" },
];

export function readCliPresets() {
    let cfg;
    try {
        cfg = JSON.parse(fs.readFileSync(configPath(), "utf-8"));
    } catch {
        return [];
    }
    const agents = cfg.agents || {};
    const out = [];
    for (const want of WANTED) {
        const a = agents[want.key];
        if (!a) continue;
        const env = a.env || {};
        // bridge 的 preset 有时用 env 覆盖真正的 CLI（codebuddy 就是这样）
        const command = String(env.ADAPTER_CLI || a.command || "").trim();
        const args = asArgs(env.ADAPTER_ARGS).length ? asArgs(env.ADAPTER_ARGS) : asArgs(a.args);
        if (!command || !exists(command)) continue;
        out.push({
            id: want.id,
            name: want.name,
            command,
            args,
            // OpenCode 的模型由它自己的配置决定，这里不给默认值，免得塞进它不认的参数
            model: want.key === "codebuddy" ? modelOf(args) : "",
            preset: true,
        });
    }
    return out;
}
