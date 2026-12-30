#!/usr/bin/env node
/**
 * 同步 Literary Engine 规则包：从 novel-workshop 权威源导出到 backend/literary-engine 并校验。
 * 用法：npm run literary:sync
 * 源目录：环境变量 NOVEL_WORKSHOP_DIR，或与 MyClaw 并列的 ../novel-workshop。
 * 运行时不依赖此脚本；只有更新规则时在能访问 novel-workshop 检出的机器上执行。
 */
import { existsSync } from "node:fs";
import { join, dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";

const here = dirname(fileURLToPath(import.meta.url));
const source = process.env.NOVEL_WORKSHOP_DIR || resolve(here, "..", "..", "novel-workshop");
const exportScript = join(source, "literary-engine", "scripts", "export-package.mjs");
const verifyScript = join(source, "literary-engine", "scripts", "verify-package.mjs");
if (!existsSync(exportScript)) {
    console.error(`找不到 novel-workshop 规则源：${exportScript}\n请设置 NOVEL_WORKSHOP_DIR 指向 novel-workshop 检出目录。`);
    process.exit(1);
}
const target = join(here, "literary-engine");
execFileSync("node", [exportScript, "--target", target, ...process.argv.slice(2)], { stdio: "inherit" });
execFileSync("node", [verifyScript, "--package", target], { stdio: "inherit" });
