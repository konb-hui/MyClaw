import { DatabaseSync } from "node:sqlite";
import { myclawDbPath } from "./fairy-home.mjs";
const db = new DatabaseSync(myclawDbPath(), { readOnly: true });
const rows = db.prepare("SELECT seq, message_type, sender, content, metadata, created_at FROM messages ORDER BY seq DESC LIMIT 6").all();
for (const r of rows) console.log(r.seq, r.message_type, r.sender, String(r.content).slice(0, 60), String(r.metadata || "").slice(0, 120));
