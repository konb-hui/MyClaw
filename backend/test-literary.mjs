import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { wrapNovelAi, literaryStatus, verifyLocalPackage } from "./literary.mjs";

// 规则包本地校验：版本/哈希可核对
const verify = verifyLocalPackage();
assert.equal(verify.ok, true, JSON.stringify(verify.problems));
assert.ok(verify.version && verify.package_hash && verify.source?.commit);
const status = literaryStatus();
assert.ok(status.tasks.includes("write-chapter") && status.tasks.includes("commonsense-review"));

// 假通道捕获真实组装结果：写作任务注入文风/认知规则，审查任务注入常识流程且不注入文风
const seen = [];
const fakeAi = async ({ system, prompt }) => { seen.push({ system, prompt }); return "他把报销单塞进包里。"; };
const ai = wrapNovelAi(fakeAi, { channel: "api" });
await ai({ prompt: "写一章", task: "write-chapter" });
assert.ok(seen[0].system.includes("文风控制") && seen[0].system.includes("人物认知"));
assert.equal(seen[0].prompt, "写一章");
assert.equal(ai.lastMeta.task, "write-chapter");
assert.equal(ai.lastMeta.quality.status, "pass");

await ai({ prompt: "审查这一章", task: "commonsense-review" });
assert.ok(seen[1].system.includes("常识与逻辑专项审查"));
assert.ok(!seen[1].system.includes("【Literary Engine · 文风控制】"));
assert.ok(seen[1].system.includes("不修改正式正文"));

await ai({ prompt: "润色", task: "polish" });
assert.ok(ai.lastMeta.modules.includes("style") && !ai.lastMeta.modules.includes("commonsense"));

// ACP 注入通道同样收到已组装请求
const acpSeen = [];
const acpAi = wrapNovelAi(async (o) => { acpSeen.push(o); return "ok"; }, { channel: "acp-injected" });
await acpAi({ prompt: "续写", task: "continue" });
assert.ok(acpSeen[0].system.includes("Literary Engine") && acpAi.lastMeta.channel === "acp-injected");

// 所有小说 AI 入口都带任务标记（novel.mjs 及其子模块）
for (const f of ["novel.mjs", "novel-tools.mjs", "novel-learning.mjs", "novel-growth.mjs", "novel-memory.mjs"]) {
    const src = readFileSync(new URL(`./${f}`, import.meta.url), "utf8");
    const calls = (src.match(/await (?:ai|runner)\(\{/g) || []).length;
    const tagged = (src.match(/task: "/g) || []).length;
    assert.ok(tagged >= calls, `${f}: ${calls} 处 AI 调用仅 ${tagged} 处带任务标记`);
}
// 普通聊天路径不加载 Literary Engine
for (const f of ["brain.mjs", "service.mjs", "http.mjs"]) {
    const src = readFileSync(new URL(`./${f}`, import.meta.url), "utf8");
    assert.ok(!src.includes("literary"), `${f} 不应引用 Literary Engine`);
}
console.log("test-literary: OK");
