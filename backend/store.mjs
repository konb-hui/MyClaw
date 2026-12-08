/**
 * MyClaw 存储访问层：所有 SQL 集中在这里，上层（http/ws）不直接拼 SQL。
 * 时间一律存 epoch 毫秒（INTEGER）；metadata 存 JSON 字符串。
 */
import crypto from "node:crypto";
import { tx } from "./db.mjs";

const now = () => Date.now();
export const newId = () => crypto.randomUUID();

/* ───────────── 设备 ───────────── */

export function createDevice(db, { userId = "owner", deviceName, deviceModel = null, platform = "android", pushProvider = null, pushToken = null }) {
    const id = newId();
    const at = now();
    db.prepare(`INSERT INTO devices (id, user_id, device_name, device_model, platform, push_provider, push_token, last_active_at, created_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .run(id, userId, deviceName, deviceModel, platform, pushProvider, pushToken, at, at);
    return getDevice(db, id);
}

export function getDevice(db, id) {
    return db.prepare("SELECT * FROM devices WHERE id = ?").get(id) || null;
}

export function listDevices(db, { includeRevoked = false, userId = null } = {}) {
    const where = [];
    const args = [];
    if (!includeRevoked) where.push("revoked_at IS NULL");
    if (userId) { where.push("user_id = ?"); args.push(userId); }
    const sql = `SELECT * FROM devices${where.length ? ` WHERE ${where.join(" AND ")}` : ""} ORDER BY created_at DESC`;
    return db.prepare(sql).all(...args);
}

export function touchDevice(db, id) {
    db.prepare("UPDATE devices SET last_active_at = ? WHERE id = ?").run(now(), id);
}

export function updateDevice(db, id, { deviceName, deviceModel, pushProvider, pushToken }) {
    const cur = getDevice(db, id);
    if (!cur) return null;
    db.prepare(`UPDATE devices
                SET device_name = ?, device_model = ?, push_provider = ?, push_token = ?, last_active_at = ?
                WHERE id = ?`)
        .run(
            deviceName ?? cur.device_name,
            deviceModel ?? cur.device_model,
            pushProvider ?? cur.push_provider,
            pushToken ?? cur.push_token,
            now(), id,
        );
    return getDevice(db, id);
}

export function revokeDevice(db, id) {
    const at = now();
    return tx(db, () => {
        const r = db.prepare("UPDATE devices SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL").run(at, id);
        db.prepare("UPDATE auth_tokens SET revoked_at = ? WHERE device_id = ? AND revoked_at IS NULL").run(at, id);
        return r.changes > 0;
    });
}

/* ───────────── 令牌 ───────────── */

export function saveToken(db, { deviceId, kind, tokenHash, expiresAt }) {
    const id = newId();
    db.prepare(`INSERT INTO auth_tokens (id, device_id, kind, token_hash, expires_at, created_at)
                VALUES (?, ?, ?, ?, ?, ?)`).run(id, deviceId, kind, tokenHash, expiresAt, now());
    return id;
}

export function findToken(db, tokenHash) {
    return db.prepare(`SELECT t.*, d.device_name, d.platform, d.revoked_at AS device_revoked_at
                       FROM auth_tokens t JOIN devices d ON d.id = t.device_id
                       WHERE t.token_hash = ?`).get(tokenHash) || null;
}

export function revokeToken(db, tokenHash) {
    db.prepare("UPDATE auth_tokens SET revoked_at = ? WHERE token_hash = ? AND revoked_at IS NULL").run(now(), tokenHash);
}

/**
 * refresh 轮换：作废旧 refresh + 写入新的一对，必须在同一个事务里。
 * 任一步失败则整体回滚，旧 refresh 仍然有效，客户端可以安全重试。
 */
export function rotateTokens(db, { revokeHash, deviceId, access, refresh }) {
    const at = now();
    return tx(db, () => {
        db.prepare("UPDATE auth_tokens SET revoked_at = ? WHERE token_hash = ? AND revoked_at IS NULL").run(at, revokeHash);
        const insert = db.prepare(`INSERT INTO auth_tokens (id, device_id, kind, token_hash, expires_at, created_at)
                                   VALUES (?, ?, ?, ?, ?, ?)`);
        insert.run(newId(), deviceId, "access", access.tokenHash, access.expiresAt, at);
        insert.run(newId(), deviceId, "refresh", refresh.tokenHash, refresh.expiresAt, at);
        return true;
    });
}

/* ───────────── 登录限流（持久化，重启不丢） ───────────── */

export function recordLoginFailure(db, ip, at = now()) {
    db.prepare("INSERT INTO login_attempts (ip, at) VALUES (?, ?)").run(String(ip), at);
    // 顺手清掉一天前的记录，表不会无限长
    db.prepare("DELETE FROM login_attempts WHERE at < ?").run(at - 24 * 60 * 60 * 1000);
}

export function countLoginFailures(db, ip, since) {
    const row = db.prepare("SELECT COUNT(*) AS n FROM login_attempts WHERE ip = ? AND at >= ?").get(String(ip), since);
    return row?.n ?? 0;
}

export function clearLoginFailures(db, ip) {
    db.prepare("DELETE FROM login_attempts WHERE ip = ?").run(String(ip));
}

/* ───────────── 会话 ───────────── */

export function ensureConversation(db, { id, agentId = "fairy-a", title = "阿尔茜娅", userId = "owner" }) {
    const cur = db.prepare("SELECT * FROM conversations WHERE id = ?").get(id);
    if (cur) return cur;
    const at = now();
    db.prepare(`INSERT INTO conversations (id, user_id, agent_id, title, created_at, updated_at)
                VALUES (?, ?, ?, ?, ?, ?)`).run(id, userId, agentId, title, at, at);
    return db.prepare("SELECT * FROM conversations WHERE id = ?").get(id);
}

export function getConversation(db, id) {
    return db.prepare("SELECT * FROM conversations WHERE id = ?").get(id) || null;
}

export function listConversations(db, { userId = null } = {}) {
    // 附带最后一条消息与未读数，App 列表页一次拿全
    const where = userId ? "WHERE c.user_id = ?" : "";
    return db.prepare(`
        SELECT c.*,
               (SELECT COUNT(*) FROM messages m WHERE m.conversation_id = c.id AND m.read_at IS NULL AND m.sender != 'user') AS unread,
               (SELECT MAX(seq) FROM messages m WHERE m.conversation_id = c.id) AS last_seq
        FROM conversations c
        ${where}
        ORDER BY c.updated_at DESC`).all(...(userId ? [userId] : []));
}

export function createConversation(db, { agentId = "fairy-a", title, userId = "owner" }) {
    return ensureConversation(db, { id: newId(), agentId, title, userId });
}

export function touchConversation(db, id) {
    db.prepare("UPDATE conversations SET updated_at = ? WHERE id = ?").run(now(), id);
}

export function renameConversation(db, id, title) {
    db.prepare("UPDATE conversations SET title = ?, updated_at = ? WHERE id = ?").run(title, now(), id);
    return getConversation(db, id);
}

/* ───────────── 消息 ───────────── */

const MSG_COLS = "seq, id, conversation_id, agent_id, sender, message_type, content, metadata, client_msg_id, status, created_at, read_at";

export function rowToMessage(row) {
    if (!row) return null;
    let metadata = null;
    if (row.metadata) { try { metadata = JSON.parse(row.metadata); } catch { metadata = null; } }
    return {
        seq: row.seq,
        id: row.id,
        conversation_id: row.conversation_id,
        agent_id: row.agent_id,
        sender: row.sender,
        message_type: row.message_type,
        content: row.content,
        metadata,
        client_msg_id: row.client_msg_id || null,
        status: row.status || "accepted",
        created_at: row.created_at,
        read_at: row.read_at ?? null,
    };
}

/**
 * 落一条消息。notify 给定时，在同一事务里写 notification_events + outbox_events，
 * 保证「消息落盘」和「推送事件入队」要么都成要么都不成。
 */
export function insertMessage(db, msg, { notify = null } = {}) {
    const at = msg.createdAt ?? now();
    return tx(db, () => {
        // 幂等：App 重试会带同一个 client_msg_id
        if (msg.clientMsgId) {
            const dup = db.prepare(`SELECT ${MSG_COLS} FROM messages WHERE conversation_id = ? AND client_msg_id = ?`)
                .get(msg.conversationId, msg.clientMsgId);
            if (dup) return { message: rowToMessage(dup), duplicated: true };
        }
        const message = insertMessageRow(db, msg, at);
        if (notify) enqueueNotification(db, { messageId: message.id, ...notify });
        return { message, duplicated: false };
    });
}

/** 不带事务的单条插入；只允许在事务内部复用。 */
function insertMessageRow(db, msg, at = now()) {
    const id = msg.id || newId();
    db.prepare(`INSERT INTO messages (id, conversation_id, agent_id, sender, message_type, content, metadata, client_msg_id, status, created_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .run(id, msg.conversationId, msg.agentId || "fairy-a", msg.sender, msg.messageType || "text",
            msg.content ?? "", msg.metadata ? JSON.stringify(msg.metadata) : null, msg.clientMsgId || null,
            msg.status || "accepted", at);
    db.prepare("UPDATE conversations SET updated_at = ? WHERE id = ?").run(at, msg.conversationId);
    const row = db.prepare(`SELECT ${MSG_COLS} FROM messages WHERE id = ?`).get(id);
    return rowToMessage(row);
}

/**
 * 一轮 AI 回复的整体提交（0.1.16）。
 * 消息、任务状态、状态事件、通知在同一事务内完成；
 * 任一步失败整轮回滚，调用方只能在返回后广播，避免客户端收到半轮内容。
 */
export function commitTurnEnd(db, {
    conversationId,
    messages = [],
    taskId = null,
    taskPatch = null,
    taskEvent = null,
    notify = null,
    extraNotifications = [],
} = {}) {
    return tx(db, () => {
        const at = now();
        const rows = messages.map((m) => insertMessageRow(db, { conversationId, ...m }, m.createdAt ?? at));
        let task = null;
        if (taskId && taskPatch) task = updateTask(db, taskId, taskPatch);
        if (taskId && taskEvent) appendTaskEventNoTx(db, taskId, taskEvent);
        if (notify) enqueueNotification(db, { messageId: rows.at(-1)?.id ?? null, ...notify });
        for (const n of extraNotifications) enqueueNotification(db, n);
        return { messages: rows, task };
    });
}

export function getMessage(db, id) {
    return rowToMessage(db.prepare(`SELECT ${MSG_COLS} FROM messages WHERE id = ?`).get(id));
}

export function getMessageByClientId(db, conversationId, clientMsgId) {
    return rowToMessage(db.prepare(`SELECT ${MSG_COLS} FROM messages
                                    WHERE conversation_id = ? AND client_msg_id = ?`).get(conversationId, clientMsgId));
}

/** 同一份媒体（稳定 media_id）是否已经作为消息落过库。 */
export function getMessageByMediaId(db, conversationId, mediaId) {
    return rowToMessage(db.prepare(`SELECT ${MSG_COLS} FROM messages
                                    WHERE conversation_id = ? AND json_extract(metadata, '$.media_id') = ?
                                    ORDER BY seq ASC LIMIT 1`).get(conversationId, String(mediaId)));
}

/** 消息发送状态：pending（抢占中）→ accepted / failed。返回最新行。 */
export function setMessageStatus(db, id, status) {
    db.prepare("UPDATE messages SET status = ? WHERE id = ?").run(String(status), id);
    return getMessage(db, id);
}

export function listMessages(db, conversationId, { afterSeq = 0, limit = 100 } = {}) {
    const rows = db.prepare(`SELECT ${MSG_COLS} FROM messages
                             WHERE conversation_id = ? AND seq > ?
                             ORDER BY seq ASC LIMIT ?`).all(conversationId, afterSeq, limit);
    return rows.map(rowToMessage);
}

/**
 * 按会话取真正最新的 N 条：seq 是全局递增的，不能再用 lastSeq-120 的全局窗口估算。
 * 先按 seq 倒序取 N 条，再翻成正序返回，保持和 after_seq 接口一样的输出顺序。
 */
export function latestMessages(db, conversationId, limit = 120) {
    const rows = db.prepare(`SELECT ${MSG_COLS} FROM messages
                             WHERE conversation_id = ?
                             ORDER BY seq DESC LIMIT ?`).all(conversationId, Math.max(1, limit));
    return rows.reverse().map(rowToMessage);
}

export function syncMessages(db, { afterSeq = 0, limit = 200, userId = null } = {}) {    if (userId) {
        const rows = db.prepare(`SELECT m.seq, m.id, m.conversation_id, m.agent_id, m.sender, m.message_type, m.content,
                                        m.metadata, m.client_msg_id, m.status, m.created_at, m.read_at
                                 FROM messages m JOIN conversations c ON c.id = m.conversation_id
                                 WHERE m.seq > ? AND c.user_id = ?
                                 ORDER BY m.seq ASC LIMIT ?`).all(afterSeq, userId, limit);
        return rows.map(rowToMessage);
    }
    const rows = db.prepare(`SELECT ${MSG_COLS} FROM messages WHERE seq > ? ORDER BY seq ASC LIMIT ?`).all(afterSeq, limit);
    return rows.map(rowToMessage);
}

export function latestSeq(db) {
    const row = db.prepare("SELECT MAX(seq) AS s FROM messages").get();
    return row?.s ?? 0;
}

/** 最近一窗对话，给 OpenAI 协议通道拼上下文（只取成功落库的文本消息）。 */
export function recentMessages(db, conversationId, limit = 24) {
    const rows = db.prepare(`SELECT seq, id, conversation_id, agent_id, sender, message_type, content,
                                    metadata, client_msg_id, status, created_at, read_at
                             FROM messages
                             WHERE conversation_id = ? AND status = 'accepted'
                               AND message_type = 'text'
                             ORDER BY seq DESC LIMIT ?`).all(conversationId, Math.max(1, limit));
    return rows.reverse().map(rowToMessage);
}

/* ───────────── 设置（大脑配置等） ───────────── */

export function getSetting(db, key, fallback = null) {
    const row = db.prepare("SELECT value FROM settings WHERE key = ?").get(key);
    if (!row) return fallback;
    try { return JSON.parse(row.value); } catch { return fallback; }
}

export function setSetting(db, key, value) {
    db.prepare(`INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?)
                ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`)
        .run(key, JSON.stringify(value), now());
    return value;
}

export function markRead(db, messageId) {
    const at = now();
    const r = db.prepare("UPDATE messages SET read_at = ? WHERE id = ? AND read_at IS NULL").run(at, messageId);
    const row = db.prepare(`SELECT ${MSG_COLS} FROM messages WHERE id = ?`).get(messageId);
    return { changed: r.changes > 0, message: rowToMessage(row) };
}

export function markReadUpTo(db, conversationId, upToSeq) {
    const at = now();
    const r = db.prepare(`UPDATE messages SET read_at = ?
                          WHERE conversation_id = ? AND seq <= ? AND read_at IS NULL AND sender != 'user'`)
        .run(at, conversationId, upToSeq);
    return { changed: r.changes > 0, read_at: at };
}

export function countUnread(db, conversationId) {
    const row = db.prepare(`SELECT COUNT(*) AS n FROM messages
                            WHERE conversation_id = ? AND read_at IS NULL AND sender != 'user'`).get(conversationId);
    return row?.n ?? 0;
}

/* ───────────── 任务 ───────────── */

export function createTask(db, { agentId = "fairy-a", conversationId = null, title, status = "running", userId = "owner" }) {
    const id = newId();
    const at = now();
    db.prepare(`INSERT INTO tasks (id, user_id, agent_id, conversation_id, title, status, progress, steps, created_at, updated_at)
                VALUES (?, ?, ?, ?, ?, ?, NULL, 0, ?, ?)`).run(id, userId, agentId, conversationId, title, status, at, at);
    return getTask(db, id);
}

export function getTask(db, id) {
    const row = db.prepare("SELECT * FROM tasks WHERE id = ?").get(id);
    return row ? withDuration(row) : null;
}

function withDuration(row) {
    const end = row.finished_at ?? now();
    return { ...row, duration_ms: Math.max(0, end - row.created_at) };
}

export function listTasks(db, { status = null, limit = 50, userId = null } = {}) {
    const where = [];
    const args = [];
    if (status) { where.push("status = ?"); args.push(status); }
    if (userId) { where.push("user_id = ?"); args.push(userId); }
    const sql = `SELECT * FROM tasks${where.length ? ` WHERE ${where.join(" AND ")}` : ""}
                 ORDER BY created_at DESC LIMIT ?`;
    args.push(limit);
    return db.prepare(sql).all(...args).map(withDuration);
}

export function updateTask(db, id, patch) {
    const cur = db.prepare("SELECT * FROM tasks WHERE id = ?").get(id);
    if (!cur) return null;
    const next = {
        status: patch.status ?? cur.status,
        progress: patch.progress ?? cur.progress,
        steps: patch.steps ?? cur.steps,
        result: patch.result ?? cur.result,
        error: patch.error ?? cur.error,
        finished_at: patch.finishedAt ?? cur.finished_at,
    };
    db.prepare(`UPDATE tasks SET status = ?, progress = ?, steps = ?, result = ?, error = ?, finished_at = ?, updated_at = ?
                WHERE id = ?`)
        .run(next.status, next.progress, next.steps, next.result, next.error, next.finished_at, now(), id);
    return getTask(db, id);
}

export function appendTaskEvent(db, taskId, { kind = "tool", payload = null }) {
    // 事务包裹：MAX(seq)+1 与 INSERT 之间不留给别的写入插队；
    // (task_id, seq) 另有唯一索引兜底。
    return tx(db, () => appendTaskEventNoTx(db, taskId, { kind, payload }));
}

function appendTaskEventNoTx(db, taskId, { kind = "tool", payload = null }) {
    const row = db.prepare("SELECT COALESCE(MAX(seq), 0) AS s FROM task_events WHERE task_id = ?").get(taskId);
    const seq = (row?.s ?? 0) + 1;
    db.prepare("INSERT INTO task_events (task_id, seq, kind, payload, at) VALUES (?, ?, ?, ?, ?)")
        .run(taskId, seq, kind, payload ? JSON.stringify(payload) : null, now());
    return seq;
}

/**
 * 启动恢复：进程被杀时留下的 running/queued 任务和 pending 用户消息，
 * 一律标记为失败并补一条状态事件，避免 App 永远显示「正在执行」。
 */
export function recoverStaleState(db, { message = "服务重启，任务中断" } = {}) {
    const at = now();
    const tasks = db.prepare("SELECT id, status FROM tasks WHERE status IN ('running', 'queued')").all();
    for (const t of tasks) {
        db.prepare(`UPDATE tasks SET status = 'failed', error = ?, finished_at = ?, updated_at = ?
                    WHERE id = ? AND status IN ('running', 'queued')`).run(message, at, at, t.id);
        appendTaskEvent(db, t.id, { kind: "status", payload: { status: "failed", reason: "server_restart" } });
    }
    const pending = db.prepare("SELECT id FROM messages WHERE status = 'pending'").all();
    for (const m of pending) {
        db.prepare("UPDATE messages SET status = 'failed' WHERE id = ? AND status = 'pending'").run(m.id);
    }
    return { tasks: tasks.length, messages: pending.length };
}

export function listTaskEvents(db, taskId, { afterSeq = 0, limit = 200 } = {}) {
    return db.prepare("SELECT * FROM task_events WHERE task_id = ? AND seq > ? ORDER BY seq ASC LIMIT ?")
        .all(taskId, afterSeq, limit)
        .map((r) => ({ ...r, payload: r.payload ? JSON.parse(r.payload) : null }));
}

/* ───────────── 通知 / Outbox ─────────────
 * TODO(push): 厂商推送（MiPush 等）本轮尚未接入。notification_events / outbox_events
 * 是保留的投递接口：消息落库时同事务入队，后续由推送 worker 消费（换 token、重试、回执）。
 * 在此之前，主动消息只通过 WebSocket 实时下发，离线设备不会收到系统通知。
 */

export function enqueueNotification(db, { messageId = null, deviceId = null, priority = "NORMAL", category = "agent_message" }) {
    const id = newId();
    const at = now();
    db.prepare(`INSERT INTO notification_events (id, message_id, device_id, priority, category, status, attempts, created_at)
                VALUES (?, ?, ?, ?, ?, 'pending', 0, ?)`).run(id, messageId, deviceId, priority, category, at);
    db.prepare(`INSERT INTO outbox_events (id, event_type, payload, status, attempts, next_attempt_at, created_at, updated_at)
                VALUES (?, 'notification', ?, 'pending', 0, ?, ?, ?)`)
        .run(newId(), JSON.stringify({ notification_id: id, message_id: messageId, device_id: deviceId, priority, category }), at, at, at);
    return id;
}

export function listPendingOutbox(db, { limit = 50 } = {}) {
    return db.prepare(`SELECT * FROM outbox_events WHERE status = 'pending' AND next_attempt_at <= ?
                       ORDER BY created_at ASC LIMIT ?`).all(now(), limit);
}

export function markOutbox(db, id, { status, error = null, nextAttemptAt = null }) {
    db.prepare(`UPDATE outbox_events SET status = ?, attempts = attempts + 1, last_error = ?,
                next_attempt_at = COALESCE(?, next_attempt_at), updated_at = ? WHERE id = ?`)
        .run(status, error, nextAttemptAt, now(), id);
}

export function listNotifications(db, { status = null, limit = 100 } = {}) {
    return status
        ? db.prepare("SELECT * FROM notification_events WHERE status = ? ORDER BY created_at DESC LIMIT ?").all(status, limit)
        : db.prepare("SELECT * FROM notification_events ORDER BY created_at DESC LIMIT ?").all(limit);
}

export function markNotification(db, id, { status, error = null, sentAt = null }) {
    db.prepare(`UPDATE notification_events SET status = ?, attempts = attempts + 1, last_error = ?,
                sent_at = COALESCE(?, sent_at) WHERE id = ?`).run(status, error, sentAt, id);
}

/* ───────────── 审计 ───────────── */

export function audit(db, { deviceId = null, action, detail = null }) {
    db.prepare("INSERT INTO audit_log (at, device_id, action, detail) VALUES (?, ?, ?, ?)")
        .run(now(), deviceId, action, detail ? String(detail).slice(0, 500) : null);
}

export function listAudit(db, { limit = 100 } = {}) {
    return db.prepare("SELECT * FROM audit_log ORDER BY id DESC LIMIT ?").all(limit);
}
