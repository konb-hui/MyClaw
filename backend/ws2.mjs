/**
 * MyClaw WebSocket v2（/ws/v2）。
 *
 * 相比网页版那条 /ws：带消息 id / seq、支持按游标补齐、有心跳、能收已读回执。
 * 老的 /ws 一个字节都不改，网页版继续用。
 */
import { WebSocketServer } from "ws";
import * as store from "./store.mjs";
import { PROTOCOL } from "./service.mjs";

const HEARTBEAT_MS = 25_000;

export function createWs2(svc, ctx) {
    const { db, auth } = svc;
    const log = ctx.log || (() => {});
    const wss = new WebSocketServer({ noServer: true });

    const send = (ws, obj) => { if (ws.readyState === 1) { try { ws.send(JSON.stringify(obj)); } catch { /* 已断开 */ } } };

    wss.on("connection", (ws, req, device) => {
        svc.clients.add(ws);
        ws.isAlive = true;
        ws.deviceId = device.id;
        ws.on("pong", () => { ws.isAlive = true; });
        send(ws, {
            type: "hello",
            protocol: PROTOCOL,
            server_time: Date.now(),
            latest_seq: store.latestSeq(db),
            agent: svc.agentStatus(),
            conversations: store.listConversations(db, { userId: device.user_id }),
            device: { id: device.id, name: device.device_name },
        });
        ws.on("message", (data) => handle(ws, data).catch((err) => send(ws, { type: "error", message: err.message })));
        ws.on("close", () => { svc.clients.delete(ws); });
        ws.on("error", () => { svc.clients.delete(ws); });
    });

    const timer = setInterval(() => {
        for (const ws of svc.clients) {
            if (ws.isAlive === false) { try { ws.terminate(); } catch { /* ignore */ } svc.clients.delete(ws); continue; }
            ws.isAlive = false;
            try { ws.ping(); } catch { /* ignore */ }
        }
    }, HEARTBEAT_MS);
    timer.unref?.();

    async function handle(ws, data) {
        let m;
        try { m = JSON.parse(data.toString()); } catch { return; }
        switch (m.type) {
            case "ping":
                send(ws, { type: "pong", t: m.t ?? Date.now(), server_time: Date.now() });
                return;

            case "sync": {
                const afterSeq = Math.max(0, Number(m.after_seq) || 0);
                const limit = Math.min(500, Math.max(1, Number(m.limit) || 200));
                const device = store.getDevice(db, ws.deviceId);
                const messages = store.syncMessages(db, { afterSeq, limit, userId: device?.user_id || null });
                send(ws, { type: "sync", messages, latest_seq: store.latestSeq(db), has_more: messages.length === limit });
                return;
            }

            case "read": {
                const device = store.getDevice(db, ws.deviceId);
                const sameUser = (convId) => {
                    const c = store.getConversation(db, convId);
                    return !!c && !!device && c.user_id === device.user_id;
                };
                if (m.message_id) {
                    const msg = store.getMessage(db, String(m.message_id));
                    if (!msg || !sameUser(msg.conversation_id)) {
                        send(ws, { type: "error", code: "not_found", message: "消息不存在" });
                        return;
                    }
                    const r = store.markRead(db, msg.id);
                    if (r.message && r.changed) {
                        svc.broadcast({
                            type: "message.read", message_id: r.message.id,
                            conversation_id: r.message.conversation_id, read_at: r.message.read_at,
                        });
                    }
                } else if (m.conversation_id) {
                    const convId = String(m.conversation_id);
                    if (!sameUser(convId)) {
                        send(ws, { type: "error", code: "not_found", message: "会话不存在" });
                        return;
                    }
                    const upTo = Number(m.up_to_seq) || store.latestSeq(db);
                    const r = store.markReadUpTo(db, convId, upTo);
                    if (r.changed) {
                        svc.broadcast({ type: "message.read", conversation_id: convId, up_to_seq: upTo, read_at: r.read_at });
                    }
                }
                return;
            }

            case "prompt": {
                const files = Array.isArray(m.files)
                    ? m.files.slice(0, 8).map((f) => ({ id: String(f?.id || ""), name: String(f?.name || ""), mime: String(f?.mime || "") })).filter((f) => f.id)
                    : [];
                const clientMsgId = m.client_msg_id ? String(m.client_msg_id).slice(0, 80) : null;
                const device = store.getDevice(db, ws.deviceId);
                const r = await svc.sendUserMessage({
                    convId: String(m.conversation_id || "conv-main"),
                    content: String(m.text ?? m.content ?? ""),
                    files,
                    clientMsgId,
                    deviceId: ws.deviceId,
                    source: "app",
                    userId: device?.user_id || null,
                });
                if (!r.ok) {
                    // 必须带回 client_msg_id，客户端据此判断是哪条待确认消息失败
                    send(ws, {
                        type: "error", code: r.code || "bad_request", message: r.error,
                        client_msg_id: r.client_msg_id ?? clientMsgId,
                        message_obj: r.message || null,
                        retry_after: r.retry_after,
                    });
                } else {
                    send(ws, {
                        type: "prompt.accepted", message: r.message, task: r.task,
                        client_msg_id: r.client_msg_id ?? clientMsgId,
                    });
                }
                return;
            }

            case "cancel":
                ctx.cancelTurn?.();
                return;

            default:
                send(ws, { type: "error", code: "unknown_type", message: `未知指令 ${m.type}` });
        }
    }

    return {
        /** 返回 true 表示这条 upgrade 归 v2 处理。 */
        handleUpgrade(req, socket, head, url) {
            // 凭证只认 Authorization 头：URL Query 会被代理访问日志记下。
            const h = req.headers.authorization || "";
            const raw = /^Bearer\s+/i.test(h) ? h.replace(/^Bearer\s+/i, "").trim() : "";
            const device = auth.verifyAccess(raw);
            if (!device) {
                socket.write("HTTP/1.1 401 Unauthorized\r\n\r\n");
                socket.destroy();
                return true;
            }
            wss.handleUpgrade(req, socket, head, (ws) => wss.emit("connection", ws, req, device));
            return true;
        },
        close() { clearInterval(timer); },
    };
}
