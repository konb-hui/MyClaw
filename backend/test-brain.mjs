/**
 * 大脑配置 + OpenAI 协议通道隔离自测。
 * 跑：node backend/test-brain.mjs
 *
 * 全部走临时库和本机假 OpenAI 服务，不碰 7317 / myclaw.db，也不打真实 API。
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import http from "node:http";
import assert from "node:assert/strict";
import { openDb } from "./db.mjs";
import * as store from "./store.mjs";
import { createBrain, normalizeApiBase, runApiChat } from "./brain.mjs";
import { createService } from "./service.mjs";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "myclaw-brain-"));
let pass = 0;
const ok = (name, cond, extra = "") => { assert.ok(cond, `${name} ${extra}`); pass++; console.log("  ✓", name); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

console.log("== 地址规范化 ==");
ok("补 https", normalizeApiBase("api.example.com") === "https://api.example.com");
ok("去掉尾部斜杠", normalizeApiBase("https://x.test/v1/") === "https://x.test/v1");
ok("去掉 chat/completions", normalizeApiBase("https://x.test/v1/chat/completions") === "https://x.test/v1");
ok("OpenAI 官方补 /v1", normalizeApiBase("https://api.openai.com") === "https://api.openai.com/v1");

console.log("== 配置存取 ==");
const db = openDb(path.join(dir, "brain.db"), { log: () => {} });
let switchCount = 0;
const brain = createBrain(db, { log: () => {}, onSwitch: () => { switchCount++; } });
let st = brain.state();
ok("默认走当前 CLI", st.active.type === "cli" && st.active.cli_id === "runtime");
ok("默认模型非空", !!st.runtime.model, st.runtime.model);

st = brain.upsertProvider({ name: "假 API", baseUrl: "http://127.0.0.1:1/v1", apiKey: "sk-abcdef123456" });
const provider = st.providers.find((p) => p.name === "假 API");
ok("供应商落库", !!provider && provider.has_key === true);
ok("只回尾号不回明文", provider.key_hint.endsWith("3456") && !JSON.stringify(st).includes("abcdef123456"));

st = brain.upsertCli({ name: "另一个 CLI", command: "C:/tools/other.exe", args: "--acp -m foo", model: "foo" });
const cli = st.clis.find((c) => c.name === "另一个 CLI");
ok("CLI 落库且参数被拆分", !!cli && cli.args.length === 3 && cli.model === "foo");

console.log("== CLI 预设模型列表 ==");
st = brain.seedPresets([
    { id: "preset-opencode", name: "OpenCode", command: "C:/tools/opencode.exe", args: ["acp"], model: "", models: ["opencode/big-pickle"] },
    { id: "preset-qoder", name: "Qoder", command: "C:/tools/qoder.cmd", args: ["--acp", "-m", "Qwen3.8-Flash"], model: "Qwen3.8-Flash", models: ["Qwen3.8-Flash"] },
]);
const oc = st.clis.find((c) => c.id === "preset-opencode");
ok("预设落库并带模型列表", oc?.models?.[0] === "opencode/big-pickle" && oc.model === "");
ok("按名字也不会重复加", st.clis.filter((c) => c.name === "OpenCode").length === 1);

st = brain.seedPresets([
    { id: "preset-opencode", name: "OpenCode", command: "C:/tools/opencode.exe", args: ["acp"], model: "", models: ["opencode/a", "opencode/b"] },
]);
const oc2 = st.clis.find((c) => c.id === "preset-opencode");
ok("老预设会合并新模型", JSON.stringify(oc2.models) === JSON.stringify(["opencode/a", "opencode/b"]));

st = brain.upsertCli({ id: "preset-opencode", name: "OpenCode", command: "C:/tools/opencode.exe", args: "acp --model opencode/a", model: "opencode/a" });
ok("编辑预设保留可选模型", st.clis.find((c) => c.id === "preset-opencode")?.models?.length === 2);

st = brain.setActive({ type: "cli", cliId: "preset-opencode", model: "opencode/deepseek-v4.1-flash-free" });
const ocEnv = brain.cliEnv();
ok("OpenCode 模型走配置注入", JSON.parse(ocEnv.ADAPTER_ARGS).join(" ") === "acp");
ok("OpenCode 不再往 acp 后塞 --model", !JSON.parse(ocEnv.ADAPTER_ARGS).includes("--model"));
ok("OpenCode 注入 OPENCODE_CONFIG_CONTENT", JSON.parse(ocEnv.OPENCODE_CONFIG_CONTENT).model === "opencode/deepseek-v4.1-flash-free");

console.log("== Qoder 凭据路径 ==");
st = brain.seedPresets([
    { id: "preset-qoder", name: "Qoder", command: "C:/tools/qoder.cmd", args: ["--acp", "-m", "Qwen3.8-Flash"], model: "Qwen3.8-Flash", models: ["Qwen3.8-Flash", "DeepSeek-Flash"], tokenFile: "D:/secret/qoder.pat", tokenEnv: "QODER_PERSONAL_ACCESS_TOKEN" },
]);
const qd = st.clis.find((c) => c.id === "preset-qoder");
ok("Qoder 预设保存 token 文件路径", qd?.tokenFile === "D:/secret/qoder.pat");
st = brain.setActive({ type: "cli", cliId: "preset-qoder", model: "Qwen3.8-Flash" });
const qEnv = brain.cliEnv();
ok("Qoder 注入 token 文件", qEnv.ADAPTER_TOKEN_FILE === "D:/secret/qoder.pat");
ok("Qoder 注入 token 环境变量", qEnv.ADAPTER_TOKEN_ENV === "QODER_PERSONAL_ACCESS_TOKEN");
ok("Qoder 模型参数正确", JSON.parse(qEnv.ADAPTER_ARGS).join(" ") === "--acp --model Qwen3.8-Flash");

const beforeSwitch = switchCount;
st = brain.setActive({ type: "cli", cliId: cli.id, model: "foo" });
ok("别的 CLI 不带 OpenCode 配置", !("OPENCODE_CONFIG_CONTENT" in brain.cliEnv()));
ok("切 CLI 后提示需重启", st.apply.needs_restart === true);
ok("切换会通知 live server", switchCount === beforeSwitch + 1);
let env = brain.cliEnv();
ok("cliEnv 给出新 CLI 命令", env.ADAPTER_CLI === "C:/tools/other.exe");
ok("cliEnv 的模型参数只保留选中的", JSON.parse(env.ADAPTER_ARGS).join(" ") === "--acp --model foo");
ok("cliEnv 同时设置安全模型", env.ADAPTER_SAFE_MODEL === "foo");
st = brain.setActive({ type: "cli", cliId: cli.id, model: "bar" });
ok("改模型会替换掉旧 -m", JSON.parse(brain.cliEnv().ADAPTER_ARGS).join(" ") === "--acp --model bar");
ok("切回运行时 CLI", (st = brain.setActive({ type: "cli", cliId: "runtime" })).apply.needs_restart === false);
ok("运行时默认模型不覆盖 env", Object.keys(brain.cliEnv()).length === 0);
st = brain.setActive({ type: "cli", cliId: "runtime", model: "runtime-other" });
ok("运行时换模型才覆盖 env", brain.cliEnv().ADAPTER_ARGS.includes("runtime-other"));
brain.setActive({ type: "cli", cliId: "runtime" });

console.log("== adapter 真实状态 ==");
let live = { running: false, env: {} };
let applies = 0;
const brain2 = createBrain(db, { log: () => {}, adapterInfo: () => live, onSwitch: () => { applies++; } });
let st2 = brain2.setActive({ type: "cli", cliId: cli.id, model: "foo" });
ok("未启动时提示下次对话生效", st2.apply.pending === true && st2.apply.needs_restart === false);
ok("未启动时也能看到 adapter 状态", st2.runtime.adapter_running === false);
live = { running: true, env: {} };
st2 = brain2.state();
ok("跑着旧配置时提示待重启", st2.apply.needs_restart === true);
live = { running: true, env: brain2.cliEnv() };
st2 = brain2.state();
ok("env 一致时显示已生效", st2.apply.needs_restart === false && /已生效/.test(st2.apply.hint));
ok("runtime 回报真实 CLI/模型", st2.runtime.adapter_cli === "other" && st2.runtime.adapter_model === "foo");
brain2.applyNow();
ok("重启适配器会通知 live server", applies === 2);
brain2.setActive({ type: "cli", cliId: "runtime" });

ok("选不存在的供应商会报错", (() => { try { brain.setActive({ type: "api", providerId: "nope" }); return false; } catch { return true; } })());

console.log("== 假 OpenAI 服务 ==");
let mode = "sse";
let lastAuth = "";
const fake = http.createServer(async (req, res) => {
    if (req.url.endsWith("/models")) {
        lastAuth = String(req.headers.authorization || "");
        res.setHeader("content-type", "application/json");
        res.end(JSON.stringify({ data: [{ id: "fake-small" }, { id: "fake-large" }] }));
        return;
    }
    if (req.url.endsWith("/chat/completions")) {
        if (mode === "error") {
            res.writeHead(401, { "content-type": "application/json" });
            res.end('{"error":{"message":"bad key"}}');
            return;
        }
        if (mode === "slow") {
            res.setHeader("content-type", "text/event-stream");
            res.write('data: {"choices":[{"delta":{"content":"慢"}}]}\n\n');
            await sleep(5000);
            res.end('data: [DONE]\n\n');
            return;
        }
        res.setHeader("content-type", "text/event-stream");
        res.write('data: {"choices":[{"delta":{"reasoning_content":"想一下"}}]}\n\n');
        res.write('data: {"choices":[{"delta":{"content":"你好"}}]}\n\n');
        res.write('data: {"choices":[{"delta":{"content":"，世界"}}]}\n\n');
        res.end("data: [DONE]\n\n");
        return;
    }
    res.writeHead(404); res.end("no");
});
await new Promise((r) => fake.listen(0, "127.0.0.1", r));
const port = fake.address().port;
const base = `http://127.0.0.1:${port}/v1`;

st = brain.upsertProvider({ id: provider.id, name: "假 API", baseUrl: base, apiKey: "" });
ok("留空 Key 不清旧 Key", st.providers.find((p) => p.id === provider.id).has_key === true);
st = await brain.refreshModels(provider.id);
ok("加载模型", st.models.includes("fake-small") && st.models.includes("fake-large"));

// Android 客户端实际发的字段是 base_url / api_key（@SerialName），这里按真实报文回归。
console.log("== 客户端真实字段名（snake_case） ==");
st = brain.upsertProvider({ name: "手机端 API", base_url: base, api_key: "sk-snake-9999" });
const snake = st.providers.find((p) => p.name === "手机端 API");
ok("api_key 能落库", snake?.has_key === true);
ok("api_key 只回尾号", snake?.key_hint.endsWith("9999") && !JSON.stringify(st).includes("sk-snake-9999"));
st = await brain.refreshModels(snake.id);
ok("保存后能加载模型", st.models.includes("fake-small"));
ok("加载模型时带上已保存的 Key", lastAuth === "Bearer sk-snake-9999");

st = brain.upsertProvider({ id: snake.id, name: "手机端 API", base_url: base });
ok("snake_case 编辑留空仍保留旧 Key", st.providers.find((p) => p.id === snake.id).has_key === true);

st = brain.setActive({ type: "api", providerId: provider.id, apiModel: "fake-small" });
ok("切 API 即时生效", st.apply.needs_restart === false && st.active.type === "api");
const turn = brain.runtimeForTurn();
ok("runtimeForTurn 给出 API", turn.kind === "api" && turn.model === "fake-small");

console.log("== 对话与小说双通道 ==");
// 对话走 CLI，小说单独选 API：互不影响
st = brain.setActive({ type: "cli", cliId: "runtime" });
ok("对话切回 CLI", brain.runtimeForTurn().kind === "cli");
st = brain.setNovelActive({ type: "api", providerId: provider.id, apiModel: "fake-large" });
ok("小说通道可单独设为 API", st.novel_active.type === "api" && st.novel_active.provider_id === provider.id && st.novel_active.api_model === "fake-large");
ok("小说运行时给出 API 且用选定模型", brain.runtimeForNovel().kind === "api" && brain.runtimeForNovel().model === "fake-large");
ok("对话运行时仍是 CLI", brain.runtimeForTurn().kind === "cli");
ok("状态里回报小说通道", st.novel_runtime.kind === "api" && st.novel_runtime.model === "fake-large" && st.novel_runtime.provider_name === "假 API");
ok("对话通道状态仍是 CLI 且切 API 不影响适配器重启提示", st.active.type === "cli" && st.apply.needs_restart === false);

// 小说跟随对话：对话是 API 时小说也能用
st = brain.setNovelActive({ mode: "inherit" });
ok("小说通道切回跟随对话", st.novel_active.type === "inherit");
st = brain.setActive({ type: "api", providerId: provider.id, apiModel: "fake-small" });
ok("跟随对话时对话是 API，小说也用 API", brain.runtimeForNovel().kind === "api" && brain.runtimeForNovel().model === "fake-small");
ok("跟随对话时状态正确", st.novel_runtime.kind === "api" && st.novel_runtime.model === "fake-small");

// 对话是 CLI、小说跟随：小说应报不可用
st = brain.setActive({ type: "cli", cliId: "runtime" });
ok("对话 CLI 且无独立小说通道时小说不可用", brain.runtimeForNovel().kind === "cli");
ok("小说通道状态显示未配置", st.novel_runtime.kind === "cli" && st.novel_runtime.provider_id === null);

// 小说独立 API 缺 Key / 供应商被删售时给出可读错误
const noKey = brain.upsertProvider({ name: "空 Key API", baseUrl: base });
const noKeyId = noKey.providers.find((p) => p.name === "空 Key API").id;
brain.setNovelActive({ type: "api", providerId: noKeyId, apiModel: "fake-small" });
const badN = brain.runtimeForNovel();
ok("小说独立 API 缺 Key 报错", badN.kind === "error" && /没有填 Key/.test(badN.error));
ok("不存在的供应商选择会拒绝", (() => { try { brain.setNovelActive({ type: "api", providerId: "nope" }); return false; } catch { return true; } })());
st = brain.removeProvider(noKeyId);
ok("删除供应商后小说通道回退跟随", st.novel_active.type === "inherit");

// 对话仍可走 API（原有能力不变）
st = brain.setActive({ type: "api", providerId: provider.id, apiModel: "fake-small" });
ok("对话能用 OpenAI 通道", brain.runtimeForTurn().kind === "api");

let got = "";
let thought = "";
const r = await runApiChat({
    baseUrl: base, apiKey: "k", model: "fake-small",
    messages: [{ role: "user", content: "hi" }],
    onDelta: (t) => { got += t; }, onThought: (t) => { thought = t; },
});
ok("流式增量", got === "你好，世界" && r.text === got);
ok("思考字段也转发", thought === "想一下");

console.log("== 服务层 API 回合 ==");
const svc = createService({
    dbPath: path.join(dir, "svc.db"),
    sharedToken: "t",
    log: () => {},
    startTurn: async () => ({ ok: false, reason: "CLI 不该被调用" }),
    agentStatus: () => ({ busy: false }),
});
const p2 = svc.brain.upsertProvider({ name: "假 API", baseUrl: base, apiKey: "k", model: "fake-small" });
const pid = p2.providers[0].id;
svc.brain.setActive({ type: "api", providerId: pid, apiModel: "fake-small" });
const sent = await svc.sendUserMessage({ convId: "conv-main", content: "在吗", source: "test" });
ok("sendUserMessage 接受", sent.ok === true && sent.message.status === "accepted");
for (let i = 0; i < 100 && (svc.active || svc.agentStatus().busy); i++) await sleep(30);
const msgs = store.listMessages(svc.db, "conv-main", { limit: 50 });
const agentMsg = msgs.filter((m) => m.sender === "agent").at(-1);
const task = store.listTasks(svc.db, { limit: 5 })[0];
ok("回复落库", agentMsg?.content === "你好，世界", agentMsg?.content || "");
ok("任务 done", task?.status === "done", task?.status || "");

// 出错要变成任务 failed + 一条 notice，而不是静默
mode = "error";
const sent2 = await svc.sendUserMessage({ convId: "conv-main", content: "再说一次", source: "test" });
ok("出错场景仍接受请求", sent2.ok === true);
for (let i = 0; i < 100 && (svc.active || svc.agentStatus().busy); i++) await sleep(30);
const task2 = store.listTasks(svc.db, { limit: 5 })[0];
const notice = store.listMessages(svc.db, "conv-main", { limit: 50 }).filter((m) => m.message_type === "notice").at(-1);
ok("HTTP 错误落任务 failed", task2?.status === "failed", task2?.status || "");
ok("错误原因可读", /HTTP 401/.test(task2?.error || "") && /bad key/.test(notice?.content || ""));

// 取消：慢响应中途 abort，任务应 cancelled
mode = "slow";
const sent3 = await svc.sendUserMessage({ convId: "conv-main", content: "慢慢说", source: "test" });
ok("慢响应开始", sent3.ok === true);
await sleep(80);
svc.hooks.onCancel();
for (let i = 0; i < 100 && (svc.active || svc.agentStatus().busy); i++) await sleep(30);
const task3 = store.listTasks(svc.db, { limit: 5 })[0];
ok("取消后任务 cancelled", task3?.status === "cancelled", task3?.status || "");

fake.close();
svc.db.close();
db.close();
fs.rmSync(dir, { recursive: true, force: true });
console.log(`\n全部通过：${pass} 项`);
