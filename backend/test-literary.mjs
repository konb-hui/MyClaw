import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { wrapNovelAi, literaryStatus, verifyLocalPackage, resolveNovelProfile, literaryRequestRecords, getLiteraryEngine } from "./literary.mjs";

// 规则包本地校验：版本/哈希可核对
const verify = verifyLocalPackage();
assert.equal(verify.ok, true, JSON.stringify(verify.problems));
assert.ok(verify.version && verify.package_hash && verify.source?.commit);
const status = literaryStatus();
assert.ok(status.tasks.includes("write-chapter") && status.tasks.includes("commonsense-review"));

// Profile 选择：《忘川》→wangchuan，其他→default，显式配置优先，不串用
assert.equal(resolveNovelProfile({ title: "忘川" }), "wangchuan");
assert.equal(resolveNovelProfile({ title: "另一部小说" }), "default");
assert.equal(resolveNovelProfile({ title: "另一部小说", literary_profile: "wangchuan" }), "wangchuan");
assert.equal(resolveNovelProfile({ title: "忘川", literary_profile: "default" }), "default");
assert.equal(resolveNovelProfile({ title: "x", literary_profile: "不存在" }), "default");

// 假通道捕获真实组装：写作注入文风/认知，审查注入常识流程且不注入文风
const seen = [];
const fakeAi = async ({ system, prompt }) => { seen.push({ system, prompt }); return "他把报销单塞进包里。"; };
const logs = [];
const ai = wrapNovelAi(fakeAi, { channel: "api", log: (s) => logs.push(s),
    resolveProfile: (id) => (id === "wangchuan-id" ? "wangchuan" : "default") });
await ai({ prompt: "写一章", task: "write-chapter", novelId: "wangchuan-id" });
assert.ok(seen[0].system.includes("文风控制") && seen[0].system.includes("人物认知"));
assert.ok(seen[0].system.includes("《忘川》文风配置"), "忘川项目应加载 wangchuan profile");
assert.equal(ai.lastMeta.profile, "wangchuan");
await ai({ prompt: "写一章", task: "write-chapter", novelId: "other-id" });
assert.ok(!seen[1].system.includes("《忘川》文风配置"), "其他小说不得串用 wangchuan");
assert.equal(ai.lastMeta.profile, "default");

await ai({ prompt: "审查这一章", task: "commonsense-review", novelId: "wangchuan-id" });
assert.ok(seen[2].system.includes("常识与逻辑专项审查"));
assert.ok(!seen[2].system.includes("【Literary Engine · 文风控制】"));
assert.ok(seen[2].system.includes("不修改正式正文"));

// ACP 注入通道与 API 同组装、同 profile 选择
const acpSeen = [];
const acpAi = wrapNovelAi(async (o) => { acpSeen.push(o); return "ok"; },
    { channel: "acp-injected", resolveProfile: () => "wangchuan" });
await acpAi({ prompt: "续写", task: "continue", novelId: "wangchuan-id" });
assert.ok(acpSeen[0].system.includes("Literary Engine") && acpSeen[0].system.includes("《忘川》文风配置"));
assert.equal(acpAi.lastMeta.channel, "acp-injected");

// 结构化记录字段完整且不泄露正文
const rec = literaryRequestRecords().at(-1);
for (const k of ["request_id", "novel_id", "task", "profile", "engine_version", "package_hash", "modules", "model", "channel", "rules_injected", "quality", "success"]) {
    assert.ok(k in rec, `记录缺字段 ${k}`);
}
assert.ok(!JSON.stringify(rec).includes("续写"), "记录不得包含正文/提示词");
assert.ok(logs.some((s) => s.includes('"request_id"')));

// 规则包损坏 fail-closed：校验函数能识别损坏/缺失/版本不匹配
{
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "le-corrupt-"));
    fs.cpSync(new URL("./literary-engine", import.meta.url), dir, { recursive: true });
    assert.equal(verifyLocalPackage(dir).ok, true);
    fs.appendFileSync(path.join(dir, "core/style.md"), "篡改");
    const bad = verifyLocalPackage(dir);
    assert.equal(bad.ok, false);
    assert.ok(bad.problems.some((p) => p.includes("哈希不匹配")));
    fs.rmSync(path.join(dir, "core/style.md"));
    assert.ok(verifyLocalPackage(dir).problems.some((p) => p.includes("缺失")));
}

// 运行时缓存失效：规则包更新后自动重校验；损坏后 fail-closed 不用旧缓存
{
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "le-runtime-"));
    fs.cpSync(new URL("./literary-engine", import.meta.url), dir, { recursive: true });
    const e1 = getLiteraryEngine(dir);
    assert.equal(getLiteraryEngine(dir), e1, "未变化时用缓存");
    // 模拟同步更新：改规则文件并同步更新清单哈希与 exported_at
    const stylePath = path.join(dir, "core/style.md");
    fs.appendFileSync(stylePath, "\n<!-- 更新 -->\n");
    const manPath = path.join(dir, "package-manifest.json");
    const man = JSON.parse(fs.readFileSync(manPath, "utf8"));
    const { createHash } = await import("node:crypto");
    man.files["core/style.md"] = createHash("sha256").update(fs.readFileSync(stylePath, "utf8")).digest("hex");
    man.package_hash = createHash("sha256").update(Object.keys(man.files).sort().map((k) => `${k}:${man.files[k]}`).join("\n")).digest("hex");
    man.exported_at = new Date().toISOString();
    fs.writeFileSync(manPath, JSON.stringify(man, null, 2));
    const e2 = getLiteraryEngine(dir);
    assert.notEqual(e2, e1, "清单变化后应自动重新加载，无需手动 reset");
    assert.ok(e2.modules.style.content.includes("更新"));
    // 更新后损坏：清单再变但文件哈希不符 -> fail-closed，且不回退旧缓存
    man.exported_at = new Date(Date.now() + 1000).toISOString();
    man.files["core/style.md"] = "0".repeat(64);
    fs.writeFileSync(manPath, JSON.stringify(man, null, 2));
    assert.throws(() => getLiteraryEngine(dir), /fail-closed/);
    assert.throws(() => getLiteraryEngine(dir), /fail-closed/, "损坏状态下不得恢复旧缓存");
    // 恢复为完好包后重新加载
    fs.cpSync(new URL("./literary-engine", import.meta.url), dir, { recursive: true, force: true });
    assert.ok(getLiteraryEngine(dir).modules.style.content.length > 0);
    // 规则文件被改但 manifest 不变：必须触发完整校验并 fail-closed
    fs.appendFileSync(stylePath, "\n篡改\n");
    assert.throws(() => getLiteraryEngine(dir), /fail-closed/, "规则文件被改不得继续用旧缓存");
    fs.cpSync(new URL("./literary-engine/core/style.md", import.meta.url), stylePath);
    assert.ok(getLiteraryEngine(dir), "恢复后可重新加载");
    // 同步中间状态：文件已替换、manifest 未落盘 -> fail-closed 不加载半更新
    fs.appendFileSync(stylePath, "\n新版规则\n");
    assert.throws(() => getLiteraryEngine(dir), /fail-closed/, "半更新状态不得加载");
    const man2 = JSON.parse(fs.readFileSync(manPath, "utf8"));
    man2.files["core/style.md"] = createHash("sha256").update(fs.readFileSync(stylePath, "utf8")).digest("hex");
    man2.package_hash = createHash("sha256").update(Object.keys(man2.files).sort().map((k) => `${k}:${man2.files[k]}`).join("\n")).digest("hex");
    man2.exported_at = new Date().toISOString();
    fs.writeFileSync(manPath, JSON.stringify(man2, null, 2));
    assert.ok(getLiteraryEngine(dir).modules.style.content.includes("新版规则"), "manifest 落盘后自动恢复");
    // 规则文件被删除
    fs.rmSync(stylePath);
    assert.throws(() => getLiteraryEngine(dir), /fail-closed/, "文件缺失不得回退旧缓存");
}

// 所有小说 AI 入口带任务标记；普通聊天不加载 Engine
for (const f of ["novel.mjs", "novel-tools.mjs", "novel-learning.mjs", "novel-growth.mjs", "novel-memory.mjs"]) {
    const src = fs.readFileSync(new URL(`./${f}`, import.meta.url), "utf8");
    const calls = (src.match(/await (?:ai|runner)\(\{/g) || []).length;
    const tagged = (src.match(/task: "/g) || []).length;
    assert.ok(tagged >= calls, `${f}: ${calls} 处 AI 调用仅 ${tagged} 处带任务标记`);
    assert.ok(!src.includes("STYLE_PROMPT"), `${f} 不得再注入旧 STYLE_PROMPT`);
}
for (const f of ["brain.mjs", "service.mjs", "http.mjs"]) {
    const src = fs.readFileSync(new URL(`./${f}`, import.meta.url), "utf8");
    assert.ok(!src.includes("literary-engine") && !src.includes("wrapNovelAi"), `${f} 普通聊天不应加载 Literary Engine`);
}

// 真实业务流程：常识审查落报告、作者确认前拒绝改文、确认后才可进入修订
{
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "myclaw-le-"));
    process.env.MYCLAW_NOVEL_SKILLS_HOME = path.join(dir, "skills");
    const systems = [];
    const fake = async ({ system, prompt }) => {
        systems.push(system);
        if (prompt.includes("小说记忆提取员")) return JSON.stringify({ chapter_summary: { one_line: "s", detail: "s" }, memories: [] });
        if (prompt.includes("常识与逻辑专项审查")) {
            if (globalThis.__leMode === "missing") return JSON.stringify({ dimensions: [
                { dimension: "物件", status: "clear", note: "无" }], items: [] });
            if (globalThis.__leMode === "invalid") return JSON.stringify({ dimensions: [
                ...["物件","现实生活","人物行为","时间","空间","因果","人物认知"].map((d) => ({ dimension: d, status: "clear", note: "" }))],
                items: [{ dimension: "玄学", location: "x", quote: "y", description: "非法维度条目", impact: "", suggestion: "", severity: "error" }] });
            if (globalThis.__leMode === "baditems") return JSON.stringify({ dimensions: [
                ...["物件","现实生活","人物行为","时间","空间","因果","人物认知"].map((d) => ({ dimension: d, status: d === "物件" ? "issues" : "clear", note: "" })),
                { dimension: "物件", status: "clear", note: "重复声明" }],
                items: [
                    { dimension: "物件", location: "x", quote: "y", description: "合法条目", impact: "", suggestion: "", severity: "error" },
                    { dimension: "时间", location: "x", quote: "y", impact: "", suggestion: "", severity: "error" },
                    { location: "x", description: "缺维度", severity: "error" },
                    "不是对象",
                ] });
            if (globalThis.__leMode === "unknown") return JSON.stringify({ dimensions: [
                ...["物件","现实生活","人物行为","时间","空间","因果"].map((d) => ({ dimension: d, status: "clear", note: "" })),
                { dimension: "人物认知", status: "unknown", note: "材料不足" }], items: [] });
            if (globalThis.__leMode === "empty") return JSON.stringify({ dimensions: [
                ...["物件","现实生活","人物行为","时间","空间","因果","人物认知"].map((d) => ({ dimension: d, status: "clear", note: "已审查" }))], items: [] });
            return JSON.stringify({ dimensions: [
                { dimension: "物件", status: "issues", note: "手机状态矛盾" },
                { dimension: "现实生活", status: "clear", note: "" },
                { dimension: "人物行为", status: "clear", note: "" },
                { dimension: "时间", status: "clear", note: "" },
                { dimension: "空间", status: "clear", note: "" },
                { dimension: "因果", status: "clear", note: "" },
                { dimension: "人物认知", status: "issues", note: "知道不该知道的名字" }],
                items: [
                    { dimension: "物件", location: "第1章开头", quote: "他把手机揣进口袋", description: "手机此前已摔碎关机，后文又正常使用", impact: "物件状态矛盾", suggestion: "补一句换了备用机", severity: "high_risk" },
                    { dimension: "人物认知", location: "第1章中段", quote: "她知道他的名字", description: "她不可能知道未被告知的名字", impact: "信息差穿帮", suggestion: "改为先问名", severity: "error" },
                ] });
        }
        if (prompt.includes("连贯性修订编辑")) {
            const m = /【当前正文】\n([\s\S]*)$/.exec(prompt);
            return (m ? m[1] : "正文") + "\n（已修订）";
        }
        return "正文";
    };
    const { createMyClaw } = await import("./index.mjs");
    const app = createMyClaw({ dbPath: path.join(dir, "t.db"), sharedToken: "t", log: () => {}, novelAi: fake, memoryAutoRun: false });
    const nv = app.novel;
    const novel = nv.create("owner", { title: "忘川" });
    const ch = nv.createChapter(novel.id, { title: "第一章", outline: "开场" });
    nv.editChapter(novel.id, ch.id, "他把手机揣进口袋。她知道他的名字。");
    const before = nv.chapter(novel.id, ch.id).current_version_id;

    const report = await nv.commonsenseReview(novel.id, ch.id);
    assert.equal(report.scope, "commonsense");
    assert.equal(report.summary.complete, true);
    assert.equal(report.summary.dimension_status.length, 7);
    assert.equal(report.summary.dimension_status.find((d) => d.dimension === "时间").status, "clear");
    assert.equal(report.items.length, 2);
    assert.equal(report.items[0].dimension, "物件");
    assert.ok(report.items[0].quote && report.items[0].impact && report.items[0].severity);
    assert.equal(nv.chapter(novel.id, ch.id).current_version_id, before, "审查不得修改正文");
    assert.ok(systems.some((s) => s.includes("《忘川》文风配置")), "忘川审查应加载 wangchuan profile");

    // 作者确认前：修订被拒绝
    assert.throws(() => nv.startConsistencyFix(novel.id, report.id, {}), /作者逐项确认/);
    assert.equal(nv.chapter(novel.id, ch.id).current_version_id, before);
    // 逐项确认后才可进入修订流程
    nv.markConsistencyItem(novel.id, report.id, 0, "confirmed");
    nv.markConsistencyItem(novel.id, report.id, 1, "confirmed");
    const job = nv.startConsistencyFix(novel.id, report.id, {});
    assert.ok(job.id);
    await new Promise((r) => setTimeout(r, 300));
    const after = nv.chapter(novel.id, ch.id).current_version_id;
    assert.notEqual(after, before, "确认后修订应生成新版本");
    // 模型漏项：报告不完整，漏掉维度标 unknown 提醒人工检查
    globalThis.__leMode = "missing";
    const r2 = await nv.commonsenseReview(novel.id, ch.id);
    assert.equal(r2.summary.complete, false);
    assert.ok(r2.summary.needs_manual.includes("人物认知"));
    assert.equal(r2.summary.dimension_status.find((d) => d.dimension === "空间").status, "unknown");
    // 非法维度条目：不计入问题、报告不完整
    globalThis.__leMode = "invalid";
    const r3 = await nv.commonsenseReview(novel.id, ch.id);
    assert.equal(r3.items.length, 0);
    assert.equal(r3.summary.invalid_items, 1);
    assert.equal(r3.summary.complete, false);
    // 空报告但七维全 clear：完整审查
    globalThis.__leMode = "empty";
    const r4 = await nv.commonsenseReview(novel.id, ch.id);
    assert.equal(r4.items.length, 0);
    assert.equal(r4.summary.complete, true);
    // 混合合法/非法条目 + 重复维度声明：统计无效条目，报告不完整
    globalThis.__leMode = "baditems";
    const r5 = await nv.commonsenseReview(novel.id, ch.id);
    assert.equal(r5.items.length, 1);
    assert.equal(r5.summary.invalid_items, 3);
    assert.equal(r5.summary.duplicate_dimensions, 1);
    assert.equal(r5.summary.complete, false);
    // 七维中存在 unknown：不完整并提醒人工检查
    globalThis.__leMode = "unknown";
    const r6 = await nv.commonsenseReview(novel.id, ch.id);
    assert.equal(r6.summary.complete, false);
    assert.deepEqual(r6.summary.needs_manual, ["人物认知"]);
    globalThis.__leMode = null;
}
console.log("test-literary: OK");
