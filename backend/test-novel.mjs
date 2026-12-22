/**
 * Novel Studio 测试：用假 AI runner 覆盖 Phase 1 核心流程，不依赖真实模型/网络。
 * 重点验证任务书第 17 部分的：新建/持久化、企划版本、章节、写作、批注、局部修改、版本恢复。
 */
import assert from "node:assert/strict";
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
const fakeAi = async ({ prompt }) => {
    if (aiReply === "__THROW__") throw new Error("模拟 AI 故障");
    if (prompt.includes("连贯性审查员")) return JSON.stringify([
        { level: "high_risk", category: "人物性格", location: "第1章", description: "主角突然性格大变", suggestion: "补一段心理过渡" },
    ]);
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
    const b2 = nv.saveBible(novelId, { content: { 基本信息: { 书名: "测试2" } }, source: "ai" });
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
    assert.equal(nv.consistencyReports(novelId).length, 1);
    console.log("  ok 连贯性检查分级报告 + 不修改正文");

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
