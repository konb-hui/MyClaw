/**
 * 回复分段的自测：她的一行 = 一条消息，代码块/表格不拆。
 * 跑：node myclaw/test-segments.mjs
 */
import assert from "node:assert/strict";
import { splitAgentReply } from "./segments.mjs";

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

console.log("== 上限 ==");
const many = Array.from({ length: 60 }, (_, i) => `第${i + 1}行`).join("\n");
const capped = splitAgentReply(many);
ok("60 行压到 40 条", capped.length === 40);
ok("前 39 条原样", capped[0] === "第1行" && capped[38] === "第39行");
ok("剩下的并进最后一条", capped[39].startsWith("第40行") && capped[39].includes("第60行"));

console.log(`\n全部通过：${pass} 项`);
