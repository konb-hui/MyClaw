import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fairyHome } from "./fairy-home.mjs";

// 用法：node announce-apk.mjs <apk绝对路径> [显示名]
const src = process.argv[2];
const name = process.argv[3] || path.basename(src || "");
if (!src) { console.error("缺少 apk 路径"); process.exit(1); }

const storage = path.join(fairyHome(), "storage");
const dest = path.resolve(storage, "phone-files", name);
fs.copyFileSync(path.resolve(src), dest);
const logFile = path.join(storage, "phone-media.jsonl");
const t = new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 16).replace("T", " ");
const line = JSON.stringify({ t, w: "her", p: dest, n: name });
fs.appendFileSync(logFile, line + "\n");
const st = fs.statSync(dest);
const id = crypto.createHash("sha1")
    .update(dest.toLowerCase() + "|" + st.size + "|" + Math.round(st.mtimeMs))
    .digest("hex").slice(0, 16);
console.log("appended:", line);
console.log("media id:", id, "size:", st.size);
