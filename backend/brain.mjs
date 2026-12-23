/**
 * 大脑配置：CLI 档案 / OpenAI 兼容供应商 / 当前选择。
 *
 * 设计取舍：
 * - CLI 档案只存「怎么起」，真正换通道要 live server 重新 spawn adapter；
 *   这里负责持久化 + 告诉前端「需重启生效」，并在补丁版 server 里提供 env 覆盖。
 * - OpenAI 协议通道由本模块直接请求，不依赖 adapter，保存后即时生效。
 * - API Key 存本机 sqlite，接口永远只回尾号（sk-…abcd），不回明文。
 */
import crypto from "node:crypto";
import path from "node:path";
import * as store from "./store.mjs";

const K_CLIS = "brain.clis";
const K_PROVIDERS = "brain.providers";
const K_ACTIVE = "brain.active";
const K_NOVEL_ACTIVE = "brain.novel_active";
const RUNTIME_ID = "runtime";
const DEFAULT_MODEL = "deepseek-v4.1-flash";

const clip = (v, n) => String(v ?? "").trim().slice(0, n);

/** live server 进程实际在用的 adapter 参数（env 或 adapter 默认值）。 */
export function runtimeCli() {
    const command = clip(process.env.ADAPTER_CLI, 400);
    let args = ["--acp", "--acp-transport", "stdio"];
    try {
        const parsed = JSON.parse(process.env.ADAPTER_ARGS || "");
        if (Array.isArray(parsed) && parsed.length) args = parsed.map(String);
    } catch { /* 用默认 */ }
    let model = "";
    for (let i = 0; i < args.length - 1; i++) {
        if (["--model", "-m"].includes(String(args[i]).toLowerCase())) model = String(args[i + 1]);
    }
    const codebuddy = /codebuddy|workbuddy/i.test(command) || !command;
    if (!model && codebuddy) model = clip(process.env.ADAPTER_SAFE_MODEL, 120) || DEFAULT_MODEL;
    return {
        id: RUNTIME_ID,
        name: command ? path.basename(command).replace(/\.(exe|cmd|bat)$/i, "") : "CodeBuddy（默认）",
        command,
        args,
        model: model || DEFAULT_MODEL,
        builtin: true,
    };
}

/** 把用户填的地址补成模型接口的根（到 /v1 为止）。 */
export function normalizeApiBase(raw) {
    let s = clip(raw, 500);
    if (!s) throw new Error("API 地址不能空");
    if (!/^https?:\/\//i.test(s)) s = "https://" + s;
    s = s.replace(/\/+$/, "").replace(/\/chat\/completions$/i, "");
    // 大多数人只填 api.openai.com，OpenAI 官方必须带 /v1
    if (/^https?:\/\/api\.openai\.com$/i.test(s)) s += "/v1";
    return s;
}

const maskKey = (key) => {
    const k = String(key || "");
    if (!k) return "";
    if (k.length <= 8) return "••••";
    return `${k.slice(0, 3)}…${k.slice(-4)}`;
};

export function createBrain(db, { log = () => {}, onSwitch = () => {}, adapterInfo = null } = {}) {
    const read = (key, fallback) => store.getSetting(db, key, fallback);
    const write = (key, value) => store.setSetting(db, key, value);

    function cliList() {
        const saved = Array.isArray(read(K_CLIS, [])) ? read(K_CLIS, []) : [];
        const runtime = runtimeCli();
        const out = [runtime];
        for (const c of saved) {
            if (!c || !c.id || c.id === RUNTIME_ID) continue;
            out.push({ ...c, builtin: false });
        }
        return out;
    }

    function providerList() {
        const saved = read(K_PROVIDERS, []);
        return Array.isArray(saved) ? saved.filter((p) => p && p.id) : [];
    }

    const pubProvider = (p) => ({
        id: p.id,
        name: p.name || "",
        base_url: p.baseUrl || "",
        has_key: !!p.apiKey,
        key_hint: maskKey(p.apiKey),
        models: Array.isArray(p.models) ? p.models : [],
        model: p.model || "",
    });

    function active() {
        const a = read(K_ACTIVE, null);
        if (a && (a.type === "api" || a.type === "cli")) return a;
        const runtime = runtimeCli();
        return { type: "cli", cliId: RUNTIME_ID, model: runtime.model };
    }

    /** 小说专用通道：null 表示跟随对话通道；否则是独立的 OpenAI 兼容供应商配置。 */
    function novelActive() {
        const a = read(K_NOVEL_ACTIVE, null);
        if (a && a.type === "api" && a.providerId) return a;
        return null;
    }

    function resolveApi(a) {
        const p = providerList().find((x) => x.id === a.providerId);
        if (!p) return { kind: "error", error: "小说通道的 API 供应商不存在，请在设置里重新选择" };
        if (!p.apiKey) return { kind: "error", error: "小说通道的 API 还没有填 Key" };
        if (!a.apiModel) return { kind: "error", error: "小说通道的 API 还没有选择模型" };
        return { kind: "api", provider: p, model: a.apiModel, baseUrl: normalizeApiBase(p.baseUrl) };
    }

    /** 小说通道：单独配了 API 就用它；没配就跟随对话通道（对话是 API 就能用，是 CLI 则小说不可用）。 */
    function runtimeForNovel() {
        const na = novelActive();
        if (na) return resolveApi(na);
        return runtimeForTurn();
    }

    function setNovelActive(input = {}) {
        const mode = clip(input.mode ?? input.type, 20).toLowerCase();
        if (!mode || mode === "inherit" || mode === "follow") {
            write(K_NOVEL_ACTIVE, null);
            return state();
        }
        if (mode !== "api") throw new Error("小说通道只支持跟随对话或 OpenAI 协议 API");
        const id = clip(input.providerId ?? input.provider_id, 64);
        const p = providerList().find((x) => x.id === id);
        if (!p) throw new Error("API 供应商不存在");
        const model = clip(input.apiModel ?? input.api_model, 120) || p.model || p.models[0] || "";
        if (model) {
            p.model = model;
            write(K_PROVIDERS, providerList().map((x) => (x.id === p.id ? p : x)));
        }
        write(K_NOVEL_ACTIVE, { type: "api", providerId: p.id, apiModel: model });
        return state();
    }

    function needsRestart(a) {
        if (a.type !== "cli") return false;
        const runtime = runtimeCli();
        if ((a.cliId || RUNTIME_ID) !== RUNTIME_ID) return true;
        return (a.model || runtime.model) !== runtime.model;
    }

    /** spawn 参数里选的模型（--model / -m），没有就沿用进程默认。 */
    function modelInArgs(raw) {
        let args = [];
        try { args = JSON.parse(raw || "[]"); } catch { return ""; }
        for (let i = 0; i < args.length - 1; i++) {
            if (/^(-m|--model)$/i.test(String(args[i]))) return String(args[i + 1]);
        }
        return "";
    }

    /** live server 现在真在跑的 adapter（没启动 / 没配回调时为 null）。 */
    function adapterSnapshot() {
        if (typeof adapterInfo !== "function") return null;
        let info;
        try { info = adapterInfo() || {}; } catch { return null; }
        const env = info.env && typeof info.env === "object" ? info.env : {};
        const runtime = runtimeCli();
        return {
            running: !!info.running,
            env,
            cli: env.ADAPTER_CLI
                ? path.basename(String(env.ADAPTER_CLI)).replace(/\.(exe|cmd|bat)$/i, "")
                : runtime.name,
            model: env.ADAPTER_SAFE_MODEL || modelInArgs(env.ADAPTER_ARGS) || runtime.model,
        };
    }

    /** 只比较会改变启动方式的键，避免 process.env 噪音。 */
    const envKey = (env) => JSON.stringify(
        ["ADAPTER_CLI", "ADAPTER_ARGS", "ADAPTER_SAFE_MODEL"]
            .filter((k) => env?.[k] != null && env[k] !== "")
            .sort()
            .map((k) => [k, String(env[k])]),
    );

    function state() {
        const runtime = runtimeCli();
        const a = active();
        const providers = providerList();
        const clis = cliList();
        const apiProvider = a.type === "api" ? providers.find((p) => p.id === a.providerId) : null;
        const snap = adapterSnapshot();
        const want = cliEnv();
        let needs = false;
        let pending = false;
        let hint;
        if (a.type === "api") {
            hint = apiProvider ? "API 通道即时生效" : "请选择一个可用的 API";
        } else if (snap) {
            if (!snap.running) {
                pending = true;
                hint = "适配器未启动，下次对话会自动使用新配置";
            } else if (envKey(snap.env) === envKey(want)) {
                hint = `已生效：${snap.cli} · ${snap.model}`;
            } else {
                needs = true;
                hint = "已切换，适配器空闲时自动重启；也可点「重启适配器」立即应用";
            }
        } else {
            needs = needsRestart(a);
            hint = needs ? "CLI 已切换，适配器空闲时自动重启生效" : "正在使用当前进程里的 CLI";
        }
        const na = novelActive();
        const nrt = na ? resolveApi(na) : runtimeForTurn();
        const novelRt = nrt.kind === "api"
            ? { kind: "api", provider_id: nrt.provider.id, provider_name: nrt.provider.name || "", model: nrt.model, error: null }
            : { kind: nrt.kind, provider_id: na?.providerId || null, provider_name: null, model: na?.apiModel || null, error: nrt.error || null };
        return {
            active: {
                type: a.type,
                cli_id: a.cliId || null,
                model: a.model || null,
                provider_id: a.providerId || null,
                api_model: a.apiModel || null,
            },
            runtime: {
                cli_id: runtime.id,
                cli_name: runtime.name,
                command: runtime.command,
                model: runtime.model,
                adapter_running: snap ? snap.running : null,
                adapter_cli: snap && snap.running ? snap.cli : null,
                adapter_model: snap && snap.running ? snap.model : null,
            },
            clis,
            providers: providers.map(pubProvider),
            novel_active: na ? { type: "api", provider_id: na.providerId, api_model: na.apiModel || null } : { type: "inherit" },
            novel_runtime: novelRt,
            apply: {
                needs_restart: needs,
                pending,
                hint,
                can_apply: !!snap,
            },
        };
    }

    function findCli(id) {
        return cliList().find((c) => c.id === id) || null;
    }

    function upsertCli(input = {}) {
        const command = clip(input.command, 400);
        if (!command) throw new Error("CLI 命令/路径不能空");
        let args = input.args;
        if (typeof args === "string") {
            args = args.trim() ? args.trim().split(/\s+/) : [];
        }
        if (!Array.isArray(args)) args = [];
        args = args.slice(0, 30).map((a) => clip(a, 300)).filter(Boolean);
        const previous = (Array.isArray(read(K_CLIS, [])) ? read(K_CLIS, []) : [])
            .find((c) => c && c.id === (clip(input.id, 64) || ""));
        const item = {
            id: clip(input.id, 64) || crypto.randomUUID(),
            name: clip(input.name, 60) || path.basename(command).replace(/\.(exe|cmd|bat)$/i, ""),
            command,
            args,
            model: clip(input.model, 120),
            // 编辑命令/参数时保留预设带进来的可选模型列表
            models: Array.isArray(previous?.models) ? previous.models : [],
            // 预设自带的凭据文件路径（Qoder 的 PAT）；只存路径，不读内容。
            tokenFile: clip(input.tokenFile ?? input.token_file, 400) || previous?.tokenFile || "",
            tokenEnv: clip(input.tokenEnv ?? input.token_env, 80) || previous?.tokenEnv || "",
        };
        if (item.id === RUNTIME_ID) throw new Error("不能覆盖当前进程的 CLI，请新增一个");
        const saved = (read(K_CLIS, []) || []).filter((c) => c && c.id && c.id !== item.id);
        saved.push(item);
        write(K_CLIS, saved);
        log(`[myclaw] 保存 CLI 档案 ${item.name} (${item.id})`);
        return state();
    }

    /**
     * 把「已经装好的 CLI」作为预设补进列表：只补不覆盖，用户改过/删过的都尊重。
     * 每次启动调用一次，保证新增支持（比如 OpenCode）能自己出现。
     */
    function seedPresets(list = []) {
        if (!Array.isArray(list) || !list.length) return state();
        const saved = Array.isArray(read(K_CLIS, [])) ? read(K_CLIS, []) : [];
        const cleanModels = (raw) => (Array.isArray(raw) ? raw.map((m) => clip(m, 120)).filter(Boolean).slice(0, 300) : []);
        let changed = 0;
        for (const p of list) {
            if (!p || !p.id || !p.command) continue;
            const models = cleanModels(p.models);
            const existed = saved.find((c) => c && (c.id === p.id || c.name === p.name));
            if (existed) {
                // 老用户已经存过这个预设：只补模型列表，不覆盖用户改过的命令/参数/模型。
                if (models.length && JSON.stringify(existed.models || []) !== JSON.stringify(models)) {
                    existed.models = models;
                    changed++;
                }
                // 凭据文件是系统路径，不是用户编辑项；桥接配置变了就跟着更新。
                if (p.tokenFile && existed.tokenFile !== p.tokenFile) {
                    existed.tokenFile = String(p.tokenFile).slice(0, 400);
                    changed++;
                }
                if (p.tokenEnv && existed.tokenEnv !== p.tokenEnv) {
                    existed.tokenEnv = String(p.tokenEnv).slice(0, 80);
                    changed++;
                }
                continue;
            }
            saved.push({
                id: String(p.id).slice(0, 64),
                name: String(p.name || p.id).slice(0, 60),
                command: String(p.command).slice(0, 400),
                args: Array.isArray(p.args) ? p.args.slice(0, 30).map(String) : [],
                model: String(p.model || "").slice(0, 120),
                models,
                tokenFile: String(p.tokenFile || "").slice(0, 400),
                tokenEnv: String(p.tokenEnv || "").slice(0, 80),
            });
            changed++;
        }
        if (changed) {
            write(K_CLIS, saved);
            log(`[myclaw] 已补入 ${changed} 个 CLI 预设`);
        }
        return state();
    }

    function removeCli(id) {
        const saved = (read(K_CLIS, []) || []).filter((c) => c && c.id && c.id !== id);
        write(K_CLIS, saved);
        const a = active();
        if (a.type === "cli" && a.cliId && a.cliId !== RUNTIME_ID && !saved.some((c) => c.id === a.cliId)) {
            const runtime = runtimeCli();
            write(K_ACTIVE, { type: "cli", cliId: RUNTIME_ID, model: runtime.model });
        }
        return state();
    }

    function upsertProvider(input = {}) {
        const baseUrl = normalizeApiBase(input.baseUrl ?? input.base_url);
        const id = clip(input.id, 64) || crypto.randomUUID();
        const saved = providerList();
        const existing = saved.find((p) => p.id === id);
        // 客户端（Kotlin @SerialName）发的是 api_key；老调用方用 apiKey，两种都认。
        const rawKey = input.apiKey ?? input.api_key;
        const apiKey = typeof rawKey === "string" && rawKey.trim()
            ? rawKey.trim().slice(0, 400)
            : existing?.apiKey || "";
        const item = {
            id,
            name: clip(input.name, 60) || new URL(baseUrl + "/").host,
            baseUrl,
            apiKey,
            models: Array.isArray(input.models) ? input.models.map((m) => clip(m, 120)).filter(Boolean).slice(0, 500) : existing?.models || [],
            model: clip(input.model, 120) || existing?.model || "",
        };
        const next = saved.filter((p) => p.id !== id);
        next.push(item);
        write(K_PROVIDERS, next);
        log(`[myclaw] 保存 API 供应商 ${item.name} key=${item.apiKey ? "yes" : "no"}`);
        return state();
    }

    function removeProvider(id) {
        const next = providerList().filter((p) => p.id !== id);
        write(K_PROVIDERS, next);
        const a = active();
        if (a.type === "api" && a.providerId === id) {
            const runtime = runtimeCli();
            write(K_ACTIVE, { type: "cli", cliId: RUNTIME_ID, model: runtime.model });
        }
        const na = novelActive();
        if (na && na.providerId === id) write(K_NOVEL_ACTIVE, null);
        return state();
    }

    function setActive(input = {}) {
        const type = input.type === "api" ? "api" : "cli";
        if (type === "cli") {
            const runtime = runtimeCli();
            const id = clip(input.cliId ?? input.cli_id, 64) || RUNTIME_ID;
            const cli = id === RUNTIME_ID ? runtime : findCli(id);
            if (!cli) throw new Error("CLI 档案不存在");
            // 注意：别的 CLI 没填模型时不能继承当前进程的模型（CodeBuddy 的模型名
            // 塞给 OpenCode 会被当成非法参数或不认的值）。只有内置通道才用 runtime 模型。
            const model = clip(input.model, 120) || cli.model || (cli.id === RUNTIME_ID ? runtime.model : "");
            write(K_ACTIVE, { type: "cli", cliId: cli.id, model });
            // 通知 live server：如果 adapter 空闲就重启，用新的 CLI/模型
            try { onSwitch(state()); } catch (e) { log(`[myclaw] 切换回调失败：${e.message}`); }
        } else {
            const id = clip(input.providerId ?? input.provider_id, 64);
            const p = providerList().find((x) => x.id === id);
            if (!p) throw new Error("API 供应商不存在");
            const model = clip(input.apiModel ?? input.api_model, 120) || p.model || p.models[0] || "";
            // 顺手记住这个供应商上次用的模型
            p.model = model;
            write(K_PROVIDERS, providerList().map((x) => (x.id === p.id ? p : x)));
            write(K_ACTIVE, { type: "api", providerId: p.id, apiModel: model });
        }
        return state();
    }

    /** 这一轮真正该怎么跑：CLI 交给 live server；API 自己请求。 */
    function runtimeForTurn() {
        const a = active();
        if (a.type !== "api") return { kind: "cli" };
        const p = providerList().find((x) => x.id === a.providerId);
        if (!p) return { kind: "error", error: "API 供应商不存在，请在设置里重新选择" };
        if (!p.apiKey) return { kind: "error", error: "这个 API 还没有填 Key" };
        if (!a.apiModel) return { kind: "error", error: "这个 API 还没有选择模型" };
        return { kind: "api", provider: p, model: a.apiModel, baseUrl: normalizeApiBase(p.baseUrl) };
    }

    /**
     * live server spawn adapter 时要覆盖的 env。
     * 选的是进程内置 CLI 且没改模型 → 返回 {}，完全沿用现在的启动方式；
     * 选了别的 CLI / 换了模型 → 给出 ADAPTER_CLI + ADAPTER_ARGS。
     */
    function cliEnv() {
        const a = active();
        if (a.type !== "cli") return {};
        const runtime = runtimeCli();
        const cli = a.cliId && a.cliId !== RUNTIME_ID ? findCli(a.cliId) : runtime;
        if (!cli) return {};
        const model = clip(a.model, 120) || cli.model || "";
        const sameAsRuntime = cli.id === RUNTIME_ID && model === runtime.model;
        if (sameAsRuntime) return {};
        const args = (Array.isArray(cli.args) ? cli.args : []).map(String).filter(Boolean);
        // 去掉原有的模型参数，确保最终用的就是界面上选的那个
        const kept = [];
        for (let i = 0; i < args.length; i++) {
            if (/^(-m|--model)$/i.test(args[i])) { i++; continue; }
            kept.push(args[i]);
        }
        // OpenCode 的 `acp` 子命令不认 --model，跟着 acp 传会直接打印 help 退出；
        // 它的 ACP 模型只能从配置读，所以用 OPENCODE_CONFIG_CONTENT 注入，参数保持原样。
        const opencode = /opencode/i.test(path.basename(cli.command));
        if (model && !opencode) kept.push("--model", model);
        const env = {};
        if (cli.command) env.ADAPTER_CLI = cli.command;
        env.ADAPTER_ARGS = JSON.stringify(kept);
        if (model) env.ADAPTER_SAFE_MODEL = model;
        // Qoder 这类 CLI 需要 PAT 文件；adapter 会从文件读并注入到子进程，
        // 这里只传路径和环境变量名，token 内容不经过 MyClaw。
        if (cli.tokenFile) env.ADAPTER_TOKEN_FILE = cli.tokenFile;
        if (cli.tokenEnv) env.ADAPTER_TOKEN_ENV = cli.tokenEnv;
        if (model && opencode) {
            let base = {};
            try { base = JSON.parse(process.env.OPENCODE_CONFIG_CONTENT || "{}") || {}; } catch { /* 忽略坏值 */ }
            env.OPENCODE_CONFIG_CONTENT = JSON.stringify({ ...base, model });
        }
        return env;
    }

    async function refreshModels(id) {
        const p = providerList().find((x) => x.id === id);
        if (!p) throw new Error("API 供应商不存在");
        if (!p.apiKey) throw new Error("先填 API Key 才能加载模型");
        const base = normalizeApiBase(p.baseUrl);
        let res;
        try {
            res = await fetch(base + "/models", {
                headers: { Authorization: `Bearer ${p.apiKey}`, Accept: "application/json" },
                signal: AbortSignal.timeout(20000),
            });
        } catch (e) {
            throw new Error(`连不上 ${base}：${e.message}`);
        }
        const text = await res.text();
        if (!res.ok) throw new Error(`加载模型失败 HTTP ${res.status}：${text.slice(0, 200)}`);
        let json;
        try { json = JSON.parse(text); } catch { throw new Error("模型列表不是 JSON"); }
        const arr = Array.isArray(json?.data) ? json.data
            : Array.isArray(json?.models) ? json.models
                : Array.isArray(json) ? json : [];
        const models = [...new Set(arr.map((x) => (typeof x === "string" ? x : x?.id || x?.name))
            .filter(Boolean).map((x) => String(x).slice(0, 120)))].sort();
        if (!models.length) throw new Error("接口没有返回任何模型");
        p.models = models;
        if (!p.model || !models.includes(p.model)) p.model = models[0];
        write(K_PROVIDERS, providerList().map((x) => (x.id === p.id ? p : x)));
        const a = active();
        if (a.type === "api" && a.providerId === p.id && (!a.apiModel || !models.includes(a.apiModel))) {
            write(K_ACTIVE, { ...a, apiModel: p.model });
        }
        const na = novelActive();
        if (na && na.providerId === p.id && (!na.apiModel || !models.includes(na.apiModel))) {
            write(K_NOVEL_ACTIVE, { ...na, apiModel: p.model });
        }
        log(`[myclaw] ${p.name} 加载到 ${models.length} 个模型`);
        return { ...state(), models };
    }

    /** 手动「重启适配器」：adapter 空闲时立刻换进程；忙时交给回调自己等。 */
    function applyNow() {
        try { onSwitch(state()); } catch (e) { log(`[myclaw] 应用切换失败：${e.message}`); }
        return state();
    }

    return {
        state, setActive, upsertCli, removeCli, upsertProvider, removeProvider,
        seedPresets, refreshModels, runtimeForTurn, runtimeForNovel, setNovelActive, cliEnv, applyNow,
    };
}

/** 播放一轮 OpenAI 兼容的流式回复。onDelta/onThought 拿到增量，返回值是本轮全文。 */
export async function runApiChat({ baseUrl, apiKey, model, messages, signal, onDelta, onThought }) {
    const base = normalizeApiBase(baseUrl);
    let res;
    try {
        res = await fetch(base + "/chat/completions", {
            method: "POST",
            headers: {
                Authorization: `Bearer ${apiKey}`,
                "Content-Type": "application/json",
                Accept: "text/event-stream",
            },
            body: JSON.stringify({ model, messages, stream: true }),
            signal,
        });
    } catch (e) {
        if (e.name === "AbortError") throw e;
        throw new Error(`连不上 ${base}：${e.message}`);
    }
    if (!res.ok) {
        const t = await res.text().catch(() => "");
        throw new Error(`HTTP ${res.status}：${t.slice(0, 300) || "接口报错"}`);
    }
    const ctype = String(res.headers.get("content-type") || "");
    if (!ctype.includes("text/event-stream")) {
        // 有些兼容实现忽略 stream 参数，直接回一整块 JSON
        const j = await res.json().catch(() => null);
        const text = j?.choices?.[0]?.message?.content || "";
        if (text) onDelta(text);
        return { text, thought: "" };
    }
    const reader = res.body?.getReader();
    if (!reader) throw new Error("接口没有返回内容");
    const decoder = new TextDecoder();
    let buf = "";
    let text = "";
    let thought = "";
    for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += decoder.decode(value, { stream: true });
        let idx;
        while ((idx = buf.indexOf("\n")) >= 0) {
            const line = buf.slice(0, idx).replace(/\r$/, "");
            buf = buf.slice(idx + 1);
            if (!line.startsWith("data:")) continue;
            const data = line.slice(5).trim();
            if (!data || data === "[DONE]") continue;
            let j;
            try { j = JSON.parse(data); } catch { continue; }
            const delta = j?.choices?.[0]?.delta || {};
            if (typeof delta.content === "string" && delta.content) {
                text += delta.content;
                onDelta(delta.content);
            }
            if (typeof delta.reasoning_content === "string" && delta.reasoning_content) {
                thought += delta.reasoning_content;
                onThought(thought.slice(-1200));
            }
        }
    }
    return { text, thought };
}
