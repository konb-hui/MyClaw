/**
 * 一次性补丁：把 MyClaw 挂到 server.mjs 上（2026-12-05）。
 * 每一步都做锚点断言：找不到或出现多次就退出，不做半吊子改动。
 * 跑：node backend/patch-server.mjs [--apply]
 * 目标文件按 FAIRY_HOME / ACP_WS_SERVER 解析，见 docs/CONFIG.md。
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

function loadDotEnv(file) {
    try { process.loadEnvFile(file); } catch { /* 没有这个文件就跳过 */ }
}

/** 优先级：FAIRY_HOME > 仓库根目录 .env > myclaw.config.json。 */
function resolveFairyHome() {
    const here = path.dirname(fileURLToPath(import.meta.url));
    loadDotEnv(path.join(here, "..", ".env"));
    loadDotEnv(path.join(process.cwd(), ".env"));
    const fromEnv = (process.env.FAIRY_HOME || "").trim();
    if (fromEnv) return path.resolve(fromEnv);

    for (const file of [
        process.env.MYCLAW_CONFIG,
        path.join(here, "..", "myclaw.config.json"),
        path.join(process.cwd(), "myclaw.config.json"),
    ].filter(Boolean)) {
        try {
            const cfg = JSON.parse(fs.readFileSync(file, "utf-8"));
            const value = String(cfg.fairyHome || cfg.FAIRY_HOME || "").trim();
            if (value) return path.resolve(path.dirname(file), value);
        } catch { /* 继续找下一个 */ }
    }
    console.error([
        "找不到 Fairy 数据目录。请设置 FAIRY_HOME，或在仓库根目录放 .env / myclaw.config.json。",
        "详见 docs/CONFIG.md。",
    ].join("\n"));
    process.exit(1);
}

const APPLY = process.argv.includes("--apply");
const FAIRY_HOME = resolveFairyHome();
const P = process.env.ACP_WS_SERVER || path.join(FAIRY_HOME, "tools", "acp-ws", "server.mjs");
const STORAGE = path.join(FAIRY_HOME, "storage");
const jsString = (value) => JSON.stringify(value);
let s = fs.readFileSync(P, "utf-8");
const applied = [];

function replaceOnce(from, to, label) {
    const i = s.indexOf(from);
    if (i < 0) { console.error("✗ 锚点没找到:", label); process.exit(1); }
    if (s.indexOf(from, i + 1) >= 0) { console.error("✗ 锚点出现多次:", label); process.exit(1); }
    s = s.slice(0, i) + to + s.slice(i + from.length);
    applied.push(label);
}

/** 把一段路由块搬成独立函数：去掉首行 if 与末行 }，整体退 4 格。 */
function extractBlock({ startAnchor, endAnchor, decl, dropLineIncludes = null, label }) {
    const i = s.indexOf(startAnchor);
    if (i < 0) { console.error("✗ 块起点没找到:", label); process.exit(1); }
    const j = s.indexOf(endAnchor, i);
    if (j < 0) { console.error("✗ 块终点没找到:", label); process.exit(1); }
    const block = s.slice(i, j).replace(/\s+$/, "");
    let lines = block.split("\n");
    lines = lines.slice(1, -1); // 去 if 行与收尾 }
    if (dropLineIncludes) lines = lines.filter((l) => !l.includes(dropLineIncludes));
    const body = lines.map((l) => (l.startsWith("    ") ? l.slice(4) : l)).join("\n");
    return { fn: `${decl}\n${body}\n}\n`, start: i, end: j };
}

/* ── 1. import ── */
// 不写死桥接路径：直接跟在本文件已有的 scrubInternalTerms import 后面。
const bridgeImport = s.match(/^import \{ scrubInternalTerms \} from "file:[^"\n]+";$/m);
if (!bridgeImport) { console.error("✗ 找不到 scrubInternalTerms 的 import"); process.exit(1); }
if (!s.includes('from "./myclaw/index.mjs"')) {
    s = s.replace(bridgeImport[0], `${bridgeImport[0]}\nimport { createMyClaw } from "./myclaw/index.mjs";`);
    applied.push("import createMyClaw");
}

/* ── 2. 常量 ── */
replaceOnce(
    `const THUMB_PARALLEL = 2;`,
    `const THUMB_PARALLEL = 2;

/* ── MyClaw：原生 App 的统一消息服务（设备凭证 / 消息表 / /api/* / /ws/v2）── */
const MYCLAW_DB = process.env.ACP_WS_MYCLAW_DB ?? ${jsString(path.join(STORAGE, "myclaw.db"))};
const MYCLAW_PUSH = process.env.ACP_WS_MYCLAW_PUSH ?? ${jsString(path.join(STORAGE, "myclaw-push"))};
const LIVE_VIEW_BASE = process.env.ACP_WS_LIVEVIEW ?? "http://127.0.0.1:7077";
const LIVE_VIEW_TOKEN_FILE = process.env.ACP_WS_LIVEVIEW_TOKEN ?? ${jsString(path.join(STORAGE, ".live-view-token"))};
// 看板口令只在服务端读一次，用来代理 /api/dashboard/*，不外泄给客户端。
let liveViewToken = "";
try { liveViewToken = fs.readFileSync(LIVE_VIEW_TOKEN_FILE, "utf-8").trim(); } catch { /* 看板没起 */ }
let myclaw = null;`,
    "MyClaw 常量",
);

/* ── 3. authed 支持设备凭证 ── */
replaceOnce(
    `function authed(req, url) {
    if (url.searchParams.get("k") === TOKEN) return true;
    return req.headers.authorization === \`Bearer \${TOKEN}\`;
}`,
    `function authed(req, url) {
    if (url.searchParams.get("k") === TOKEN) return true;
    const h = String(req.headers.authorization || "");
    if (h === \`Bearer \${TOKEN}\`) return true;
    // MyClaw 设备凭证：App 用自己的 access token 拿媒体、上传
    if (!myclaw) return false;
    const raw = /^Bearer\\s+/i.test(h) ? h.replace(/^Bearer\\s+/i, "").trim() : (url.searchParams.get("access_token") || "");
    return !!(raw && myclaw.verifyAccess(raw));
}`,
    "authed 支持设备凭证",
);

/* ── 4. 媒体 / 上传 搬成函数 ── */
const media = extractBlock({
    startAnchor: `    if (req.method === "GET" && url.pathname.startsWith("/media/")) {`,
    endAnchor: `    if (req.method === "POST" && url.pathname === "/upload") {`,
    decl: `/** 读媒体：?w= 缩略图、ETag/304、dl=1 下载。所有分支都会给出响应。 */\nasync function serveMedia(req, res, url, id) {`,
    dropLineIncludes: `const id = url.pathname.slice("/media/".length);`,
    label: "media 块",
});
s = s.slice(0, media.start)
    + `    if (req.method === "GET" && url.pathname.startsWith("/media/")) {\n        await serveMedia(req, res, url, url.pathname.slice("/media/".length));\n        return;\n    }\n\n`
    + s.slice(media.end);
applied.push("media 路由改为调用 serveMedia");

const upload = extractBlock({
    startAnchor: `    if (req.method === "POST" && url.pathname === "/upload") {`,
    endAnchor: `    if (url.pathname === "/favicon.ico")`,
    decl: `/** 上传：裸 body 流，X-File-Name 记文件名，Content-Type 记 mime。 */\nfunction handleUpload(req, res) {`,
    label: "upload 块",
});
s = s.slice(0, upload.start)
    + `    if (req.method === "POST" && url.pathname === "/upload") {\n        handleUpload(req, res);\n        return;\n    }\n\n`
    + s.slice(upload.end);
applied.push("upload 路由改为调用 handleUpload");

/* ── 5. 回合钩子 ── */
replaceOnce(
    `            if (turn) turn.reply += t;
            setStatus({ lastEventAt: Date.now() });
            broadcast({ type: "delta", text: t });`,
    `            if (turn) turn.reply += t;
            setStatus({ lastEventAt: Date.now() });
            myclaw?.hooks.onDelta(t);
            broadcast({ type: "delta", text: t });`,
    "hook: delta",
);
replaceOnce(
    `            broadcast({ type: "tool", id: toolId, title: ev.title, status, detail: ev.detail });`,
    `            myclaw?.hooks.onTool({ id: toolId, title: ev.title, status, detail: ev.detail });
            broadcast({ type: "tool", id: toolId, title: ev.title, status, detail: ev.detail });`,
    "hook: tool",
);
// 两处 thought 广播缩进不同、互为子串，所以各自带上前面那行做锚点
replaceOnce(
    `                    turn.thoughtTimer = null;
                    turn.thoughtSentAt = Date.now();
                    broadcast({ type: "thought", text: turn.thought });`,
    `                    turn.thoughtTimer = null;
                    turn.thoughtSentAt = Date.now();
                    myclaw?.hooks.onThought(turn.thought);
                    broadcast({ type: "thought", text: turn.thought });`,
    "hook: thought（尾刀）",
);
replaceOnce(
    `            if (now - (turn.thoughtSentAt || 0) > 350) {
                turn.thoughtSentAt = now;
                broadcast({ type: "thought", text: turn.thought });`,
    `            if (now - (turn.thoughtSentAt || 0) > 350) {
                turn.thoughtSentAt = now;
                myclaw?.hooks.onThought(turn.thought);
                broadcast({ type: "thought", text: turn.thought });`,
    "hook: thought（限频）",
);
replaceOnce(
    `    if (isError) { broadcast({ type: "error", message: raw || "出错了" }); return; }
    const { text: reply, images } = splitDeliverAssets(raw);`,
    `    if (isError) {
        myclaw?.hooks.onTurnEnd({ text: raw, isError: true, stopReason: res?.stopReason || "", thought: t.thought });
        broadcast({ type: "error", message: raw || "出错了" });
        return;
    }
    const { text: reply, images } = splitDeliverAssets(raw);
    myclaw?.hooks.onTurnEnd({ text: reply, isError: false, stopReason: res?.stopReason || "", thought: t.thought });`,
    "hook: turnEnd（成功/失败分开，App 里不要 deliver-assets 标记）",
);
replaceOnce(
    `        const id = registerMedia(p, name, mimeOf(p));
        broadcast({ type: "image", url: \`/media/\${id}?k=\${TOKEN}\`, who: "her", ts: beijingStamp().slice(5, 16), text: name });`,
    `        const id = registerMedia(p, name, mimeOf(p));
        myclaw?.hooks.onMedia({ kind: "image", mediaId: id, name, mime: mimeOf(p), who: "her", ts: beijingStamp().slice(5, 16) });
        broadcast({ type: "image", url: \`/media/\${id}?k=\${TOKEN}\`, who: "her", ts: beijingStamp().slice(5, 16), text: name });`,
    "hook: scanImages 产图",
);
replaceOnce(
    `    if (/^image\\//.test(mime)) broadcast({ type: "image", url, ts: String(o.t || ""), who, text: name });
    else broadcast({ type: "file", url, name, ts: String(o.t || ""), who });`,
    `    if (/^image\\//.test(mime)) broadcast({ type: "image", url, ts: String(o.t || ""), who, text: name });
    else broadcast({ type: "file", url, name, ts: String(o.t || ""), who });
    myclaw?.hooks.onMedia({ kind: /^image\\//.test(mime) ? "image" : "file", mediaId: id, name, mime, who, ts: String(o.t || "") });`,
    "hook: 归档媒体（微信桥/手机上传）",
);

/* ── 6. startTurn 抽出来，网页与 App 共用 ── */
replaceOnce(
    `async function handleClient(ws, data) {
    let m; try { m = JSON.parse(data.toString()); } catch { return; }
    if (m.type === "prompt") {
        if (turn) { ws.send(JSON.stringify({ type: "busy" })); return; }
        const text = String(m.text ?? "").trim();
        const files = Array.isArray(m.files) ? m.files : [];
        await ensureSession();
        const blocks = [];
        const userSaid = text || "[发来文件]";
        appendHistory("对方", text || \`［从手机发来 \${files.length} 个文件］\`).catch(() => { });
        for (const b of buildPrelude(userSaid.slice(0, 400))) blocks.push({ type: "text", text: b });
        if (text) blocks.push({ type: "text", text });
        for (const f of files) {
            const item = media.get(String(f.id));
            if (!item) continue;
            const mime = item.mime || mimeOf(item.path);
            const size = fs.statSync(item.path).size;
            appendMediaLog("user", item.path, item.name);
            if (mime.startsWith("image/") && size <= MAX_INLINE_IMAGE) {
                const data64 = fs.readFileSync(item.path).toString("base64");
                blocks.push({ type: "text", text: \`【对方从手机发来一张图片，文件名 \${item.name}。】\` });
                blocks.push({ type: "image", mimeType: mime, data: data64 });
            } else {
                blocks.push({ type: "text", text: \`【对方从手机发来文件：\${item.path}（\${item.name}，\${mime}）。需要的话用你的工具读它。】\` });
            }
        }
        const id = nextId++;
        toolNames = new Map();
        turn = { id, reply: "", startedAt: Date.now(), toolRaw: [], thought: "", thoughtSentAt: 0, tools: [] };
        setStatus({ busy: true, startedAt: Date.now(), turnId: id, lastEventAt: Date.now(), replyChars: 0, thought: "", tools: [] }, true);
        log(\`phone turn \${id}「\${userSaid.slice(0, 40)}」files=\${files.length}\`);
        writeAgent({ jsonrpc: "2.0", id, method: "session/prompt", params: { sessionId, prompt: blocks } });
        // 响应由 onAgentMessage 收（id 不在 pending 里），这里单独挂一个等待
        pending.set(id, {
            resolve: (res) => finishTurn(null, false, res),
            reject: (err) => finishTurn(err.message || "出错了", true),
        });
        return;
    }
    if (m.type === "cancel") {
        if (turn) writeAgent({ jsonrpc: "2.0", method: "session/cancel", params: { sessionId } });
        return;
    }
}`,
    `/**
 * 起一轮：网页（source=web）与 App（source=app）共用同一条 ACP 会话。
 * 返回 { ok:true, turnId, task } 或 { ok:false, reason:"busy" }。
 */
async function startTurn({ text, files = [], source = "web", conversationId = "conv-main", userMessageId = null }) {
    if (turn) return { ok: false, reason: "busy" };
    const cleanText = String(text ?? "").trim();
    const fileList = Array.isArray(files) ? files : [];
    await ensureSession();
    const blocks = [];
    const userSaid = cleanText || "[发来文件]";
    appendHistory("对方", cleanText || \`［从手机发来 \${fileList.length} 个文件］\`).catch(() => { });
    for (const b of buildPrelude(userSaid.slice(0, 400))) blocks.push({ type: "text", text: b });
    if (cleanText) blocks.push({ type: "text", text: cleanText });
    const resolved = [];
    for (const f of fileList) {
        const item = media.get(String(f.id));
        if (!item) continue;
        const mime = item.mime || mimeOf(item.path);
        const size = fs.statSync(item.path).size;
        appendMediaLog("user", item.path, item.name);
        resolved.push({ id: String(f.id), name: item.name, mime });
        if (mime.startsWith("image/") && size <= MAX_INLINE_IMAGE) {
            const data64 = fs.readFileSync(item.path).toString("base64");
            blocks.push({ type: "text", text: \`【对方从手机发来一张图片，文件名 \${item.name}。】\` });
            blocks.push({ type: "image", mimeType: mime, data: data64 });
        } else {
            blocks.push({ type: "text", text: \`【对方从手机发来文件：\${item.path}（\${item.name}，\${mime}）。需要的话用你的工具读它。】\` });
        }
    }
    const id = nextId++;
    toolNames = new Map();
    turn = { id, reply: "", startedAt: Date.now(), toolRaw: [], thought: "", thoughtSentAt: 0, tools: [] };
    setStatus({ busy: true, startedAt: Date.now(), turnId: id, lastEventAt: Date.now(), replyChars: 0, thought: "", tools: [] }, true);
    log(\`phone turn \${id}「\${userSaid.slice(0, 40)}」files=\${fileList.length} source=\${source}\`);
    const hook = myclaw?.hooks.onTurnStart({
        turnId: id, text: cleanText, files: resolved, source, conversationId, userMessageId,
    });
    writeAgent({ jsonrpc: "2.0", id, method: "session/prompt", params: { sessionId, prompt: blocks } });
    // 响应由 onAgentMessage 收（id 不在 pending 里），这里单独挂一个等待
    pending.set(id, {
        resolve: (res) => finishTurn(null, false, res),
        reject: (err) => finishTurn(err.message || "出错了", true),
    });
    return { ok: true, turnId: id, task: hook?.task ?? null };
}

async function handleClient(ws, data) {
    let m; try { m = JSON.parse(data.toString()); } catch { return; }
    if (m.type === "prompt") {
        const r = await startTurn({ text: m.text, files: m.files, source: "web" });
        if (!r.ok) ws.send(JSON.stringify({ type: "busy" }));
        return;
    }
    if (m.type === "cancel") {
        if (turn) {
            myclaw?.hooks.onCancel();
            writeAgent({ jsonrpc: "2.0", method: "session/cancel", params: { sessionId } });
        }
        return;
    }
}`,
    "startTurn 抽出 + handleClient 复用",
);

/* ── 7. 装配 + /api 分发 + /ws/v2 ── */
replaceOnce(
    `const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, \`http://\${HOST}:\${PORT}\`);
    if (!authed(req, url)) {`,
    `/* ── MyClaw 装配 ── */
myclaw = createMyClaw({
    dbPath: MYCLAW_DB,
    pushDir: MYCLAW_PUSH,
    sharedToken: TOKEN,
    log,
    dashboard: { base: LIVE_VIEW_BASE, token: liveViewToken },
    startTurn,
    cancelTurn: () => { if (turn) writeAgent({ jsonrpc: "2.0", method: "session/cancel", params: { sessionId } }); },
    agentStatus: () => ({
        busy: !!turn,
        startedAt: turn ? turn.startedAt : null,
        turnId: turn ? turn.id : null,
        thought: turn ? turn.thought : "",
        tools: turn ? turn.tools.slice(-30) : [],
    }),
    handleUpload,
    serveMedia,
});
if (!liveViewToken) log("[myclaw] 没读到看板口令，/api/dashboard/* 暂不可用");

${media.fn}
${upload.fn}
const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, \`http://\${HOST}:\${PORT}\`);
    if (myclaw && url.pathname.startsWith("/api/")) { await myclaw.handleHttp(req, res, url); return; }
    if (!authed(req, url)) {`,
    "MyClaw 装配 + /api 分发",
);

replaceOnce(
    `server.on("upgrade", (req, socket, head) => {
    const url = new URL(req.url, \`http://\${HOST}:\${PORT}\`);
    if (url.pathname !== "/ws" || !authed(req, url)) {`,
    `server.on("upgrade", (req, socket, head) => {
    const url = new URL(req.url, \`http://\${HOST}:\${PORT}\`);
    if (myclaw && url.pathname === "/ws/v2") { myclaw.handleUpgrade(req, socket, head, url); return; }
    if (url.pathname !== "/ws" || !authed(req, url)) {`,
    "/ws/v2 upgrade",
);

replaceOnce(
    `    log(\`history=\${HISTORY_FILE} ledger=\${LEDGER_DIR} files=\${FILES_DIR} wechat-media=\${WECHAT_MEDIA_LOG}\`);`,
    `    log(\`history=\${HISTORY_FILE} ledger=\${LEDGER_DIR} files=\${FILES_DIR} wechat-media=\${WECHAT_MEDIA_LOG}\`);
    log(\`[myclaw] db=\${MYCLAW_DB} push=\${MYCLAW_PUSH} dashboard=\${liveViewToken ? "on" : "off"}\`);`,
    "启动日志",
);

replaceOnce(
    `process.on("SIGINT", () => { try { child?.kill(); } catch { /* ignore */ } process.exit(0); });`,
    `process.on("SIGINT", () => {
    try { child?.kill(); } catch { /* ignore */ }
    try { myclaw?.close(); } catch { /* ignore */ }
    process.exit(0);
});`,
    "SIGINT 收尾",
);

console.log(`共 ${applied.length} 处改动：`);
for (const a of applied) console.log("  ·", a);

if (APPLY) {
    fs.copyFileSync(P, P + ".bak-myclaw-20261205");
    fs.writeFileSync(P, s);
    console.log(`\n已写入 ${P}（备份 ${P}.bak-myclaw-20261205）`);
} else {
    console.log("\n（dry-run，没写盘；确认后加 --apply）");
}
