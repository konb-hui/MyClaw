/**
 * MyClaw 端到端隔离自测：另起一个 server.mjs（7399 端口 + 假 agent + 临时存储），
 * 不碰正在跑的 7317。跑：node myclaw/test-e2e.mjs
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import assert from "node:assert/strict";
import { spawn, execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import WebSocket from "ws";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.dirname(HERE);
const PORT = 7399;
const base = `http://127.0.0.1:${PORT}`;
const TOKEN = "test-口令-" + Math.random().toString(36).slice(2, 10);

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "myclaw-e2e-"));
const tokenFile = path.join(tmp, "token.txt");
fs.writeFileSync(tokenFile, TOKEN);
const pushDir = path.join(tmp, "push");
const filesDir = path.join(tmp, "files");
const ledgerDir = path.join(tmp, "ledger");
for (const d of [pushDir, filesDir, ledgerDir]) fs.mkdirSync(d, { recursive: true });

const env = {
    ...process.env,
    ACP_WS_PORT: String(PORT),
    ACP_WS_HOST: "127.0.0.1",
    ACP_WS_CWD: tmp,
    ACP_WS_ADAPTER: path.join(ROOT, "test", "fake-agent.mjs"),
    ACP_WS_TOKEN_FILE: tokenFile,
    ACP_WS_LOG: path.join(tmp, "acp-ws.log"),
    ACP_WS_HISTORY: path.join(tmp, "chat-history.md"),
    ACP_WS_LEDGER: ledgerDir,
    ACP_WS_FILES: filesDir,
    ACP_WS_MEDIA_LOG: path.join(tmp, "phone-media.jsonl"),
    ACP_WS_WECHAT_MEDIA_LOG: path.join(tmp, "wechat-media.jsonl"),
    ACP_WS_STATUS: path.join(tmp, "status.json"),
    ACP_WS_THUMBS: path.join(tmp, "thumbs"),
    ACP_WS_MYCLAW_DB: path.join(tmp, "myclaw.db"),
    ACP_WS_MYCLAW_PUSH: pushDir,
    ACP_WS_LIVEVIEW_TOKEN: path.join(tmp, "no-such-live-view-token"),
    // 指向一个没人监听的端口：隔离测试绝不去碰真实的 7077 看板
    ACP_WS_LIVEVIEW: "http://127.0.0.1:7099",
    TEST_SLOW: "1",
    TEST_TRACE: path.join(tmp, "trace.log"),
};

const logBuf = [];
const child = spawn(process.execPath, [path.join(ROOT, "server.mjs")], {
    cwd: ROOT, env, stdio: ["ignore", "pipe", "pipe"], windowsHide: true,
});
child.stdout.on("data", (d) => logBuf.push(d.toString()));
child.stderr.on("data", (d) => logBuf.push(d.toString()));

let pass = 0;
const ok = (name, cond, extra = "") => { assert.ok(cond, `${name} ${extra}`); pass++; console.log("  ✓", name); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function api(method, p, { token, body, headers = {} } = {}) {
    const res = await fetch(base + p, {
        method,
        headers: {
            ...(token ? { authorization: `Bearer ${token}` } : {}),
            ...(body ? { "content-type": "application/json" } : {}),
            ...headers,
        },
        body: body ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    let json = null;
    try { json = JSON.parse(text); } catch { /* 非 JSON */ }
    return { status: res.status, json, text, headers: res.headers };
}

function wsOpen(url) {
    return new Promise((resolve, reject) => {
        const ws = new WebSocket(url);
        const events = [];
        ws.on("message", (d) => { try { events.push(JSON.parse(d.toString())); } catch { /* 忽略 */ } });
        ws.on("open", () => resolve({ ws, events }));
        ws.on("error", reject);
    });
}
async function waitFor(events, pred, ms = 15000, label = "") {
    const t0 = Date.now();
    while (Date.now() - t0 < ms) {
        const hit = events.find(pred);
        if (hit) return hit;
        await sleep(80);
    }
    throw new Error(`等不到事件：${label}；已有 ${events.map((e) => e.type).join(",")}`);
}

try {
    /* 等服务起来 */
    let up = false;
    for (let i = 0; i < 60 && !up; i++) {
        try { const r = await api("GET", "/api/health"); up = r.status === 200; } catch { await sleep(150); }
    }
    ok("服务起来，/api/health 免凭证", up);
    const health = await api("GET", "/api/health");
    ok("health 带 protocol=2", health.json?.protocol === 2);

    console.log("== 认证 ==");
    ok("无凭证访问被拒 401", (await api("GET", "/api/conversations")).status === 401);
    ok("错口令 401", (await api("POST", "/api/auth/login", { body: { passphrase: "nope", device_name: "x" } })).status === 401);
    const login = await api("POST", "/api/auth/login", {
        body: { passphrase: TOKEN, device_name: "小米13", device_model: "2211133C", platform: "android" },
    });
    ok("登录 200 拿 access/refresh", login.status === 200 && !!login.json.access_token && !!login.json.refresh_token);
    const A = login.json.access_token;
    const devId = login.json.device.id;
    ok("会话列表含默认会话", (await api("GET", "/api/conversations", { token: A })).json.conversations.some((c) => c.id === "conv-main"));

    console.log("== WS v2 ==");
    const v2 = await wsOpen(`ws://127.0.0.1:${PORT}/ws/v2?access_token=${encodeURIComponent(A)}`);
    const hello = await waitFor(v2.events, (e) => e.type === "hello", 5000, "hello");
    ok("hello 带 protocol/latest_seq/agent", hello.protocol === 2 && typeof hello.latest_seq === "number" && hello.agent?.busy === false);
    v2.ws.send(JSON.stringify({ type: "ping", t: 1 }));
    ok("ping → pong", !!(await waitFor(v2.events, (e) => e.type === "pong", 3000, "pong")));
    ok("错令牌连 /ws/v2 被拒", await new Promise((res) => {
        const w = new WebSocket(`ws://127.0.0.1:${PORT}/ws/v2?access_token=bad`);
        w.on("error", () => res(true));
        w.on("open", () => res(false));
    }));

    console.log("== 发消息 + 流式 + 任务 ==");
    const sent = await api("POST", "/api/conversations/conv-main/messages", {
        token: A, body: { content: "帮我在测试里说一句", client_msg_id: "c-1" },
    });
    ok("发消息 201 accepted", sent.status === 201 && sent.json.accepted === true && !!sent.json.task_id, JSON.stringify(sent.json));
    const taskId = sent.json.task_id;
    const userMsg = sent.json.message;
    ok("WS 收到用户消息", !!(await waitFor(v2.events, (e) => e.type === "message" && e.message.id === userMsg.id, 5000, "user message")));
    ok("WS 收到任务 running", !!(await waitFor(v2.events, (e) => e.type === "task" && e.task.id === taskId && e.task.status === "running", 5000, "task running")));
    const busy = await api("POST", "/api/conversations/conv-main/messages", { token: A, body: { content: "第二条" } });
    ok("她忙时第二条 409 busy", busy.status === 409 && busy.json.code === "busy");
    ok("WS 收到流式 delta", !!(await waitFor(v2.events, (e) => e.type === "message.delta" && e.stream_id, 15000, "delta")));
    ok("WS 收到工具事件", !!(await waitFor(v2.events, (e) => e.type === "task.event", 15000, "task.event")));
    const doneTask = await waitFor(v2.events, (e) => e.type === "task" && e.task.id === taskId && e.task.status === "done", 20000, "task done");
    ok("任务收尾 done 带结果", doneTask.task.status === "done" && typeof doneTask.task.result === "string");
    const agentMsg = await waitFor(v2.events, (e) => e.type === "message" && e.message.sender === "agent" && e.message.message_type === "text", 5000, "agent message");
    ok("她的回复落成消息", agentMsg.message.content.length > 0 && agentMsg.message.seq > userMsg.seq);

    console.log("== 增量同步 / 已读 / 幂等 ==");
    const sync = await api("GET", "/api/sync?after_seq=0", { token: A });
    ok("sync 返回全部消息", sync.status === 200 && sync.json?.messages?.length >= 2 && sync.json.latest_seq >= agentMsg.message.seq,
        `status=${sync.status} body=${sync.text.slice(0, 400)}`);
    const sync2 = await api(`GET`, `/api/sync?after_seq=${agentMsg.message.seq}`, { token: A });
    ok("按游标增量为空", sync2.json.messages.length === 0);
    const read = await api("POST", `/api/messages/${agentMsg.message.id}/read`, { token: A });
    ok("标记已读 200", read.status === 200 && read.json.message.read_at > 0);
    ok("WS 收到已读回执", !!(await waitFor(v2.events, (e) => e.type === "message.read" && e.message_id === agentMsg.message.id, 5000, "read")));
    const dup = await api("POST", "/api/conversations/conv-main/messages", {
        token: A, body: { content: "帮我在测试里说一句", client_msg_id: "c-1" },
    });
    ok("同 client_msg_id 幂等不重发", dup.status === 201 && dup.json.message.id === userMsg.id);
    ok("幂等没有多起一轮", (await api("GET", "/api/tasks", { token: A })).json.tasks.length === 1);

    console.log("== 任务详情 / 取消 ==");
    const detail = await api("GET", `/api/tasks/${taskId}`, { token: A });
    ok("任务详情带执行日志", detail.json.task.id === taskId && detail.json.events.some((e) => e.kind === "tool"));
    const sent2 = await api("POST", "/api/conversations/conv-main/messages", { token: A, body: { content: "这一轮我要取消" } });
    const task2 = sent2.json.task_id;
    await sleep(300);
    const cancel = await api("POST", `/api/tasks/${task2}/cancel`, { token: A });
    ok("取消任务 202", cancel.status === 202);
    const cancelled = await waitFor(v2.events, (e) => e.type === "task" && e.task.id === task2 && e.task.status === "cancelled", 20000, "task cancelled");
    ok("取消后任务 cancelled", cancelled.task.status === "cancelled");
    ok("取消留一条提示消息", !!(await waitFor(v2.events, (e) => e.type === "message" && e.message.message_type === "notice", 5000, "notice")));
    ok("已结束的任务不能再取消", (await api("POST", `/api/tasks/${task2}/cancel`, { token: A })).status === 409);
    ok("暂停/续跑如实返回 501", (await api("POST", `/api/tasks/${task2}/resume`, { token: A })).status === 501);

    console.log("== Agent 主动消息 ==");
    const push = await api("POST", "/api/agent/push", {
        body: { text: "我这边跑完了，跟你说一声", priority: "HIGH", category: "task_done" },
    });
    ok("本机主动推送 201", push.status === 201 && push.json.message.sender === "agent");
    ok("WS 收到主动消息", !!(await waitFor(v2.events, (e) => e.type === "message" && e.message.id === push.json.message.id, 5000, "push")));
    fs.writeFileSync(path.join(pushDir, "p1.json"), JSON.stringify({ text: "投递箱来的消息", priority: "URGENT", category: "confirm" }));
    await sleep(3200);
    const afterDrop = await api("GET", `/api/sync?after_seq=${push.json.message.seq}`, { token: A });
    ok("投递箱文件变成消息", afterDrop.json.messages.some((m) => m.content === "投递箱来的消息"));

    console.log("== 文件 ==");
    const png = Buffer.from(
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==",
        "base64",
    );
    const up1 = await fetch(`${base}/api/files/upload`, {
        method: "POST",
        headers: { authorization: `Bearer ${A}`, "content-type": "image/png", "x-file-name": encodeURIComponent("测试图.png") },
        body: png,
    });
    const upJson = await up1.json();
    ok("设备凭证上传 200", up1.status === 200 && !!upJson.id);
    const dl = await fetch(`${base}/api/files/${upJson.id}`, { headers: { authorization: `Bearer ${A}` } });
    ok("设备凭证下载 200", dl.status === 200 && Number(dl.headers.get("content-length")) === png.length);
    ok("无凭证下载 401", (await fetch(`${base}/api/files/${upJson.id}`)).status === 401);
    ok("老 /media?k= 仍可用", (await fetch(`${base}/media/${upJson.id}?k=${encodeURIComponent(TOKEN)}`)).status === 200);

    console.log("== 设备管理 ==");
    ok("设备列表 1 台", (await api("GET", "/api/devices", { token: A })).json.devices.length === 1);
    const reg = await api("POST", "/api/devices/register", { token: A, body: { push_provider: "mipush", push_token: "tok-abc" } });
    ok("更新推送 token", reg.json.device.push_provider === "mipush" && reg.json.device.push_token === "tok-abc");
    const other = await api("POST", "/api/auth/login", { body: { passphrase: TOKEN, device_name: "备用机" } });
    ok("第二台设备登录", other.status === 200);
    ok("撤销设备 200", (await api("DELETE", `/api/devices/${other.json.device.id}`, { token: A })).status === 200);
    ok("被撤销设备令牌失效", (await api("GET", "/api/conversations", { token: other.json.access_token })).status === 401);
    ok("自己这台不受影响", (await api("GET", "/api/conversations", { token: A })).status === 200);

    console.log("== refresh / logout ==");
    const rf = await api("POST", "/api/auth/refresh", { body: { refresh_token: login.json.refresh_token } });
    ok("refresh 换新令牌", rf.status === 200 && rf.json.access_token !== A);
    ok("旧 refresh 作废", (await api("POST", "/api/auth/refresh", { body: { refresh_token: login.json.refresh_token } })).status === 401);
    ok("新 access 可用", (await api("GET", "/api/conversations", { token: rf.json.access_token })).status === 200);
    ok("登出 200", (await api("POST", "/api/auth/logout", { token: rf.json.access_token })).status === 200);
    ok("登出后 access 失效", (await api("GET", "/api/conversations", { token: rf.json.access_token })).status === 401);

    console.log("== 看板代理（隔离环境里应优雅降级）==");
    const dash = await api("GET", "/api/dashboard/state", { token: A });
    ok("看板连不上时 502 且不牵连登录态", dash.status === 502 && dash.json.code === "dashboard_unreachable", `status=${dash.status} body=${dash.text.slice(0, 200)}`);

    console.log("== 网页版回归（老协议一个字节都不能坏）==");
    const page = await fetch(`${base}/?k=${encodeURIComponent(TOKEN)}`);
    ok("聊天页 200", page.status === 200 && (await page.text()).includes("<html"));
    ok("无口令 401", (await fetch(`${base}/`)).status === 401);
    const v1 = await wsOpen(`ws://127.0.0.1:${PORT}/ws?k=${encodeURIComponent(TOKEN)}`);
    const h1 = await waitFor(v1.events, (e) => e.type === "hello", 5000, "v1 hello");
    ok("老 hello 带 history/busy", Array.isArray(h1.history) && h1.busy === false);
    v1.ws.send(JSON.stringify({ type: "prompt", text: "网页版回归测试" }));
    ok("老协议收到 delta", !!(await waitFor(v1.events, (e) => e.type === "delta", 15000, "v1 delta")));
    ok("老协议收到 done", !!(await waitFor(v1.events, (e) => e.type === "done", 25000, "v1 done")));
    ok("老协议收到 tool", !!(await waitFor(v1.events, (e) => e.type === "tool", 5000, "v1 tool")));
    const upOld = await fetch(`${base}/upload?k=${encodeURIComponent(TOKEN)}`, {
        method: "POST", headers: { "content-type": "image/png", "x-file-name": "old.png" }, body: png,
    });
    ok("老 /upload 仍可用", upOld.status === 200);

    console.log(`\n全部通过：${pass} 项`);
    v2.ws.close(); v1.ws.close();
} catch (err) {
    console.error("\n✗ 失败：", err.message);
    console.error("--- 服务日志尾部 ---");
    console.error(logBuf.join("").split("\n").slice(-25).join("\n"));
    process.exitCode = 1;
} finally {
    try { execFileSync("taskkill", ["/PID", String(child.pid), "/T", "/F"], { stdio: "ignore" }); } catch { /* 已退 */ }
    await sleep(300);
    try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* 忽略 */ }
}
