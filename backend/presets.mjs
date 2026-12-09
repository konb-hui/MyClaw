/**
 * 从 bridge 的 config.json 里读出市面上已经装好的 CLI，转成大脑可切换的预设。
 *
 * 目的：手机上不用再填命令和参数——列表里点一下就换通道。
 * 只收录命令文件确实存在的预设，避免切过去起不来。
 */
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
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

// 与 `codebuddy --help` 的 "Currently supported" 保持一致；free 档在前，付费档在后。
const CODEBUDDY_MODELS = [
    "hy4flash-free",
    "hy4flash",
    "hy4std",
    "deepseek-v4.1-flash",
    "glm-5.4",
    "glm-5.3-flash",
    "glm-5.3",
    "glm-5.2",
    "minimax-m4",
    "minimax-m3.1-flash",
    "minimax-m2.7",
    "kimi-k3.1-pro",
    "kimi-k3-1",
    "kimi-k2.8-preview",
    "deepseek-v4-pro",
    "step-5",
    "mimo-v2.6-pro",
    "space-bunny",
];

const QODER_MODELS = [
    "Auto",
    "Ultimate",
    "Fast",
    "Efficient",
    "Sonus",
    "Cantus",
    "Qwen4-Max",
    "Qwen3.8-Max",
    "Qwen3.8-Flash",
    "MiniMax-M4",
    "Step-5",
    "Kimi-K3.1-Pro",
    "Kimi-K2.8-Preview",
    "GLM-5.4",
    "GLM-5.3",
    "GLM-5.3-Flash",
    "DeepSeek-V4-Pro",
    "DeepSeek-Flash",
    "MiniMax-M3.1-Flash",
    "MiMo-V2.6-Pro",
];

const OPENCODE_FALLBACK_MODELS = [
    "opencode/big-pickle",
    "opencode/deepseek-v4.1-flash-free",
    "freellmapi/qwen3.8-27b",
    "minimax/MiniMax-M3.1-Flash",
];

/** `opencode models` 每次启动问一次就够；失败也不影响预设本身。 */
const modelCache = new Map();
function discoverOpencodeModels(command) {
    const cached = modelCache.get(command);
    if (cached && Date.now() - cached.at < 10 * 60_000) return cached.list;
    let list = [];
    try {
        const raw = execFileSync(command, ["models"], {
            encoding: "utf8",
            timeout: 8000,
            windowsHide: true,
            stdio: ["ignore", "pipe", "ignore"],
        });
        list = [...new Set(String(raw)
            .split(/\r?\n/)
            .map((s) => s.trim())
            .filter((s) => s.length <= 120 && /^[^/\s]+\/[^/\s]+$/.test(s)))];
    } catch { /* 用兜底列表 */ }
    if (!list.length) list = [...OPENCODE_FALLBACK_MODELS];
    modelCache.set(command, { at: Date.now(), list });
    return list;
}

/** 只挑「能直接喂给 acp-cli-adapter」的 preset。 */
const WANTED = [
    { key: "codebuddy", id: "preset-codebuddy", name: "CodeBuddy", models: () => CODEBUDDY_MODELS },
    { key: "qoder", id: "preset-qoder", name: "Qoder", models: () => QODER_MODELS },
    { key: "opencode", id: "preset-opencode", name: "OpenCode", models: discoverOpencodeModels },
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
            // OpenCode 的模型由它自己的配置决定，这里不给默认值，免得塞进它不认的参数；
            // 但把本机可用模型列出来，手机端点选即可，不用手敲 provider/model。
            model: want.key === "opencode" ? "" : modelOf(args),
            models: want.models(command),
            // Qoder 的 CLI 需要从文件读 PAT；只保存路径和环境变量名，不读凭据内容。
            tokenFile: String(env.ADAPTER_TOKEN_FILE || "").trim(),
            tokenEnv: String(env.ADAPTER_TOKEN_ENV || "").trim(),
            preset: true,
        });
    }
    return out;
}
