/**
 * MyClaw 统一消息服务 —— 存储层（Node 24 内置 node:sqlite，零依赖）
 *
 * 设计要点：
 * - messages.seq 是全局自增游标，App 用 after_seq 做增量同步与去重。
 * - 消息、通知事件、outbox 事件在同一个事务里落盘（Outbox Pattern），
 *   避免「消息写成功但推送事件丢了」。
 * - 现有 chat-history.md / turns.jsonl 照旧生成，本库不接管她的大脑。
 */
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

export const SCHEMA_VERSION = 2;

const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS schema_meta (
    key   TEXT PRIMARY KEY,
    value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS devices (
    id             TEXT PRIMARY KEY,
    user_id        TEXT NOT NULL,
    device_name    TEXT NOT NULL,
    device_model   TEXT,
    platform       TEXT,
    push_provider  TEXT,
    push_token     TEXT,
    last_active_at INTEGER,
    created_at     INTEGER NOT NULL,
    revoked_at     INTEGER
);

CREATE TABLE IF NOT EXISTS auth_tokens (
    id         TEXT PRIMARY KEY,
    device_id  TEXT NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
    kind       TEXT NOT NULL,               -- access | refresh
    token_hash TEXT NOT NULL,
    expires_at INTEGER NOT NULL,
    created_at INTEGER NOT NULL,
    revoked_at INTEGER
);
CREATE INDEX IF NOT EXISTS idx_auth_tokens_hash ON auth_tokens(token_hash);
CREATE INDEX IF NOT EXISTS idx_auth_tokens_device ON auth_tokens(device_id);

CREATE TABLE IF NOT EXISTS conversations (
    id         TEXT PRIMARY KEY,
    user_id    TEXT NOT NULL,
    agent_id   TEXT NOT NULL,
    title      TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS messages (
    seq             INTEGER PRIMARY KEY AUTOINCREMENT,
    id              TEXT NOT NULL UNIQUE,
    conversation_id TEXT NOT NULL REFERENCES conversations(id),
    agent_id        TEXT NOT NULL,
    sender          TEXT NOT NULL,          -- user | agent | system
    message_type    TEXT NOT NULL,          -- text | image | file | notice
    content         TEXT NOT NULL,
    metadata        TEXT,                   -- JSON
    client_msg_id   TEXT,                   -- App 端幂等键
    status          TEXT NOT NULL DEFAULT 'accepted', -- pending | accepted | failed（用户消息）
    created_at      INTEGER NOT NULL,
    read_at         INTEGER
);
CREATE INDEX IF NOT EXISTS idx_messages_conv_seq ON messages(conversation_id, seq);
CREATE UNIQUE INDEX IF NOT EXISTS idx_messages_client ON messages(conversation_id, client_msg_id)
    WHERE client_msg_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS tasks (
    id              TEXT PRIMARY KEY,
    user_id         TEXT NOT NULL DEFAULT 'owner',
    agent_id        TEXT NOT NULL,
    conversation_id TEXT,
    title           TEXT NOT NULL,
    status          TEXT NOT NULL,          -- queued | running | done | failed | cancelled
    progress        INTEGER,
    steps           INTEGER NOT NULL DEFAULT 0,
    result          TEXT,
    error           TEXT,
    created_at      INTEGER NOT NULL,
    updated_at      INTEGER NOT NULL,
    finished_at     INTEGER
);
CREATE INDEX IF NOT EXISTS idx_tasks_status ON tasks(status, created_at);

CREATE TABLE IF NOT EXISTS task_events (
    id      INTEGER PRIMARY KEY AUTOINCREMENT,
    task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
    seq     INTEGER NOT NULL,
    kind    TEXT NOT NULL,                  -- tool | status | log
    payload TEXT,
    at      INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_task_events_task ON task_events(task_id, seq);

CREATE TABLE IF NOT EXISTS notification_events (
    id           TEXT PRIMARY KEY,
    message_id   TEXT,
    device_id    TEXT,
    priority     TEXT NOT NULL,             -- LOW | NORMAL | HIGH | URGENT
    category     TEXT NOT NULL,             -- agent_message | task_done | task_error | confirm | reminder
    status       TEXT NOT NULL,             -- pending | sent | failed | skipped
    attempts     INTEGER NOT NULL DEFAULT 0,
    last_error   TEXT,
    sent_at      INTEGER,
    delivered_at INTEGER,
    clicked_at   INTEGER,
    created_at   INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_notif_status ON notification_events(status, created_at);

CREATE TABLE IF NOT EXISTS outbox_events (
    id              TEXT PRIMARY KEY,
    event_type      TEXT NOT NULL,          -- notification | message
    payload         TEXT NOT NULL,
    status          TEXT NOT NULL,          -- pending | done | failed
    attempts        INTEGER NOT NULL DEFAULT 0,
    next_attempt_at INTEGER NOT NULL,
    last_error      TEXT,
    created_at      INTEGER NOT NULL,
    updated_at      INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_outbox_pending ON outbox_events(status, next_attempt_at);

CREATE TABLE IF NOT EXISTS audit_log (
    id        INTEGER PRIMARY KEY AUTOINCREMENT,
    at        INTEGER NOT NULL,
    device_id TEXT,
    action    TEXT NOT NULL,
    detail    TEXT
);

CREATE TABLE IF NOT EXISTS login_attempts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    ip TEXT NOT NULL,
    at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_login_attempts_ip ON login_attempts(ip, at);

-- 大脑配置：CLI 档案 / OpenAI 兼容供应商 / 当前选择。
-- value 一律存 JSON；API Key 不加密（本机单用户库），接口只回尾号与 has_key。
CREATE TABLE IF NOT EXISTS settings (
    key        TEXT PRIMARY KEY,
    value      TEXT NOT NULL,
    updated_at INTEGER NOT NULL
);
`;

/** 打开库并确保 schema 就位。返回 DatabaseSync。 */
export function openDb(dbPath, { log = () => {} } = {}) {
    const dir = path.dirname(dbPath);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    const db = new DatabaseSync(dbPath);
    db.exec("PRAGMA journal_mode = WAL;");
    db.exec("PRAGMA foreign_keys = ON;");
    db.exec("PRAGMA busy_timeout = 5000;");
    db.exec(SCHEMA_SQL);

    const row = db.prepare("SELECT value FROM schema_meta WHERE key = 'schema_version'").get();
    if (!row) {
        db.prepare("INSERT INTO schema_meta (key, value) VALUES ('schema_version', ?)").run(String(SCHEMA_VERSION));
        log(`[myclaw] 建库完成 schema=${SCHEMA_VERSION} ${dbPath}`);
    } else if (Number(row.value) < SCHEMA_VERSION) {
        migrate(db, Number(row.value), log);
        db.prepare("UPDATE schema_meta SET value = ? WHERE key = 'schema_version'").run(String(SCHEMA_VERSION));
        log(`[myclaw] schema ${row.value} → ${SCHEMA_VERSION} 迁移完成`);
    } else if (Number(row.value) !== SCHEMA_VERSION) {
        log(`[myclaw] schema 版本 ${row.value} != ${SCHEMA_VERSION}，按当前代码补齐缺失对象`);
    }

    // 任务事件 (task_id, seq) 唯一：先清掉历史竞态重复，再建唯一索引。
    // 老库没有这个约束时，并发 append 可能写入同一 seq，保留 id 最大的那条。
    db.exec(`DELETE FROM task_events WHERE id NOT IN
             (SELECT MAX(id) FROM task_events GROUP BY task_id, seq)`);
    db.exec("CREATE UNIQUE INDEX IF NOT EXISTS idx_task_events_unique ON task_events(task_id, seq)");
    return db;
}

/** v1 → v2：消息状态、任务归属、登录限流持久化。 */
function migrate(db, from, log) {
    if (from < 2) {
        const msgCols = db.prepare("PRAGMA table_info(messages)").all().map((r) => r.name);
        if (!msgCols.includes("status")) {
            db.exec("ALTER TABLE messages ADD COLUMN status TEXT NOT NULL DEFAULT 'accepted'");
        }
        const taskCols = db.prepare("PRAGMA table_info(tasks)").all().map((r) => r.name);
        if (!taskCols.includes("user_id")) {
            db.exec("ALTER TABLE tasks ADD COLUMN user_id TEXT NOT NULL DEFAULT 'owner'");
        }
        // 旧库里 pending 一定是卡在启动过程中的消息，启动恢复会统一标 failed。
        log(`[myclaw] 迁移 v1→v2：messages.status / tasks.user_id / login_attempts`);
    }
}

/** 在一个事务里跑 fn；抛错则整体回滚。 */
export function tx(db, fn) {
    db.exec("BEGIN IMMEDIATE");
    try {
        const out = fn();
        db.exec("COMMIT");
        return out;
    } catch (err) {
        try { db.exec("ROLLBACK"); } catch { /* 已回滚 */ }
        throw err;
    }
}
