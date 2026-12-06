/**
 * 第二段补丁：让「设置 → 大脑 → CLI / 模型」真正生效（2026-12-06）。
 *
 * 前提：server.mjs 已经跑过 patch-server.mjs（MyClaw 已挂载）。
 * 改动三处：
 *   1. spawn adapter 时叠加 myclaw.brain.cliEnv()（ADAPTER_CLI / ADAPTER_ARGS）
 *   2. 切换 CLI 后，adapter 空闲就自动重启，用新 env 生效
 *   3. 装配 createMyClaw 时传入 onBrainSwitch 回调
 *
 * 幂等：已经打过就直接退出。默认 dry-run，确认后加 --apply。
 * 跑：node backend/patch-brain-cli.mjs [--apply]
 * 目标文件按 FAIRY_HOME / ACP_WS_SERVER 解析，见 docs/CONFIG.md。
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

function loadDotEnv(file) {
    try { process.loadEnvFile(file); } catch { /* 没有这个文件就跳过 */ }
}

function resolveFairyHome() {
    const here = path.dirname(fileURLToPath(import.meta.url));
    loadDotEnv(path.join(here, "..", ".env"));
    loadDotEnv(path.join(process.cwd(), ".env"));
    const fromEnv = (process.env.FAIRY_HOME || "").trim();
    if (fromEnv) return path.resolve(fromEnv);
    for (const file of [
        process.env.MYCLAW_CONFIG,
        path.join(here, "..", "myclaw.config.json"),
        path.join(process.cwd(), "myclaw.config.json"),
    ].filter(Boolean)) {
        try {
            const cfg = JSON.parse(fs.readFileSync(file, "utf-8"));
            const value = String(cfg.fairyHome || cfg.FAIRY_HOME || "").trim();
            if (value) return path.resolve(path.dirname(file), value);
        } catch { /* 继续找下一个 */ }
    }
    console.error("找不到 Fairy 数据目录。请设置 FAIRY_HOME，或放 myclaw.config.json。详见 docs/CONFIG.md。");
    process.exit(1);
}

const APPLY = process.argv.includes("--apply");
const FAIRY_HOME = resolveFairyHome();
const P = process.env.ACP_WS_SERVER || path.join(FAIRY_HOME, "tools", "acp-ws", "server.mjs");
let s = fs.readFileSync(P, "utf-8");

const MARK = "brain?.cliEnv";
if (s.includes(MARK)) {
    console.log("已经打过大脑切换补丁，无需重复。");
    process.exit(0);
}
if (!s.includes("myclaw = createMyClaw({")) {
    console.error("✗ server.mjs 还没挂 MyClaw，请先跑 patch-server.mjs --apply");
    process.exit(1);
}

const applied = [];
function replaceOnce(from, to, label) {
    const i = s.indexOf(from);
    if (i < 0) { console.error("✗ 锚点没找到:", label); process.exit(1); }
    if (s.indexOf(from, i + 1) >= 0) { console.error("✗ 锚点出现多次:", label); process.exit(1); }
    s = s.slice(0, i) + to + s.slice(i + from.length);
    applied.push(label);
}

/* ── 1. adapter 空闲时重启，换 CLI/模型 ── */
replaceOnce(
    `function startAgent() {
    if (child) return;`,
    `/** 设置里换了 CLI/模型：adapter 空闲时重启一次，让新 env 生效。 */
function restartAgentForBrain() {
    let tries = 0;
    const tick = () => {
        if (!child) return;
        if (turn) { if (tries++ < 600) setTimeout(tick, 1500); return; }
        log("[myclaw] 大脑已切换，重启 adapter");
        try { child.kill(); } catch { /* 已经退了 */ }
    };
    tick();
}

function startAgent() {
    if (child) return;`,
    "restartAgentForBrain",
);

/* ── 2. spawn 时叠加大脑 env ── */
replaceOnce(
    `        env: { ...process.env, ADAPTER_CWD: CWD },`,
    `        env: { ...process.env, ADAPTER_CWD: CWD, ...(myclaw?.brain?.cliEnv?.() ?? {}) },`,
    "adapter env 叠加 cliEnv",
);

/* ── 3. 装配回调 ── */
replaceOnce(
    `    handleUpload,
    serveMedia,
});`,
    `    onBrainSwitch: () => restartAgentForBrain(),
    handleUpload,
    serveMedia,
});`,
    "onBrainSwitch 回调",
);

console.log(`共 ${applied.length} 处改动：`);
for (const a of applied) console.log("  ·", a);

if (APPLY) {
    const backup = P + ".bak-brain-20261206";
    if (!fs.existsSync(backup)) fs.copyFileSync(P, backup);
    fs.writeFileSync(P, s);
    console.log(`\n已写入 ${P}（备份 ${backup}）`);
} else {
    console.log("\n（dry-run，没写盘；确认后加 --apply）");
}
