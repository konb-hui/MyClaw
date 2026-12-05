import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, "..");

function loadDotEnv(file) {
    try { process.loadEnvFile(file); } catch { /* 没有这个文件就跳过 */ }
}

/**
 * 解析 Fairy 数据目录（含 tools/、storage/、wechat-acp-bridge/ 的那一层）。
 * 优先级：环境变量 FAIRY_HOME > 仓库根目录 .env > myclaw.config.json。
 */
export function fairyHome() {
    loadDotEnv(path.join(repoRoot, ".env"));
    loadDotEnv(path.join(process.cwd(), ".env"));
    const fromEnv = (process.env.FAIRY_HOME || "").trim();
    if (fromEnv) return path.resolve(fromEnv);

    for (const file of [
        process.env.MYCLAW_CONFIG,
        path.join(repoRoot, "myclaw.config.json"),
        path.join(process.cwd(), "myclaw.config.json"),
    ].filter(Boolean)) {
        try {
            const cfg = JSON.parse(fs.readFileSync(file, "utf-8"));
            const value = String(cfg.fairyHome || cfg.FAIRY_HOME || "").trim();
            if (value) return path.resolve(path.dirname(file), value);
        } catch { /* 继续找下一个 */ }
    }

    console.error([
        "找不到 Fairy 数据目录。请任选一种方式配置：",
        "  1) 设置环境变量 FAIRY_HOME（例如 export FAIRY_HOME=/path/to/Fairy）；",
        `  2) 在仓库根目录创建 .env，写一行 FAIRY_HOME=/path/to/Fairy（${path.join(repoRoot, ".env")}）；`,
        '  3) 创建 myclaw.config.json，内容 {"fairyHome": "/path/to/Fairy"}。',
        "详见 docs/CONFIG.md。",
    ].join("\n"));
    process.exit(1);
}

/** MyClaw 的 SQLite 库路径，可用 ACP_WS_MYCLAW_DB 单独覆盖。 */
export function myclawDbPath() {
    return process.env.ACP_WS_MYCLAW_DB || path.join(fairyHome(), "storage", "myclaw.db");
}
