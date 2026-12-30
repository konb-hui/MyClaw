import assert from "node:assert/strict";
import { styleLocalChecks, STYLE_CHECKLIST } from "./style.mjs";
import * as styleModule from "./style.mjs";

assert.equal(STYLE_CHECKLIST.length, 30);
assert.equal(styleModule.STYLE_PROMPT, undefined, "旧 STYLE_PROMPT 已删除，规则统一由 Literary Engine 组装");

const dirty = `他嘴角勾起一抹笑，深吸一口气。
不是他不想走，而是腿软了。不是他怕黑，而是灯灭了。
仿佛有人来过一样。仿佛有人在门口一样。
他终于明白这一切意味着什么。
一道缓慢、迟缓、沉重的影子压下来。
仿佛像是有如好像宛如一样。`;

const items = styleLocalChecks({ chapterNo: 0, title: "测试", content: dirty });
const cats = items.map((x) => x.category);
assert.ok(cats.includes("文风·套话"));
assert.ok(cats.includes("文风·重复句式"));
assert.ok(cats.includes("文风·段尾总结"));
assert.ok(cats.includes("文风·修饰堆叠"));
assert.ok(items.every((x) => x.level === "suggestion" && x.location.includes("第 0 章")));

const clean = styleLocalChecks({ chapterNo: 1, title: "干净", content: "他推门进去，把伞靠在墙边。屋里没人应声。" });
assert.equal(clean.length, 0);

console.log("ALL STYLE TESTS PASSED");
