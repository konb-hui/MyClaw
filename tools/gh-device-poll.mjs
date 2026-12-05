import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const CLIENT_ID = "178c6fc778ccc68e1d6a";
const TMP = os.tmpdir();
const dev = JSON.parse(fs.readFileSync(path.join(TMP, "device.json"), "utf-8"));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let interval = (dev.interval || 5) * 1000;
const deadline = Date.now() + (dev.expires_in || 900) * 1000;

while (Date.now() < deadline) {
    await sleep(interval);
    let text;
    try {
        const res = await fetch("https://github.com/login/oauth/access_token", {
            method: "POST",
            headers: { Accept: "application/json", "Content-Type": "application/x-www-form-urlencoded" },
            body: new URLSearchParams({
                client_id: CLIENT_ID,
                device_code: dev.device_code,
                grant_type: "urn:ietf:params:oauth:grant-type:device_code",
            }),
            signal: AbortSignal.timeout(20000),
        });
        text = await res.text();
    } catch (e) {
        console.log(`[poll] network error: ${e.message}; retrying`);
        continue;
    }
    let o;
    try { o = JSON.parse(text); } catch { console.log("[poll] non-json:", text.slice(0, 120)); continue; }
    if (o.access_token) {
        fs.writeFileSync(path.join(TMP, "gh-token.txt"), o.access_token, { mode: 0o600 });
        console.log("[poll] authorized; token saved");
        process.exit(0);
    }
    if (o.error === "authorization_pending") continue;
    if (o.error === "slow_down") { interval += 5000; console.log("[poll] slow_down"); continue; }
    console.log("[poll] failed:", o.error, o.error_description || "");
    process.exit(1);
}
console.log("[poll] device code expired");
process.exit(1);
