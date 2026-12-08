/**
 * 回复分段的自测：她的一行 = 一条消息，代码块/表格不拆。
 * 跑：node myclaw/test-segments.mjs
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { splitAgentReply, MAX_SEGMENT_CHARS } from "./segments.mjs";

let pass = 0;
const ok = (name, cond) => { assert.ok(cond, name); pass++; console.log("  ✓", name); };
const eq = (name, actual, expected) => ok(name, JSON.stringify(actual) === JSON.stringify(expected));

console.log("== 基本 ==");
eq("空文本 → 无消息", splitAgentReply("  \n\n "), []);
eq("一行 → 一条（再长也不切）", splitAgentReply("这是一条很长很长但只有一行的消息，中间没有换行所以不应该被拆开。"), ["这是一条很长很长但只有一行的消息，中间没有换行所以不应该被拆开。"]);
eq("三行 → 三条", splitAgentReply("在\n刚看完你说的\n明早给你"), ["在", "刚看完你说的", "明早给你"]);
eq("空行不产生空消息", splitAgentReply("第一行\n\n\n第二行\n"), ["第一行", "第二行"]);
eq("行首尾空白清掉", splitAgentReply("  第一行  \n\t第二行\t"), ["第一行", "第二行"]);
eq("CRLF 也能拆", splitAgentReply("a\r\nb"), ["a", "b"]);

console.log("== 不拆的结构 ==");
eq("代码块整块一条",
    splitAgentReply("脚本这样：\n```bash\necho hi\nls -la\n```\n跑完告诉我"),
    ["脚本这样：", "```bash\necho hi\nls -la\n```", "跑完告诉我"]);
eq("未闭合代码块也整块",
    splitAgentReply("看：\n```js\nconst a = 1"),
    ["看：", "```js\nconst a = 1"]);
eq("表格整块一条",
    splitAgentReply("| 项 | 值 |\n| --- | --- |\n| a | 1 |\n看完说"),
    ["| 项 | 值 |\n| --- | --- |\n| a | 1 |", "看完说"]);

console.log("== 更多 Markdown 结构 ==");
eq("~~~ 代码块整块一条",
    splitAgentReply("看：\n~~~python\nprint(1)\n~~~\n好了"),
    ["看：", "~~~python\nprint(1)\n~~~", "好了"]);
eq("未闭合 ~~~ 代码块也整块",
    splitAgentReply("看：\n~~~\nprint(1)"),
    ["看：", "~~~\nprint(1)"]);
eq("缩进代码块保留缩进",
    splitAgentReply("看：\n    const a = 1\n    const b = 2\n好了"),
    ["看：", "    const a = 1\n    const b = 2", "好了"]);
eq("多行引用整块一条",
    splitAgentReply("> 第一行\n> 第二行\n普通段落"),
    ["> 第一行\n> 第二行", "普通段落"]);
eq("以表格结尾不产生空消息",
    splitAgentReply("| a | b |\n| - | - |\n| 1 | 2 |"),
    ["| a | b |\n| - | - |\n| 1 | 2 |"]);
eq("以代码块结尾不产生空消息",
    splitAgentReply("```\nx\n```"),
    ["```\nx\n```"]);
eq("emoji/中英混排不丢",
    splitAgentReply("Hello 👋\n你好，世界 🌏\n— 结束"),
    ["Hello 👋", "你好，世界 🌏", "— 结束"]);

console.log("== 超长内容 ==");
const longLine = "字".repeat(MAX_SEGMENT_CHARS + 25);
const longParts = splitAgentReply(longLine);
ok("超长单行切成多段", longParts.length === 2 && longParts[0].length === MAX_SEGMENT_CHARS);
ok("超长单行内容不丢", longParts.join("") === longLine);
const bigCode = "```\n" + "x".repeat(MAX_SEGMENT_CHARS + 100) + "\n```";
eq("超长代码块保持完整", splitAgentReply(bigCode), [bigCode]);

console.log("== 内容完整性 ==");
const doc = "开场\n\n```js\nconst a = 1;\n\nconst b = 2;\n```\n\n> 引用一\n> 引用二\n\n| a | b |\n| - | - |\n| 1 | 2 |\n\n    indented\n    code\n\n结尾 👋";
const docParts = splitAgentReply(doc);
const norm = (s) => s.split("\n").map((l) => l.replace(/\s+$/, "")).filter((l) => l.trim()).join("\n");
ok("混合文本内容不丢", norm(docParts.join("\n")) === norm(doc));
ok("混合文本顺序正确", docParts[0] === "开场" && docParts.at(-1) === "结尾 👋");
ok("缩进块出现在结果里且缩进未丢", docParts.some((p) => p.startsWith("    indented\n    code")));

console.log("== 上限 ==");
const many = Array.from({ length: 60 }, (_, i) => `第${i + 1}行`).join("\n");
const capped = splitAgentReply(many);
ok("60 行压到 40 条", capped.length === 40);
ok("前 39 条原样", capped[0] === "第1行" && capped[38] === "第39行");
ok("剩下的并进最后一条", capped[39].startsWith("第40行") && capped[39].includes("第60行"));

console.log("== 前后端共用样例 ==");
const fixturePath = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "docs", "fixtures", "segment-cases.json");
if (fs.existsSync(fixturePath)) {
    const fixture = JSON.parse(fs.readFileSync(fixturePath, "utf8"));
    ok("样例文件非空", Array.isArray(fixture.cases) && fixture.cases.length > 0);
    for (const c of fixture.cases) {
        eq(`共用样例：${c.name}`, splitAgentReply(c.input), c.expected);
    }
} else {
    console.log("  （跳过共用样例：部署目录没有 docs/fixtures/segment-cases.json）");
}

console.log(`\n全部通过：${pass} 项`);
