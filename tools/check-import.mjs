import { DatabaseSync } from "node:sqlite";
import { myclawDbPath } from "./fairy-home.mjs";
const db = new DatabaseSync(myclawDbPath(), { readOnly: true });
const c = db.prepare("SELECT COUNT(*) n, MIN(created_at) a, MAX(created_at) b, SUM(CASE WHEN read_at IS NULL AND sender='agent' THEN 1 ELSE 0 END) unread FROM messages WHERE conversation_id='conv-main'").get();
console.log("count", c.n, "| first", new Date(c.a + 8e3 * 3600).toISOString(), "| last", new Date(c.b + 8e3 * 3600).toISOString(), "| unreadAgent", c.unread);
const t = db.prepare("SELECT message_type, COUNT(*) n FROM messages WHERE conversation_id='conv-main' GROUP BY message_type").all();
console.log(t);
const seq = db.prepare("SELECT MIN(seq) a, MAX(seq) b FROM messages").get();
console.log("seq", seq.a, "-", seq.b);
