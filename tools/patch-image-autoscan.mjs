/**
 * 关闭 scanImages 的「工具输出自动发图」。
 *
 * 背景：桥接原来会把 toolRaw 里出现过的图片路径都当成她想发的图，整理/发帖类任务
 * 的工作图和截图会被自动推给用户（2026-12-08：没让发图却收到 4 张）。
 * 补丁后只发两类：显式 <deliver-assets> 点名，或她回复正文里写出的图片路径。
 *
 * 用法：node tools/patch-image-autoscan.mjs <server.mjs 路径>
 * 可用 ACP_WS_SERVER 环境变量代替参数；已打过补丁会直接跳过。
 */
import fs from "node:fs";

const target = process.argv[2] || process.env.ACP_WS_SERVER;
if (!target) {
    console.error("用法: node tools/patch-image-autoscan.mjs <server.mjs>");
    process.exit(1);
}

let s = fs.readFileSync(target, "utf8");
const from = `    // deliver-assets 里点了名就只发那几张；否则退回扫正文和工具结果。
    const hay = explicit.length ? explicit.join("\\n") : [t.reply, ...t.toolRaw].join("\\n");`;
const to = `    // deliver-assets 里点了名就只发那几张；否则只扫她**回复正文**里写出的图。
    // 工具输出（toolRaw）只证明她处理过这些文件，不代表她想发；扫它会把
    // 整理/发帖任务的工作图和截图自动推给用户（12-08：没让她发图却收到 4 张）。
    const hay = explicit.length ? explicit.join("\\n") : String(t.reply || "");`;

if (!s.includes(from)) {
    if (s.includes(`String(t.reply || "")`)) {
        console.log("已经打过补丁，无需修改");
        process.exit(0);
    }
    console.error("锚点没找到：scanImages 结构可能已变化，请手动检查");
    process.exit(1);
}

s = s.replace(from, to);
const capFrom = `    for (const m of hay.matchAll(re)) {\n        if (sent >= 4) break;`;
const capTo = `    for (const m of hay.matchAll(re)) {\n        // 显式 deliver-assets 有几张发几张；正文兜底扫描仍限制 4 张，避免刷屏。\n        if (!explicit.length && sent >= 4) break;`;
if (s.includes(capFrom)) s = s.replace(capFrom, capTo);
else console.warn("提示：4 张上限的锚点未找到，只改了扫描来源");

fs.writeFileSync(target, s, "utf8");
console.log("已关闭工具输出自动发图：" + target);
