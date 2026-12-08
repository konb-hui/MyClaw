/**
 * MyClaw 端到端隔离自测：另起一个 server.mjs（7399 端口 + 假 agent + 临时存储），
 * 不碰正在跑的 7317。跑：node myclaw/test-e2e.mjs
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import assert from "node:assert/strict";
import { spawn, execFileSync } from "node:child_process";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import WebSocket from "ws";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.dirname(HERE);
// 宿主 server.mjs 属于 acp-ws，不在本仓库：CI 里没有时明确跳过；
// 本地/部署环境用 ACP_WS_SERVER 或把 myclaw 放进 acp-ws 目录即可真实执行。
const SERVER = process.env.ACP_WS_SERVER || path.join(ROOT, "server.mjs");
if (!fs.existsSync(SERVER)) {
    console.log("SKIP: 未找到 acp-ws 宿主 server.mjs（e2e 需在部署目录运行，或用 ACP_WS_SERVER 指定）");
    process.exit(0);
}
const PORT = 7399;
const base = `http://127.0.0.1:${PORT}`;
const TOKEN = "test-口令-" + Math.random().toString(36).slice(2, 10);

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "myclaw-e2e-"));
const tokenFile = path.join(tmp, "token.txt");
fs.writeFileSync(tokenFile, TOKEN);
const pushDir = path.join(tmp, "push");
const filesDir = path.join(tmp, "files");
const ledgerDir = path.join(tmp, "ledger");
const dbFile = path.join(tmp, "myclaw.db");
for (const d of [pushDir, filesDir, ledgerDir]) fs.mkdirSync(d, { recursive: true });

const env = {
    ...process.env,
    ACP_WS_PORT: String(PORT),
    ACP_WS_HOST: "127.0.0.1",
    ACP_WS_CWD: tmp,
    ACP_WS_ADAPTER: path.join(HERE, "test", "fake-agent.mjs"),
    ACP_WS_TOKEN_FILE: tokenFile,
    ACP_WS_LOG: path.join(tmp, "acp-ws.log"),
    ACP_WS_HISTORY: path.join(tmp, "chat-history.md"),
    ACP_WS_LEDGER: ledgerDir,
    ACP_WS_FILES: filesDir,
    ACP_WS_MEDIA_LOG: path.join(tmp, "phone-media.jsonl"),
    ACP_WS_WECHAT_MEDIA_LOG: path.join(tmp, "wechat-media.jsonl"),
    ACP_WS_STATUS: path.join(tmp, "status.json"),
    ACP_WS_THUMBS: path.join(tmp, "thumbs"),
    ACP_WS_MYCLAW_DB: dbFile,
    ACP_WS_MYCLAW_PUSH: pushDir,
    ACP_WS_LIVEVIEW_TOKEN: path.join(tmp, "no-such-live-view-token"),
    // 指向一个没人监听的端口：隔离测试绝不去碰真实的 7077 看板
    ACP_WS_LIVEVIEW: "http://127.0.0.1:7099",
    TEST_SLOW: "1",
    TEST_TRACE: path.join(tmp, "trace.log"),
};

const logBuf = [];
const child = spawn(process.execPath, [SERVER], {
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

function wsOpen(url, { token } = {}) {
    return new Promise((resolve, reject) => {
        const ws = new WebSocket(url, token ? { headers: { authorization: `Bearer ${token}` } } : undefined);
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
    // 反向代理场景：本机回环转发时信任 X-Forwarded-For，按真实客户端 IP 限流
    const proxyIp = "203.0.113.9";
    for (let i = 0; i < 10; i++) {
        await api("POST", "/api/auth/login", { body: { passphrase: "nope" }, headers: { "x-forwarded-for": proxyIp } });
    }
    const limited = await api("POST", "/api/auth/login", {
        body: { passphrase: TOKEN }, headers: { "x-forwarded-for": proxyIp },
    });
    ok("代理后同一客户端 IP 连错 10 次被限流 429", limited.status === 429);
    ok("代理后别的客户端 IP 不受影响",
        (await api("POST", "/api/auth/login", { body: { passphrase: "nope" }, headers: { "x-forwarded-for": "203.0.113.10" } })).status === 401);
    const login = await api("POST", "/api/auth/login", {
        body: { passphrase: TOKEN, device_name: "小米13", device_model: "2211133C", platform: "android" },
    });
    ok("登录 200 拿 access/refresh", login.status === 200 && !!login.json.access_token && !!login.json.refresh_token);
    const A = login.json.access_token;
    const devId = login.json.device.id;
    ok("会话列表含默认会话", (await api("GET", "/api/conversations", { token: A })).json.conversations.some((c) => c.id === "conv-main"));

    console.log("== WS v2 ==");
    const v2 = await wsOpen(`ws://127.0.0.1:${PORT}/ws/v2`, { token: A });
    const hello = await waitFor(v2.events, (e) => e.type === "hello", 5000, "hello");
    ok("hello 带 protocol/latest_seq/agent", hello.protocol === 2 && typeof hello.latest_seq === "number" && hello.agent?.busy === false);
    v2.ws.send(JSON.stringify({ type: "ping", t: 1 }));
    ok("ping → pong", !!(await waitFor(v2.events, (e) => e.type === "pong", 3000, "pong")));
    ok("错令牌连 /ws/v2 被拒", await new Promise((res) => {
        const w = new WebSocket(`ws://127.0.0.1:${PORT}/ws/v2`, { headers: { authorization: "Bearer bad" } });
        w.on("error", () => res(true));
        w.on("open", () => res(false));
    }));
    ok("access_token 走 URL Query 不再被接受（REST）",
        (await api("GET", `/api/conversations?access_token=${encodeURIComponent(A)}`)).status === 401);
    ok("access_token 走 URL Query 不再被接受（WS）", await new Promise((res) => {
        const w = new WebSocket(`ws://127.0.0.1:${PORT}/ws/v2?access_token=${encodeURIComponent(A)}`);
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

    console.log("== 消息可靠性（并发 / 失败重试 / 异常释放）==");
    const [c1, c2] = await Promise.all([
        api("POST", "/api/conversations/conv-main/messages", { token: A, body: { content: "并发A", client_msg_id: "cc-a" } }),
        api("POST", "/api/conversations/conv-main/messages", { token: A, body: { content: "并发B", client_msg_id: "cc-b" } }),
    ]);
    const acceptedR = [c1, c2].filter((r) => r.status === 201);
    const failedR = [c1, c2].filter((r) => r.status === 409);
    ok("并发两条只接受一条", acceptedR.length === 1 && failedR.length === 1, `status=${c1.status}/${c2.status}`);
    ok("失败那条明确 failed 且 accepted=false",
        failedR[0]?.json?.message?.status === "failed" && failedR[0]?.json?.accepted === false,
        JSON.stringify(failedR[0]?.json));
    const failedCmid = failedR[0].json.client_msg_id;
    const failedId = failedR[0].json.message.id;
    const byCmid = await api("GET",
        `/api/conversations/conv-main/messages?client_msg_id=${encodeURIComponent(failedCmid)}`, { token: A });
    ok("按 client_msg_id 能查回失败消息（ACK 丢失恢复）",
        byCmid.status === 200 && byCmid.json.message.id === failedId && byCmid.json.message.status === "failed");
    await waitFor(v2.events, (e) => e.type === "task" && e.task.status === "done" && e.task.id === acceptedR[0].json.task_id,
        25000, "并发轮 done");
    ok("并发只产生一个任务", (await api("GET", "/api/tasks", { token: A })).json.tasks
        .filter((t) => t.id === acceptedR[0].json.task_id).length === 1);

    const retry = await api("POST", "/api/conversations/conv-main/messages", {
        token: A, body: { content: "并发B", client_msg_id: failedCmid },
    });
    ok("失败消息可重试并复用同一条",
        retry.status === 201 && retry.json.message.id === failedId && retry.json.message.status === "accepted",
        JSON.stringify(retry.json));
    await waitFor(v2.events, (e) => e.type === "task" && e.task.status === "done" && e.task.id === retry.json.task_id,
        25000, "重试轮 done");

    const acceptedAgain = await api("POST", "/api/conversations/conv-main/messages", {
        token: A, body: { content: "并发B", client_msg_id: failedCmid },
    });
    ok("已接受消息重试不再起轮",
        acceptedAgain.status === 201 && acceptedAgain.json.task_id === null && acceptedAgain.json.message.id === failedId);

    const boom = await api("POST", "/api/conversations/conv-main/messages", { token: A, body: { content: "触发异常" } });
    ok("异常回合先被接受", boom.status === 201, JSON.stringify(boom.json));
    const boomTask = await waitFor(v2.events,
        (e) => e.type === "task" && e.task.id === boom.json.task_id && e.task.status === "failed", 20000, "boom task failed");
    ok("回合异常任务标 failed", boomTask.task.status === "failed");
    const stAfterBoom = await api("GET", "/api/agent/status", { token: A });
    ok("回合异常后 busy 释放", stAfterBoom.json.busy === false);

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

    console.log("== 媒体重放去重 ==");
    const replayFile = path.join(tmp, "replay.png");
    fs.writeFileSync(replayFile, png);
    const mediaLine = JSON.stringify({ p: replayFile, n: "重放图.png", w: "her", t: "12-07 11:36" }) + "\n";
    // 同一行追加两次，模拟 scanImages / 媒体日志把旧路径重放一遍
    fs.appendFileSync(path.join(tmp, "wechat-media.jsonl"), mediaLine + mediaLine);
    await sleep(3200);
    const replayed = await api("GET", `/api/sync?after_seq=${push.json.message.seq}`, { token: A });
    const replayCount = replayed.json.messages.filter((m) => m.content === "重放图.png").length;
    ok("旧图重放只落一条消息", replayCount === 1, `实际 ${replayCount} 条`);

    console.log("== 设备管理 ==");
    ok("设备列表 1 台", (await api("GET", "/api/devices", { token: A })).json.devices.length === 1);
    const reg = await api("POST", "/api/devices/register", { token: A, body: { push_provider: "mipush", push_token: "tok-abc" } });
    ok("更新推送 token", reg.json.device.push_provider === "mipush" && reg.json.device.push_token === "tok-abc");
    const other = await api("POST", "/api/auth/login", { body: { passphrase: TOKEN, device_name: "备用机" } });
    ok("第二台设备登录", other.status === 200);
    ok("撤销设备 200", (await api("DELETE", `/api/devices/${other.json.device.id}`, { token: A })).status === 200);
    ok("被撤销设备令牌失效", (await api("GET", "/api/conversations", { token: other.json.access_token })).status === 401);
    ok("自己这台不受影响", (await api("GET", "/api/conversations", { token: A })).status === 200);

    console.log("== 资源归属（跨用户不可见）==");
    const otherToken = "other-" + crypto.randomBytes(8).toString("hex");
    const otherHash = crypto.createHash("sha256").update(otherToken).digest("hex");
    const otherDevId = "dev-other-" + crypto.randomBytes(4).toString("hex");
    const odb = new DatabaseSync(dbFile);
    odb.prepare(`INSERT INTO devices (id, user_id, device_name, platform, created_at) VALUES (?, ?, ?, ?, ?)`)
        .run(otherDevId, "other", "别人的手机", "android", Date.now());
    odb.prepare(`INSERT INTO auth_tokens (id, device_id, kind, token_hash, expires_at, created_at) VALUES (?, ?, ?, ?, ?, ?)`)
        .run("tok-" + otherDevId, otherDevId, "access", otherHash, Date.now() + 3600_000, Date.now());
    odb.close();
    const oConv = await api("GET", "/api/conversations", { token: otherToken });
    ok("别的用户看不到我的会话", oConv.status === 200 && !oConv.json.conversations.some((c) => c.id === "conv-main"));
    ok("别的用户读不到我的消息",
        (await api("GET", "/api/conversations/conv-main/messages", { token: otherToken })).status === 404);
    ok("别的用户不能往我的会话发消息",
        (await api("POST", "/api/conversations/conv-main/messages", { token: otherToken, body: { content: "越权" } })).status === 404);
    ok("别的用户读不到我的任务", (await api("GET", `/api/tasks/${taskId}`, { token: otherToken })).status === 404);
    ok("别的用户不能标记我的消息已读",
        (await api("POST", `/api/messages/${agentMsg.message.id}/read`, { token: otherToken })).status === 404);
    ok("别的用户 sync 没有我的消息",
        (await api("GET", "/api/sync?after_seq=0", { token: otherToken })).json.messages.length === 0);
    const oDevices = await api("GET", "/api/devices", { token: otherToken });
    ok("别的用户设备列表只有自己的", oDevices.json.devices.length === 1 && oDevices.json.devices[0].id === otherDevId);
    const vOther = await wsOpen(`ws://127.0.0.1:${PORT}/ws/v2`, { token: otherToken });
    await waitFor(vOther.events, (e) => e.type === "hello", 5000, "other hello");
    vOther.ws.send(JSON.stringify({ type: "read", conversation_id: "conv-main", up_to_seq: 999999 }));
    const wsDenied = await waitFor(vOther.events, (e) => e.type === "error", 3000, "跨用户 read 被拒");
    ok("WS 跨用户 read 被拒", wsDenied.code === "not_found");
    vOther.ws.close();

    console.log("== 同步可靠性：分页 / 重放 / 多设备 / 断线 ==");
    const syncPages = async (after, { limit = 100, token = A } = {}) => {
        const out = [];
        let cursor = after;
        for (let i = 0; i < 60; i++) {
            const r = await api("GET", `/api/sync?after_seq=${cursor}&limit=${limit}`, { token });
            if (r.status !== 200) throw new Error(`sync ${r.status}: ${r.text.slice(0, 200)}`);
            out.push(...r.json.messages);
            if (!r.json.messages.length || !r.json.has_more) break;
            cursor = r.json.messages.at(-1).seq;
        }
        return out;
    };

    const conv2R = await api("POST", "/api/conversations", { token: A, body: { title: "分页测试" } });
    const conv2 = conv2R.json.conversation.id;
    const pageBase = (await api("GET", "/api/health")).json.latest_seq;
    const sdb = new DatabaseSync(dbFile);
    const insMsg = sdb.prepare(`INSERT INTO messages
        (id, conversation_id, agent_id, sender, message_type, content, metadata, client_msg_id, status, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
    for (let i = 0; i < 500; i++) {
        insMsg.run(`pg-${Date.now()}-${i}`, i % 2 ? conv2 : "conv-main", "fairy-a", "agent", "text",
            `分页-${i}`, null, null, "accepted", Date.now() + i);
    }
    sdb.close();

    const allPaged = await syncPages(0, { limit: 100 });
    ok("500 条历史分页同步完整", allPaged.filter((m) => m.content?.startsWith("分页-")).length === 500);
    ok("跨会话交错不漏", allPaged.some((m) => m.conversation_id === conv2) &&
        allPaged.some((m) => m.conversation_id === "conv-main"));
    ok("同步结果按 seq 升序", allPaged.every((m, i) => i === 0 || m.seq > allPaged[i - 1].seq));
    ok("同步结果 id 无重复", new Set(allPaged.map((m) => m.id)).size === allPaged.length);

    const pageA = await api("GET", `/api/sync?after_seq=${pageBase}&limit=100`, { token: A });
    const pageB = await api("GET", `/api/sync?after_seq=${pageBase}&limit=100`, { token: A });
    ok("重复拉同一页返回同一批", JSON.stringify(pageA.json.messages.map((m) => m.id)) ===
        JSON.stringify(pageB.json.messages.map((m) => m.id)));

    // 第一页成功后模拟断网；服务端在分页途中又产生 3 条，恢复后必须从游标续上
    const firstPage = pageA.json.messages;
    const resumeFrom = firstPage.at(-1).seq;
    const edb = new DatabaseSync(dbFile);
    const insExtra = edb.prepare(`INSERT INTO messages
        (id, conversation_id, agent_id, sender, message_type, content, metadata, client_msg_id, status, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
    for (let i = 0; i < 3; i++) {
        insExtra.run(`pg-extra-${Date.now()}-${i}`, conv2, "fairy-a", "agent", "text",
            `分页-新增-${i}`, null, null, "accepted", Date.now() + i);
    }
    edb.close();
    const resumed = await syncPages(resumeFrom, { limit: 100 });
    ok("中断后从游标续传不漏页", resumed.length >= 403 && resumed.every((m) => m.seq > resumeFrom));
    ok("分页期间新增消息也能收到", [0, 1, 2].every((i) => resumed.some((m) => m.content === `分页-新增-${i}`)));
    ok("续传不会重复第一页", resumed.every((m) => !firstPage.some((f) => f.id === m.id)));

    v2.ws.send(JSON.stringify({ type: "sync", after_seq: 0, limit: 500 }));
    const wsSync = await waitFor(v2.events, (e) => e.type === "sync", 10000, "ws sync");
    const httpPage = await api("GET", "/api/sync?after_seq=0&limit=500", { token: A });
    ok("WS sync 与 HTTP sync 返回同一批",
        JSON.stringify(wsSync.messages.map((m) => m.id)) === JSON.stringify(httpPage.json.messages.map((m) => m.id)));

    const devB = await api("POST", "/api/auth/login", { body: { passphrase: TOKEN, device_name: "第二台手机" } });
    const B = devB.json.access_token;
    const aAll = await syncPages(0, { limit: 200, token: A });
    const bAll = await syncPages(0, { limit: 200, token: B });
    ok("两台设备各自从 0 同步拿到同一批",
        aAll.length === bAll.length && new Set(aAll.map((m) => m.id)).size === new Set(bAll.map((m) => m.id)).size);

    // 手机断网：关掉 WS，期间产生她的回复 + 电脑端主动消息
    v2.ws.close();
    await sleep(300);
    const beforeOffline = (await api("GET", "/api/health")).json.latest_seq;
    const offlineSent = await api("POST", `/api/conversations/${conv2}/messages`, {
        token: A, body: { content: "断线期间发的一条" },
    });
    ok("断线期间发消息被接受", offlineSent.status === 201 && !!offlineSent.json.task_id);
    await api("POST", "/api/agent/push", {
        body: { text: "电脑端补一条", priority: "NORMAL", category: "agent_message" },
    });
    let offTask = null;
    for (let i = 0; i < 240 && !offTask; i++) {
        const r = await api("GET", `/api/tasks/${offlineSent.json.task_id}`, { token: A });
        if (r.json?.task && r.json.task.status !== "running") offTask = r.json.task;
        else await sleep(150);
    }
    ok("断线期间的任务最终完成", offTask?.status === "done", offTask?.status);
    const v2b = await wsOpen(`ws://127.0.0.1:${PORT}/ws/v2`, { token: A });
    await waitFor(v2b.events, (e) => e.type === "hello", 5000, "reconnect hello");
    const recovered = await syncPages(beforeOffline, { limit: 50 });
    ok("重连补齐断线期间她的回复",
        recovered.some((m) => m.conversation_id === conv2 && m.sender === "agent" && m.seq > offlineSent.json.message.seq));
    ok("重连补齐电脑端主动消息", recovered.some((m) => m.content === "电脑端补一条"));
    const tasksNow = (await api("GET", "/api/tasks", { token: A })).json.tasks;
    ok("已完成任务不会因重连重复执行",
        tasksNow.filter((t) => t.id === offlineSent.json.task_id).length === 1 &&
        tasksNow.find((t) => t.id === offlineSent.json.task_id).steps === offTask.steps);
    v2b.ws.close();

    console.log("== refresh / logout ==");
    const rf = await api("POST", "/api/auth/refresh", { body: { refresh_token: login.json.refresh_token } });
    ok("refresh 换新令牌", rf.status === 200 && rf.json.access_token !== A);
    ok("旧 refresh 作废", (await api("POST", "/api/auth/refresh", { body: { refresh_token: login.json.refresh_token } })).status === 401);
    ok("新 access 可用", (await api("GET", "/api/conversations", { token: rf.json.access_token })).status === 200);
    const devR = await api("POST", "/api/auth/login", { body: { passphrase: TOKEN, device_name: "并发刷新机" } });
    const [rr1, rr2] = await Promise.all([
        api("POST", "/api/auth/refresh", { body: { refresh_token: devR.json.refresh_token } }),
        api("POST", "/api/auth/refresh", { body: { refresh_token: devR.json.refresh_token } }),
    ]);
    ok("同一 refresh 并发只成功一个",
        [rr1.status, rr2.status].sort().join(",") === "200,401", `status=${rr1.status}/${rr2.status}`);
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
