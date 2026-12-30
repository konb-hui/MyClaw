/**
 * 存储层 + 认证的隔离自测（临时库，不碰真实 7317 与 myclaw.db）。
 * 跑：node myclaw/test-store.mjs
 */
import fs from "node:fs";
import { DatabaseSync } from "node:sqlite";
import os from "node:os";
import path from "node:path";
import assert from "node:assert/strict";
import { openDb } from "./db.mjs";
import * as store from "./store.mjs";
import { createAuth } from "./auth.mjs";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "myclaw-test-"));
const dbPath = path.join(dir, "t.db");
const db = openDb(dbPath, { log: () => {} });
let pass = 0;
const ok = (name, cond) => { assert.ok(cond, name); pass++; console.log("  ✓", name); };

console.log("== schema ==");
const tables = db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map((r) => r.name);
for (const t of ["devices", "auth_tokens", "conversations", "messages", "tasks", "task_events", "notification_events", "outbox_events", "audit_log", "login_attempts"]) {
    ok(`表 ${t} 存在`, tables.includes(t));
}
ok("schema_version=10", db.prepare("SELECT value FROM schema_meta WHERE key='schema_version'").get().value === "10");
for (const t of ["novel_memory_items", "novel_memory_sources", "novel_memory_relations", "novel_memory_proposals", "novel_memory_conflicts", "novel_memory_jobs", "novel_memory_snapshots"]) {
    ok(`记忆表 ${t} 存在`, db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name=?").get(t) !== undefined);
}
ok("FTS5 记忆索引表存在", db.prepare("SELECT name FROM sqlite_master WHERE name='novel_memory_fts'").get() !== undefined);
ok("novel_annotations 有 selection_start/selection_end 列", (() => { const c = db.prepare("PRAGMA table_info(novel_annotations)").all().map((x) => x.name); return c.includes("selection_start") && c.includes("selection_end"); })());
ok("novel_research_sources 有 legal_confirmed 列", db.prepare("PRAGMA table_info(novel_research_sources)").all().some((c) => c.name === "legal_confirmed"));
ok("messages 有 status 列", db.prepare("PRAGMA table_info(messages)").all().some((c) => c.name === "status"));
ok("tasks 有 user_id 列", db.prepare("PRAGMA table_info(tasks)").all().some((c) => c.name === "user_id"));
ok("(task_id,seq) 唯一索引", db.prepare("SELECT name FROM sqlite_master WHERE type='index' AND name='idx_task_events_unique'").get() !== undefined);

console.log("== 认证 ==");
const auth = createAuth(db, { sharedToken: "s3cret-口令" });
const bad = auth.login({ passphrase: "wrong", deviceName: "x", ip: "1.1.1.1" });
ok("错口令被拒 401", bad.ok === false && bad.status === 401);
const lg = auth.login({ passphrase: "s3cret-口令", deviceName: "小米13", deviceModel: "2211133C", platform: "android", ip: "1.1.1.1" });
ok("登录拿到 access+refresh", lg.ok && lg.access_token.length > 40 && lg.refresh_token.length > 40);
ok("库里不存明文令牌", db.prepare("SELECT COUNT(*) n FROM auth_tokens WHERE token_hash = ?").get(lg.access_token).n === 0);
ok("access 可校验", auth.verifyAccess(lg.access_token)?.id === lg.device.id);
ok("refresh 不能当 access 用", auth.verifyAccess(lg.refresh_token) === null);
const rf = auth.refresh({ refreshToken: lg.refresh_token });
ok("refresh 换新对", rf.ok && rf.access_token !== lg.access_token);
ok("旧 refresh 已作废", auth.refresh({ refreshToken: lg.refresh_token }).ok === false);
ok("旧 access 仍可用（未过期）", auth.verifyAccess(lg.access_token)?.id === lg.device.id);

console.log("== refresh 事务原子性 ==");
const dev3 = auth.login({ passphrase: "s3cret-口令", deviceName: "原子机", ip: "4.4.4.4" });
db.exec(`CREATE TRIGGER fail_access BEFORE INSERT ON auth_tokens
         WHEN NEW.kind = 'access' BEGIN SELECT RAISE(ABORT, 'boom'); END`);
let threw = false;
try { auth.refresh({ refreshToken: dev3.refresh_token }); } catch { threw = true; }
db.exec("DROP TRIGGER fail_access");
ok("写新令牌失败时抛错", threw);
ok("回滚后没有残留半套令牌",
    db.prepare("SELECT COUNT(*) n FROM auth_tokens WHERE device_id = ? AND revoked_at IS NULL").get(dev3.device.id).n === 2);
ok("失败整体回滚：旧 refresh 仍有效", auth.refresh({ refreshToken: dev3.refresh_token }).ok === true);
for (let i = 0; i < 12; i++) auth.login({ passphrase: "nope", deviceName: "x", ip: "9.9.9.9" });
ok("连错 10 次后限流 429", auth.login({ passphrase: "s3cret-口令", deviceName: "x", ip: "9.9.9.9" }).status === 429);
ok("限流不影响别的 IP", auth.login({ passphrase: "s3cret-口令", deviceName: "y", ip: "2.2.2.2" }).ok === true);
// 限流必须落库：换一个 auth 实例（模拟进程重启）仍然拦得住
const auth2 = createAuth(db, { sharedToken: "s3cret-口令" });
ok("重启后限流仍生效（持久化）", auth2.login({ passphrase: "s3cret-口令", deviceName: "x", ip: "9.9.9.9" }).status === 429);

console.log("== 撤销设备 ==");
const dev2 = auth.login({ passphrase: "s3cret-口令", deviceName: "备用机", ip: "3.3.3.3" });
ok("撤销前可用", auth.verifyAccess(dev2.access_token) !== null);
ok("撤销返回 true", store.revokeDevice(db, dev2.device.id) === true);
ok("撤销后 access 失效", auth.verifyAccess(dev2.access_token) === null);
ok("撤销后 refresh 失效", auth.refresh({ refreshToken: dev2.refresh_token }).ok === false);

console.log("== 会话与消息 ==");
const conv = store.ensureConversation(db, { id: "conv-main", title: "阿尔茜娅" });
ok("默认会话建好", conv.id === "conv-main");
const m1 = store.insertMessage(db, { conversationId: "conv-main", sender: "user", content: "在吗", clientMsgId: "c-1" });
ok("用户消息落库带 seq", m1.message.seq >= 1 && m1.message.sender === "user");
const dup = store.insertMessage(db, { conversationId: "conv-main", sender: "user", content: "在吗", clientMsgId: "c-1" });
ok("同 client_msg_id 幂等不重复", dup.duplicated === true && dup.message.id === m1.message.id);
const m2 = store.insertMessage(db,
    { conversationId: "conv-main", sender: "agent", content: "在的", metadata: { stream_id: "t1" } },
    { notify: { priority: "NORMAL", category: "agent_message" } });
ok("agent 消息带 metadata", m2.message.metadata.stream_id === "t1");
ok("通知事件入队", db.prepare("SELECT COUNT(*) n FROM notification_events WHERE message_id = ?").get(m2.message.id).n === 1);
ok("outbox 同事务入队", db.prepare("SELECT COUNT(*) n FROM outbox_events WHERE status='pending'").get().n === 1);
ok("游标增量只给新消息", store.syncMessages(db, { afterSeq: m1.message.seq }).map((m) => m.id).join() === m2.message.id);
ok("会话列表带未读数", store.listConversations(db)[0].unread === 1);
ok("标记已读", store.markRead(db, m2.message.id).changed === true);
ok("已读后未读归零", store.countUnread(db, "conv-main") === 0);
ok("重复已读不改变", store.markRead(db, m2.message.id).changed === false);

console.log("== 按会话取最近 N 条 ==");
store.ensureConversation(db, { id: "conv-b", title: "另一个会话" });
for (let i = 0; i < 30; i++) {
    store.insertMessage(db, { conversationId: "conv-b", sender: "agent", content: `B-${i}` });
}
const aLatest = store.insertMessage(db, { conversationId: "conv-main", sender: "agent", content: "A-最新" });
const newest = store.latestMessages(db, "conv-main", 2);
ok("最近 N 条按会话取，不被其他会话刷屏挤掉",
    newest.length === 2 && newest.at(-1).id === aLatest.message.id);
ok("最近 N 条仍按 seq 正序返回", newest[0].seq < newest[1].seq);
const allA = store.latestMessages(db, "conv-main", 100);
ok("会话消息不足 N 条时全部返回", allA.length >= 3 && allA.every((m) => m.conversation_id === "conv-main"));

console.log("== 任务 ==");
const task = store.createTask(db, { conversationId: "conv-main", title: "打开 Qoder CN" });
ok("任务创建 running", task.status === "running" && task.steps === 0);
store.appendTaskEvent(db, task.id, { kind: "tool", payload: { title: "bash", status: "in_progress" } });
const s2 = store.appendTaskEvent(db, task.id, { kind: "tool", payload: { title: "bash", status: "completed" } });
ok("事件 seq 递增", s2 === 2);
const done = store.updateTask(db, task.id, { status: "done", result: "好了", finishedAt: Date.now() });
ok("任务完成带时长", done.status === "done" && done.duration_ms >= 0);
ok("事件可按游标拉", store.listTaskEvents(db, task.id, { afterSeq: 1 }).length === 1);

console.log("== 消息状态 ==");
const pend = store.insertMessage(db, {
    conversationId: "conv-main", sender: "user", content: "抢占中的消息", clientMsgId: "c-pend", status: "pending",
});
ok("消息可以 pending 落库", pend.message.status === "pending");
ok("按 client_msg_id 查回同一条", store.getMessageByClientId(db, "conv-main", "c-pend")?.id === pend.message.id);
ok("状态可推进到 accepted", store.setMessageStatus(db, pend.message.id, "accepted").status === "accepted");
ok("状态可标记 failed", store.setMessageStatus(db, pend.message.id, "failed").status === "failed");
ok("普通消息默认 accepted", store.getMessage(db, m1.message.id).status === "accepted");

console.log("== 任务事件唯一约束 / 启动恢复 ==");
const t2 = store.createTask(db, { conversationId: "conv-main", title: "待恢复的任务" });
store.appendTaskEvent(db, t2.id, { kind: "tool", payload: { title: "x" } });
let dupErr = false;
try {
    db.prepare("INSERT INTO task_events (task_id, seq, kind, at) VALUES (?, ?, ?, ?)").run(t2.id, 1, "tool", Date.now());
} catch { dupErr = true; }
ok("(task_id,seq) 唯一约束生效", dupErr);
const rec = store.recoverStaleState(db);
ok("启动恢复把 running 任务标 failed", rec.tasks >= 1 && store.getTask(db, t2.id).status === "failed");
ok("恢复补了 server_restart 事件",
    store.listTaskEvents(db, t2.id).some((e) => e.kind === "status" && e.payload?.reason === "server_restart"));
const stuck = store.insertMessage(db, {
    conversationId: "conv-main", sender: "user", content: "卡在半路的消息", clientMsgId: "c-stuck", status: "pending",
});
const rec2 = store.recoverStaleState(db);
ok("启动恢复把 pending 消息标 failed", rec2.messages >= 1 && store.getMessage(db, stuck.message.id).status === "failed");

console.log("== 审计 ==");
ok("审计有记录", store.listAudit(db).some((r) => r.action === "login_failed"));

console.log("== v5→v6 向前兼容迁移 ==");
{
    const oldPath = path.join(dir, "old-v5.db");
    const raw = new DatabaseSync(oldPath);
    raw.exec("CREATE TABLE schema_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)");
    raw.exec("INSERT INTO schema_meta (key, value) VALUES ('schema_version', '5')");
    raw.exec(`CREATE TABLE novel_annotations (
        id TEXT PRIMARY KEY, novel_id TEXT NOT NULL, chapter_id TEXT NOT NULL, target_version_id TEXT,
        quote TEXT NOT NULL, anchor_before TEXT, anchor_after TEXT, paragraph_index INTEGER,
        opinion TEXT NOT NULL, mode TEXT NOT NULL DEFAULT 'local', status TEXT NOT NULL DEFAULT 'open',
        ai_result TEXT, revision_task_id TEXT, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL)`);
    raw.exec("INSERT INTO novel_annotations (id, novel_id, chapter_id, quote, opinion, created_at, updated_at) VALUES ('a1','n1','c1','旧批注原文','意见',1,1)");
    raw.exec(`CREATE TABLE novel_research_sources (
        id TEXT PRIMARY KEY, novel_id TEXT NOT NULL, name TEXT NOT NULL, author TEXT, source_url TEXT,
        license_status TEXT NOT NULL DEFAULT 'unknown', rights_note TEXT, findings TEXT, created_at INTEGER NOT NULL)`);
    raw.exec("INSERT INTO novel_research_sources (id, novel_id, name, license_status, created_at) VALUES ('r1','n1','旧资料','public_domain',1)");
    raw.close();
    const migrated = openDb(oldPath, { log: () => {} });
    const ac = migrated.prepare("PRAGMA table_info(novel_annotations)").all().map((x) => x.name);
    ok("迁移后批注表补齐 selection 列", ac.includes("selection_start") && ac.includes("selection_end"));
    ok("迁移保留旧批注数据", migrated.prepare("SELECT quote FROM novel_annotations WHERE id='a1'").get().quote === "旧批注原文");
    const rc = migrated.prepare("PRAGMA table_info(novel_research_sources)").all().map((x) => x.name);
    ok("迁移后研究资料表补齐 legal_confirmed", rc.includes("legal_confirmed"));
    ok("迁移保留旧资料数据且默认未确认", migrated.prepare("SELECT name, legal_confirmed FROM novel_research_sources WHERE id='r1'").get().legal_confirmed === 0);
    ok("迁移后 schema_version=10", migrated.prepare("SELECT value FROM schema_meta WHERE key='schema_version'").get().value === "10");
    ok("迁移后创建全部记忆表", ["novel_memory_items", "novel_memory_sources", "novel_memory_relations", "novel_memory_proposals", "novel_memory_conflicts", "novel_memory_jobs", "novel_memory_snapshots"].every((t) => migrated.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name=?").get(t) !== undefined));
    migrated.close();
}

console.log(`\n全部通过：${pass} 项  (临时库 ${dbPath})`);
db.close();
fs.rmSync(dir, { recursive: true, force: true });
