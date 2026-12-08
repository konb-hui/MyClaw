/**
 * 0.1.16 可靠性回归：一轮回复要么全部落库，要么一条都不落。
 *
 * 用真实的 createService + 临时 SQLite，不碰 7317、不触发 Agent。
 * 跑：node myclaw/test-reliability.mjs
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import assert from "node:assert/strict";
import { createService } from "./service.mjs";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "myclaw-rel-"));
const svc = createService({ dbPath: path.join(tmp, "myclaw.db"), sharedToken: "rel-test", log: () => {} });
const db = svc.db;
const frames = [];
const client = { readyState: 1, send: (s) => frames.push(JSON.parse(s)) };
svc.clients.add(client);

let pass = 0;
const ok = (name, cond, extra = "") => { assert.ok(cond, `${name} ${extra}`); pass++; console.log("  ✓", name); };
const msgCount = () => db.prepare("SELECT COUNT(*) AS n FROM messages").get().n;
const notifCount = () => db.prepare("SELECT COUNT(*) AS n FROM notification_events").get().n;
const byContent = (c) => db.prepare("SELECT * FROM messages WHERE content = ? ORDER BY seq").all(c);
const taskOf = (id) => db.prepare("SELECT * FROM tasks WHERE id = ?").get(id);
const metaOf = (row) => JSON.parse(row.metadata || "{}");

try {
    console.log("== 一轮回复：中途失败必须整轮回滚 ==");
    const t1 = svc.hooks.onTurnStart({ turnId: "rel-1", text: "先问一句" });
    const before = msgCount();
    const notifBefore = notifCount();
    // 让第二段写入触发 SQLite 约束错误：如果实现是逐条提交，第一段会残留。
    db.exec(`CREATE TRIGGER rel_fail_second BEFORE INSERT ON messages
             WHEN NEW.content = '第二段' BEGIN SELECT RAISE(ABORT, 'boom'); END;`);
    try {
        svc.hooks.onTurnEnd({ text: "第一段\n第二段\n第三段", stopReason: "end_turn" });
    } catch { /* 允许抛错，下面按数据库和广播结果判断 */ }
    db.exec("DROP TRIGGER rel_fail_second");

    ok("半轮消息没有落库", byContent("第一段").length === 0 && byContent("第三段").length === 0,
        `第一段=${byContent("第一段").length} 第三段=${byContent("第三段").length}`);
    ok("消息总数没有增加", msgCount() === before);
    ok("通知队列没有增加", notifCount() === notifBefore);
    ok("任务没有误标完成", taskOf(t1.task.id).status !== "done", taskOf(t1.task.id).status);
    const halfFrames = frames.filter((f) =>
        f.type === "message" && (f.message?.content === "第一段" || f.message?.content === "第三段"));
    ok("半轮没有广播给客户端", halfFrames.length === 0);

    console.log("== 正常多段：提交成功后再广播 ==");
    frames.length = 0;
    const t2 = svc.hooks.onTurnStart({ turnId: "rel-2", text: "再来一次" });
    const r2 = svc.hooks.onTurnEnd({ text: "一\n二\n三", stopReason: "end_turn" });
    const rows = ["一", "二", "三"].map((c) => byContent(c)[0]);
    ok("三段都落库", !!r2 && rows.every(Boolean));
    ok("seq 递增", rows[0].seq < rows[1].seq && rows[1].seq < rows[2].seq);
    ok("burst 元数据完整", rows.every((r, i) => metaOf(r).burst_index === i && metaOf(r).burst_total === 3));
    ok("同一轮多段共享 stream_id", rows.every((r) => metaOf(r).stream_id === metaOf(rows[0]).stream_id));
    ok("任务完成", taskOf(t2.task.id).status === "done");
    ok("只有最后一段进通知队列",
        db.prepare("SELECT COUNT(*) AS n FROM notification_events WHERE message_id = ?").get(rows[2].id).n === 1 &&
        db.prepare("SELECT COUNT(*) AS n FROM notification_events WHERE message_id = ?").get(rows[0].id).n === 0);
    const msgFrames = frames.filter((f) => f.type === "message" && ["一", "二", "三"].includes(f.message?.content));
    ok("提交后广播三段", msgFrames.length === 3);
    const events = db.prepare("SELECT * FROM task_events WHERE task_id = ? ORDER BY seq").all(t2.task.id);
    ok("任务状态事件同轮提交", events.some((e) => e.kind === "status" && JSON.parse(e.payload || "{}").status === "done"));

    console.log("== 同一轮重复提交（active 生命周期防重，不是数据库层独立幂等） ==");
    const beforeDup = msgCount();
    const again = svc.hooks.onTurnEnd({ text: "一\n二\n三" });
    ok("重复提交不会重复写入", again === null && msgCount() === beforeDup);
    // 说明：active 在第一次 onTurnEnd 里已被清空，第二次直接 return。
    // 这是调用链上的生命周期保护；如果绕过 hooks 直接往 store 插同样的内容，数据库不会自动去重。

    console.log("== 提交成功但广播失败 ==");
    const bad = { readyState: 1, send: () => { throw new Error("ws down"); } };
    svc.clients.add(bad);
    const t3 = svc.hooks.onTurnStart({ turnId: "rel-3", text: "广播会挂" });
    const r3 = svc.hooks.onTurnEnd({ text: "甲\n乙", stopReason: "end_turn" });
    ok("广播失败不影响落库", !!r3 && byContent("甲").length === 1 && byContent("乙").length === 1);
    const synced = svc.store.syncMessages(db, { afterSeq: 0, limit: 500 }).map((m) => m.content);
    ok("重连后 sync 能补齐", synced.includes("甲") && synced.includes("乙"));
    ok("广播失败任务仍完成", taskOf(t3.task.id).status === "done");
    svc.clients.delete(bad);

    console.log("== 媒体与文本交错到达 ==");
    const t4 = svc.hooks.onTurnStart({ turnId: "rel-4", text: "看她画的图" });
    const img = svc.hooks.onMedia({ kind: "image", mediaId: "media-rel-1", name: "图1.png", mime: "image/png" });
    svc.hooks.onTurnEnd({ text: "第一段\n第二段", stopReason: "end_turn" });
    const seg1 = byContent("第一段")[0];
    const seg2 = byContent("第二段")[0];
    ok("媒体消息已落库", !!img && img.message_type === "image");
    ok("媒体与文本按产生顺序递增", img.seq < seg1.seq && seg1.seq < seg2.seq);
    ok("media_id 写进 metadata", metaOf(db.prepare("SELECT * FROM messages WHERE id = ?").get(img.id)).media_id === "media-rel-1");
    ok("媒体不会改变任务归属", taskOf(t4.task.id).status === "done");

    console.log("== 媒体重放去重 ==");
    const beforeReplay = msgCount();
    const replaySame = svc.hooks.onMedia({ kind: "image", mediaId: "media-rel-1", name: "图1.png", mime: "image/png" });
    ok("同一进程重放不重复", msgCount() === beforeReplay && replaySame?.id === img.id);

    // 模拟服务重启：关库后用同一个库文件重新起服务，重放同一 media_id 仍不能新增消息。
    db.close();
    const svc2 = createService({ dbPath: path.join(tmp, "myclaw.db"), sharedToken: "rel-test", log: () => {} });
    const replayRestart = svc2.hooks.onMedia({ kind: "image", mediaId: "media-rel-1", name: "图1.png", mime: "image/png" });
    const mediaRows = svc2.db.prepare(
        "SELECT COUNT(*) AS n FROM messages WHERE json_extract(metadata, '$.media_id') = 'media-rel-1'").get().n;
    ok("服务重启后重放仍不重复", replayRestart?.id === img.id && mediaRows === 1);
    svc2.db.close();

    console.log(`\n全部通过：${pass} 项`);
} finally {
    try { db.close(); } catch { /* 已关 */ }
    try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* 忽略 */ }
}
