/**
 * Novel Studio 测试：用假 AI runner 覆盖 Phase 1 核心流程，不依赖真实模型/网络。
 * 重点验证任务书第 17 部分的：新建/持久化、企划版本、章节、写作、批注、局部修改、版本恢复。
 */
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "myclaw-novel-"));
const skillDir = fs.mkdtempSync(path.join(os.tmpdir(), "myclaw-skills-"));
process.env.MYCLAW_NOVEL_SKILLS_HOME = path.join(skillDir, ".myclaw", "novel-skills");
const { createMyClaw } = await import("./index.mjs");

const dbPath = path.join(dir, "test.db");
const events = [];

let aiReply = "";
let lastPrompt = "";
let fixReplyMode = "append";
let docFixMode = "ok";
let consistencyExtraDocItem = false;
const aiCalls = [];
const fakeAi = async ({ prompt }) => {
    // 长篇小说记忆提取任务单独响应，不计入旧用例的 AI 调用计数
    if (prompt.includes("小说记忆提取员")) return JSON.stringify({ chapter_summary: { one_line: "测试章节摘要", detail: "测试章节摘要" }, memories: [] });
    lastPrompt = prompt;
    aiCalls.push(prompt);
    if (aiReply === "__THROW__") throw new Error("模拟 AI 故障");
    if (prompt.includes("小说设定与大纲修订编辑")) {
        const itemPart = prompt.slice(prompt.indexOf("【检查项】"));
        const idx = Number((/#(\d+)/.exec(itemPart) || [0, 0])[1]);
        if (docFixMode === "not_json") return "我建议这样改：统一描述";
        if (docFixMode === "bad_find") {
            return JSON.stringify({ edits: [{ item_index: idx, target: "character", ref: "甲", field: "性格", find: "不存在的原文", replace: "新", reason: "测试" }], unresolved: [] });
        }
        return JSON.stringify({
            edits: [
                { item_index: idx, target: "character", ref: "甲", field: "性格", find: "勇敢", replace: "沉稳", reason: "统一人物档案" },
                { item_index: idx, target: "outline", title: "第一卷", field: "content", find: "起步", replace: "谨慎起步", reason: "统一大纲" },
                { item_index: idx, target: "bible", field: "世界观", find: "不可染血", replace: "不可染血（破例需埋代价）", reason: "补规则代价" },
                { item_index: idx, target: "chapter", ref: 1, field: "outline", find: "两人第一次见面", replace: "两人在雨夜第一次见面", reason: "细化章节大纲" },
            ],
            unresolved: [],
        });
    }
    if (prompt.includes("连贯性修订编辑")) {
        if (fixReplyMode === "empty") return "   ";
        if (fixReplyMode === "shrink") return "太短了";
        const m = /【当前正文】\n([\s\S]*)$/.exec(prompt);
        return (m ? m[1] : "正文") + "\n（已按检查意见修订）";
    }
    if (prompt.includes("连贯性审查员")) {
        const items = [
            { level: "high_risk", category: "人物性格", location: "第1章", description: "主角突然性格大变", suggestion: "补一段心理过渡" },
        ];
        if (consistencyExtraDocItem) {
            items.push({ level: "error", category: "人物档案", location: "人物档案·甲 / 大纲·第一卷", description: "人物档案与大纲描述不一致", suggestion: "统一两处描述" });
        }
        return JSON.stringify(items);
    }
    if (prompt.includes("结构化摘要")) return JSON.stringify({
        摘要: "两人初次相遇并交换信物", 重要剧情事件: ["初次相遇"], 新增伏笔: ["一枚旧戒指"], 时间线: ["雨夜"],
    });
    if (prompt.includes("小说技法研究员")) return JSON.stringify([
        { title: "雨夜开场", category: "开篇", content: "用天气与光线 establishing 情绪，再让人物入场", applicable: "悬疑/氛围向开篇" },
    ]);
    if (prompt.includes("小说创作学习引擎")) return JSON.stringify([
        { category: "chapter_temp", content: "第 1 章希望语气更克制", evidence: "两次批注", confidence: "low" },
    ]);
    if (prompt.includes("小说 Skill 维护助手")) return JSON.stringify([
        { skill_name: "chapter-writer", issue: "局部改写易漏段", suggestion: "增加目标段落校验步骤", test_case: "跑多段正文局部改写" },
    ]);
    if (prompt.includes("小说写作质量评估员")) return JSON.stringify({
        overall: 4, dimensions: { 情节推进: 4, 人物塑造: 3, 节奏控制: 4, 语言表达: 4, 阅读体验: 4 },
        issues: ["对话略少"], suggestions: ["补一段人物互动"],
    });
    if (prompt.includes("后台整理助手")) return JSON.stringify({
        summary: "创作节奏稳定，仍需回收伏笔",
        suggestions: [{ kind: "consistency", content: "检查旧戒指伏笔", reason: "伏笔表仍有未回收项" }],
    });
    return aiReply;
};

const app = createMyClaw({
    dbPath, sharedToken: "test", log: () => {},
    novelAi: fakeAi,
    broadcast: (o) => events.push(o),
});
const nv = app.novel;
const uid = "owner";

function ok(name, fn) {
    try { fn(); console.log("  ok", name); }
    catch (e) { console.error("  FAIL", name, e.message); process.exitCode = 1; }
}

console.log("Novel Studio tests:");

// 1. 新建 + 读取
let novelId;
ok("新建小说并保存", () => {
    const n = nv.create(uid, { title: "测试小说", genre: "奇幻", summary: "一段测试" });
    assert.equal(n.title, "测试小说");
    novelId = n.id;
    assert.ok(nv.get(novelId, uid));
});
ok("归属隔离：别的 user 看不到", () => {
    assert.equal(nv.get(novelId, "other"), null);
});

// 2. 企划版本
(async () => {
    const b1 = nv.saveBible(novelId, { content: { 基本信息: { 书名: "测试" } }, source: "user" });
    const b2 = nv.saveBible(novelId, { content: { 基本信息: { 书名: "测试2" }, 世界观: "规则A：武器不可染血。", 核心创意: "旧核心" }, source: "ai" });
    assert.equal(b2.version_no, 2);
    assert.equal(nv.bible(novelId).version_no, 2);
    assert.equal(nv.bibles(novelId).length, 2);
    console.log("  ok 企划版本链");

    // 3. 人物 + 关系
    const c1 = nv.saveCharacter(novelId, { name: "甲", role: "protagonist", profile: { 性格: "勇敢" } });
    const c2 = nv.saveCharacter(novelId, { name: "乙", role: "supporting", profile: {} });
    assert.equal(nv.characters(novelId).length, 2);
    nv.saveRelation(novelId, { from_id: c1.id, to_id: c2.id, relation: "朋友" });
    assert.equal(nv.relations(novelId).length, 1);
    console.log("  ok 人物与关系");

    // 4. 大纲
    nv.saveOutline(novelId, { kind: "volume", title: "第一卷", content: "起步" });
    nv.saveOutline(novelId, { kind: "chapter", title: "第一章", content: "相遇" });
    assert.equal(nv.outlines(novelId).length, 2);
    console.log("  ok 大纲");

    // 5. 章节 + AI 写作
    const ch = nv.createChapter(novelId, { title: "初遇", outline: "两人第一次见面" });
    assert.equal(ch.status, "outline");
    aiReply = "第一章正文：他们相遇了。\n===AI_META===\n{\"摘要\":\"相遇\",\"新增伏笔\":[\"一枚戒指\"]}";
    const w = await nv.writeChapter(novelId, ch.id);
    assert.equal(w.ok, true);
    assert.equal(w.version.source, "ai_initial");
    assert.ok(w.version.change_note.新增伏笔);
    assert.equal(nv.chapter(novelId, ch.id).status, "review");
    console.log("  ok AI 章节写作 + meta 提取");

    // 6. 失败保留原稿
    const before = nv.versions(novelId, ch.id).length;
    aiReply = "__THROW__";
    const w2 = await nv.writeChapter(novelId, ch.id);
    assert.equal(w2.ok, false);
    assert.equal(nv.versions(novelId, ch.id).length, before); // 原稿没丢
    console.log("  ok 写作失败保留已有正文");

    // 7. 批注 + 局部修改
    const base = nv.versions(novelId, ch.id).find((v) => v.source === "ai_initial");
    const anno = nv.createAnnotation(novelId, {
        chapter_id: ch.id, target_version_id: base.id,
        quote: "他们相遇了", opinion: "改得更浪漫一点", mode: "local",
        anchor_before: "第一章正文：", anchor_after: "。", paragraph_index: 0,
    });
    assert.equal(anno.status, "open");
    aiReply = "第一章正文：他们浪漫地相遇了。\n===AI_META===\n{\"修改理由\":\"更浪漫\",\"连贯性检查\":\"通过\"}";
    const r = await nv.applyAnnotation(novelId, anno.id);
    assert.equal(r.ok, true);
    assert.equal(r.version.source, "ai_local");
    assert.ok(r.diff);
    assert.equal(nv.annotation(novelId, anno.id).status, "applied");
    console.log("  ok 批注定位 + 局部修改 + 差异");

    // 7b. 用户手动编辑生成新版本
    const beforeEdit = nv.versions(novelId, ch.id).length;
    const edited = nv.editChapter(novelId, ch.id, "用户自己改过的正文。");
    assert.equal(edited.source, "user_edit");
    assert.equal(nv.versions(novelId, ch.id).length, beforeEdit + 1);
    assert.equal(nv.versions(novelId, ch.id)[0].content, "用户自己改过的正文。");

    // 7c. 局部修改安全闸：AI 漏掉其他段落时拒绝保存
    const safeBase = nv.editChapter(novelId, ch.id, "第一段他们相遇了。\n第二段他们一起走了。");
    const anno2 = nv.createAnnotation(novelId, {
        chapter_id: ch.id, target_version_id: safeBase.id,
        quote: "他们相遇了", opinion: "改一下", mode: "local", paragraph_index: 0,
    });
    aiReply = "只有第一段被改写了。\n===AI_META===\n{}";
    const bad = await nv.applyAnnotation(novelId, anno2.id);
    assert.equal(bad.ok, false);
    assert.equal(nv.version(novelId, safeBase.id).content, safeBase.content);
    nv.deleteAnnotation(novelId, anno2.id);

    // 8. 版本恢复不删新版
    const countBefore = nv.versions(novelId, ch.id).length;
    const restored = nv.restoreVersion(novelId, ch.id, base.id);
    assert.equal(restored.source, "restore");
    assert.equal(nv.versions(novelId, ch.id).length, countBefore + 1);
    console.log("  ok 恢复旧版本不丢失新版本");

    // 9. 事件留痕
    assert.ok(nv.events(novelId, 0).length > 0);
    console.log("  ok 事件留痕");

    // 9b. Phase 2：Skill 推荐/安装/Agent 发现/停用/非法路径/可执行审批
    assert.equal(nv.recommendedSkills().length, 11);
    const sk = nv.installSkill({ name: "chapter-writer" });
    assert.equal(sk.enabled, true);
    assert.equal(sk.permission, "text");
    const inv = (await import("./agentapi.mjs")).createAgentApi({ home: skillDir, log: () => {} }).inventory();
    assert.ok(inv.skills.some((x) => x.name === "chapter-writer"), "安装后现有 Agent 应能发现");
    nv.toggleSkill(sk.id, false);
    const inv2 = (await import("./agentapi.mjs")).createAgentApi({ home: skillDir, log: () => {} }).inventory();
    assert.ok(!inv2.skills.some((x) => x.name === "chapter-writer"), "停用后 Agent 不应再发现");
    nv.toggleSkill(sk.id, true);
    assert.throws(() => nv.installSkill({ name: "../evil" }), /非法/);
    assert.throws(() => nv.installSkill({ name: "evil-plugin", permission: "executable" }), /批准/);
    assert.throws(() => nv.installSkill({ name: "safe-name", source_path: "C:/Windows/System32" }), /路径/);
    console.log("  ok Skill 11 个推荐 + 安装/停用/路径防护/可执行审批");

    // 9c. Phase 2：自动摘要 + 伏笔/时间线同步
    const sum = await nv.summarize(novelId, ch.id);
    assert.equal(sum.summary, "两人初次相遇并交换信物");
    assert.ok(nv.foreshadows(novelId).some((f) => f.title === "一枚旧戒指"));
    assert.ok(nv.timeline(novelId).some((t) => t.title === "雨夜"));
    nv.setForeshadowStatus(novelId, nv.foreshadows(novelId)[0].id, "resolved");
    assert.ok(nv.foreshadows(novelId, "resolved").length >= 1);
    console.log("  ok 自动摘要 + 伏笔/时间线同步");

    // 9d. Phase 2：连贯性检查（分级报告，不自动改正文）
    const beforeCheck = nv.versions(novelId, ch.id).length;
    const report = await nv.consistencyCheck(novelId);
    assert.ok(report.items.some((x) => x.level === "high_risk"));
    assert.equal(report.summary.mode, "ai+local");
    assert.equal(nv.versions(novelId, ch.id).length, beforeCheck);
    const listedReports = nv.consistencyReports(novelId);
    assert.equal(listedReports.length, 1);
    assert.equal(typeof listedReports[0].summary, "object");
    assert.equal(listedReports[0].summary.mode, "ai+local");
    assert.equal(typeof listedReports[0].summary.counts.high_risk, "number");
    console.log("  ok 连贯性检查分级报告 + 不修改正文");

    // 9d-1. 异步检查任务：进度可轮询、完成后产出报告
    const waitJob = async (jid) => {
        for (let i = 0; i < 200; i++) {
            const job = nv.consistencyJob(novelId, jid);
            if (job && (job.status === "done" || job.status === "failed")) return job;
            await new Promise((r) => setTimeout(r, 15));
        }
        throw new Error("任务超时");
    };
    const checkJob0 = nv.startConsistencyCheck(novelId, null);
    assert.ok(checkJob0.id && checkJob0.status === "queued");
    const checkJob = await waitJob(checkJob0.id);
    assert.equal(checkJob.status, "done");
    assert.equal(checkJob.progress, 100);
    assert.ok(checkJob.report_id);
    assert.ok(checkJob.stage);
    assert.ok(nv.consistencyReports(novelId).length >= 2);
    assert.ok(nv.consistencyJobs(novelId).some((x) => x.id === checkJob.id));
    console.log("  ok 异步检查任务：阶段/进度落库 + 完成后生成报告");

    // 9d-2. 检查项可按条忽略，状态持久化
    const reportForFix = nv.consistencyReports(novelId)[0];
    const openIdx = reportForFix.items.findIndex((x) => /第\s*1\s*章/.test(`${x.location || ""}${x.description || ""}`));
    assert.ok(openIdx >= 0, "测试报告里应有指向第1章的检查项");
    const otherIdx = reportForFix.items.findIndex((_, i) => i !== openIdx);
    if (otherIdx >= 0) {
        const marked = nv.markConsistencyItem(novelId, reportForFix.id, otherIdx, "ignored");
        assert.equal(marked.items[otherIdx].status, "ignored");
        assert.equal(nv.consistencyReports(novelId)[0].items[otherIdx].status, "ignored");
    }
    console.log("  ok 检查项可单独忽略并持久化");

    // 9d-2b. 检查项可删除，并重算分级计数
    const delReport = await nv.consistencyCheck(novelId);
    assert.ok(delReport.items.length > 0);
    const delCountBefore = delReport.items.length;
    const removedLevel = delReport.items[0].level;
    const levelBefore = delReport.summary.counts[removedLevel] || 0;
    const removedDesc = delReport.items[0].description;
    const delAfter = nv.deleteConsistencyItem(novelId, delReport.id, 0);
    assert.equal(delAfter.items.length, delCountBefore - 1);
    assert.equal(delAfter.summary.counts[removedLevel], levelBefore - 1);
    const countSum = Object.values(delAfter.summary.counts).reduce((a, b) => a + b, 0);
    assert.equal(countSum, delAfter.items.length);
    const delPersisted = nv.consistencyReports(novelId).find((r) => r.id === delReport.id);
    assert.equal(delPersisted.items.length, delCountBefore - 1);
    assert.throws(() => nv.deleteConsistencyItem(novelId, delReport.id, 999), /检查项不存在/);
    assert.throws(() => nv.deleteConsistencyItem(novelId, "no-such-report", 0), /检查报告不存在/);
    console.log("  ok 检查项可删除并重算分级计数");

    // 9d-3. 让 AI 按检查项修订：生成新版本、保留旧版、条目标已处理
    const beforeFixVersions = nv.versions(novelId, ch.id);
    const beforeFixCurrent = beforeFixVersions[0].id;
    const beforeFixContent = nv.version(novelId, beforeFixCurrent).content;
    fixReplyMode = "append";
    const fixJob0 = nv.startConsistencyFix(novelId, reportForFix.id, { itemIndices: [openIdx] });
    assert.ok(fixJob0.id && fixJob0.kind === "fix");
    const fixJob = await waitJob(fixJob0.id);
    assert.equal(fixJob.status, "done");
    assert.equal(fixJob.progress, 100);
    assert.ok(fixJob.result && fixJob.result.chapters.length === 1 && fixJob.result.chapters[0].ok);
    const afterFixVersions = nv.versions(novelId, ch.id);
    assert.equal(afterFixVersions.length, beforeFixVersions.length + 1);
    assert.ok(afterFixVersions.some((v) => v.id === beforeFixCurrent), "旧版本必须保留");
    assert.equal(nv.version(novelId, beforeFixCurrent).content, beforeFixContent, "旧版本正文不能被覆盖");
    const fixedVersion = nv.version(novelId, afterFixVersions[0].id);
    assert.match(fixedVersion.content, /已按检查意见修订/);
    assert.equal(nv.chapter(novelId, ch.id).current_version_id, afterFixVersions[0].id);
    const reportAfterFix = nv.consistencyReports(novelId).find((x) => x.id === reportForFix.id);
    assert.equal(reportAfterFix.items[openIdx].status, "resolved");
    assert.equal(reportAfterFix.items[openIdx].new_version_id, afterFixVersions[0].id);
    assert.equal(reportAfterFix.items[openIdx].new_version_no, fixedVersion.version_no);
    console.log("  ok 检查后 AI 修订：新建版本 / 旧版保留 / 条目回写已处理");

    // 9d-4. AI 返回空或明显变短时拒绝生成新版本
    const versionCountBeforeReject = nv.versions(novelId, ch.id).length;
    const rejectReport0 = nv.startConsistencyCheck(novelId, null);
    await waitJob(rejectReport0.id);
    const rejectReport = nv.consistencyReports(novelId)[0];
    const rejIdx = rejectReport.items.findIndex((x) => /第\s*1\s*章/.test(`${x.location || ""}${x.description || ""}`));
    assert.ok(rejIdx >= 0);
    fixReplyMode = "shrink";
    const shrinkJob = await waitJob(nv.startConsistencyFix(novelId, rejectReport.id, { itemIndices: [rejIdx] }).id);
    assert.equal(shrinkJob.status, "failed");
    assert.match(shrinkJob.error || "", /变短|截断/);
    fixReplyMode = "empty";
    const emptyJob = await waitJob(nv.startConsistencyFix(novelId, rejectReport.id, { itemIndices: [rejIdx] }).id);
    assert.equal(emptyJob.status, "failed");
    assert.equal(nv.versions(novelId, ch.id).length, versionCountBeforeReject, "被拒的修订不得生成版本");
    assert.equal(nv.consistencyReports(novelId)[0].items[rejIdx].status, "open");
    fixReplyMode = "append";
    console.log("  ok 异常修订（空/截断）被拒且不产生新版本");

    // 9d-5. 指向设定/大纲的条目：AI 直接修改对应文档，不误改正文；旧设定版本保留
    consistencyExtraDocItem = true;
    const docReportJob = await waitJob(nv.startConsistencyCheck(novelId, null).id);
    assert.equal(docReportJob.status, "done");
    const docReport = nv.consistencyReports(novelId)[0];
    const docIdx = docReport.items.findIndex((x) => /人物档案/.test(x.location || ""));
    assert.ok(docIdx >= 0, "测试报告里应有指向人物档案的条目");
    const versionsBeforeDocFix = nv.versions(novelId, ch.id).length;
    const bibleVersionBefore = nv.bible(novelId).version_no;
    const oldBibleContent = JSON.stringify(nv.bible(novelId).content);
    docFixMode = "ok";
    const docFixJob = await waitJob(nv.startConsistencyFix(novelId, docReport.id, { itemIndices: [docIdx] }).id);
    assert.equal(docFixJob.status, "done");
    assert.equal(docFixJob.result.updated_items, 1);
    assert.equal(docFixJob.result.manual_items, 0);
    assert.match(docFixJob.message || "", /设定\/大纲/);
    const docItemAfter = nv.consistencyReports(novelId)[0].items[docIdx];
    assert.equal(docItemAfter.status, "resolved");
    assert.ok(Array.isArray(docItemAfter.doc_changes) && docItemAfter.doc_changes.length === 4, "应记录 4 处文档修改");
    assert.equal(nv.versions(novelId, ch.id).length, versionsBeforeDocFix, "设定/大纲条目不得改章节正文");
    assert.equal(nv.characters(novelId).find((c) => c.name === "甲").profile.性格, "沉稳");
    assert.equal(nv.outlines(novelId).find((o) => o.title === "第一卷").content, "谨慎起步");
    assert.equal(nv.chapter(novelId, ch.id).outline, "两人在雨夜第一次见面");
    const bibleAfter = nv.bible(novelId);
    assert.equal(bibleAfter.version_no, bibleVersionBefore + 1, "企划修改应生成新版本");
    assert.equal(bibleAfter.content.世界观, "规则A：武器不可染血（破例需埋代价）。");
    const oldBible = nv.bibles(novelId).find((b) => b.version_no === bibleVersionBefore);
    assert.ok(oldBible, "旧企划版本必须保留");
    assert.equal(JSON.stringify(oldBible.content), oldBibleContent, "旧企划内容不得被覆盖");
    // 无法定位原文时拒绝整条修改，不静默改坏文档
    nv.markConsistencyItem(novelId, docReport.id, docIdx, "open");
    const charBeforeBad = JSON.stringify(nv.characters(novelId).find((c) => c.name === "甲").profile);
    docFixMode = "bad_find";
    const badDocJob = await waitJob(nv.startConsistencyFix(novelId, docReport.id, { itemIndices: [docIdx] }).id);
    assert.equal(badDocJob.status, "failed");
    const badItem = nv.consistencyReports(novelId)[0].items[docIdx];
    assert.equal(badItem.status, "open");
    assert.match(badItem.last_error || "", /找不到/);
    assert.equal(JSON.stringify(nv.characters(novelId).find((c) => c.name === "甲").profile), charBeforeBad, "校验失败不得改动任何文档");
    nv.markConsistencyItem(novelId, docReport.id, docIdx, "open");
    docFixMode = "not_json";
    const nonJsonJob = await waitJob(nv.startConsistencyFix(novelId, docReport.id, { itemIndices: [docIdx] }).id);
    assert.equal(nonJsonJob.status, "failed");
    assert.match(nv.consistencyReports(novelId)[0].items[docIdx].last_error || "", /不是合法 JSON/);
    docFixMode = "ok";
    const reopenedDoc = nv.markConsistencyItem(novelId, docReport.id, docIdx, "open");
    assert.equal(reopenedDoc.items[docIdx].status, "open");
    assert.equal(reopenedDoc.items[docIdx].manual_reason, undefined);
    consistencyExtraDocItem = false;
    console.log("  ok 指向设定/大纲的条目由 AI 直接修订文档，校验从严且旧企划版本保留");

    // 9e. Phase 3：研究资料版权守卫 + 技法卡提炼
    const src = nv.addResearch(novelId, {
        name: "公版写作讲义", author: "某公版作者", source_url: "https://example.org/public-domain",
        license_status: "public_domain", research_task: "开篇设计", excerpt: "合法范围内的一小段写作讲义摘录。",
    });
    assert.throws(() => nv.addResearch(novelId, { name: "超长摘录", excerpt: "字".repeat(3001) }), /3000/);
    const analyzed = await nv.analyzeResearch(novelId, src.id);
    assert.equal(analyzed.techniques.length, 1);
    assert.equal(analyzed.techniques[0].source_id, src.id);
    assert.equal(nv.techniques(novelId).length, 1);
    assert.throws(() => nv.deleteResearch(novelId, src.id, false), /批准/);
    assert.equal(nv.deleteResearch(novelId, src.id, true), true);
    const afterDel = nv.techniques(novelId);
    assert.equal(afterDel.length, 1);
    assert.equal(afterDel[0].source_id, null); // 资料删除后技法卡保留并解除来源关联
    assert.throws(() => nv.deleteTechnique(novelId, afterDel[0].id, false), /批准|重要资料/);
    assert.equal(nv.deleteTechnique(novelId, afterDel[0].id, true), true);
    console.log("  ok 研究资料授权追溯 + 版权守卫 + 技法卡提炼");

    // 9f. Phase 3：反馈提取四类知识 + 审批/回滚 + Skill 改进草稿与自测
    nv.captureFeedback(novelId, { kind: "rejected", chapter_id: ch.id, content: "不要太直白" });
    nv.captureFeedback(novelId, { kind: "rejected", chapter_id: ch.id, content: "语气再克制" });
    const extracted = await nv.extractLearning(novelId);
    assert.ok(extracted.logs.length > 0);
    assert.ok(extracted.logs.every((l) => l.status === "candidate"), "新归纳必须停在候选");
    const lid = extracted.logs[0].id;
    assert.throws(() => nv.setLearningStatus(novelId, lid, "applied", false), /批准/);
    const rolled = nv.rollbackLearning(novelId, lid, "样本不足");
    assert.equal(rolled.status, "rejected");
    assert.ok(rolled.audit.history.some((h) => h.action === "rollback"));
    const drafts = await nv.draftSkillImprovement(novelId);
    assert.ok(drafts.logs.length > 0);
    assert.throws(() => nv.applySkillImprovement(novelId, drafts.logs[0].id, false), /批准/);
    assert.equal(nv.runSkillTests("chapter-writer").passed, true);
    assert.ok(nv.learningOverview(novelId).feedback_total >= 2);
    console.log("  ok 反馈提取/审批/回滚 + Skill 改进草稿 + 自测");

    // 9g. Phase 4：写作质量评估（只出报告，不改正文）
    const verBeforeQuality = nv.versions(novelId, ch.id).length;
    const q = await nv.evaluateQuality(novelId, ch.id);
    assert.equal(q.overall, 4);
    assert.ok(q.metrics.chars > 0);
    assert.equal(q.mode, "ai+local");
    assert.equal(nv.qualityReports(novelId, ch.id).length, 1);
    assert.equal(nv.versions(novelId, ch.id).length, verBeforeQuality);
    console.log("  ok 质量评估指标 + 维度评分 + 不改正文");

    // 9h. Phase 4：Skill 自动测试套件
    const suite = nv.runSkillTestSuite("chapter-writer");
    assert.ok(suite.checks.length >= 9);
    assert.equal(suite.passed, true);
    assert.equal(nv.skillTestHistory("chapter-writer").length, 1);
    const suiteAll = nv.runAllSkillTests();
    assert.equal(suiteAll.total, 1);
    assert.equal(suiteAll.passed, 1);
    console.log("  ok Skill 自动测试套件 + 全量测试 + 结果留痕");

    // 9i. Phase 4：多模型写作对比 + 采纳审批闸
    aiReply = "模型试写正文：雨落下来，她抬起了头。";
    const cmp = await nv.compareModels(novelId, {
        chapter_id: ch.id, models: ["model-a", "model-b"], prompt: "写一段雨夜试写",
    });
    assert.equal(cmp.items.length, 2);
    assert.ok(cmp.items.every((x) => x.ok && x.metrics.chars > 0));
    const item = cmp.items[0];
    assert.throws(() => nv.selectComparisonItem(novelId, cmp.id, item.id, false), /批准/);
    const adopted = nv.selectComparisonItem(novelId, cmp.id, item.id, true);
    assert.equal(adopted.model, item.model);
    assert.equal(nv.version(novelId, adopted.version_id).source, "ai_compare");
    console.log("  ok 多模型对比 + 采纳需批准且不覆盖原稿");

    // 9j. Phase 4：Dreaming 后台整理（候选建议，不动正文与经验状态）
    const verBeforeDream = nv.versions(novelId, ch.id).length;
    const dream = await nv.runDreaming(novelId);
    assert.equal(dream.mode, "ai");
    assert.ok(dream.suggestions.length > 0);
    assert.ok(dream.suggestions.every((s) => s.status === "candidate"));
    assert.equal(nv.versions(novelId, ch.id).length, verBeforeDream);
    assert.equal(nv.dreamingLogs(novelId).length, 1);
    console.log("  ok Dreaming 后台整理 + 候选建议 + 不自动应用");

    // 9k. Phase 4：长期成长记录与快照
    const growth = nv.growthOverview(novelId);
    assert.ok(growth.chapters >= 1 && growth.total_chars > 0);
    assert.equal(growth.quality_count, 1);
    assert.ok(growth.skill_test_count >= 1);
    assert.equal(growth.dreaming_count, 1);
    assert.equal(growth.comparison_count, 1);
    const snap = nv.saveGrowthSnapshot(novelId);
    assert.ok(snap.stats.total_chars > 0);
    assert.equal(nv.growthSnapshots(novelId).length, 1);
    assert.equal(nv.saveGrowthSnapshot(novelId).id, snap.id); // 一分钟内不重复打点
    console.log("  ok 长期成长总览 + 快照去重");

    // 9l. P0 局部修改安全闸：半句选区 / 空行分段 / 重复文本 / 段落顺序 / 漏段 / 空返回
    let lastLocal = null;
    function makeLocalCase(title, content, quote, opts = {}) {
        const c = nv.createChapter(novelId, { title, outline: "局部修改安全闸测试" });
        const v = nv.editChapter(novelId, c.id, content);
        const from = opts.from ?? 0;
        const start = opts.start ?? content.indexOf(quote, from);
        assert.ok(start >= 0, "测试正文里必须有 quote");
        const input = {
            chapter_id: c.id, target_version_id: v.id, quote, opinion: "改一下", mode: "local",
            anchor_before: opts.noAnchors ? null : content.slice(Math.max(0, start - 24), start),
            anchor_after: opts.noAnchors ? null : content.slice(start + quote.length, Math.min(content.length, start + quote.length + 24)),
        };
        if (!opts.omitOffsets) { input.selection_start = start; input.selection_end = start + quote.length; }
        if (opts.paragraph_index !== undefined) input.paragraph_index = opts.paragraph_index;
        const a = nv.createAnnotation(novelId, input);
        lastLocal = { c, v, a, start };
        return lastLocal;
    }
    async function expectLocalReject(title, content, quote, aiOutput, expectedCode, opts = {}) {
        const { c, v, a } = makeLocalCase(title, content, quote, opts);
        const before = nv.versions(novelId, c.id).length;
        const curBefore = nv.chapter(novelId, c.id).current_version_id;
        aiReply = aiOutput;
        const r = await nv.applyAnnotation(novelId, a.id);
        assert.equal(r.ok, false, title + " 应被拒绝");
        if (expectedCode) assert.equal(r.code, expectedCode, title + " code");
        assert.equal(nv.versions(novelId, c.id).length, before, title + " 不得生成新版本");
        assert.equal(nv.chapter(novelId, c.id).current_version_id, curBefore, title + " 当前版本指针不得变");
        assert.equal(nv.version(novelId, v.id).content, content, title + " 原稿不得被改");
        assert.equal(nv.annotation(novelId, a.id).status, "failed", title + " 批注应标失败");
    }

    // 选中半句话：quote 只是段落中的一小节，仍能准确定位并保存起止偏移
    const halfBase = "第一段：他慢慢推开了门，屋里很暗。\n\n\n第二段：桌上放着一把旧钥匙。\n\n第三段：窗外下着雨。";
    const half = makeLocalCase("半句选区", halfBase, "推开了门");
    assert.equal(half.a.quote, "推开了门");
    assert.equal(half.a.selection_start, half.start);
    assert.equal(half.a.selection_end, half.start + "推开了门".length);
    assert.equal(halfBase.substring(half.a.selection_start, half.a.selection_end), "推开了门");
    assert.ok(half.a.anchor_before && half.a.anchor_after);
    const halfExpected = halfBase.replace("推开了门", "轻轻推开了门");
    aiReply = halfExpected + "\n===AI_META===\n{}";
    const halfRes = await nv.applyAnnotation(novelId, half.a.id);
    assert.equal(halfRes.ok, true, "选中半句应能成功：" + (halfRes.error || ""));
    assert.equal(halfRes.version.source, "ai_local");
    assert.equal(halfRes.version.content, halfExpected);
    assert.equal(nv.annotation(novelId, half.a.id).status, "applied");
    console.log("  ok 局部修改：选中半句话可定位、保存起止位置并成功");

    // 空行分段：段落序号按非空段计算，偏移不把空行算错
    const blankContent = "开头一段。\n\n\n\n中间：门上挂着一把旧铜锁。\n\n结尾一段。";
    const blankStart = blankContent.indexOf("旧铜锁");
    const blankExpected = blankContent.replace("旧铜锁", "生锈的旧铜锁");
    const blankCase = makeLocalCase("空行分段选区", blankContent, "旧铜锁", { paragraph_index: 1 });
    aiReply = blankExpected + "\n===AI_META===\n{}";
    const blankRes = await nv.applyAnnotation(novelId, blankCase.a.id);
    assert.equal(blankRes.ok, true, "空行分段应能定位成功：" + (blankRes.error || ""));
    assert.equal(blankRes.version.content, blankExpected);
    assert.equal(blankRes.version.content.indexOf("生锈的旧铜锁"), blankStart);
    console.log("  ok 局部修改：空行分段段落序号一致");

    // 模型遗漏其他段落 → 拒绝
    await expectLocalReject("漏段", halfBase, "推开了门",
        "第一段：他慢慢推开了门，屋里很暗。\n===AI_META===\n{}", "outside_suffix_changed");
    // 模型改写选区之外的正文 → 拒绝
    await expectLocalReject("改选区外", halfBase, "推开了门",
        halfBase.replace("推开了门", "轻轻推开了门").replace("窗外下着雨", "窗外下起雪") + "\n===AI_META===\n{}",
        "outside_suffix_changed");
    // 段落顺序变化 → 拒绝
    await expectLocalReject("段落乱序", halfBase, "推开了门",
        "第三段：窗外下着雨。\n\n第二段：桌上放着一把旧钥匙。\n\n第一段：他慢慢轻轻推开了门，屋里很暗。\n===AI_META===\n{}",
        "outside_prefix_changed");
    // 返回空正文 → 拒绝
    await expectLocalReject("空返回", halfBase, "推开了门", "   \n===AI_META===\n{}", "empty_result");
    // 不再靠 80% 段落保留率：9 段其余只保留 8 段（>80%）也必须拒绝
    const tenParas = Array.from({ length: 10 }, (_, i) => `第${i + 1}段：这里是第${i + 1}段的内容，不能丢。`).join("\n\n");
    const kept8 = tenParas.split("\n\n").slice(0, 9).map((x, i) => i === 0 ? x.replace("这里是", "这里是改过的") : x).join("\n\n");
    await expectLocalReject("保留率陷阱", tenParas, "第1段的内容", kept8 + "\n===AI_META===\n{}", "outside_suffix_changed");

    // 重复文本：没有偏移/段落信息时无法唯一定位 → 拒绝且不调用 AI
    const dupContent = "第一段：门开了。\n\n第二段：门开了。";
    const dupCase = makeLocalCase("重复文本歧义", dupContent, "门开了", { omitOffsets: true, noAnchors: true, start: 0 });
    const aiCountBeforeDup = aiCalls.length;
    aiReply = dupContent.replace("门开了", "门缓缓开了") + "\n===AI_META===\n{}";
    const dupRes = await nv.applyAnnotation(novelId, dupCase.a.id);
    assert.equal(dupRes.ok, false);
    assert.equal(dupRes.code, "selection_ambiguous");
    assert.equal(aiCalls.length, aiCountBeforeDup, "定位歧义时不得调用 AI");
    // 带准确偏移则能区分第二处重复文本
    const dup2 = makeLocalCase("重复文本偏移", dupContent, "门开了", { start: dupContent.lastIndexOf("门开了"), paragraph_index: 1 });
    aiReply = "第一段：门开了。\n\n第二段：门缓缓开了。\n===AI_META===\n{}";
    const dup2Res = await nv.applyAnnotation(novelId, dup2.a.id);
    assert.equal(dup2Res.ok, true, "带准确偏移应能定位第二处：" + (dup2Res.error || ""));
    assert.equal(dup2Res.version.content, "第一段：门开了。\n\n第二段：门缓缓开了。");
    // 选区起止与原文片段不一致时创建批注直接拒绝
    assert.throws(() => nv.createAnnotation(novelId, {
        chapter_id: dup2.c.id, quote: "门开了", opinion: "x", mode: "local", selection_start: 0, selection_end: 1,
    }), /不一致|不合法/);
    // 跨段选区：一次选中多段（含换行）并让 AI 改，选区外正文必须原样保留
    const multiContent = "第一段：夜里两点十七分，他被手腕的疤烫醒。\n\n第二段：墙上多出一道缝，正对着床。\n\n第三段：他摸到一把旧铜钥匙。\n\n第四段：天快亮时，他给母亲打了电话。";
    const multiQuote = "第一段：夜里两点十七分，他被手腕的疤烫醒。\n\n第二段：墙上多出一道缝，正对着床。";
    const multiCase = makeLocalCase("跨段选区", multiContent, multiQuote, { paragraph_index: 0 });
    assert.equal(multiCase.a.selection_start, 0);
    assert.equal(multiCase.a.selection_end, multiQuote.length);
    assert.ok(multiCase.a.quote.includes("\n\n"));
    const multiExpected = multiContent.replace("正对着床。", "正对着他的床，缝在轻轻翕动。");
    aiReply = multiExpected + "\n===AI_META===\n{}";
    const multiRes = await nv.applyAnnotation(novelId, multiCase.a.id);
    assert.equal(multiRes.ok, true, "跨段选区应能成功：" + (multiRes.error || ""));
    assert.equal(multiRes.version.content, multiExpected);
    assert.ok(multiRes.version.content.endsWith("第三段：他摸到一把旧铜钥匙。\n\n第四段：天快亮时，他给母亲打了电话。"), "选区之外的段落必须原样保留");
    // 跨段选区不带偏移时：从指定段落起始、唯一匹配仍可定位；重复出现则拒绝
    const crossNoOffset = makeLocalCase("跨段无偏移", multiContent, multiQuote, { omitOffsets: true, paragraph_index: 0 });
    const locCross = nv.createAnnotation(novelId, {
        chapter_id: crossNoOffset.c.id, target_version_id: crossNoOffset.v.id, quote: multiQuote,
        opinion: "改一下", mode: "local", paragraph_index: 0,
    });
    assert.equal(nv.annotation(novelId, locCross.id).paragraph_index, 0);
    const dupCross = "甲段。\n\n乙段。\n\n甲段。\n\n乙段。";
    const dupCrossCase = makeLocalCase("跨段重复歧义", dupCross, "甲段。\n\n乙段。", { omitOffsets: true, noAnchors: true });
    const aiCountCross = aiCalls.length;
    aiReply = dupCross.replace("甲段。\n\n乙段。", "甲段改。\n\n乙段。") + "\n===AI_META===\n{}";
    const dupCrossRes = await nv.applyAnnotation(novelId, dupCrossCase.a.id);
    assert.equal(dupCrossRes.ok, false);
    assert.equal(dupCrossRes.code, "selection_ambiguous");
    assert.equal(aiCalls.length, aiCountCross, "跨段重复歧义时不得调用 AI");
    // 超长跨段选区（>4000 字）：原文片段不得被截断，偏移仍能与定位一致
    const longPara = "第N段：夜里两点十七分，墙上的缝轻轻翕动，他摸到一把旧铜钥匙。\n\n";
    let longContent = "", longQuote = "";
    for (let i = 0; i < 160; i++) {
        const p = longPara.replace("N", String(i + 1));
        longContent += p;
        if (i < 140) longQuote += p;
    }
    longContent = longContent.trimEnd();
    assert.ok(longQuote.length > 4000, "测试选区应超过 4000 字");
    const longCase = makeLocalCase("超长跨段选区", longContent, longQuote.trimEnd(), { paragraph_index: 0 });
    assert.equal(longCase.a.quote.length, longQuote.trimEnd().length, "超长选区原文片段不得被截断");
    const longExpected = longContent.replace("第140段：", "第140段（改）：");
    aiReply = longExpected + "\n===AI_META===\n{}";
    const longRes = await nv.applyAnnotation(novelId, longCase.a.id);
    assert.equal(longRes.ok, true, "超长跨段选区应能成功：" + (longRes.error || ""));
    assert.equal(longRes.version.content, longExpected);
    console.log("  ok 局部修改：跨多段选区（含超长选区）可保存偏移、局部改写并保留选区外原文");

    // 9m. P0 写作真正注入已启用 Skill 内容（按任务挑选、停用不注入、安装/停用/卸载文件状态）
    const cwSkillId = nv.skills().find((x) => x.name === "chapter-writer").id;
    const cwFile = path.join(process.env.MYCLAW_NOVEL_SKILLS_HOME, "chapter-writer", "SKILL.md");
    assert.ok(fs.existsSync(cwFile), "启用中的 chapter-writer 应落有 SKILL.md");
    const nvResSkill = nv.installSkill({ name: "novel-researcher" });
    assert.ok(fs.existsSync(path.join(process.env.MYCLAW_NOVEL_SKILLS_HOME, "novel-researcher", "SKILL.md")));
    const chSk1 = nv.createChapter(novelId, { title: "Skill 注入测试 1", outline: "写章时应用 Skill 规则" });
    aiReply = "Skill 测试正文一。\n===AI_META===\n{}";
    const wSk1 = await nv.writeChapter(novelId, chSk1.id);
    assert.equal(wSk1.ok, true);
    assert.ok(lastPrompt.includes("【已启用的小说 Skill（按本次任务筛选，必须遵守）】"));
    assert.ok(lastPrompt.includes("chapter-writer") && lastPrompt.includes("不塞整本小说"), "实际 SKILL.md 的规则必须进入 Prompt");
    assert.ok(!lastPrompt.includes("novel-researcher") && !lastPrompt.includes("不仿写在世作者独特文风"), "写章任务不应注入不相关 Skill");
    // 停用：文件应移除，Prompt 不再注入
    nv.toggleSkill(cwSkillId, false);
    assert.ok(!fs.existsSync(cwFile), "停用后 SKILL.md 应移除");
    const chSk2 = nv.createChapter(novelId, { title: "Skill 注入测试 2", outline: "停用后" });
    aiReply = "Skill 测试正文二。\n===AI_META===\n{}";
    const wSk2 = await nv.writeChapter(novelId, chSk2.id);
    assert.equal(wSk2.ok, true);
    assert.ok(!lastPrompt.includes("chapter-writer") && !lastPrompt.includes("不塞整本小说"), "停用后不得继续注入");
    // 重新启用：文件恢复，Prompt 重新注入
    nv.toggleSkill(cwSkillId, true);
    assert.ok(fs.existsSync(cwFile), "重新启用后 SKILL.md 应恢复");
    const chSk3 = nv.createChapter(novelId, { title: "Skill 注入测试 3", outline: "重新启用" });
    aiReply = "Skill 测试正文三。\n===AI_META===\n{}";
    await nv.writeChapter(novelId, chSk3.id);
    assert.ok(lastPrompt.includes("chapter-writer") && lastPrompt.includes("不塞整本小说"));
    // 卸载：文件移除且不再注入
    nv.uninstallSkill(cwSkillId);
    assert.ok(!fs.existsSync(cwFile), "卸载后 SKILL.md 应移除");
    const chSk4 = nv.createChapter(novelId, { title: "Skill 注入测试 4", outline: "卸载后" });
    aiReply = "Skill 测试正文四。\n===AI_META===\n{}";
    await nv.writeChapter(novelId, chSk4.id);
    assert.ok(!lastPrompt.includes("chapter-writer"), "卸载后不得继续注入");
    // 全局 vs 作品专属：同名时作品专属优先，取消后回到全局
    nv.installSkill({ name: "chapter-writer" }); // 恢复供后续测试使用
    nv.uninstallSkill(nvResSkill.id);
    const gStyle = nv.installSkill({ name: "style-guide", description: "文风规则", manifest: { description: "全局文风", scenario: "写章", steps: ["用短句"], rules: ["全局规则ALPHA"] } });
    const nStyle = nv.installSkill({ name: "style-guide", novel_id: novelId, description: "本作文风", manifest: { description: "作品专属文风", scenario: "写章", steps: ["用短句"], rules: ["作品专属规则BETA"] } });
    const chSk5 = nv.createChapter(novelId, { title: "Skill 全局专属测试 1", outline: "x" });
    aiReply = "相关正文。\n===AI_META===\n{}";
    await nv.writeChapter(novelId, chSk5.id);
    assert.ok(lastPrompt.includes("作品专属规则BETA") && lastPrompt.includes("作品专属"), "作品专属 Skill 应覆盖全局同名规则");
    nv.uninstallSkill(nStyle.id);
    assert.ok(fs.existsSync(path.join(process.env.MYCLAW_NOVEL_SKILLS_HOME, "style-guide", "SKILL.md")), "删掉作品专属后全局文件应恢复");
    const chSk6 = nv.createChapter(novelId, { title: "Skill 全局专属测试 2", outline: "x" });
    await nv.writeChapter(novelId, chSk6.id);
    assert.ok(lastPrompt.includes("全局规则ALPHA") && lastPrompt.includes("全局"), "没有专属 Skill 时应使用全局 Skill");
    nv.uninstallSkill(gStyle.id);
    console.log("  ok Skill：实际 SKILL.md 规则注入 / 任务筛选 / 停用与卸载不注入 / 全局与作品专属");

    // 9n. P0 写作结果：返回 revision task ID；已有 v1 重写失败必须报失败且保留旧稿
    const chFailWrite = nv.createChapter(novelId, { title: "写作误报测试", outline: "测失败状态" });
    const fv1 = nv.editChapter(novelId, chFailWrite.id, "已有 v1 正文。");
    const fCountBefore = nv.versions(novelId, chFailWrite.id).length;
    const fCurBefore = nv.chapter(novelId, chFailWrite.id).current_version_id;
    aiReply = "__THROW__";
    const wFailed = await nv.writeChapter(novelId, chFailWrite.id);
    assert.equal(wFailed.ok, false);
    assert.ok(wFailed.task_id && wFailed.task_id === wFailed.task.id, "writeChapter 必须返回 revision task ID");
    assert.equal(wFailed.task.status, "failed");
    assert.equal(nv.revisionTask(novelId, wFailed.task_id).status, "failed");
    assert.ok(/模拟 AI 故障/.test(wFailed.error));
    assert.equal(nv.versions(novelId, chFailWrite.id).length, fCountBefore, "失败不得生成新版本");
    assert.equal(nv.chapter(novelId, chFailWrite.id).current_version_id, fCurBefore, "失败不得改 current_version_id");
    assert.equal(nv.version(novelId, fv1.id).content, "已有 v1 正文。");
    assert.notEqual(nv.chapter(novelId, chFailWrite.id).status, "writing");
    // 异步入口：立刻返回 task_id，最终按 task 状态收敛
    const chAsync = nv.createChapter(novelId, { title: "异步写作测试", outline: "异步" });
    aiReply = "异步写章正文。\n===AI_META===\n{}";
    const started = nv.startWriteChapter(novelId, chAsync.id);
    assert.ok(started.task_id);
    let asyncTask = null;
    for (let i = 0; i < 80; i++) {
        asyncTask = nv.revisionTask(novelId, started.task_id);
        if (asyncTask && (asyncTask.status === "done" || asyncTask.status === "failed")) break;
        await new Promise((r) => setTimeout(r, 20));
    }
    assert.equal(asyncTask.status, "done");
    assert.ok(asyncTask.result_version_id);
    assert.equal(nv.version(novelId, asyncTask.result_version_id).content, "异步写章正文。");
    console.log("  ok 写作结果：task ID + 重写失败保留旧稿与 current_version_id + 异步状态");

    // 9o. P1 研究资料授权：嵌套字段计入 3000 字 / unknown 默认禁分析 / 用户确认后才可分析
    assert.throws(() => nv.addResearch(novelId, {
        name: "嵌套绕过超长", license_status: "open_license",
        findings: { a: { b: { c: ["字".repeat(2000), { d: "字".repeat(1200) }] } } },
    }), /3000/);
    for (const lic of ["public_domain", "open_license", "user_provided", "fair_use"]) {
        const src = nv.addResearch(novelId, { name: "授权测试-" + lic, license_status: lic, excerpt: "一小段合法摘录-" + lic });
        const res = await nv.analyzeResearch(novelId, src.id);
        assert.ok(res.techniques.length >= 1, lic + " 应允许分析");
    }
    const unknownSrc = nv.addResearch(novelId, { name: "授权不明资料", license_status: "unknown", excerpt: "授权不明的一小段摘录" });
    assert.equal(unknownSrc.license_status, "unknown");
    assert.equal(unknownSrc.legal_confirmed, false);
    const callsBeforeUnknown = aiCalls.length;
    await assert.rejects(() => nv.analyzeResearch(novelId, unknownSrc.id), (e) => e.code === "rights_unconfirmed" && e.status === 403);
    assert.equal(aiCalls.length, callsBeforeUnknown, "授权不明时后端必须在调用 AI 前拦截");
    assert.throws(() => nv.confirmResearch(novelId, unknownSrc.id, { approved: false }), /批准/);
    const confirmedSrc = nv.confirmResearch(novelId, unknownSrc.id, { approved: true, note: "用户确认合法使用" });
    assert.equal(confirmedSrc.legal_confirmed, true);
    const analyzedUnknown = await nv.analyzeResearch(novelId, unknownSrc.id);
    assert.ok(analyzedUnknown.techniques.length >= 1);
    const unknownSrc2 = nv.addResearch(novelId, { name: "授权不明资料2", license_status: "unknown", excerpt: "另一段授权不明摘录" });
    const analyzedWithOpt = await nv.analyzeResearch(novelId, unknownSrc2.id, { legalConfirmed: true });
    assert.ok(analyzedWithOpt.techniques.length >= 1);
    assert.equal(nv.researchList(novelId).find((x) => x.id === unknownSrc2.id).legal_confirmed, true);
    console.log("  ok 研究授权：嵌套长度守卫 + unknown 后端拦截 + 用户明确确认后放行");

    // 9p. P1 旧版本批注冲突：默认拒绝，明确选择才从旧版本创建新分支
    const chConflict = nv.createChapter(novelId, { title: "旧版批注冲突测试", outline: "冲突" });
    const cv1 = nv.editChapter(novelId, chConflict.id, "v1 内容：他们相遇了。");
    const cq = "相遇了";
    const cs = cv1.content.indexOf(cq);
    const cAnno = nv.createAnnotation(novelId, {
        chapter_id: chConflict.id, target_version_id: cv1.id, quote: cq, opinion: "更温柔一点", mode: "local",
        paragraph_index: 0, selection_start: cs, selection_end: cs + cq.length,
        anchor_before: cv1.content.slice(0, cs), anchor_after: cv1.content.slice(cs + cq.length),
    });
    assert.equal(cAnno.target_version_id, cv1.id);
    const cv2 = nv.editChapter(novelId, chConflict.id, "v2 内容：他们相遇了，后来一起走了。");
    const conflictVersionsBefore = nv.versions(novelId, chConflict.id).length;
    aiReply = "v1 内容：他们温柔地相遇了。\n===AI_META===\n{}";
    const conflictRes = await nv.applyAnnotation(novelId, cAnno.id);
    assert.equal(conflictRes.ok, false);
    assert.equal(conflictRes.conflict, true);
    assert.equal(conflictRes.code, "version_conflict");
    assert.equal(nv.versions(novelId, chConflict.id).length, conflictVersionsBefore, "冲突时不得静默生成新版本");
    assert.equal(nv.chapter(novelId, chConflict.id).current_version_id, cv2.id, "冲突时不得覆盖当前版本指针");
    assert.equal(nv.annotation(novelId, cAnno.id).status, "conflict");
    // 用户明确选择基于旧版本创建新分支
    const branchRes = await nv.applyAnnotation(novelId, cAnno.id, { branchFromStale: true });
    assert.equal(branchRes.ok, true, "明确选择分支应成功：" + (branchRes.error || ""));
    assert.equal(branchRes.version.parent_version_id, cv1.id, "新分支应基于旧版本 v1");
    assert.equal(branchRes.version.content, "v1 内容：他们温柔地相遇了。");
    assert.equal(branchRes.version.change_note.branch, true);
    assert.equal(nv.version(novelId, cv2.id).content, "v2 内容：他们相遇了，后来一起走了。", "旧版本 v2 仍保留");
    assert.equal(nv.chapter(novelId, chConflict.id).current_version_id, branchRes.version.id);
    console.log("  ok 旧版批注冲突：默认拒绝并标冲突 + 明确选择后基于旧版建分支");

    // 9q. P1 HTTP API：登录认证 / 跨用户隔离 / 无效章节 ID / 无效版本 ID / 异步写作返回 task_id
    const http = await import("node:http");
    const server = http.createServer(async (req, res) => {
        try {
            const url = new URL(req.url, "http://127.0.0.1");
            if (url.pathname.startsWith("/api/")) return void (await app.handleHttp(req, res, url));
            res.statusCode = 404; res.end("not found");
        } catch (e) { res.statusCode = 500; res.end(String(e)); }
    });
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const httpBase = `http://127.0.0.1:${server.address().port}`;
    const httpApi = async (method, p, { token, body } = {}) => {
        const r = await fetch(httpBase + p, {
            method,
            headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(body ? { "content-type": "application/json" } : {}) },
            body: body ? JSON.stringify(body) : undefined,
        });
        const text = await r.text();
        let json = null; try { json = JSON.parse(text); } catch { /* 非 JSON */ }
        return { status: r.status, json, text };
    };
    const unauth = await httpApi("GET", "/api/novels");
    assert.equal(unauth.status, 401, "未登录访问小说接口应 401");
    const badLogin = await httpApi("POST", "/api/auth/login", { body: { passphrase: "wrong" } });
    assert.equal(badLogin.status, 401, "错口令登录应 401");
    const login = await httpApi("POST", "/api/auth/login", { body: { passphrase: "test", device_name: "novel-http-test" } });
    assert.equal(login.status, 200);
    const ownerToken = login.json.access_token;
    const listHttp = await httpApi("GET", "/api/novels", { token: ownerToken });
    assert.equal(listHttp.status, 200);
    assert.ok(listHttp.json.novels.some((n) => n.id === novelId));
    // 另一个用户（直接造设备与 access token，验证跨用户隔离）
    const intruderToken = "intruder-" + crypto.randomBytes(8).toString("hex");
    const intruderHash = crypto.createHash("sha256").update(intruderToken).digest("hex");
    const nowTs = Date.now();
    app.db.prepare("INSERT INTO devices (id, user_id, device_name, created_at, last_active_at) VALUES (?, 'intruder', 'intruder', ?, ?)")
        .run("dev-intruder-" + nowTs, nowTs, nowTs);
    app.db.prepare("INSERT INTO auth_tokens (id, device_id, kind, token_hash, expires_at, created_at) VALUES (?, ?, 'access', ?, ?, ?)")
        .run("tok-intruder-" + nowTs, "dev-intruder-" + nowTs, intruderHash, nowTs + 3600000, nowTs);
    assert.equal((await httpApi("GET", `/api/novels/${novelId}`, { token: intruderToken })).status, 404, "别的用户不能读取小说");
    assert.equal((await httpApi("GET", `/api/novels/${novelId}/chapters`, { token: intruderToken })).status, 404, "别的用户不能读章节列表");
    assert.equal((await httpApi("POST", `/api/novels/${novelId}/chapters/${chAsync.id}/write`, { token: intruderToken })).status, 404, "别的用户不能触发写作");
    assert.equal((await httpApi("GET", `/api/novels/${novelId}/chapters`, { token: ownerToken })).status, 200);
    // 无效章节 ID / 无效版本 ID
    assert.equal((await httpApi("GET", `/api/novels/${novelId}/chapters/no-such-chapter`, { token: ownerToken })).status, 404);
    assert.equal((await httpApi("PATCH", `/api/novels/${novelId}/chapters/no-such-chapter`, { token: ownerToken, body: { title: "x" } })).status, 404);
    assert.equal((await httpApi("GET", `/api/novels/${novelId}/versions/no-such-version`, { token: ownerToken })).status, 404);
    // HTTP 异步写作：返回 task_id，轮询 task 到 done
    const chHttp = nv.createChapter(novelId, { title: "HTTP 异步写作", outline: "HTTP 测 task_id" });
    aiReply = "HTTP 异步正文。\n===AI_META===\n{}";
    const wResp = await httpApi("POST", `/api/novels/${novelId}/chapters/${chHttp.id}/write`, { token: ownerToken });
    assert.equal(wResp.status, 202);
    assert.ok(wResp.json.task_id, "HTTP 写章必须返回 task_id");
    let httpTask = null;
    for (let i = 0; i < 80; i++) {
        const tr = await httpApi("GET", `/api/novels/${novelId}/revision-tasks/${wResp.json.task_id}`, { token: ownerToken });
        httpTask = tr.json?.task;
        if (httpTask && (httpTask.status === "done" || httpTask.status === "failed")) break;
        await new Promise((r) => setTimeout(r, 20));
    }
    assert.equal(httpTask.status, "done");
    assert.ok(httpTask.result_version_id);

    // HTTP 删除检查报告条目：本人 200、越权 404、无效下标 404
    const httpReport = nv.consistencyReports(novelId).find((r) => r.items.length > 0);
    const httpDelCount = httpReport.items.length;
    const dResp = await httpApi("DELETE", `/api/novels/${novelId}/consistency/reports/${httpReport.id}/items/0`, { token: ownerToken });
    assert.equal(dResp.status, 200);
    assert.equal(dResp.json.report.items.length, httpDelCount - 1);
    assert.equal((await httpApi("DELETE", `/api/novels/${novelId}/consistency/reports/${httpReport.id}/items/999`, { token: ownerToken })).status, 404);
    assert.equal((await httpApi("DELETE", `/api/novels/${novelId}/consistency/reports/${httpReport.id}/items/0`, { token: intruderToken })).status, 404);

    // HTTP 批注异步修改：立刻返回 task_id，轮询进度到 done，批注变 applied 且生成新版本
    const httpChCur = nv.chapter(novelId, chHttp.id);
    const asyncAnno = nv.createAnnotation(novelId, {
        chapter_id: chHttp.id, target_version_id: httpChCur.current_version_id,
        quote: "HTTP 异步正文", opinion: "改写一下", mode: "local",
    });
    aiReply = "HTTP 异步改写后的正文。\n===AI_META===\n{\"修改理由\":\"异步测试\"}";
    const aResp = await httpApi("POST", `/api/novels/${novelId}/annotations/${asyncAnno.id}/apply`, { token: ownerToken, body: { async: true } });
    assert.equal(aResp.status, 202, "异步批注修改应立刻返回 202");
    assert.equal(aResp.json.pending, true);
    assert.ok(aResp.json.task_id);
    let annoTask = aResp.json.task || null;
    for (let i = 0; i < 120; i++) {
        const tr = await httpApi("GET", `/api/novels/${novelId}/revision-tasks/${aResp.json.task_id}`, { token: ownerToken });
        annoTask = tr.json?.task || null;
        if (annoTask && (annoTask.status === "done" || annoTask.status === "failed")) break;
        await new Promise((r) => setTimeout(r, 20));
    }
    assert.equal(annoTask.status, "done");
    assert.ok(annoTask.result_version_id);
    assert.equal(nv.annotation(novelId, asyncAnno.id).status, "applied");
    assert.match(nv.version(novelId, annoTask.result_version_id).content, /异步改写/);
    assert.equal((await httpApi("POST", `/api/novels/${novelId}/annotations/${asyncAnno.id}/apply`, { token: intruderToken, body: { async: true } })).status, 404);
    await new Promise((resolve) => server.close(resolve));
    console.log("  ok HTTP API：登录认证 / 跨用户隔离 / 无效章节与版本 ID / 写章返回 task_id / 删除检查项 / 批注异步修改进度");

    // 10. 归档不永久删除
    assert.ok(nv.archive(novelId, uid).archived_at);
    assert.equal(nv.list(uid, { includeArchived: false }).length, 0);
    assert.equal(nv.list(uid, { includeArchived: true }).length, 1);
    console.log("  ok 归档 vs 永久删除");

    app.close();
    fs.rmSync(dir, { recursive: true, force: true });
    fs.rmSync(skillDir, { recursive: true, force: true });
    console.log(process.exitCode ? "NOVEL TESTS FAILED" : "ALL NOVEL TESTS PASSED");
})().catch((e) => { console.error("NOVEL TEST ERROR", e.stack || e); process.exit(1); });
