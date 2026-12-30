/**
 * MyClaw REST 接口（/api/*）。
 * 约定：成功 2xx + JSON；失败 {error, code?}。所有写接口都做输入校验。
 */
import os from "node:os";
import fs from "node:fs";
import * as store from "./store.mjs";
import { PROTOCOL } from "./service.mjs";

const MAX_JSON = 1_000_000;

export function createHttpRoutes(svc, ctx) {
    const { db, auth } = svc;
    const log = ctx.log || (() => {});

    const send = (res, code, obj) => {
        const s = JSON.stringify(obj);
        res.writeHead(code, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
        res.end(s);
    };
    const fail = (res, code, error, extra = {}) => send(res, code, { error, ...extra });
    const isLoopback = (ip) => ip === "127.0.0.1" || ip === "::1" || ip === "::ffff:127.0.0.1";
    const TRUST_PROXY = ["1", "true", "yes"].includes(String(process.env.ACP_WS_TRUST_PROXY || "").toLowerCase());
    /**
     * 真实客户端 IP：
     * - 只有「本机回环」或显式 ACP_WS_TRUST_PROXY=1 时才信任 X-Forwarded-For，
     *   避免公网客户端伪造 XFF 绕过登录限流。
     * - 反向代理（cloudflared / nginx 本机转发）请设 ACP_WS_TRUST_PROXY=1。
     * - 注意：反向代理的 access log 可能记下 Authorization 头，部署时应关闭或脱敏，
     *   本服务已不再接受 URL Query 传递 access_token。
     */
    function clientIp(req) {
        const remote = req.socket.remoteAddress || "?";
        if (TRUST_PROXY || isLoopback(remote)) {
            const xff = String(req.headers["x-forwarded-for"] || "").split(",")[0].trim();
            if (xff) return xff;
        }
        return remote;
    }

    function bearer(req) {
        const h = req.headers.authorization || "";
        if (/^Bearer\s+/i.test(h)) return h.replace(/^Bearer\s+/i, "").trim();
        return "";
    }
    function needAuth(req, res) {
        const device = auth.verifyAccess(bearer(req));
        if (!device) { fail(res, 401, "登录已失效，请重新登录", { code: "unauthorized" }); return null; }
        return device;
    }
    /** 资源归属：不属于当前设备用户的会话一律按不存在处理，避免枚举。 */
    function convFor(device, convId, res) {
        const conv = store.getConversation(db, convId);
        if (!conv || conv.user_id !== device.user_id) {
            fail(res, 404, "会话不存在", { code: "not_found" });
            return null;
        }
        return conv;
    }
    function readJson(req) {
        return new Promise((resolve, reject) => {
            const chunks = [];
            let size = 0;
            req.on("data", (c) => {
                size += c.length;
                if (size > MAX_JSON) { reject(new Error("请求体太大")); req.destroy(); return; }
                chunks.push(c);
            });
            req.on("end", () => {
                const raw = Buffer.concat(chunks).toString("utf-8").trim();
                if (!raw) { resolve({}); return; }
                try { resolve(JSON.parse(raw)); } catch { reject(new Error("JSON 解析失败")); }
            });
            req.on("error", reject);
        });
    }
    const int = (v, d, min, max) => {
        // 注意：Number(null) 是 0，不是「没给」——不挡一下，缺省 limit 会变成 1。
        if (v == null || v === "") return d;
        const n = Number(v);
        if (!Number.isFinite(n)) return d;
        return Math.min(max, Math.max(min, Math.floor(n)));
    };
    const str = (v, max) => (v == null ? "" : String(v).trim().slice(0, max));

    /* ───────────── 发消息 ───────────── */

    async function sendMessage(req, res, convId, device) {
        let body;
        try { body = await readJson(req); } catch (e) { return fail(res, 400, e.message); }
        const files = Array.isArray(body.files)
            ? body.files.slice(0, 8).map((f) => ({ id: str(f?.id, 64), name: str(f?.name, 120), mime: str(f?.mime, 80) })).filter((f) => f.id)
            : [];
        const r = await svc.sendUserMessage({
            convId,
            content: str(body.content, 8000),
            files,
            clientMsgId: body.client_msg_id ? str(body.client_msg_id, 80) : null,
            deviceId: device.id,
            source: "app",
            userId: device.user_id,
        });
        if (!r.ok) {
            return fail(res, r.status || 400, r.error, {
                code: r.code, accepted: r.accepted, message: r.message, retry_after: r.retry_after,
                client_msg_id: r.client_msg_id ?? (body.client_msg_id || null),
            });
        }
        return send(res, 201, {
            accepted: true, message: r.message, task_id: r.task?.id ?? null,
            client_msg_id: r.client_msg_id ?? (body.client_msg_id || null),
        });
    }

    /* ───────────── 看板代理 ───────────── */

    async function proxyDashboard(res, pathname, { method = "GET", body = null, query = "" } = {}) {
        const base = ctx.dashboard?.base;
        if (!base) return fail(res, 503, "看板未配置", { code: "dashboard_off" });
        const token = ctx.dashboard?.token || "";
        const url = `${base}${pathname}${query ? `?${query}` : ""}${token ? `${query ? "&" : "?"}k=${encodeURIComponent(token)}` : ""}`;
        const headers = {};
        if (token) headers["x-live-token"] = token;
        if (body) headers["content-type"] = "application/json";
        try {
            const up = await fetch(url, { method, headers, body: body ? JSON.stringify(body) : undefined });
            if (up.status === 401 || up.status === 403) {
                // 看板口令没读到或不匹配：别把它的 401 原样透给 App，App 会当成自己登录失效。
                return fail(res, 503, "看板口令不匹配或未配置", { code: "dashboard_auth" });
            }
            const buf = Buffer.from(await up.arrayBuffer());
            res.writeHead(up.status, {
                "Content-Type": up.headers.get("content-type") || "application/octet-stream",
                "Cache-Control": "no-store",
                "Content-Length": buf.length,
            });
            res.end(buf);
        } catch (err) {
            log(`[myclaw] 看板代理失败 ${pathname}: ${err.message}`);
            fail(res, 502, "看板连不上", { code: "dashboard_unreachable" });
        }
    }

    /* ───────────── 生图任务代理 ───────────── */

    // 生图服务配置路径：部署时用环境变量 IMAGE_API_CONFIG 指向本机 config.json，不把本机路径写进仓库。
    const IMAGE_CFG = process.env.IMAGE_API_CONFIG || "image_api/config.json";
    function imageApiCfg() {
        try {
            const c = JSON.parse(fs.readFileSync(IMAGE_CFG, "utf8"));
            return { base: `http://127.0.0.1:${c.port || 8190}`, key: c.apiKey || "" };
        } catch { return null; }
    }
    async function proxyImageApi(res, pathname, { method = "GET", body = null } = {}) {
        const cfg = imageApiCfg();
        if (!cfg) return fail(res, 503, "生图服务未配置", { code: "image_off" });
        try {
            const headers = { "x-api-key": cfg.key };
            const init = { method, headers };
            if (body !== null) {
                headers["content-type"] = "application/json";
                init.body = JSON.stringify(body);
            }
            const up = await fetch(cfg.base + pathname, init);
            const buf = Buffer.from(await up.arrayBuffer());
            res.writeHead(up.status, {
                "Content-Type": up.headers.get("content-type") || "application/json; charset=utf-8",
                "Cache-Control": "no-store",
                "Content-Length": buf.length,
            });
            res.end(buf);
        } catch (err) {
            log(`[myclaw] 生图代理失败 ${pathname}: ${err.message}`);
            fail(res, 502, "生图服务连不上", { code: "image_unreachable" });
        }
    }

    /* ───────────── 路由 ───────────── */

    return async function handleHttp(req, res, url) {
        const p = url.pathname;
        const m = req.method;
        if (!p.startsWith("/api/")) return false;

        try {
            /* 健康检查：不需要凭证，App「连接测试」用 */
            if (m === "GET" && p === "/api/health") {
                return send(res, 200, {
                    ok: true, service: "myclaw", protocol: PROTOCOL,
                    server_time: Date.now(), latest_seq: store.latestSeq(db),
                }), true;
            }

            /* 报当前直连地址：App 用固定域名当「问路的」，开机先问这里拿最新的
               公网 IPv6 / 局域网 IPv4，再自己切过去直连。不需要凭证（还没登录）。 */
            if (m === "GET" && p === "/api/endpoint") {
                const port = Number(process.env.ACP_WS_PORT ?? 7317);
                const direct = [];   // 公网 IPv6 直连（外网/同网都用得上）
                const lan = [];      // 局域网 IPv4（同 WiFi 用）
                for (const addrs of Object.values(os.networkInterfaces())) {
                    for (const a of addrs || []) {
                        if (a.family === "IPv6" && !a.internal && !/^fe80/i.test(a.address)) {
                            direct.push(`http://[${a.address}]:${port}`);
                        } else if (a.family === "IPv4" && !a.internal) {
                            lan.push(`http://${a.address}:${port}`);
                        }
                    }
                }
                // 去重，且把 IPv6 里更稳定的全局单播排前面（临时地址也保留兜底）
                const uniq = (arr) => [...new Set(arr)];
                return send(res, 200, {
                    ok: true, service: "myclaw", protocol: PROTOCOL, port,
                    direct: uniq(direct), lan: uniq(lan),
                }), true;
            }

            /* 认证 */
            if (m === "POST" && p === "/api/auth/login") {
                let body; try { body = await readJson(req); } catch (e) { return fail(res, 400, e.message), true; }
                const r = auth.login({
                    passphrase: body.passphrase,
                    deviceName: str(body.device_name, 40) || "未命名设备",
                    deviceModel: str(body.device_model, 60) || null,
                    platform: str(body.platform, 20) || "android",
                    pushProvider: str(body.push_provider, 20) || null,
                    pushToken: str(body.push_token, 512) || null,
                    ip: clientIp(req),
                });
                return r.ok ? (send(res, 200, r), true) : (fail(res, r.status, r.error), true);
            }
            if (m === "POST" && p === "/api/auth/refresh") {
                let body; try { body = await readJson(req); } catch (e) { return fail(res, 400, e.message), true; }
                const r = auth.refresh({ refreshToken: body.refresh_token });
                return r.ok ? (send(res, 200, r), true) : (fail(res, r.status, r.error), true);
            }
            if (m === "POST" && p === "/api/auth/logout") {
                const device = needAuth(req, res); if (!device) return true;
                auth.logout(bearer(req));
                return send(res, 200, { ok: true }), true;
            }

            /* Agent 主动消息：只接受本机回环或带共享口令的调用 */
            if (m === "POST" && p === "/api/agent/push") {
                const okToken = ctx.sharedToken && req.headers["x-agent-token"] === ctx.sharedToken;
                if (!okToken && !isLoopback(req.socket.remoteAddress || "")) return fail(res, 403, "只允许本机调用"), true;
                let body; try { body = await readJson(req); } catch (e) { return fail(res, 400, e.message), true; }
                try {
                    const message = svc.agentPush({
                        text: body.text,
                        conversationId: str(body.conversation_id, 64) || undefined,
                        messageType: str(body.message_type, 20) || "text",
                        priority: ["LOW", "NORMAL", "HIGH", "URGENT"].includes(body.priority) ? body.priority : "NORMAL",
                        category: str(body.category, 30) || "agent_message",
                        metadata: body.metadata && typeof body.metadata === "object" ? body.metadata : null,
                    });
                    return send(res, 201, { ok: true, message }), true;
                } catch (e) { return fail(res, 400, e.message), true; }
            }

            if (m === "POST" && p === "/api/agent/recall") {
                const okToken = ctx.sharedToken && req.headers["x-agent-token"] === ctx.sharedToken;
                if (!okToken && !isLoopback(req.socket.remoteAddress || "")) return fail(res, 403, "只允许本机调用"), true;
                let body; try { body = await readJson(req); } catch (e) { return fail(res, 400, e.message), true; }
                try {
                    const r = svc.agentRecall({
                        ids: body.ids, taskId: str(body.task_id, 80) || null,
                        streamId: str(body.stream_id, 80) || null,
                        seqRange: body.seq_range && typeof body.seq_range === "object" ? body.seq_range : null,
                        reason: str(body.reason, 120),
                    });
                    return send(res, 200, { ok: true, removed: r.removed.length, recall: r.recall }), true;
                } catch (e) { return fail(res, 400, e.message), true; }
            }

            /* 以下都要设备凭证 */
            const device = needAuth(req, res);
            if (!device) return true;

            /* 设备：只能看到/撤销自己用户名下的设备 */
            if (m === "GET" && p === "/api/devices") {
                return send(res, 200, { devices: store.listDevices(db, { userId: device.user_id }) }), true;
            }
            if (m === "POST" && p === "/api/devices/register") {
                let body; try { body = await readJson(req); } catch (e) { return fail(res, 400, e.message), true; }
                const updated = store.updateDevice(db, device.id, {
                    deviceName: body.device_name ? str(body.device_name, 40) : undefined,
                    deviceModel: body.device_model ? str(body.device_model, 60) : undefined,
                    pushProvider: body.push_provider ? str(body.push_provider, 20) : undefined,
                    pushToken: body.push_token ? str(body.push_token, 512) : undefined,
                });
                store.audit(db, { deviceId: device.id, action: "device_register", detail: `push=${updated.push_provider || "-"}` });
                return send(res, 200, { device: updated }), true;
            }
            let mm = /^\/api\/devices\/([^/]+)$/.exec(p);
            if (mm && m === "DELETE") {
                const id = decodeURIComponent(mm[1]);
                const target = store.getDevice(db, id);
                if (!target || target.user_id !== device.user_id) return fail(res, 404, "设备不存在或已撤销"), true;
                const revoked = store.revokeDevice(db, id);
                store.audit(db, { deviceId: device.id, action: "device_revoke", detail: id });
                return revoked ? send(res, 200, { ok: true, id }) : fail(res, 404, "设备不存在或已撤销"), true;
            }

            /* 会话 */
            if (m === "GET" && p === "/api/conversations") {
                return send(res, 200, {
                    conversations: store.listConversations(db, { userId: device.user_id }),
                    latest_seq: store.latestSeq(db),
                }), true;
            }
            if (m === "POST" && p === "/api/conversations") {
                let body; try { body = await readJson(req); } catch (e) { return fail(res, 400, e.message), true; }
                const title = str(body.title, 60) || "新会话";
                const conv = store.createConversation(db, {
                    agentId: str(body.agent_id, 40) || "fairy-a", title, userId: device.user_id,
                });
                store.audit(db, { deviceId: device.id, action: "conversation_create", detail: title });
                return send(res, 201, { conversation: conv }), true;
            }
            mm = /^\/api\/conversations\/([^/]+)$/.exec(p);
            if (mm && m === "PATCH") {
                const convId = decodeURIComponent(mm[1]);
                if (!convFor(device, convId, res)) return true;
                let body; try { body = await readJson(req); } catch (e) { return fail(res, 400, e.message), true; }
                const title = str(body.title, 60);
                if (!title) return fail(res, 400, "标题空"), true;
                const conv = store.renameConversation(db, convId, title);
                return conv ? send(res, 200, { conversation: conv }) : fail(res, 404, "会话不存在"), true;
            }
            mm = /^\/api\/conversations\/([^/]+)\/messages$/.exec(p);
            if (mm) {
                const convId = decodeURIComponent(mm[1]);
                if (!convFor(device, convId, res)) return true;
                if (m === "GET") {
                    // 按 client_msg_id 查单条（ACK 丢失后客户端恢复用）
                    const cmid = str(url.searchParams.get("client_msg_id"), 80);
                    if (cmid) {
                        const one = store.getMessageByClientId(db, convId, cmid);
                        if (!one) return fail(res, 404, "消息不存在", { code: "not_found", client_msg_id: cmid }), true;
                        return send(res, 200, { message: one, latest_seq: store.latestSeq(db) }), true;
                    }
                    const afterSeq = int(url.searchParams.get("after_seq"), 0, 0, Number.MAX_SAFE_INTEGER);
                    const limit = int(url.searchParams.get("limit"), 100, 1, 500);
                    // latest=N：按会话取最近 N 条（倒序取再翻正），给客户端刷新用；
                    // 不传则完全保持旧的 after_seq 增量语义，老客户端不受影响。
                    const latest = int(url.searchParams.get("latest"), 0, 1, 500);
                    const pageLimit = latest > 0 ? latest : limit;
                    const messages = latest > 0
                        ? store.latestMessages(db, convId, latest)
                        : store.listMessages(db, convId, { afterSeq, limit });
                    return send(res, 200, {
                        messages, latest_seq: store.latestSeq(db),
                        has_more: messages.length === pageLimit,
                    }), true;
                }
                if (m === "POST") return await sendMessage(req, res, convId, device), true;
            }
            mm = /^\/api\/conversations\/([^/]+)\/read$/.exec(p);
            if (mm && m === "POST") {
                const convId = decodeURIComponent(mm[1]);
                if (!convFor(device, convId, res)) return true;
                let body; try { body = await readJson(req); } catch (e) { return fail(res, 400, e.message), true; }
                const upTo = int(body.up_to_seq, store.latestSeq(db), 0, Number.MAX_SAFE_INTEGER);
                const r = store.markReadUpTo(db, convId, upTo);
                if (r.changed) svc.broadcast({ type: "message.read", conversation_id: convId, up_to_seq: upTo, read_at: r.read_at });
                return send(res, 200, { ok: true, ...r }), true;
            }

            /* 消息已读：先查消息所属会话，再校验归属 */
            mm = /^\/api\/messages\/([^/]+)\/read$/.exec(p);
            if (mm && m === "POST") {
                const msg = store.getMessage(db, decodeURIComponent(mm[1]));
                if (!msg) return fail(res, 404, "消息不存在", { code: "not_found" }), true;
                if (!convFor(device, msg.conversation_id, res)) return true;
                const r = store.markRead(db, msg.id);
                if (!r.message) return fail(res, 404, "消息不存在"), true;
                if (r.changed) {
                    svc.broadcast({
                        type: "message.read", message_id: r.message.id,
                        conversation_id: r.message.conversation_id, read_at: r.message.read_at,
                    });
                }
                return send(res, 200, { ok: true, message: r.message }), true;
            }

            /* 增量同步：只给当前用户名下会话的消息 */
            if (m === "GET" && p === "/api/sync") {
                const afterSeq = int(url.searchParams.get("after_seq"), 0, 0, Number.MAX_SAFE_INTEGER);
                const limit = int(url.searchParams.get("limit"), 200, 1, 500);
                const messages = store.syncMessages(db, { afterSeq, limit, userId: device.user_id });
                return send(res, 200, {
                    messages, latest_seq: store.latestSeq(db), has_more: messages.length === limit,
                }), true;
            }

            /* 生图任务：代理到本地 8190 生图服务（提交/列表/详情/停止），复用 App 登录凭证 */
            /* 手动生图：App 自己填提示词/模型/参数提交，后端补 8190 key */
            if (m === "POST" && p === "/api/image/jobs") {
                let body; try { body = await readJson(req); } catch (e) { return fail(res, 400, e.message), true; }
                if (!body || typeof body.prompt !== "string" || !body.prompt.trim()) return fail(res, 400, "缺少提示词"), true;
                const clean = {
                    prompt: str(body.prompt, 4000),
                    negative: typeof body.negative === "string" ? str(body.negative, 4000) : "",
                    model: str(body.model, 80) || "anima",
                    source: "myclaw",
                };
                for (const k of ["size", "sampler", "scheduler", "lora"]) {
                    if (typeof body[k] === "string" && body[k]) clean[k] = str(body[k], 120);
                }
                for (const k of ["steps", "cfg", "seed", "n", "batch"]) {
                    if (body[k] !== undefined && body[k] !== null) clean[k] = Number(body[k]);
                }
                return proxyImageApi(res, "/v1/images/jobs", { method: "POST", body: clean }), true;
            }
            /* 可选模型列表：给手动生图页选模型 */
            if (m === "GET" && p === "/api/image/models") {
                return proxyImageApi(res, "/v1/models"), true;
            }
            if (m === "GET" && p === "/api/image/jobs") {
                return proxyImageApi(res, "/v1/images/jobs"), true;
            }
            mm = /^\/api\/image\/jobs\/([^/]+)\/cancel$/.exec(p);
            if (mm && m === "POST") {
                return proxyImageApi(res, `/v1/images/jobs/${encodeURIComponent(decodeURIComponent(mm[1]))}/cancel`, { method: "POST" }), true;
            }
            mm = /^\/api\/image\/jobs\/([^/]+)\/regenerate$/.exec(p);
            if (mm && m === "POST") {
                return proxyImageApi(res, `/v1/images/jobs/${encodeURIComponent(decodeURIComponent(mm[1]))}/regenerate`, { method: "POST" }), true;
            }
            mm = /^\/api\/image\/jobs\/([^/]+)$/.exec(p);
            if (mm && m === "DELETE") {
                return proxyImageApi(res, `/v1/images/jobs/${encodeURIComponent(decodeURIComponent(mm[1]))}`, { method: "DELETE" }), true;
            }
            mm = /^\/api\/image\/jobs\/([^/]+)$/.exec(p);
            if (mm && m === "GET") {
                return proxyImageApi(res, `/v1/images/jobs/${encodeURIComponent(decodeURIComponent(mm[1]))}`), true;
            }
            // 生成的图片：代理到 8190 的 /image/{name}，后端补 key，App 带自己的登录 token 即可加载。
            mm = /^\/api\/image\/([^/]+)$/.exec(p);
            if (mm && m === "GET") {
                return proxyImageApi(res, `/image/${encodeURIComponent(decodeURIComponent(mm[1]))}`), true;
            }

            /* 任务 */
            if (m === "GET" && p === "/api/tasks") {
                const status = url.searchParams.get("status");
                const limit = int(url.searchParams.get("limit"), 50, 1, 200);
                return send(res, 200, {
                    tasks: store.listTasks(db, { status: status || null, limit, userId: device.user_id }),
                }), true;
            }
            mm = /^\/api\/tasks\/([^/]+)$/.exec(p);
            if (mm && m === "GET") {
                const task = store.getTask(db, decodeURIComponent(mm[1]));
                if (!task || task.user_id !== device.user_id) return fail(res, 404, "任务不存在"), true;
                const afterSeq = int(url.searchParams.get("events_after"), 0, 0, Number.MAX_SAFE_INTEGER);
                return send(res, 200, { task, events: store.listTaskEvents(db, task.id, { afterSeq }) }), true;
            }
            mm = /^\/api\/tasks\/([^/]+)\/cancel$/.exec(p);
            if (mm && m === "POST") {
                const task = store.getTask(db, decodeURIComponent(mm[1]));
                if (!task || task.user_id !== device.user_id) return fail(res, 404, "任务不存在"), true;
                if (task.status !== "running") return fail(res, 409, `任务已${task.status}，无法取消`, { code: "not_running" }), true;
                if (svc.active?.taskId !== task.id) return fail(res, 409, "这一轮已经结束", { code: "not_active" }), true;
                ctx.cancelTurn?.();
                store.audit(db, { deviceId: device.id, action: "task_cancel", detail: task.id });
                return send(res, 202, { ok: true, task_id: task.id, status: "cancelling" }), true;
            }
            mm = /^\/api\/tasks\/([^/]+)\/resume$/.exec(p);
            if (mm && m === "POST") {
                const task = store.getTask(db, decodeURIComponent(mm[1]));
                if (!task || task.user_id !== device.user_id) return fail(res, 404, "任务不存在"), true;
                // ACP 协议没有「暂停/续跑」原语，硬做只会假装能恢复。
                return fail(res, 501, "Agent 协议不支持暂停与续跑；请重新发一条消息", { code: "not_supported" }), true;
            }

            /* 文件：复用现有上传/媒体逻辑 */
            if (m === "POST" && p === "/api/files/upload") {
                ctx.handleUpload?.(req, res);
                return true;
            }
            mm = /^\/api\/files\/([^/]+)$/.exec(p);
            if (mm && m === "GET") {
                if (!ctx.serveMedia) return fail(res, 503, "文件服务未就绪"), true;
                await ctx.serveMedia(req, res, url, decodeURIComponent(mm[1]));
                return true;
            }

            /* Agent 状态 */
            if (m === "GET" && p === "/api/agent/status") {
                return send(res, 200, { ...svc.agentStatus(), latest_seq: store.latestSeq(db) }), true;
            }

            /* 她的设定（AGENTS.md）：看 / 改 */
            if (m === "GET" && p === "/api/agent/persona") {
                if (!ctx.agentApi) return fail(res, 503, "设定接口未就绪"), true;
                try {
                    return send(res, 200, ctx.agentApi.persona()), true;
                } catch (e) {
                    return fail(res, 500, `读设定失败：${e.message}`), true;
                }
            }
            if ((m === "POST" || m === "PUT") && p === "/api/agent/persona") {
                if (!ctx.agentApi) return fail(res, 503, "设定接口未就绪"), true;
                if (svc.active) return fail(res, 409, "她正在干活，等这一轮结束再保存设定", { code: "busy" }), true;
                let body; try { body = await readJson(req); } catch (e) { return fail(res, 400, e.message), true; }
                if (typeof body.content !== "string") return fail(res, 400, "缺少 content"), true;
                try {
                    const saved = ctx.agentApi.savePersona(body.content);
                    store.audit(db, { deviceId: device.id, action: "persona_save", detail: `${saved.bytes} 字节` });
                    return send(res, 200, saved), true;
                } catch (e) {
                    return fail(res, 400, e.message), true;
                }
            }

            /* 已装技能 + MCP 工具清单 */
            if (m === "GET" && p === "/api/agent/inventory") {
                if (!ctx.agentApi) return fail(res, 503, "清单接口未就绪"), true;
                try {
                    return send(res, 200, ctx.agentApi.inventory()), true;
                } catch (e) {
                    return fail(res, 500, `读清单失败：${e.message}`), true;
                }
            }

            /* 看板（live-view 7077 的 JSON 端点，用设备凭证就能看） */
            if (m === "GET" && p === "/api/dashboard/state") {
                const bot = str(url.searchParams.get("bot"), 20);
                return await proxyDashboard(res, "/api/state", { query: bot ? `bot=${encodeURIComponent(bot)}` : "" }), true;
            }
            if (m === "POST" && p === "/api/dashboard/send") {
                let body; try { body = await readJson(req); } catch (e) { return fail(res, 400, e.message), true; }
                const text = str(body.text, 2000);
                if (!text) return fail(res, 400, "内容空"), true;
                store.audit(db, { deviceId: device.id, action: "dashboard_send", detail: `${str(body.bot, 20)} ${text.length}字` });
                return await proxyDashboard(res, "/api/send", { method: "POST", body: { bot: str(body.bot, 20), text } }), true;
            }
            if (m === "GET" && p === "/api/dashboard/shot") {
                return await proxyDashboard(res, "/api/shot"), true;
            }

            /* 大脑：CLI 档案 / OpenAI 兼容供应商 / 当前选择 */
            if (m === "GET" && p === "/api/brain") {
                return send(res, 200, svc.brain.state()), true;
            }
            if (m === "POST" && p === "/api/brain/active") {
                let body; try { body = await readJson(req); } catch (e) { return fail(res, 400, e.message), true; }
                try {
                    const state = svc.brain.setActive(body);
                    store.audit(db, { deviceId: device.id, action: "brain_active", detail: `${state.active.type} ${state.active.cli_id || state.active.provider_id || ""}` });
                    return send(res, 200, state), true;
                } catch (e) { return fail(res, 400, e.message), true; }
            }
            if (m === "POST" && p === "/api/brain/novel_active") {
                let body; try { body = await readJson(req); } catch (e) { return fail(res, 400, e.message), true; }
                try {
                    const state = svc.brain.setNovelActive(body);
                    store.audit(db, { deviceId: device.id, action: "brain_novel_active", detail: state.novel_active.type === "inherit" ? "inherit" : `${state.novel_active.provider_id || ""} ${state.novel_active.api_model || ""}`.trim() });
                    return send(res, 200, state), true;
                } catch (e) { return fail(res, 400, e.message), true; }
            }
            if (m === "POST" && p === "/api/brain/apply") {
                // 手动让 adapter 立刻按当前选择重启（空闲时），忙时会在这一轮结束后执行
                const state = svc.brain.applyNow();
                store.audit(db, { deviceId: device.id, action: "brain_apply", detail: `${state.active.type} ${state.active.cli_id || state.active.provider_id || ""}` });
                return send(res, 200, state), true;
            }
            if (m === "POST" && p === "/api/brain/clis") {
                let body; try { body = await readJson(req); } catch (e) { return fail(res, 400, e.message), true; }
                try {
                    const state = svc.brain.upsertCli(body);
                    store.audit(db, { deviceId: device.id, action: "brain_cli_save", detail: str(body.name, 60) });
                    return send(res, 200, state), true;
                } catch (e) { return fail(res, 400, e.message), true; }
            }
            mm = /^\/api\/brain\/clis\/([^/]+)$/.exec(p);
            if (mm && m === "DELETE") {
                const state = svc.brain.removeCli(decodeURIComponent(mm[1]));
                store.audit(db, { deviceId: device.id, action: "brain_cli_delete", detail: decodeURIComponent(mm[1]) });
                return send(res, 200, state), true;
            }
            if (m === "POST" && p === "/api/brain/providers") {
                let body; try { body = await readJson(req); } catch (e) { return fail(res, 400, e.message), true; }
                try {
                    const state = svc.brain.upsertProvider(body);
                    store.audit(db, { deviceId: device.id, action: "brain_provider_save", detail: str(body.name, 60) });
                    return send(res, 200, state), true;
                } catch (e) { return fail(res, 400, e.message), true; }
            }
            mm = /^\/api\/brain\/providers\/([^/]+)\/models$/.exec(p);
            if (mm && m === "POST") {
                try {
                    const state = await svc.brain.refreshModels(decodeURIComponent(mm[1]));
                    store.audit(db, { deviceId: device.id, action: "brain_models_refresh", detail: decodeURIComponent(mm[1]) });
                    return send(res, 200, state), true;
                } catch (e) { return fail(res, 400, e.message), true; }
            }
            mm = /^\/api\/brain\/providers\/([^/]+)$/.exec(p);
            if (mm && m === "DELETE") {
                const state = svc.brain.removeProvider(decodeURIComponent(mm[1]));
                store.audit(db, { deviceId: device.id, action: "brain_provider_delete", detail: decodeURIComponent(mm[1]) });
                return send(res, 200, state), true;
            }

            /* ═════════════ Novel Studio（小说工作室） ═════════════ */
            if (ctx.novel) {
                const nv = ctx.novel;
                const uid = device.user_id;
                const hasNovel = (id) => { const n = nv.get(id, uid); if (!n) fail(res, 404, "小说不存在", { code: "not_found" }); return n; };

                /* 小说 CRUD */
                if (m === "GET" && p === "/api/novels") {
                    const search = url.searchParams.get("search");
                    const sort = str(url.searchParams.get("sort"), 20) || "updated";
                    const includeArchived = url.searchParams.get("archived") === "1";
                    return send(res, 200, { novels: nv.list(uid, { search, sort, includeArchived }) }), true;
                }
                if (m === "POST" && p === "/api/novels") {
                    let body; try { body = await readJson(req); } catch (e) { return fail(res, 400, e.message), true; }
                    const title = str(body.title, 120);
                    if (!title) return fail(res, 400, "小说名不能为空"), true;
                    return send(res, 201, { novel: nv.create(uid, { title, genre: body.genre, summary: body.summary }) }), true;
                }
                mm = /^\/api\/novels\/([^/]+)$/.exec(p);
                if (mm) {
                    const id = decodeURIComponent(mm[1]);
                    if (m === "GET") { if (!hasNovel(id)) return true; return send(res, 200, { novel: nv.get(id, uid), bible: nv.bible(id) }), true; }
                    if (m === "PATCH") {
                        if (!hasNovel(id)) return true;
                        let body; try { body = await readJson(req); } catch (e) { return fail(res, 400, e.message), true; }
                        const patch = {};
                        for (const k of ["title", "genre", "summary", "cover_path", "status"]) if (body[k] !== undefined) patch[k] = str(String(body[k]), 2000);
                        return send(res, 200, { novel: nv.update(id, uid, patch) }), true;
                    }
                    if (m === "DELETE") {
                        if (!hasNovel(id)) return true;
                        const permanent = url.searchParams.get("permanent") === "1";
                        const ok = permanent ? nv.remove(id, uid) : !!nv.archive(id, uid);
                        return send(res, 200, { ok, archived: !permanent }), true;
                    }
                }
                if (m === "POST" && /^\/api\/novels\/[^/]+\/unarchive$/.test(p)) {
                    const id = decodeURIComponent(p.split("/")[3]);
                    if (!nv.get(id, uid)) return fail(res, 404, "小说不存在"), true;
                    return send(res, 200, { novel: nv.unarchive(id, uid) }), true;
                }

                /* 企划 / bible */
                if (m === "GET" && /^\/api\/novels\/[^/]+\/bible$/.test(p)) {
                    const id = decodeURIComponent(p.split("/")[3]);
                    if (!hasNovel(id)) return true;
                    return send(res, 200, { bible: nv.bible(id) }), true;
                }
                if (m === "PATCH" && /^\/api\/novels\/[^/]+\/bible$/.test(p)) {
                    const id = decodeURIComponent(p.split("/")[3]);
                    if (!hasNovel(id)) return true;
                    let body; try { body = await readJson(req); } catch (e) { return fail(res, 400, e.message), true; }
                    return send(res, 200, { bible: nv.saveBible(id, { content: body.content || {}, changeNote: str(body.change_note, 200), source: "user" }) }), true;
                }
                if (m === "GET" && /^\/api\/novels\/[^/]+\/bibles$/.test(p)) {
                    const id = decodeURIComponent(p.split("/")[3]);
                    if (!hasNovel(id)) return true;
                    return send(res, 200, { bibles: nv.bibles(id) }), true;
                }
                if (m === "POST" && /^\/api\/novels\/[^/]+\/bible\/organize$/.test(p)) {
                    const id = decodeURIComponent(p.split("/")[3]);
                    if (!hasNovel(id)) return true;
                    let body; try { body = await readJson(req); } catch (e) { return fail(res, 400, e.message), true; }
                    const discussion = str(body.discussion, 12000);
                    if (!discussion) return fail(res, 400, "讨论内容为空"), true;
                    try { return send(res, 200, { bible: await nv.organizeBible(id, discussion) }), true; }
                    catch (e) { return fail(res, e.status || 500, e.message, e.code ? { code: e.code } : {}), true; }
                }

                /* 人物 / 关系 / 大纲 */
                if (m === "GET" && /^\/api\/novels\/[^/]+\/characters$/.test(p)) {
                    const id = decodeURIComponent(p.split("/")[3]);
                    if (!hasNovel(id)) return true;
                    return send(res, 200, { characters: nv.characters(id), relations: nv.relations(id) }), true;
                }
                if (m === "POST" && /^\/api\/novels\/[^/]+\/characters$/.test(p)) {
                    const id = decodeURIComponent(p.split("/")[3]);
                    if (!hasNovel(id)) return true;
                    let body; try { body = await readJson(req); } catch (e) { return fail(res, 400, e.message), true; }
                    if (!str(body.name, 80)) return fail(res, 400, "人物名不能为空"), true;
                    return send(res, 200, { character: nv.saveCharacter(id, body) }), true;
                }
                if (m === "DELETE" && /^\/api\/novels\/[^/]+\/characters\/([^/]+)$/.test(p)) {
                    const id = decodeURIComponent(p.split("/")[3]), cid = decodeURIComponent(p.split("/")[5]);
                    if (!hasNovel(id)) return true;
                    return send(res, 200, { ok: nv.removeCharacter(id, cid) }), true;
                }
                if (m === "POST" && /^\/api\/novels\/[^/]+\/relations$/.test(p)) {
                    const id = decodeURIComponent(p.split("/")[3]);
                    if (!hasNovel(id)) return true;
                    let body; try { body = await readJson(req); } catch (e) { return fail(res, 400, e.message), true; }
                    return send(res, 200, { relation: nv.saveRelation(id, body) }), true;
                }
                if (m === "GET" && /^\/api\/novels\/[^/]+\/outlines$/.test(p)) {
                    const id = decodeURIComponent(p.split("/")[3]);
                    if (!hasNovel(id)) return true;
                    return send(res, 200, { outlines: nv.outlines(id) }), true;
                }
                if (m === "POST" && /^\/api\/novels\/[^/]+\/outlines$/.test(p)) {
                    const id = decodeURIComponent(p.split("/")[3]);
                    if (!hasNovel(id)) return true;
                    let body; try { body = await readJson(req); } catch (e) { return fail(res, 400, e.message), true; }
                    return send(res, 200, { outline: nv.saveOutline(id, body) }), true;
                }

                /* 章节 */
                if (m === "GET" && /^\/api\/novels\/[^/]+\/chapters$/.test(p)) {
                    const id = decodeURIComponent(p.split("/")[3]);
                    if (!hasNovel(id)) return true;
                    return send(res, 200, { chapters: nv.chapters(id) }), true;
                }
                if (m === "POST" && /^\/api\/novels\/[^/]+\/chapters$/.test(p)) {
                    const id = decodeURIComponent(p.split("/")[3]);
                    if (!hasNovel(id)) return true;
                    let body; try { body = await readJson(req); } catch (e) { return fail(res, 400, e.message), true; }
                    return send(res, 201, { chapter: nv.createChapter(id, { chapterNo: body.chapter_no, title: body.title, outline: body.outline }) }), true;
                }
                mm = /^\/api\/novels\/([^/]+)\/chapters\/([^/]+)$/.exec(p);
                if (mm) {
                    const id = decodeURIComponent(mm[1]), cid = decodeURIComponent(mm[2]);
                    if (!hasNovel(id)) return true;
                    if (m === "GET") {
                        const ch = nv.chapter(id, cid);
                        if (!ch) return fail(res, 404, "章节不存在"), true;
                        return send(res, 200, { chapter: ch, versions: nv.versions(id, cid) }), true;
                    }
                    if (m === "PATCH") {
                        let body; try { body = await readJson(req); } catch (e) { return fail(res, 400, e.message), true; }
                        if (body.content !== undefined) {
                            const v = nv.editChapter(id, cid, str(String(body.content), 300000));
                            if (!v) return fail(res, 404, "章节不存在"), true;
                            nv.emit("chapter.updated", id, { chapter_id: cid, version_no: v.version_no });
                            return send(res, 200, { chapter: nv.chapter(id, cid), version: v }), true;
                        }
                        const patch = {};
                        for (const k of ["title", "outline", "status"]) if (body[k] !== undefined) patch[k] = str(String(body[k]), 8000);
                        const ch = nv.updateChapter(id, cid, patch);
                        if (!ch) return fail(res, 404, "章节不存在"), true;
                        nv.emit("chapter.updated", id, { chapter_id: cid });
                        return send(res, 200, { chapter: ch }), true;
                    }
                    if (m === "DELETE") return send(res, 200, { ok: !!nv.archiveChapter(id, cid) }), true;
                }

                /* 版本 */
                if (m === "GET" && /^\/api\/novels\/[^/]+\/chapters\/[^/]+\/versions$/.test(p)) {
                    const id = decodeURIComponent(p.split("/")[3]), cid = decodeURIComponent(p.split("/")[5]);
                    if (!hasNovel(id)) return true;
                    return send(res, 200, { versions: nv.versions(id, cid) }), true;
                }
                mm = /^\/api\/novels\/([^/]+)\/versions\/([^/]+)$/.exec(p);
                if (mm && m === "GET") {
                    const id = decodeURIComponent(mm[1]);
                    if (!hasNovel(id)) return true;
                    const v = nv.version(id, decodeURIComponent(mm[2]));
                    if (!v) return fail(res, 404, "版本不存在"), true;
                    return send(res, 200, { version: v }), true;
                }
                if (m === "POST" && /^\/api\/novels\/[^/]+\/chapters\/[^/]+\/restore$/.test(p)) {
                    const id = decodeURIComponent(p.split("/")[3]), cid = decodeURIComponent(p.split("/")[5]);
                    if (!hasNovel(id)) return true;
                    let body; try { body = await readJson(req); } catch (e) { return fail(res, 400, e.message), true; }
                    const v = nv.restoreVersion(id, cid, body.version_id);
                    if (!v) return fail(res, 404, "要恢复的版本不存在"), true;
                    return send(res, 200, { version: v }), true;
                }
                /* AI 章节写作（异步：立即返回 revision task ID，前端按 task 状态判成功/失败） */
                if (m === "POST" && /^\/api\/novels\/[^/]+\/chapters\/[^/]+\/write$/.test(p)) {
                    const id = decodeURIComponent(p.split("/")[3]), cid = decodeURIComponent(p.split("/")[5]);
                    if (!hasNovel(id)) return true;
                    try {
                        const started = nv.startWriteChapter(id, cid);
                        return send(res, 202, { ok: true, chapter_id: cid, task_id: started.task_id, task: started.task }), true;
                    } catch (e) {
                        return fail(res, e.status || 500, e.message), true;
                    }
                }

                /* 批注 */
                if (m === "GET" && /^\/api\/novels\/[^/]+\/annotations$/.test(p)) {
                    const id = decodeURIComponent(p.split("/")[3]);
                    if (!hasNovel(id)) return true;
                    const chapterId = url.searchParams.get("chapter_id");
                    return send(res, 200, { annotations: nv.annotations(id, chapterId) }), true;
                }
                if (m === "POST" && /^\/api\/novels\/[^/]+\/annotations$/.test(p)) {
                    const id = decodeURIComponent(p.split("/")[3]);
                    if (!hasNovel(id)) return true;
                    let body; try { body = await readJson(req); } catch (e) { return fail(res, 400, e.message), true; }
                    if (!str(body.quote, 4000) || !str(body.opinion, 2000)) return fail(res, 400, "选中内容或意见为空"), true;
                    try { return send(res, 201, { annotation: nv.createAnnotation(id, body) }), true; }
                    catch (e) { return fail(res, e.status || 400, e.message, e.code ? { code: e.code } : {}), true; }
                }
                mm = /^\/api\/novels\/([^/]+)\/annotations\/([^/]+)$/.exec(p);
                if (mm) {
                    const id = decodeURIComponent(mm[1]), aid = decodeURIComponent(mm[2]);
                    if (!hasNovel(id)) return true;
                    if (m === "PATCH") {
                        let body; try { body = await readJson(req); } catch (e) { return fail(res, 400, e.message), true; }
                        const status = str(body.status, 30);
                        if (!["open", "applying", "applied", "accepted", "rejected", "failed", "conflict"].includes(status)) return fail(res, 400, "无效的批注状态"), true;
                        const a = ["accepted", "rejected"].includes(status)
                            ? nv.reviewAnnotation(id, aid, status)
                            : nv.updateAnnotation(id, aid, { status });
                        if (!a) return fail(res, 404, "批注不存在"), true;
                        return send(res, 200, { annotation: a }), true;
                    }
                    if (m === "DELETE") return send(res, 200, { ok: nv.deleteAnnotation(id, aid) }), true;
                }
                if (m === "POST" && /^\/api\/novels\/[^/]+\/annotations\/[^/]+\/apply$/.test(p)) {
                    const id = decodeURIComponent(p.split("/")[3]), aid = decodeURIComponent(p.split("/")[5]);
                    if (!hasNovel(id)) return true;
                    let body; try { body = await readJson(req); } catch { body = {}; }
                    try {
                        const r = await nv.applyAnnotation(id, aid, { branchFromStale: body?.branch_from_stale === true, asyncMode: body?.async === true });
                        if (r.pending) {
                            return send(res, 202, { ok: true, pending: true, task_id: r.task_id, task: r.task }), true;
                        }
                        if (r.ok) return send(res, 200, r), true;
                        if (r.conflict) {
                            return send(res, 409, {
                                ok: false, conflict: true, code: "version_conflict", error: r.error,
                                current_version_id: r.current_version_id, target_version_id: r.target_version_id,
                            }), true;
                        }
                        return send(res, 422, { ok: false, code: r.code || "revision_failed", error: r.error, task_id: r.task_id || r.task?.id || null }), true;
                    } catch (e) { return fail(res, e.status || 500, e.message, e.code ? { code: e.code } : {}), true; }
                }

                /* 修改任务状态（轮询） */
                mm = /^\/api\/novels\/([^/]+)\/revision-tasks\/([^/]+)$/.exec(p);
                if (mm && m === "GET") {
                    const id = decodeURIComponent(mm[1]);
                    if (!hasNovel(id)) return true;
                    const t = nv.revisionTask(id, decodeURIComponent(mm[2]));
                    return t ? send(res, 200, { task: t }) : fail(res, 404, "任务不存在"), true;
                }

                /* Novel 事件（WS 之外的 REST 兜底，App 用它同步状态） */
                if (m === "GET" && /^\/api\/novels\/[^/]+\/events$/.test(p)) {
                    const id = decodeURIComponent(p.split("/")[3]);
                    if (!hasNovel(id)) return true;
                    const afterId = int(url.searchParams.get("after"), 0, 0, Number.MAX_SAFE_INTEGER);
                    return send(res, 200, { events: nv.events(id, afterId) }), true;
                }

                /* Skill 库 */
                if (m === "GET" && p === "/api/novel-skills") {
                    return send(res, 200, { skills: nv.skills(), recommended: nv.recommendedSkills() }), true;
                }
                if (m === "POST" && p === "/api/novel-skills/install") {
                    let body; try { body = await readJson(req); } catch (e) { return fail(res, 400, e.message), true; }
                    if (!str(body.name, 80)) return fail(res, 400, "Skill 名不能为空"), true;
                    try {
                        return send(res, 200, { skill: nv.installSkill(body) }), true;
                    } catch (e) {
                        return fail(res, e.status || 500, e.message, e.code ? { code: e.code } : {}), true;
                    }
                }
                mm = /^\/api\/novel-skills\/([^/]+)\/(enable|disable|uninstall|upgrade)$/.exec(p);
                if (mm && m === "POST") {
                    const sid = decodeURIComponent(mm[1]), act = mm[2];
                    if (act === "uninstall") return send(res, 200, { ok: nv.uninstallSkill(sid) }), true;
                    if (act === "upgrade") {
                        const s = nv.upgradeSkill(sid);
                        if (!s) return fail(res, 404, "Skill 不存在"), true;
                        return send(res, 200, { skill: s }), true;
                    }
                    const s = nv.toggleSkill(sid, act === "enable");
                    if (!s) return fail(res, 404, "Skill 不存在"), true;
                    return send(res, 200, { skill: s }), true;
                }

                /* Phase 2：连贯性检查 / 伏笔 / 时间线 / 摘要 */
                if (m === "GET" && /^\/api\/novels\/[^/]+\/consistency$/.test(p)) {
                    const id = decodeURIComponent(p.split("/")[3]);
                    if (!hasNovel(id)) return true;
                    return send(res, 200, { reports: nv.consistencyReports(id), jobs: nv.consistencyJobs(id) }), true;
                }
                if (m === "GET" && /^\/api\/novels\/[^/]+\/consistency\/jobs$/.test(p)) {
                    const id = decodeURIComponent(p.split("/")[3]);
                    if (!hasNovel(id)) return true;
                    return send(res, 200, { jobs: nv.consistencyJobs(id) }), true;
                }
                if (m === "POST" && /^\/api\/novels\/[^/]+\/consistency\/jobs$/.test(p)) {
                    const id = decodeURIComponent(p.split("/")[3]);
                    if (!hasNovel(id)) return true;
                    let body; try { body = await readJson(req); } catch { body = {}; }
                    try {
                        const job = nv.startConsistencyCheck(id, body.chapter_id || null);
                        return send(res, 202, { job }), true;
                    } catch (e) { return fail(res, e.status || 500, e.message), true; }
                }
                mm = /^\/api\/novels\/([^/]+)\/consistency\/jobs\/([^/]+)$/.exec(p);
                if (mm && m === "GET") {
                    const id = decodeURIComponent(mm[1]);
                    if (!hasNovel(id)) return true;
                    const job = nv.consistencyJob(id, decodeURIComponent(mm[2]));
                    if (!job) return fail(res, 404, "任务不存在"), true;
                    return send(res, 200, { job }), true;
                }
                mm = /^\/api\/novels\/([^/]+)\/consistency\/reports\/([^/]+)\/items\/([^/]+)$/.exec(p);
                if (mm && m === "PATCH") {
                    const id = decodeURIComponent(mm[1]);
                    if (!hasNovel(id)) return true;
                    let body; try { body = await readJson(req); } catch { body = {}; }
                    try {
                        const report = nv.markConsistencyItem(id, decodeURIComponent(mm[2]), Number(mm[3]), String(body.status || "ignored"));
                        return send(res, 200, { report }), true;
                    } catch (e) { return fail(res, e.status || 500, e.message), true; }
                }
                if (mm && m === "DELETE") {
                    const id = decodeURIComponent(mm[1]);
                    if (!hasNovel(id)) return true;
                    try {
                        const report = nv.deleteConsistencyItem(id, decodeURIComponent(mm[2]), Number(mm[3]));
                        return send(res, 200, { report }), true;
                    } catch (e) { return fail(res, e.status || 500, e.message), true; }
                }
                mm = /^\/api\/novels\/([^/]+)\/consistency\/reports\/([^/]+)\/fix$/.exec(p);
                if (mm && m === "POST") {
                    const id = decodeURIComponent(mm[1]);
                    if (!hasNovel(id)) return true;
                    let body; try { body = await readJson(req); } catch { body = {}; }
                    try {
                        const job = nv.startConsistencyFix(id, decodeURIComponent(mm[2]), {
                            itemIndices: Array.isArray(body.item_indices) ? body.item_indices : [],
                            chapterId: body.chapter_id || null,
                        });
                        return send(res, 202, { job }), true;
                    } catch (e) { return fail(res, e.status || 500, e.message), true; }
                }
                if (m === "POST" && /^\/api\/novels\/[^/]+\/consistency\/check$/.test(p)) {
                    const id = decodeURIComponent(p.split("/")[3]);
                    if (!hasNovel(id)) return true;
                    let body; try { body = await readJson(req); } catch { body = {}; }
                    try {
                        const report = await nv.consistencyCheck(id, body.chapter_id || null);
                        return send(res, 200, { report }), true;
                    } catch (e) { return fail(res, e.status || 500, e.message), true; }
                }
                if (m === "POST" && /^\/api\/novels\/[^/]+\/commonsense-review$/.test(p)) {
                    const id = decodeURIComponent(p.split("/")[3]);
                    if (!hasNovel(id)) return true;
                    let body; try { body = await readJson(req); } catch { body = {}; }
                    try {
                        const report = await nv.commonsenseReview(id, body.chapter_id || null);
                        return send(res, 200, { report }), true;
                    } catch (e) { return fail(res, e.status || 500, e.message), true; }
                }
                if (m === "GET" && /^\/api\/novels\/[^/]+\/foreshadows$/.test(p)) {
                    const id = decodeURIComponent(p.split("/")[3]);
                    if (!hasNovel(id)) return true;
                    const st = url.searchParams.get("status");
                    return send(res, 200, { foreshadows: nv.foreshadows(id, st) }), true;
                }
                if (m === "POST" && /^\/api\/novels\/[^/]+\/foreshadows$/.test(p)) {
                    const id = decodeURIComponent(p.split("/")[3]);
                    if (!hasNovel(id)) return true;
                    let body; try { body = await readJson(req); } catch (e) { return fail(res, 400, e.message), true; }
                    try { return send(res, 201, { foreshadow: nv.addForeshadow(id, body) }), true; }
                    catch (e) { return fail(res, e.status || 500, e.message), true; }
                }
                mm = /^\/api\/novels\/([^/]+)\/foreshadows\/([^/]+)$/.exec(p);
                if (mm && m === "PATCH") {
                    const id = decodeURIComponent(mm[1]);
                    if (!hasNovel(id)) return true;
                    let body; try { body = await readJson(req); } catch (e) { return fail(res, 400, e.message), true; }
                    try {
                        if (!nv.setForeshadowStatus(id, decodeURIComponent(mm[2]), str(body.status, 20)))
                            return fail(res, 404, "伏笔不存在"), true;
                        return send(res, 200, { ok: true }), true;
                    } catch (e) { return fail(res, e.status || 500, e.message), true; }
                }
                if (m === "GET" && /^\/api\/novels\/[^/]+\/timeline$/.test(p)) {
                    const id = decodeURIComponent(p.split("/")[3]);
                    if (!hasNovel(id)) return true;
                    return send(res, 200, { events: nv.timeline(id) }), true;
                }
                if (m === "POST" && /^\/api\/novels\/[^/]+\/timeline$/.test(p)) {
                    const id = decodeURIComponent(p.split("/")[3]);
                    if (!hasNovel(id)) return true;
                    let body; try { body = await readJson(req); } catch (e) { return fail(res, 400, e.message), true; }
                    try { return send(res, 201, { event: nv.addTimelineEvent(id, body) }), true; }
                    catch (e) { return fail(res, e.status || 500, e.message), true; }
                }
                if (m === "POST" && /^\/api\/novels\/[^/]+\/chapters\/[^/]+\/summarize$/.test(p)) {
                    const id = decodeURIComponent(p.split("/")[3]), cid = decodeURIComponent(p.split("/")[5]);
                    if (!hasNovel(id)) return true;
                    try { return send(res, 200, await nv.summarize(id, cid)), true; }
                    catch (e) { return fail(res, e.status || 500, e.message), true; }
                }

                /* Phase 3：研究中心 / 技法卡库 / 反馈 / 持续学习 */
                if (m === "GET" && /^\/api\/novels\/[^/]+\/research$/.test(p)) {
                    const id = decodeURIComponent(p.split("/")[3]);
                    if (!hasNovel(id)) return true;
                    return send(res, 200, { sources: nv.researchList(id) }), true;
                }
                if (m === "POST" && /^\/api\/novels\/[^/]+\/research$/.test(p)) {
                    const id = decodeURIComponent(p.split("/")[3]);
                    if (!hasNovel(id)) return true;
                    let body; try { body = await readJson(req); } catch (e) { return fail(res, 400, e.message), true; }
                    try { return send(res, 201, { source: nv.addResearch(id, body) }), true; }
                    catch (e) { return fail(res, e.status || 500, e.message, e.code ? { code: e.code } : {}), true; }
                }
                mm = /^\/api\/novels\/([^/]+)\/research\/([^/]+)$/.exec(p);
                if (mm && m === "DELETE") {
                    const id = decodeURIComponent(mm[1]);
                    if (!hasNovel(id)) return true;
                    const approved = url.searchParams.get("approved") === "1";
                    try {
                        if (!nv.deleteResearch(id, decodeURIComponent(mm[2]), approved)) return fail(res, 404, "资料不存在"), true;
                        return send(res, 200, { ok: true }), true;
                    } catch (e) { return fail(res, e.status || 500, e.message, e.code ? { code: e.code } : {}), true; }
                }
                if (m === "POST" && /^\/api\/novels\/[^/]+\/research\/[^/]+\/confirm$/.test(p)) {
                    const id = decodeURIComponent(p.split("/")[3]), rid = decodeURIComponent(p.split("/")[5]);
                    if (!hasNovel(id)) return true;
                    let body; try { body = await readJson(req); } catch { body = {}; }
                    try {
                        const s = nv.confirmResearch(id, rid, { approved: body.approved === true, note: str(body.note, 300) });
                        if (!s) return fail(res, 404, "研究资料不存在"), true;
                        return send(res, 200, { source: s }), true;
                    } catch (e) { return fail(res, e.status || 500, e.message, e.code ? { code: e.code } : {}), true; }
                }
                if (m === "POST" && /^\/api\/novels\/[^/]+\/research\/[^/]+\/analyze$/.test(p)) {
                    const id = decodeURIComponent(p.split("/")[3]), rid = decodeURIComponent(p.split("/")[5]);
                    if (!hasNovel(id)) return true;
                    let body; try { body = await readJson(req); } catch { body = {}; }
                    try { return send(res, 200, await nv.analyzeResearch(id, rid, { legalConfirmed: body.legal_confirmed === true, note: str(body.note, 300) })), true; }
                    catch (e) { return fail(res, e.status || 500, e.message, e.code ? { code: e.code } : {}), true; }
                }
                if (m === "GET" && /^\/api\/novels\/[^/]+\/techniques$/.test(p)) {
                    const id = decodeURIComponent(p.split("/")[3]);
                    if (!hasNovel(id)) return true;
                    return send(res, 200, { techniques: nv.techniques(id, url.searchParams.get("category")) }), true;
                }
                if (m === "POST" && /^\/api\/novels\/[^/]+\/techniques$/.test(p)) {
                    const id = decodeURIComponent(p.split("/")[3]);
                    if (!hasNovel(id)) return true;
                    let body; try { body = await readJson(req); } catch (e) { return fail(res, 400, e.message), true; }
                    try { return send(res, 201, { technique: nv.addTechnique(id, body) }), true; }
                    catch (e) { return fail(res, e.status || 500, e.message), true; }
                }
                mm = /^\/api\/novels\/([^/]+)\/techniques\/([^/]+)$/.exec(p);
                if (mm && m === "DELETE") {
                    const id = decodeURIComponent(mm[1]);
                    if (!hasNovel(id)) return true;
                    const approved = url.searchParams.get("approved") === "1";
                    try {
                        if (!nv.deleteTechnique(id, decodeURIComponent(mm[2]), approved)) return fail(res, 404, "技法卡不存在"), true;
                        return send(res, 200, { ok: true }), true;
                    } catch (e) { return fail(res, e.status || 500, e.message, e.code ? { code: e.code } : {}), true; }
                }
                if (m === "GET" && /^\/api\/novels\/[^/]+\/feedback$/.test(p)) {
                    const id = decodeURIComponent(p.split("/")[3]);
                    if (!hasNovel(id)) return true;
                    return send(res, 200, { feedback: nv.feedback(id, url.searchParams.get("kind")) }), true;
                }
                if (m === "POST" && /^\/api\/novels\/[^/]+\/feedback$/.test(p)) {
                    const id = decodeURIComponent(p.split("/")[3]);
                    if (!hasNovel(id)) return true;
                    let body; try { body = await readJson(req); } catch (e) { return fail(res, 400, e.message), true; }
                    const fb = nv.captureFeedback(id, body);
                    if (!fb) return fail(res, 400, "反馈内容为空"), true;
                    return send(res, 201, { feedback: fb }), true;
                }
                if (m === "GET" && /^\/api\/novels\/[^/]+\/learning$/.test(p)) {
                    const id = decodeURIComponent(p.split("/")[3]);
                    if (!hasNovel(id)) return true;
                    return send(res, 200, { logs: nv.learning(id, url.searchParams.get("category")), overview: nv.learningOverview(id) }), true;
                }
                if (m === "POST" && /^\/api\/novels\/[^/]+\/learning\/extract$/.test(p)) {
                    const id = decodeURIComponent(p.split("/")[3]);
                    if (!hasNovel(id)) return true;
                    try { return send(res, 200, await nv.extractLearning(id)), true; }
                    catch (e) { return fail(res, e.status || 500, e.message), true; }
                }
                if (m === "POST" && /^\/api\/novels\/[^/]+\/learning\/skill-draft$/.test(p)) {
                    const id = decodeURIComponent(p.split("/")[3]);
                    if (!hasNovel(id)) return true;
                    try { return send(res, 200, await nv.draftSkillImprovement(id)), true; }
                    catch (e) { return fail(res, e.status || 500, e.message), true; }
                }
                if (m === "GET" && p === "/api/novel-learning/overview") {
                    const id = url.searchParams.get("novel_id");
                    if (!id || !hasNovel(id)) return fail(res, 404, "小说不存在"), true;
                    return send(res, 200, { overview: nv.learningOverview(id) }), true;
                }
                if (m === "GET" && p === "/api/novel-learning/skill-tests") {
                    return send(res, 200, { result: nv.runSkillTests(url.searchParams.get("skill") || "chapter-writer") }), true;
                }
                mm = /^\/api\/novels\/([^/]+)\/learning\/([^/]+)\/(status|rollback)$/.exec(p);
                if (mm && m === "POST") {
                    const id = decodeURIComponent(mm[1]), lid = decodeURIComponent(mm[2]);
                    if (!hasNovel(id)) return true;
                    let body; try { body = await readJson(req); } catch { body = {}; }
                    try {
                        if (mm[3] === "rollback") {
                            const l = nv.rollbackLearning(id, lid, body.reason || "");
                            if (!l) return fail(res, 404, "学习记录不存在"), true;
                            return send(res, 200, { log: l }), true;
                        }
                        const l = nv.setLearningStatus(id, lid, str(body.status, 20), body.approved === true);
                        if (!l) return fail(res, 404, "学习记录不存在"), true;
                        return send(res, 200, { log: l }), true;
                    } catch (e) { return fail(res, e.status || 500, e.message, e.code ? { code: e.code } : {}), true; }
                }
                mm = /^\/api\/novels\/([^/]+)\/learning\/([^/]+)\/apply$/.exec(p);
                if (mm && m === "POST") {
                    const id = decodeURIComponent(mm[1]);
                    if (!hasNovel(id)) return true;
                    let body; try { body = await readJson(req); } catch { body = {}; }
                    try { return send(res, 200, nv.applySkillImprovement(id, decodeURIComponent(mm[2]), body.approved === true)), true; }
                    catch (e) { return fail(res, e.status || 500, e.message, e.code ? { code: e.code } : {}), true; }
                }

                /* Phase 4：质量评估 / Skill 自动测试 / 多模型对比 / Dreaming / 长期成长 */
                if (m === "GET" && /^\/api\/novels\/[^/]+\/growth$/.test(p)) {
                    const id = decodeURIComponent(p.split("/")[3]);
                    if (!hasNovel(id)) return true;
                    return send(res, 200, { overview: nv.growthOverview(id), snapshots: nv.growthSnapshots(id) }), true;
                }
                if (m === "POST" && /^\/api\/novels\/[^/]+\/growth\/snapshot$/.test(p)) {
                    const id = decodeURIComponent(p.split("/")[3]);
                    if (!hasNovel(id)) return true;
                    return send(res, 201, { snapshot: nv.saveGrowthSnapshot(id) }), true;
                }
                if (m === "GET" && /^\/api\/novels\/[^/]+\/quality$/.test(p)) {
                    const id = decodeURIComponent(p.split("/")[3]);
                    if (!hasNovel(id)) return true;
                    return send(res, 200, { reports: nv.qualityReports(id, url.searchParams.get("chapter_id") || null) }), true;
                }
                if (m === "POST" && /^\/api\/novels\/[^/]+\/quality\/evaluate$/.test(p)) {
                    const id = decodeURIComponent(p.split("/")[3]);
                    if (!hasNovel(id)) return true;
                    let body; try { body = await readJson(req); } catch { body = {}; }
                    try { return send(res, 200, { report: await nv.evaluateQuality(id, str(body.chapter_id, 100)) }), true; }
                    catch (e) { return fail(res, e.status || 500, e.message, e.code ? { code: e.code } : {}), true; }
                }
                if (m === "GET" && p === "/api/novel-growth/skill-tests") {
                    const skill = url.searchParams.get("skill");
                    if (skill) return send(res, 200, { result: nv.runSkillTestSuite(skill), history: nv.skillTestHistory(skill) }), true;
                    return send(res, 200, { result: nv.runAllSkillTests(), history: nv.skillTestHistory() }), true;
                }
                if (m === "POST" && p === "/api/novel-growth/skill-tests/run-all") {
                    return send(res, 200, { result: nv.runAllSkillTests() }), true;
                }
                if (m === "GET" && /^\/api\/novels\/[^/]+\/compare$/.test(p)) {
                    const id = decodeURIComponent(p.split("/")[3]);
                    if (!hasNovel(id)) return true;
                    return send(res, 200, { comparisons: nv.comparisons(id) }), true;
                }
                if (m === "POST" && /^\/api\/novels\/[^/]+\/compare$/.test(p)) {
                    const id = decodeURIComponent(p.split("/")[3]);
                    if (!hasNovel(id)) return true;
                    let body; try { body = await readJson(req); } catch { body = {}; }
                    try { return send(res, 200, { comparison: await nv.compareModels(id, body) }), true; }
                    catch (e) { return fail(res, e.status || 500, e.message, e.code ? { code: e.code } : {}), true; }
                }
                mm = /^\/api\/novels\/([^/]+)\/compare\/([^/]+)\/select$/.exec(p);
                if (mm && m === "POST") {
                    const id = decodeURIComponent(mm[1]);
                    if (!hasNovel(id)) return true;
                    let body; try { body = await readJson(req); } catch { body = {}; }
                    try {
                        return send(res, 200, nv.selectComparisonItem(id, decodeURIComponent(mm[2]), str(body.item_id, 100), body.approved === true)), true;
                    } catch (e) { return fail(res, e.status || 500, e.message, e.code ? { code: e.code } : {}), true; }
                }
                if (m === "GET" && /^\/api\/novels\/[^/]+\/dreaming$/.test(p)) {
                    const id = decodeURIComponent(p.split("/")[3]);
                    if (!hasNovel(id)) return true;
                    return send(res, 200, { logs: nv.dreamingLogs(id) }), true;
                }
                if (m === "POST" && /^\/api\/novels\/[^/]+\/dreaming\/run$/.test(p)) {
                    const id = decodeURIComponent(p.split("/")[3]);
                    if (!hasNovel(id)) return true;
                    try { return send(res, 200, { log: await nv.runDreaming(id) }), true; }
                    catch (e) { return fail(res, e.status || 500, e.message), true; }
                }

                /* Phase 5：长篇小说记忆系统（与模型无关；项目隔离、鉴权沿用现有规则） */
                if (m === "GET" && /^\/api\/novels\/[^/]+\/memory\/overview$/.test(p)) {
                    const id = decodeURIComponent(p.split("/")[3]);
                    if (!hasNovel(id)) return true;
                    return send(res, 200, { overview: nv.memoryOverview(id) }), true;
                }
                if (m === "GET" && /^\/api\/novels\/[^/]+\/memory\/items$/.test(p)) {
                    const id = decodeURIComponent(p.split("/")[3]);
                    if (!hasNovel(id)) return true;
                    return send(res, 200, {
                        items: nv.memoryItems(id, {
                            type: url.searchParams.get("type") || null,
                            subject: url.searchParams.get("subject") || null,
                            status: url.searchParams.get("status") || null,
                            limit: int(url.searchParams.get("limit"), 300, 1, 1000),
                        }),
                    }), true;
                }
                mm = /^\/api\/novels\/([^/]+)\/memory\/items\/([^/]+)$/.exec(p);
                if (mm && m === "PATCH") {
                    const id = decodeURIComponent(mm[1]);
                    if (!hasNovel(id)) return true;
                    let body; try { body = await readJson(req); } catch (e) { return fail(res, 400, e.message), true; }
                    try { return send(res, 200, { item: nv.memoryUpdateItem(id, decodeURIComponent(mm[2]), body) }), true; }
                    catch (e) { return fail(res, e.status || 500, e.message, e.code ? { code: e.code } : {}), true; }
                }
                if (m === "GET" && /^\/api\/novels\/[^/]+\/memory\/characters$/.test(p)) {
                    const id = decodeURIComponent(p.split("/")[3]);
                    if (!hasNovel(id)) return true;
                    return send(res, 200, { characters: nv.memoryCharacters(id) }), true;
                }
                if (m === "GET" && /^\/api\/novels\/[^/]+\/memory\/events$/.test(p)) {
                    const id = decodeURIComponent(p.split("/")[3]);
                    if (!hasNovel(id)) return true;
                    return send(res, 200, { events: nv.memoryEvents(id) }), true;
                }
                if (m === "GET" && /^\/api\/novels\/[^/]+\/memory\/foreshadowing$/.test(p)) {
                    const id = decodeURIComponent(p.split("/")[3]);
                    if (!hasNovel(id)) return true;
                    return send(res, 200, { foreshadowing: nv.memoryForeshadowing(id) }), true;
                }
                if (m === "GET" && /^\/api\/novels\/[^/]+\/memory\/search$/.test(p)) {
                    const id = decodeURIComponent(p.split("/")[3]);
                    if (!hasNovel(id)) return true;
                    const q = str(url.searchParams.get("q"), 500);
                    if (!q) return fail(res, 400, "搜索内容不能为空"), true;
                    return send(res, 200, nv.memorySearch(id, q)), true;
                }
                if (m === "GET" && /^\/api\/novels\/[^/]+\/memory\/proposals$/.test(p)) {
                    const id = decodeURIComponent(p.split("/")[3]);
                    if (!hasNovel(id)) return true;
                    const status = url.searchParams.get("status") || null;
                    return send(res, 200, { proposals: nv.memoryProposals(id, { status }) }), true;
                }
                mm = /^\/api\/novels\/([^/]+)\/memory\/proposals\/([^/]+)\/(accept|reject|modify)$/.exec(p);
                if (mm && m === "POST") {
                    const id = decodeURIComponent(mm[1]), pid = decodeURIComponent(mm[2]);
                    if (!hasNovel(id)) return true;
                    let body; try { body = await readJson(req); } catch { body = {}; }
                    try {
                        if (mm[3] === "reject") return send(res, 200, nv.memoryRejectProposal(id, pid)), true;
                        if (mm[3] === "modify") {
                            const modified = body.proposed_data && typeof body.proposed_data === "object" ? body.proposed_data : body;
                            return send(res, 200, nv.memoryAcceptProposal(id, pid, { modifiedData: modified })), true;
                        }
                        return send(res, 200, nv.memoryAcceptProposal(id, pid)), true;
                    } catch (e) { return fail(res, e.status || 500, e.message, e.code ? { code: e.code } : {}), true; }
                }
                if (m === "GET" && /^\/api\/novels\/[^/]+\/memory\/conflicts$/.test(p)) {
                    const id = decodeURIComponent(p.split("/")[3]);
                    if (!hasNovel(id)) return true;
                    return send(res, 200, { conflicts: nv.memoryConflicts(id, { status: url.searchParams.get("status") || null }) }), true;
                }
                mm = /^\/api\/novels\/([^/]+)\/memory\/conflicts\/([^/]+)\/resolve$/.exec(p);
                if (mm && m === "POST") {
                    const id = decodeURIComponent(mm[1]);
                    if (!hasNovel(id)) return true;
                    let body; try { body = await readJson(req); } catch { body = {}; }
                    try {
                        const ok = nv.memoryResolveConflict(id, decodeURIComponent(mm[2]), str(body.status, 20) || "resolved");
                        return ok ? send(res, 200, { ok: true }) : fail(res, 404, "冲突不存在"), true;
                    } catch (e) { return fail(res, e.status || 500, e.message, e.code ? { code: e.code } : {}), true; }
                }
                if (m === "POST" && /^\/api\/novels\/[^/]+\/memory\/rebuild$/.test(p)) {
                    const id = decodeURIComponent(p.split("/")[3]);
                    if (!hasNovel(id)) return true;
                    let body; try { body = await readJson(req); } catch { body = {}; }
                    try {
                        const jobs = nv.memoryRebuild(id, { chapterId: str(body.chapter_id, 120) || null });
                        return send(res, 202, { jobs }), true;
                    } catch (e) { return fail(res, e.status || 500, e.message, e.code ? { code: e.code } : {}), true; }
                }
                if (m === "GET" && /^\/api\/novels\/[^/]+\/memory\/jobs$/.test(p)) {
                    const id = decodeURIComponent(p.split("/")[3]);
                    if (!hasNovel(id)) return true;
                    return send(res, 200, { jobs: nv.memoryJobs(id, { chapterId: url.searchParams.get("chapter_id") || null }) }), true;
                }
                mm = /^\/api\/novels\/([^/]+)\/memory\/jobs\/([^/]+)\/retry$/.exec(p);
                if (mm && m === "POST") {
                    const id = decodeURIComponent(mm[1]);
                    if (!hasNovel(id)) return true;
                    try { return send(res, 200, { job: nv.memoryRetryJob(id, decodeURIComponent(mm[2])) }), true; }
                    catch (e) { return fail(res, e.status || 500, e.message, e.code ? { code: e.code } : {}), true; }
                }
                if (m === "GET" && /^\/api\/novels\/[^/]+\/memory\/snapshots$/.test(p)) {
                    const id = decodeURIComponent(p.split("/")[3]);
                    if (!hasNovel(id)) return true;
                    return send(res, 200, { snapshots: nv.memorySnapshots(id) }), true;
                }
                if (m === "GET" && /^\/api\/novels\/[^/]+\/memory\/context$/.test(p)) {
                    const id = decodeURIComponent(p.split("/")[3]);
                    if (!hasNovel(id)) return true;
                    const chapterId = url.searchParams.get("chapter_id") || null;
                    const taskText = url.searchParams.get("task_text") || "";
                    return send(res, 200, { context: nv.memoryContext(id, { chapterId, taskText }) }), true;
                }
            }

            return fail(res, 404, "接口不存在", { code: "not_found" }), true;
        } catch (err) {
            log(`[myclaw] ${m} ${p} 失败: ${err.stack || err.message}`);
            if (!res.headersSent) fail(res, 500, "服务端出错", { code: "internal" });
            return true;
        }
    };
}
