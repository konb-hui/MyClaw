/**
 * 第三段补丁：把 adapter 的真实运行状态暴露给 /api/brain（2026-12-06）。
 *
 * 解决：切换 CLI/模型后，App 一直显示「空闲时自动重启」，无法判断到底生效没有。
 * 改动四处：
 *   1. 记录每次 spawn 传给 adapter 的 brain env
 *   2. adapter 退出时清掉记录
 *   3. 装配 createMyClaw 时传入 adapterInfo()
 *   4. spawn 时把 env 先算出来再复用
 *
 * 前提：已经跑过 patch-server.mjs 与 patch-brain-cli.mjs。
 * 幂等：已经打过就退出。默认 dry-run，确认后加 --apply。
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

function loadDotEnv(file) {
    try { process.loadEnvFile(file); } catch { /* 没有就跳过 */ }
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
        } catch { /* 继续 */ }
    }
    console.error("找不到 Fairy 数据目录。请设置 FAIRY_HOME，或放 myclaw.config.json。");
    process.exit(1);
}

const APPLY = process.argv.includes("--apply");
const FAIRY_HOME = resolveFairyHome();
const P = process.env.ACP_WS_SERVER || path.join(FAIRY_HOME, "tools", "acp-ws", "server.mjs");
let s = fs.readFileSync(P, "utf-8");

if (s.includes("adapterSpawnEnv")) {
    console.log("已经打过 adapter 状态补丁，无需重复。");
    process.exit(0);
}
if (!s.includes("brain?.cliEnv?.()")) {
    console.error("✗ 先跑 patch-brain-cli.mjs --apply");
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

/* ── 1. 记录 spawn env ── */
replaceOnce(
    `/** 设置里换了 CLI/模型：adapter 空闲时重启一次，让新 env 生效。 */`,
    `/** 最近一次 spawn 传给 adapter 的 brain env（null 表示还没起）。 */
let adapterSpawnEnv = null;

/** 设置里换了 CLI/模型：adapter 空闲时重启一次，让新 env 生效。 */`,
    "adapterSpawnEnv 声明",
);

/* ── 2. spawn 前算 env ── */
replaceOnce(
    `    child = spawn(NODE, [ADAPTER], {
        cwd: CWD,
        env: { ...process.env, ADAPTER_CWD: CWD, ...(myclaw?.brain?.cliEnv?.() ?? {}) },`,
    `    const brainEnv = myclaw?.brain?.cliEnv?.() ?? {};
    adapterSpawnEnv = brainEnv;
    child = spawn(NODE, [ADAPTER], {
        cwd: CWD,
        env: { ...process.env, ADAPTER_CWD: CWD, ...brainEnv },`,
    "spawn 前计算 brainEnv",
);

/* ── 3. 退出时清空 ── */
replaceOnce(
    `        child = null; buf = ""; sessionId = null; sessionPromise = null;`,
    `        child = null; buf = ""; sessionId = null; sessionPromise = null; adapterSpawnEnv = null;`,
    "adapter 退出清空记录",
);

/* ── 4. 装配回调 ── */
replaceOnce(
    `    onBrainSwitch: () => restartAgentForBrain(),`,
    `    adapterInfo: () => ({ running: !!child, env: adapterSpawnEnv || {} }),
    onBrainSwitch: () => restartAgentForBrain(),`,
    "adapterInfo 回调",
);

console.log(`共 ${applied.length} 处改动：`);
for (const a of applied) console.log("  ·", a);

if (APPLY) {
    const backup = P + ".bak-brain-status-20261206";
    if (!fs.existsSync(backup)) fs.copyFileSync(P, backup);
    fs.writeFileSync(P, s);
    console.log(`\n已写入 ${P}（备份 ${backup}）`);
} else {
    console.log("\n（dry-run，没写盘；确认后加 --apply）");
}
