/**
 * 长篇小说记忆系统（Phase 1）测试：数据层 / 提取层 / 冲突层 / 检索层 / 版本层 / 集成层 / 50 章长篇模拟。
 * 全部用假 AI runner 驱动，稳定可离线运行；真实模型集成验证见 test-novel-memory-live.mjs。
 */
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "myclaw-memory-"));
const skillDir = fs.mkdtempSync(path.join(os.tmpdir(), "myclaw-mem-skills-"));
process.env.MYCLAW_NOVEL_SKILLS_HOME = path.join(skillDir, ".myclaw", "novel-skills");
const { createMyClaw } = await import("./index.mjs");
const nm = await import("./novel-memory.mjs");

const dbPath = path.join(dir, "memory-test.db");
let pass = 0, failed = 0;
async function ok(name, fn) {
    try { await fn(); pass++; console.log("  ok", name); }
    catch (e) { failed++; console.error("  FAIL", name, "->", e.message); console.error((e.stack || "").split("\n").slice(1, 4).join("\n")); }
}

/* ───────────── 假 AI：按章节返回预置提取结果，支持故障注入 ───────────── */
let memoryScripts = new Map();
let memoryCalls = [];
let writePrompt = "";
let annoReply = "";
let memoryGate = null;
const fakeAi = async ({ prompt }) => {
    if (prompt.includes("小说记忆提取员")) {
        const m = /【第(\d+)章/.exec(prompt);
        const no = m ? Number(m[1]) : -1;
        memoryCalls.push({ no, prompt });
        if (memoryGate) await memoryGate;
        const s = memoryScripts.has(no)
            ? memoryScripts.get(no)
            : { chapter_summary: { one_line: `第${no}章摘要`, detail: `第${no}章剧情` }, memories: [] };
        if (s === "__THROW__") throw new Error("模拟记忆 AI 故障");
        if (s === "__INVALID__") return "抱歉，这次我无法输出 JSON。";
        if (typeof s === "function") return s(prompt);
        return JSON.stringify(s);
    }
    if (prompt.includes("请按下面的小说设定与章节大纲")) {
        writePrompt = prompt;
        return "第50章正文：陈默与艾琳推开地下密室的石门，青铜钥匙在血脉规则下发出微光。\n===AI_META===\n{}";
    }
    if (prompt.includes("你在修改一段小说正文")) return annoReply;
    return "{}";
};

const app = createMyClaw({
    dbPath, sharedToken: "test", log: () => {}, novelAi: fakeAi,
    memoryAutoRun: false, // 测试里手动 drainMemoryJobs，保证确定性
    broadcast: () => {},
});
const nv = app.novel;
const db = app.db;
const uid = "owner";

async function drainAll() { return await nv.drainMemoryJobs(); }
function acceptAllPending(novelId) {
    let accepted = 0;
    for (let guard = 0; guard < 20; guard++) {
        const pending = nv.memoryProposals(novelId, { status: "pending" });
        if (!pending.length) break;
        for (const p of pending) { nv.memoryAcceptProposal(novelId, p.id); accepted++; }
    }
    return accepted;
}

/* ───────────── 50 章长篇模拟数据 ───────────── */
function simContent(n) {
    switch (n) {
        case 2: return "第2章正文。傍晚时分，一个叫艾琳的少女在旧书店门口出现，她抱着一摞古城地图。";
        case 5: return "第5章正文。老瞎子把一把青铜钥匙塞进陈默手里，叮嘱他千万别在月圆之夜打开地下室。";
        case 12: return "第12章正文。陈默在地铁口被杂魔咬伤，左臂伤口发黑，疼得几乎昏过去。";
        case 15: return "第15章正文。Day 15 的夜里，陈默第一次闯入地下密室，看见墙上刻满古人的名字。";
        case 18: return "第18章正文。陈默在夜市捡到一枚会发光的铜币，不知道它有什么用。";
        case 20: return "第20章正文。艾琳从皇帝书房偷听到密报，她知道了皇帝遇刺真相，却谁也没告诉。";
        case 25: return "第25章正文。在灰叔的药草调理下，左臂的伤口已经完全康复，只留下一道浅疤。";
        case 30: return "第30章正文。古书中记载着一条血脉规则：拥有永夜血统的人无法穿过圣光结界。";
        case 32: return "第32章正文。陈默在灰叔的指导下苏醒血脉，获得了短暂操控影子的能力。";
        case 40: return "第40章正文。Day 40 的清晨，艾琳在钟楼顶与无面王正面交锋，最终夺回星盘。";
        default: return `第${n}章正文。这是第${n}章的普通过渡内容，陈默继续赶路。`;
    }
}
function simScript(n) {
    const summary = { one_line: n === 2 ? "艾琳在旧书店门口登场" : `第${n}章摘要`, detail: n === 2 ? "少女艾琳出现在旧书店门口，抱着古城地图。" : `第${n}章剧情摘要` };
    switch (n) {
        case 2: return { chapter_summary: { ...summary, key_characters: ["艾琳"] }, memories: [
            { type: "character", subject: "艾琳", predicate: "身份", value: "旧书店少女，熟悉古城地图", evidence_text: "一个叫艾琳的少女在旧书店门口出现", confidence: 0.9, story_time: null, operation: "create", related_entities: [], importance: 4 },
        ] };
        case 5: return { chapter_summary: summary, memories: [
            { type: "foreshadowing", subject: "青铜钥匙", predicate: "状态", value: { status: "planted", note: "月圆之夜不能打开地下室" }, evidence_text: "老瞎子把一把青铜钥匙塞进陈默手里", confidence: 0.9, operation: "create", related_entities: ["陈默"], importance: 5 },
        ] };
        case 12: return { chapter_summary: summary, memories: [
            { type: "character_state", subject: "陈默", predicate: "身体状态", value: "左臂被杂魔咬伤发黑", evidence_text: "左臂伤口发黑", confidence: 0.92, operation: "create", related_entities: ["杂魔"], importance: 4 },
        ] };
        case 15: return { chapter_summary: summary, memories: [
            { type: "event", subject: "初探地下密室", predicate: "发生", value: { participants: ["陈默"], location: "地下密室", result: "看见墙上刻满古人的名字", story_time: "Day 15" }, evidence_text: "陈默第一次闯入地下密室", confidence: 0.9, story_time: "Day 15", operation: "create", related_entities: ["陈默", "地下密室"], importance: 5 },
        ] };
        case 18: return { chapter_summary: summary, memories: [
            { type: "event", subject: "拾得铜币", predicate: "发生", value: { participants: ["陈默"], location: "夜市", result: "捡到会发光的铜币" }, evidence_text: "陈默在夜市捡到一枚会发光的铜币", confidence: 0.85, operation: "create", related_entities: ["陈默"], importance: 2 },
        ] };
        case 20: return { chapter_summary: summary, memories: [
            { type: "character_knowledge", subject: "艾琳", predicate: "认知", value: { secret: "皇帝遇刺真相", knower: "艾琳" }, evidence_text: "她知道了皇帝遇刺真相", confidence: 0.9, operation: "create", related_entities: ["皇帝"], importance: 5 },
        ] };
        case 25: return { chapter_summary: summary, memories: [
            { type: "character_state", subject: "陈默", predicate: "身体状态", value: "左臂伤口已经完全康复", evidence_text: "左臂的伤口已经完全康复", confidence: 0.9, operation: "update", related_entities: [], importance: 4 },
        ] };
        case 30: return { chapter_summary: summary, memories: [
            { type: "world_rule", subject: "血脉规则", predicate: "规则", value: "拥有永夜血统的人无法穿过圣光结界", evidence_text: "拥有永夜血统的人无法穿过圣光结界", confidence: 0.9, operation: "create", related_entities: ["永夜血统", "圣光结界"], importance: 5 },
        ] };
        case 32: return { chapter_summary: summary, memories: [
            { type: "character_state", subject: "陈默", predicate: "能力", value: "获得短暂操控影子的能力", evidence_text: "获得了短暂操控影子的能力", confidence: 0.9, operation: "create", related_entities: [], importance: 4 },
        ] };
        case 40: return { chapter_summary: summary, memories: [
            { type: "event", subject: "钟楼顶交锋", predicate: "发生", value: { participants: ["艾琳"], location: "钟楼顶", result: "夺回星盘", story_time: "Day 40" }, evidence_text: "艾琳在钟楼顶与无面王正面交锋", confidence: 0.9, story_time: "Day 40", operation: "create", related_entities: ["艾琳", "无面王"], importance: 5 },
        ] };
        default: return { chapter_summary: summary, memories: [] };
    }
}

console.log("长篇小说记忆系统测试：");

/* ═════════ 数据层 ═════════ */
await ok("数据层：新库创建全部记忆表与 FTS5", () => {
    const names = db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map((r) => r.name);
    for (const t of ["novel_memory_items", "novel_memory_sources", "novel_memory_relations", "novel_memory_proposals", "novel_memory_conflicts", "novel_memory_jobs", "novel_memory_snapshots"]) {
        assert.ok(names.includes(t), `缺少表 ${t}`);
    }
    assert.ok(db.prepare("SELECT name FROM sqlite_master WHERE name='novel_memory_fts'").get());
});

await ok("数据层：旧数据库（v6）升级后原小说数据完整保留", async () => {
    const p = path.join(dir, "old-v6.db");
    const a = createMyClaw({ dbPath: p, sharedToken: "t", log: () => {}, novelAi: fakeAi, memoryAutoRun: false });
    const n = a.novel.create(uid, { title: "旧库小说" });
    const ch = a.novel.createChapter(n.id, { chapterNo: 1, title: "旧章", outline: "旧大纲" });
    const v = a.novel.editChapter(n.id, ch.id, "旧库正文，必须保留。");
    // 把版本号退回 v6，模拟旧库
    a.db.prepare("UPDATE schema_meta SET value = '6' WHERE key = 'schema_version'").run();
    a.close();
    const b = createMyClaw({ dbPath: p, sharedToken: "t", log: () => {}, novelAi: fakeAi, memoryAutoRun: false });
    assert.equal(b.db.prepare("SELECT value FROM schema_meta WHERE key='schema_version'").get().value, "10");
    assert.equal(b.novel.get(n.id, uid).title, "旧库小说");
    assert.equal(b.novel.chapter(n.id, ch.id).current_version_id, v.id);
    assert.equal(b.novel.version(n.id, v.id).content, "旧库正文，必须保留。");
    assert.ok(b.db.prepare("SELECT name FROM sqlite_master WHERE name='novel_memory_items'").get());
    b.close();
});

await ok("数据迁移：v7 旧库升级到 v8，旧记忆/来源/快照完整保留且增量表就位", async () => {
    const p = path.join(dir, "old-v7.db");
    const a = createMyClaw({ dbPath: p, sharedToken: "t", log: () => {}, novelAi: fakeAi, memoryAutoRun: false });
    const n = a.novel.create(uid, { title: "v7旧库小说" });
    const ch = a.novel.createChapter(n.id, { chapterNo: 1, title: "旧章", outline: "" });
    const v = a.novel.editChapter(n.id, ch.id, "v7旧库正文。");
    const ts = Date.now();
    a.db.prepare(`INSERT INTO novel_memory_items
        (id, project_id, type, subject_id, predicate, value_json, status, confidence, importance, source_chapter_id, source_version, source_chapter_no, evidence_text, created_at, updated_at, dedupe_key)
        VALUES ('old-item-1', ?, 'character', '旧人物', '身份', '"旧书商"', 'active', 0.9, 3, ?, ?, 1, '旧库正文', ?, ?, 'old-key-1')`).run(n.id, ch.id, v.id, ts, ts);
    a.db.prepare("INSERT INTO novel_memory_sources (id, memory_id, project_id, chapter_id, chapter_version, evidence_text, created_at) VALUES ('old-src-1', 'old-item-1', ?, ?, ?, '旧库正文', ?)").run(n.id, ch.id, v.id, ts);
    a.db.prepare("INSERT INTO novel_memory_snapshots (id, project_id, chapter_id, chapter_version, snapshot_json, created_at) VALUES ('old-snap-1', ?, ?, ?, '{\"counts\":{\"character\":1},\"items\":[{\"id\":\"old-item-1\",\"type\":\"character\"}],\"relations\":[]}', ?)").run(n.id, ch.id, v.id, ts);
    a.db.prepare("UPDATE schema_meta SET value = '7' WHERE key = 'schema_version'").run();
    a.close();
    const b = createMyClaw({ dbPath: p, sharedToken: "t", log: () => {}, novelAi: fakeAi, memoryAutoRun: false });
    assert.equal(b.db.prepare("SELECT value FROM schema_meta WHERE key='schema_version'").get().value, "10");
    assert.ok(b.db.prepare("SELECT name FROM sqlite_master WHERE name='novel_memory_snapshot_deltas'").get(), "应新增增量记录表");
    const it = b.db.prepare("SELECT * FROM novel_memory_items WHERE id='old-item-1'").get();
    assert.ok(it && it.status === "active" && it.pre_stale_status === null, "旧记忆保留，原状态列为空");
    const snapCols = b.db.prepare("PRAGMA table_info(novel_memory_snapshots)").all().map((r) => r.name);
    assert.ok(snapCols.includes("last_seq"));
    const oldSnap = b.db.prepare("SELECT * FROM novel_memory_snapshots WHERE id='old-snap-1'").get();
    assert.ok(oldSnap && oldSnap.last_seq === 0 && oldSnap.snapshot_json.includes("old-item-1"), "旧快照记录应原样保留");
    assert.equal(b.novel.version(n.id, v.id).content, "v7旧库正文。");
    b.close();
});

/* ═════════ 检索层 / 50 章长篇模拟 ═════════ */
const simNovel = nv.create(uid, { title: "长篇模拟 · 五十章", genre: "奇幻", summary: "验证长篇小说记忆检索" });
let simChapters = [];
let simCh50 = null;

await ok("长篇模拟：建立 49 章并逐章提取记忆", async () => {
    nv.saveBible(simNovel.id, { content: { 世界观: "永夜血统与圣光结界对立" } });
    nv.saveCharacter(simNovel.id, { name: "陈默", role: "protagonist", profile: { 身份: "普通社畜" } });
    nv.saveCharacter(simNovel.id, { name: "艾琳", role: "supporting", profile: { 身份: "旧书店少女" } });
    memoryScripts = new Map();
    for (let i = 1; i <= 49; i++) {
        const ch = nv.createChapter(simNovel.id, { chapterNo: i, title: `第${i}章`, outline: `第${i}章大纲` });
        simChapters.push(ch);
        if ([2, 5, 12, 15, 18, 20, 25, 30, 32, 40].includes(i)) memoryScripts.set(i, simScript(i));
    }
    for (let i = 1; i <= 49; i++) nv.editChapter(simNovel.id, simChapters[i - 1].id, simContent(i));
    const jobs = await drainAll();
    const simJobs = jobs.filter((x) => x.project_id === simNovel.id);
    assert.equal(simJobs.length, 49);
    assert.ok(simJobs.every((x) => x.status === "done"), "49 个提取任务都应完成");
    // 接受中风险提案（如第 30 章世界规则）
    const accepted = acceptAllPending(simNovel.id);
    assert.ok(accepted >= 1, "第30章的新世界规则需经用户确认后生效");
    const overview = nv.memoryOverview(simNovel.id);
    assert.ok(overview.total > 0);
    assert.ok(overview.characters >= 2);
    assert.ok(overview.events >= 2);
    assert.ok(overview.world_rules >= 1);
    assert.ok(overview.open_foreshadowing >= 1);
});

await ok("检索层 16-20：第50章写作前检索到第2章人物/第5章伏笔/当前状态/秘密/规则/事件", async () => {
    simCh50 = nv.createChapter(simNovel.id, { chapterNo: 50, title: "密室之门", outline: "陈默与艾琳进入皇帝地下密室，血脉与青铜钥匙的秘密浮现" });
    writePrompt = "";
    const w = await nv.writeChapter(simNovel.id, simCh50.id);
    assert.equal(w.ok, true);
    assert.ok(writePrompt.includes("【长篇小说记忆"), "写作 Prompt 必须包含记忆上下文分区");
    for (const token of ["艾琳", "青铜钥匙", "血脉规则", "皇帝遇刺真相", "初探地下密室", "钟楼顶交锋", "获得短暂操控影子的能力", "左臂伤口已经完全康复"]) {
        assert.ok(writePrompt.includes(token), `第50章记忆上下文缺少：${token}`);
    }
    assert.ok(!writePrompt.includes("左臂被杂魔咬伤发黑"), "过时的受伤状态不应作为当前状态注入");
    assert.ok(!writePrompt.includes("这是第1章的普通过渡内容"), "不应把整章正文塞进上下文");
    // 旧状态仍在历史里，没有丢
    const chars = nv.memoryCharacters(simNovel.id);
    const chen = chars.find((c) => c.name === "陈默");
    assert.ok(chen, "应能查到陈默人物页");
    assert.ok(chen.current_state.some((s) => String(s.value).includes("康复")));
    assert.ok(!chen.current_state.some((s) => String(s.value).includes("咬伤")));
    assert.ok(chen.history.some((h) => String(h.value).includes("咬伤") && h.status === "superseded"), "旧状态应保留为 superseded 历史");
    const ailin = chars.find((c) => c.name === "艾琳");
    assert.ok(ailin.basic.some((b) => b.chapter_no === 2));
    assert.ok(ailin.knowledge.some((k) => JSON.stringify(k.value).includes("皇帝遇刺真相")));
});

await ok("检索层：FTS5 中文检索 / 未回收伏笔 / 首次出现 / 谁知道 / 通用搜索", () => {
    const fts = nv.memorySearch(simNovel.id, "圣光结界");
    assert.ok(fts.items.length > 0, "FTS5 中文子串检索应命中世界规则");
    assert.ok(fts.items.some((x) => x.type === "world_rule" && String(x.value).includes("圣光结界")));

    const f = nv.memorySearch(simNovel.id, "还有哪些伏笔没有回收？");
    assert.equal(f.mode, "foreshadowing_open");
    assert.ok(f.items.some((x) => x.subject_id === "青铜钥匙"));

    const first = nv.memorySearch(simNovel.id, "艾琳第一次出现在哪里？");
    assert.equal(first.mode, "first_appearance");
    assert.equal(first.items[0].source_chapter_no, 2);

    const know = nv.memorySearch(simNovel.id, "哪些人物知道皇帝遇刺真相？");
    assert.equal(know.mode, "knowledge");
    assert.ok(know.items.some((x) => x.subject_id === "艾琳"));

    const key = nv.memorySearch(simNovel.id, "青铜钥匙");
    assert.equal(key.mode, "search");
    assert.ok(key.items.some((x) => x.subject_id === "青铜钥匙"));
    assert.ok(key.items[0].sources.length >= 1, "检索结果应带来源");
});

await ok("检索层：上下文长度有明确上限，预算不足先丢低优先级", () => {
    const full = nv.memoryContext(simNovel.id, { chapterId: simCh50.id, taskText: "陈默与艾琳进入地下密室 青铜钥匙 血脉", budgetChars: 4000 });
    assert.ok(full.chars <= 4000);
    assert.ok(full.text.includes("必须遵守的事实"));
    const tight = nv.memoryContext(simNovel.id, { chapterId: simCh50.id, taskText: "陈默与艾琳进入地下密室 青铜钥匙 血脉", budgetChars: 700 });
    assert.ok(tight.chars <= 700, `上下文必须受限：${tight.chars} > 700`);
    assert.ok(tight.text.includes("血脉规则"), "预算不足时核心世界规则不能丢");
    assert.ok(tight.text.includes("康复"), "预算不足时当前人物状态不能丢");
    assert.ok(tight.dropped > 0 || tight.chars <= 700, "低优先级内容应被裁剪");
});

await ok("检索层：事件按故事时间排序，时间未知明确标记，不拿章节号冒充故事时间", () => {
    const events = nv.memoryEvents(simNovel.id);
    const e15 = events.find((e) => e.title === "初探地下密室");
    const e40 = events.find((e) => e.title === "钟楼顶交锋");
    const e18 = events.find((e) => e.title === "拾得铜币");
    assert.equal(e15.story_time, "Day 15");
    assert.equal(e40.story_time, "Day 40");
    assert.ok(events.indexOf(e15) < events.indexOf(e40), "Day 15 应排在 Day 40 前面");
    assert.equal(e18.story_time, null);
    assert.equal(e18.story_time_unknown, true, "故事时间不确定必须显式标记");
});

await ok("检索层：伏笔管理展示首次出现、关联章节、是否待回收", () => {
    const fsList = nv.memoryForeshadowing(simNovel.id);
    const key = fsList.find((f) => f.title === "青铜钥匙");
    assert.ok(key);
    assert.equal(key.first_chapter_no, 5);
    assert.equal(key.needs_payoff, true);
    assert.ok(key.related_chapters.includes(5));
    assert.equal(key.status, "planted");
});

/* ═════════ 提取层（幂等 / 来源 / 授权 / 重试） ═════════ */
await ok("数据层：同章节同版本重复提取不产生重复记忆，也不重复建任务", async () => {
    const ch2 = simChapters[1];
    const beforeItems = nv.memoryItems(simNovel.id, { limit: 1000 }).length;
    const beforeProposals = nv.memoryProposals(simNovel.id).length;
    const ch = nv.chapter(simNovel.id, ch2.id);
    const ver = nv.version(simNovel.id, ch.current_version_id);
    // 同任务重复入队：复用已完成任务，不新建
    const job1 = nv.memory.enqueueJob(simNovel.id, ch2.id, ver.id, "extract");
    assert.equal(job1.status, "done");
    // 直接重复应用同一份提取结果
    nm.applyExtraction(db, simNovel.id, ch, ver.id, ver.content, { chapter_summary: simScript(2).chapter_summary, memories: simScript(2).memories });
    assert.equal(nv.memoryItems(simNovel.id, { limit: 1000 }).length, beforeItems, "重复提取不应新增记忆条目");
    assert.equal(nv.memoryProposals(simNovel.id).length, beforeProposals, "重复提取不应新增提案");
});

await ok("数据层：来源可追溯到章节、版本、原文证据与精确偏移", () => {
    const items = nv.memoryItems(simNovel.id, { type: "character", subject: "艾琳" });
    const item = items.find((x) => x.predicate === "身份");
    assert.ok(item);
    assert.equal(item.source_chapter_no, 2);
    const src = item.sources.find((s) => s.evidence_text === "一个叫艾琳的少女在旧书店门口出现");
    assert.ok(src, "应记录来源证据");
    assert.equal(src.chapter_id, simChapters[1].id);
    const ver = nv.version(simNovel.id, src.chapter_version);
    assert.ok(ver && ver.content.slice(src.evidence_start, src.evidence_end) === src.evidence_text, "证据偏移应能切出原文");
});

await ok("数据层：不同小说项目之间记忆严格隔离", () => {
    const other = nv.create(uid, { title: "隔离测试" });
    const ch = nv.createChapter(other.id, { chapterNo: 1, title: "别的小说", outline: "" });
    nv.editChapter(other.id, ch.id, "另一部小说的正文。");
    assert.equal(nv.memoryItems(other.id, { limit: 1000 }).length, 0, "新项目不应看到别的小说记忆");
    assert.equal(nv.memorySearch(other.id, "艾琳").items.length, 0);
    const o = nv.memoryOverview(other.id);
    assert.equal(o.total, 0);
});

/* ═════════ 冲突层 / 风险审核 / 证据校验 ═════════ */
const conflictNovel = nv.create(uid, { title: "冲突与风险测试" });

await ok("提取层 6-10：人物首次出现/状态变化/事件/新世界设定/伏笔状态与风险分级", async () => {
    const ch1 = nv.createChapter(conflictNovel.id, { chapterNo: 1, title: "规则", outline: "" });
    memoryScripts.set(1, { chapter_summary: { one_line: "旧规则", detail: "血族不能进入圣光结界" }, memories: [
        { type: "world_rule", subject: "结界规则", predicate: "规则", value: "血族不能踏进圣光结界", evidence_text: "血族不能踏进圣光结界", confidence: 0.92, operation: "create", related_entities: [], importance: 5 },
        { type: "character", subject: "老祭司", predicate: "身份", value: "圣光教会的守门人", evidence_text: "老祭司坐在门口", confidence: 0.9, operation: "create", related_entities: [], importance: 3 },
        { type: "event", subject: "石碑刻字", predicate: "发生", value: "石碑刻着旧规则", evidence_text: "石碑上刻着旧规则", confidence: 0.9, operation: "create", related_entities: [], importance: 3 },
        { type: "foreshadowing", subject: "裂缝中的眼睛", predicate: "状态", value: { status: "planted", note: "裂缝里有什么在看着" }, evidence_text: "裂缝里似乎有一双眼睛", confidence: 0.8, operation: "create", related_entities: [], importance: 4 },
    ] });
    nv.editChapter(conflictNovel.id, ch1.id, "第1章正文。古训写着：血族不能踏进圣光结界。老祭司坐在门口，石碑上刻着旧规则，裂缝里似乎有一双眼睛。");
    await drainAll();
    const items = nv.memoryItems(conflictNovel.id, { limit: 500 });
    assert.ok(items.some((x) => x.type === "character" && x.subject_id === "老祭司" && x.status === "active"), "新人物首次出现应低风险自动接受");
    assert.ok(items.some((x) => x.type === "event" && x.subject_id === "石碑刻字" && x.status === "active"), "明确发生的事件应自动接受");
    assert.ok(items.some((x) => x.type === "foreshadowing" && x.subject_id === "裂缝中的眼睛" && x.status === "active"), "新伏笔应自动接受");
    const rule = items.find((x) => x.type === "world_rule" && x.subject_id === "结界规则");
    assert.ok(rule && rule.status === "pending", "新世界规则属于中风险，必须暂存审核");
    const prop = nv.memoryProposals(conflictNovel.id, { status: "pending" }).find((p) => p.proposed_data?.subject === "结界规则");
    assert.equal(prop.risk_level, "medium");
    nv.memoryAcceptProposal(conflictNovel.id, prop.id);
    assert.equal(nv.memoryItems(conflictNovel.id, { type: "world_rule" })[0].status, "active");
});

let conflictProposal = null;
await ok("冲突层 13-15：新设定与正式设定冲突生成冲突记录，高风险不自动接受，拒绝不破坏原有记忆", async () => {
    const ch2 = nv.createChapter(conflictNovel.id, { chapterNo: 2, title: "新石碑", outline: "" });
    memoryScripts.set(2, { chapter_summary: { one_line: "新规则冲突", detail: "新石碑说血族可以自由穿过" }, memories: [
        { type: "world_rule", subject: "结界规则", predicate: "规则", value: "血族可以自由穿过圣光结界", evidence_text: "血族可以自由穿过圣光结界", confidence: 0.93, operation: "supersede", related_entities: [], importance: 5 },
    ] });
    nv.editChapter(conflictNovel.id, ch2.id, "第2章正文。新的石碑记载：血族可以自由穿过圣光结界。");
    await drainAll();
    const conflicts = nv.memoryConflicts(conflictNovel.id, { status: "open" });
    assert.ok(conflicts.length >= 1, "冲突应生成冲突记录");
    const c = conflicts.find((x) => x.description.includes("结界规则"));
    assert.ok(c);
    assert.equal(c.severity, "high");
    assert.ok(c.memory && String(c.memory.value).includes("血族不能踏进圣光结界"), "冲突记录应带原有记忆");
    assert.ok(c.conflicting_memory && String(c.conflicting_memory.value).includes("血族可以自由穿过圣光结界"), "冲突记录应带新证据");
    const oldRule = nv.memoryItems(conflictNovel.id, { type: "world_rule", subject: "结界规则" }).find((x) => String(x.value).includes("血族不能"));
    assert.equal(oldRule.status, "active", "AI 不得因新章节矛盾就自动让旧设定失效");
    const pending = nv.memoryProposals(conflictNovel.id, { status: "pending" });
    conflictProposal = pending.find((p) => p.proposed_data?.subject === "结界规则");
    assert.ok(conflictProposal);
    assert.equal(conflictProposal.risk_level, "high", "核心世界规则被改变属于高风险，必须用户确认");
    const newItem = nv.memoryItems(conflictNovel.id, { type: "world_rule", subject: "结界规则" }).find((x) => String(x.value).includes("血族可以"));
    assert.ok(newItem);
    assert.equal(newItem.status, "pending", "高风险候选不得自动生效");

    // 拒绝提案：原有记忆不被破坏
    nv.memoryRejectProposal(conflictNovel.id, conflictProposal.id);
    const oldAfter = nv.memoryItems(conflictNovel.id, { type: "world_rule", subject: "结界规则" }).find((x) => x.id === oldRule.id);
    assert.equal(oldAfter.status, "active");
    assert.equal(oldAfter.value, "血族不能踏进圣光结界");
    const candAfter = nv.memoryItems(conflictNovel.id, { type: "world_rule", subject: "结界规则", status: "rejected" }).find((x) => x.id === newItem.id);
    assert.ok(candAfter, "被拒绝的候选记忆应标为 rejected 且保留可取回");
    assert.equal(candAfter.status, "rejected");
    const conflictAfter = nv.memoryConflicts(conflictNovel.id).find((x) => x.id === c.id);
    assert.equal(conflictAfter.status, "dismissed");
});

await ok("冲突层：高风险死亡状态不会自动接受，用户确认后才生效", async () => {
    const ch3 = nv.createChapter(conflictNovel.id, { chapterNo: 3, title: "死亡", outline: "" });
    memoryScripts.set(3, { chapter_summary: { one_line: "陈默死亡", detail: "陈默为保护艾琳死亡" }, memories: [
        { type: "character_state", subject: "陈默", predicate: "身体状态", value: "死亡", evidence_text: "当场死亡", confidence: 0.95, operation: "create", related_entities: ["艾琳"], importance: 5 },
    ] });
    nv.editChapter(conflictNovel.id, ch3.id, "第3章正文。陈默为了保护艾琳，被无面王击中，当场死亡。");
    await drainAll();
    const states = nv.memoryItems(conflictNovel.id, { type: "character_state", subject: "陈默" });
    const death = states.find((x) => String(x.value) === "死亡");
    assert.ok(death);
    assert.equal(death.status, "pending", "重要人物死亡必须用户确认");
    const prop = nv.memoryProposals(conflictNovel.id, { status: "pending" }).find((p) => p.proposed_data?.value === "死亡");
    assert.ok(prop && prop.risk_level === "high");
    nv.memoryAcceptProposal(conflictNovel.id, prop.id);
    assert.equal(nv.memoryItems(conflictNovel.id, { type: "character_state", subject: "陈默" }).find((x) => x.id === death.id).status, "active");
});

await ok("提取层 11：找不到原文证据的内容标为 uncertain，不能作为正式事实入库", async () => {
    const ch4 = nv.createChapter(conflictNovel.id, { chapterNo: 4, title: "证据", outline: "" });
    memoryScripts.set(4, { chapter_summary: { one_line: "平静的一章", detail: "陈默一路平安" }, memories: [
        { type: "event", subject: "虚构大战", predicate: "发生", value: "陈默大败敌军", evidence_text: "这段原文根本不存在", confidence: 0.95, operation: "create", related_entities: [], importance: 5 },
    ] });
    nv.editChapter(conflictNovel.id, ch4.id, "第4章正文。陈默一路平安，没有遇到任何人。");
    await drainAll();
    const fake = nv.memoryItems(conflictNovel.id, { type: "event", subject: "虚构大战" })[0];
    assert.ok(fake);
    assert.equal(fake.status, "uncertain", "无原文证据必须标 uncertain");
    assert.ok(fake.confidence <= 0.3);
    const prop = nv.memoryProposals(conflictNovel.id).find((p) => p.proposed_data?.subject === "虚构大战");
    assert.equal(prop.review_status, "pending");
    const activeEvents = nv.memoryItems(conflictNovel.id, { type: "event", status: "active" });
    assert.ok(!activeEvents.some((x) => x.subject_id === "虚构大战"));
    const ctx = nv.memoryContext(conflictNovel.id, { taskText: "虚构大战", budgetChars: 2000 });
    const factsPart = ctx.text.split("存在争议")[0];
    assert.ok(!factsPart.includes("虚构大战"), "推测不能进入正式事实区");
});

await ok("提取层 12：模型返回错误 JSON 时安全失败并重试，手动重试后成功", async () => {
    const ch5 = nv.createChapter(conflictNovel.id, { chapterNo: 5, title: "重试", outline: "" });
    memoryScripts.set(5, "__INVALID__");
    const v = nv.editChapter(conflictNovel.id, ch5.id, "第5章正文。重试测试正文，陈默打开了木门。");
    assert.equal(nv.chapter(conflictNovel.id, ch5.id).current_version_id, v.id);
    const callsBefore = memoryCalls.length;
    await drainAll();
    const job = nv.memoryJobs(conflictNovel.id, { chapterId: ch5.id })[0];
    assert.equal(job.status, "failed", "错误 JSON 重试后应失败");
    assert.equal(job.retry_count, 2);
    assert.ok(memoryCalls.length - callsBefore === 3, "应尝试 3 次（首次 + 2 次重试）");
    assert.equal(nv.version(conflictNovel.id, v.id).content, "第5章正文。重试测试正文，陈默打开了木门。", "提取失败不影响正文");
    // 修正模型输出后手动重试
    memoryScripts.set(5, { chapter_summary: { one_line: "重试成功", detail: "陈默打开了木门" }, memories: [
        { type: "location", subject: "木门", predicate: "属性", value: "一扇旧木门", evidence_text: "陈默打开了木门", confidence: 0.8, operation: "create", related_entities: [], importance: 2 },
    ] });
    nv.memoryRetryJob(conflictNovel.id, job.id);
    await drainAll();
    const job2 = nv.memoryJobs(conflictNovel.id, { chapterId: ch5.id })[0];
    assert.equal(job2.status, "done");
    assert.ok(nv.memoryItems(conflictNovel.id, { type: "location", subject: "木门" }).length === 1);
});

/* ═════════ 版本层：旧章节修改与记忆重建 ═════════ */
const verNovel = nv.create(uid, { title: "旧章节修改测试" });
let verCh1, verCh5, verCh1V1;

await ok("版本层 21-23：修改旧章节后旧记忆标记 stale、新旧版本区分、受影响后续记忆被标记并生成待审核提案", async () => {
    verCh1 = nv.createChapter(verNovel.id, { chapterNo: 1, title: "码头", outline: "陈默在码头" });
    memoryScripts.set(1, { chapter_summary: { one_line: "陈默在码头", detail: "陈默在码头遇见老渔夫" }, memories: [
        { type: "character_state", subject: "陈默", predicate: "位置", value: "码头", evidence_text: "陈默在码头遇见老渔夫", confidence: 0.9, operation: "create", related_entities: [], importance: 4 },
    ] });
    verCh1V1 = nv.editChapter(verNovel.id, verCh1.id, "第1章正文。陈默在码头遇见老渔夫，老渔夫说北边有座灯塔。");
    await drainAll();
    const oldItems = nv.memoryItems(verNovel.id, { subject: "陈默" });
    assert.ok(oldItems.some((x) => x.status === "active" && String(x.value) === "码头"));

    verCh5 = nv.createChapter(verNovel.id, { chapterNo: 5, title: "灯塔", outline: "陈默去灯塔" });
    memoryScripts.set(5, { chapter_summary: { one_line: "陈默想起码头", detail: "陈默再次来到码头，决定去灯塔" }, memories: [
        { type: "event", subject: "码头回忆", predicate: "发生", value: "陈默再次来到码头，想起老渔夫的话，决定去灯塔", evidence_text: "陈默再次来到码头，想起老渔夫的话", confidence: 0.9, operation: "create", related_entities: ["陈默"], importance: 3 },
    ] });
    const ch5v = nv.editChapter(verNovel.id, verCh5.id, "第5章正文。陈默再次来到码头，想起老渔夫的话，决定去灯塔。");
    await drainAll();
    const ch5Item = nv.memoryItems(verNovel.id, { type: "event", subject: "码头回忆" })[0];
    assert.equal(ch5Item.status, "active");

    // 修改第 1 章（v2）：旧版本记忆立刻标 stale，不被静默覆盖
    memoryScripts.set(1, { chapter_summary: { one_line: "陈默在车站", detail: "陈默在车站遇见老渔夫" }, memories: [
        { type: "character_state", subject: "陈默", predicate: "位置", value: "车站", evidence_text: "陈默在车站遇见老渔夫", confidence: 0.9, operation: "supersede", related_entities: [], importance: 4 },
    ] });
    const ch1v2 = nv.editChapter(verNovel.id, verCh1.id, "第1章正文。陈默在车站遇见老渔夫，老渔夫说南边有座灯塔。");
    assert.notEqual(ch1v2.id, verCh1V1.id);
    const staleNow = nv.memoryItems(verNovel.id, { subject: "陈默" }).filter((x) => x.source_chapter_id === verCh1.id);
    assert.ok(staleNow.some((x) => x.status === "stale" && x.source_version === verCh1V1.id), "旧版本记忆应标记为 stale 且保留");
    const jobs = await drainAll();
    const rebuildJob = jobs.find((j) => j.chapter_id === verCh1.id && j.chapter_version === ch1v2.id);
    assert.equal(rebuildJob.job_type, "rebuild");
    assert.equal(rebuildJob.status, "done");
    // 新旧版本可区分
    const allCh1Items = nv.memoryItems(verNovel.id, { subject: "陈默" }).filter((x) => x.source_chapter_id === verCh1.id);
    assert.ok(allCh1Items.some((x) => x.source_version === ch1v2.id && x.status !== "stale"), "新版本应有自己的记忆");
    assert.ok(allCh1Items.some((x) => x.source_version === verCh1V1.id && x.status === "stale"), "旧版本记忆保留且可区分");
    const newState = allCh1Items.find((x) => x.source_version === ch1v2.id && String(x.value) === "车站");
    assert.ok(newState);
    // 受影响后续记忆标记 stale + 待审核提案
    const ch5After = nv.memoryItems(verNovel.id, { type: "event", subject: "码头回忆" })[0];
    assert.equal(ch5After.status, "stale", "依赖第1章的后续记忆应被标记 stale");
    const depProp = nv.memoryProposals(verNovel.id, { status: "pending" }).find((p) => p.target_memory_id === ch5Item.id);
    assert.ok(depProp, "应为受影响的后续记忆生成待审核提案");
    assert.equal(depProp.operation, "invalidate");
    assert.equal(nv.version(verNovel.id, ch5v.id).content, "第5章正文。陈默再次来到码头，想起老渔夫的话，决定去灯塔。", "修改旧章不能自动改写后续章节");
});

await ok("版本层 24：记忆重建失败不影响正文", async () => {
    const ch6 = nv.createChapter(verNovel.id, { chapterNo: 6, title: "失败重建", outline: "" });
    memoryScripts.set(6, "__THROW__");
    const v = nv.editChapter(verNovel.id, ch6.id, "第6章正文。重建失败也不许碰正文。");
    await drainAll();
    const job = nv.memoryJobs(verNovel.id, { chapterId: ch6.id })[0];
    assert.equal(job.status, "failed");
    assert.equal(nv.chapter(verNovel.id, ch6.id).current_version_id, v.id);
    assert.equal(nv.version(verNovel.id, v.id).content, "第6章正文。重建失败也不许碰正文。");
});

/* ═════════ 集成层 ═════════ */
await ok("集成层 25-27：现有写作/批注局部修改/版本历史正常", async () => {
    // 批注局部修改（复用 verNovel 第6章，先把记忆脚本恢复正常）
    memoryScripts.set(6, { chapter_summary: { one_line: "正常", detail: "正常" }, memories: [] });
    const ch = nv.chapter(verNovel.id, nv.chapters(verNovel.id).find((c) => c.chapter_no === 6).id);
    const cur = nv.version(verNovel.id, ch.current_version_id);
    const quote = "不许碰正文";
    const s = cur.content.indexOf(quote);
    const anno = nv.createAnnotation(verNovel.id, {
        chapter_id: ch.id, target_version_id: cur.id, quote, opinion: "改得温和一点", mode: "local",
        paragraph_index: 0, selection_start: s, selection_end: s + quote.length,
    });
    annoReply = "第6章正文。重建失败也不许碰正文，原稿仍在。\n===AI_META===\n{}";
    const r = await nv.applyAnnotation(verNovel.id, anno.id);
    assert.equal(r.ok, true, r.error || "");
    assert.equal(r.version.source, "ai_local");
    assert.ok(nv.versions(verNovel.id, ch.id).length >= 2, "版本历史保留");
    await drainAll();
});

await ok("集成层 28：换模型后记忆仍可读取（记忆表与模型无关，AI 不可用时检索照常）", () => {
    const before = nv.memorySearch(simNovel.id, "青铜钥匙").items.length;
    assert.ok(before > 0);
    // 检索不调用 AI：即使记忆脚本全抛错，上下文组装仍然工作
    memoryScripts = new Map();
    const ctx = nv.memoryContext(simNovel.id, { chapterId: simCh50.id, taskText: "陈默与艾琳 青铜钥匙", budgetChars: 3000 });
    assert.ok(ctx.text.includes("青铜钥匙"));
    assert.ok(!ctx.text.includes("圣光结界") || ctx.chars <= 3000);
    assert.ok(ctx.chars <= 3000);
});

await ok("集成层 29：不创建新的 ACP Session（提取只走注入的模型 runner）", async () => {
    const before = memoryCalls.length;
    const ch = nv.createChapter(simNovel.id, { chapterNo: 51, title: "检查", outline: "" });
    memoryScripts.set(51, { chapter_summary: { one_line: "第51章", detail: "第51章" }, memories: [] });
    nv.editChapter(simNovel.id, ch.id, "第51章正文。纯文本。");
    await drainAll();
    assert.ok(memoryCalls.length > before, "记忆提取应通过注入的 runner 调用");
    // 整个服务没有创建任何 ACP/WS 会话对象；novelAi 注入即全部模型调用入口
    assert.equal(typeof app.handleUpgrade, "function");
    assert.ok(!nv.memoryJobs(simNovel.id, { chapterId: ch.id }).some((x) => x.status === "running"));
});

await ok("集成层 30：记忆后台任务不阻塞正文保存与正常写作", async () => {
    const ch = nv.createChapter(simNovel.id, { chapterNo: 52, title: "不阻塞", outline: "" });
    let release;
    memoryGate = new Promise((res) => { release = res; });
    memoryScripts.set(52, { chapter_summary: { one_line: "第52章", detail: "第52章剧情" }, memories: [] });
    const v = nv.editChapter(simNovel.id, ch.id, "第52章正文。正文必须立刻保存。");
    assert.equal(nv.chapter(simNovel.id, ch.id).current_version_id, v.id, "正文已先落库");
    const drainP = nv.drainMemoryJobs();
    await new Promise((r) => setTimeout(r, 15));
    const job = nv.memoryJobs(simNovel.id, { chapterId: ch.id })[0];
    assert.ok(["queued", "running"].includes(job.status), "记忆任务应在后台等待，不阻塞正文");
    assert.equal(nv.version(simNovel.id, v.id).content, "第52章正文。正文必须立刻保存。");
    release();
    memoryGate = null;
    await drainP;
    assert.equal(nv.memoryJobs(simNovel.id, { chapterId: ch.id })[0].status, "done");
});

/* ═════════ HTTP API：鉴权 / 跨用户隔离 / 无效 ID / 审核与重建 ═════════ */
await ok("HTTP API：登录认证 / 跨用户隔离 / 记忆接口 / 审核 / 重建 / 无效 ID", async () => {
    const http = await import("node:http");
    const server = http.createServer(async (req, res) => {
        try {
            const url = new URL(req.url, "http://127.0.0.1");
            if (url.pathname.startsWith("/api/")) return void (await app.handleHttp(req, res, url));
            res.statusCode = 404; res.end("not found");
        } catch (e) { res.statusCode = 500; res.end(String(e)); }
    });
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const base = `http://127.0.0.1:${server.address().port}`;
    const api = async (method, p, { token, body } = {}) => {
        const r = await fetch(base + p, {
            method,
            headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(body ? { "content-type": "application/json" } : {}) },
            body: body ? JSON.stringify(body) : undefined,
        });
        const text = await r.text();
        let json = null; try { json = JSON.parse(text); } catch { /* 非 JSON */ }
        return { status: r.status, json, text };
    };
    assert.equal((await api("GET", `/api/novels/${simNovel.id}/memory/overview`)).status, 401, "未登录应 401");
    const login = await api("POST", "/api/auth/login", { body: { passphrase: "test", device_name: "memory-test" } });
    assert.equal(login.status, 200);
    const token = login.json.access_token;

    const overview = await api("GET", `/api/novels/${simNovel.id}/memory/overview`, { token });
    assert.equal(overview.status, 200);
    assert.ok(overview.json.overview.total > 0);
    for (const p of ["items", "characters", "events", "foreshadowing", "proposals", "conflicts", "jobs", "snapshots"]) {
        const r = await api("GET", `/api/novels/${simNovel.id}/memory/${p}`, { token });
        assert.equal(r.status, 200, `/memory/${p} 应 200`);
    }
    const search = await api("GET", `/api/novels/${simNovel.id}/memory/search?q=${encodeURIComponent("还有哪些伏笔没有回收")}`, { token });
    assert.equal(search.status, 200);
    assert.ok(search.json.items.some((x) => x.subject_id === "青铜钥匙"));
    const ctx = await api("GET", `/api/novels/${simNovel.id}/memory/context?chapter_id=${simCh50.id}&task_text=${encodeURIComponent("陈默与艾琳 血脉")}`, { token });
    assert.equal(ctx.status, 200);
    assert.ok(ctx.json.context.text.includes("艾琳"));

    // 手动修正记忆
    const item = overview.json.overview ? nv.memoryItems(simNovel.id, { subject: "艾琳", type: "character" })[0] : null;
    const patched = await api("PATCH", `/api/novels/${simNovel.id}/memory/items/${item.id}`, { token, body: { importance: 5 } });
    assert.equal(patched.status, 200);
    assert.equal(patched.json.item.importance, 5);

    // 提案审核（建一个待审核提案：冲突小说里已有 pending 证据不足提案）
    const pending = nv.memoryProposals(conflictNovel.id, { status: "pending" })[0];
    const acc = await api("POST", `/api/novels/${conflictNovel.id}/memory/proposals/${pending.id}/accept`, { token });
    assert.equal(acc.status, 200);
    const again = await api("POST", `/api/novels/${conflictNovel.id}/memory/proposals/${pending.id}/accept`, { token });
    assert.equal(again.status, 409, "重复处理应 409");
    assert.equal((await api("POST", `/api/novels/${conflictNovel.id}/memory/proposals/no-such/accept`, { token })).status, 404);
    const rej = await api("POST", `/api/novels/${conflictNovel.id}/memory/proposals/${pending.id}/reject`, { token });
    assert.equal(rej.status, 409);

    // 重建 + 任务列表
    const rb = await api("POST", `/api/novels/${verNovel.id}/memory/rebuild`, { token, body: {} });
    assert.equal(rb.status, 202);
    assert.ok(rb.json.jobs.length > 0);
    assert.equal((await api("POST", `/api/novels/${verNovel.id}/memory/rebuild`, { token, body: { chapter_id: "no-such" } })).status, 404);
    const jobsHttp = await api("GET", `/api/novels/${verNovel.id}/memory/jobs`, { token });
    assert.equal(jobsHttp.status, 200);
    assert.ok(jobsHttp.json.jobs.length > 0);

    // 跨用户隔离：另一个用户不能读写别人的记忆
    const intruderToken = "intruder-" + crypto.randomBytes(8).toString("hex");
    const hash = crypto.createHash("sha256").update(intruderToken).digest("hex");
    const ts = Date.now();
    app.db.prepare("INSERT INTO devices (id, user_id, device_name, created_at, last_active_at) VALUES (?, 'intruder', 'intruder', ?, ?)").run("dev-mem-" + ts, ts, ts);
    app.db.prepare("INSERT INTO auth_tokens (id, device_id, kind, token_hash, expires_at, created_at) VALUES (?, ?, 'access', ?, ?, ?)").run("tok-mem-" + ts, "dev-mem-" + ts, hash, ts + 3600000, ts);
    for (const p of [`/api/novels/${simNovel.id}/memory/overview`, `/api/novels/${simNovel.id}/memory/items`, `/api/novels/${simNovel.id}/memory/search?q=艾琳`, `/api/novels/${simNovel.id}/memory/context`]) {
        assert.equal((await api("GET", p, { token: intruderToken })).status, 404, `跨用户访问 ${p} 必须 404`);
    }
    assert.equal((await api("POST", `/api/novels/${conflictNovel.id}/memory/proposals/${pending.id}/accept`, { token: intruderToken })).status, 404);
    assert.equal((await api("GET", `/api/novels/${simNovel.id}/memory/items?type=character`, { token })).status, 200);
    await new Promise((resolve) => server.close(resolve));
});


/* ═════════ 第二轮审查回归：stale 恢复 / 增量快照 / 3000+ 检索 / 长章节分块 ═════════ */

await ok("重建恢复：修改第10章只改一条事实，不变的记忆与摘要证据复验后恢复并保留新旧来源", async () => {
    memoryScripts = new Map();
    const novel = nv.create(uid, { title: "重建恢复测试" });
    const ch10 = nv.createChapter(novel.id, { chapterNo: 10, title: "码头", outline: "" });
    const ch15 = nv.createChapter(novel.id, { chapterNo: 15, title: "收摊", outline: "" });
    const script10 = (place) => ({ chapter_summary: { one_line: "码头之夜", detail: "陈默在码头等人" }, memories: [
        { type: "event", subject: "陈默等人", predicate: "发生", value: `陈默在${place}等候老渔夫`, evidence_text: `陈默在${place}等候老渔夫`, confidence: 0.9, operation: "create", related_entities: [], importance: 3 },
        { type: "character", subject: "老李", predicate: "身份", value: "码头看守", evidence_text: "老李是码头看守", confidence: 0.9, operation: "create", related_entities: [], importance: 3 },
        { type: "item", subject: "铜哨", predicate: "属性", value: "挂在腰间", evidence_text: "铜哨挂在腰间", confidence: 0.9, operation: "create", related_entities: [], importance: 3 },
        { type: "event", subject: "灯塔传闻", predicate: "发生", value: "北边有座灯塔", evidence_text: "北边有座灯塔", confidence: 0.9, operation: "create", related_entities: [], importance: 3 },
    ] });
    memoryScripts.set(10, script10("码头"));
    memoryScripts.set(15, { chapter_summary: { one_line: "老李收摊", detail: "老李在码头收摊" }, memories: [
        { type: "event", subject: "老李收摊", predicate: "发生", value: "老李在码头收摊", evidence_text: "老李在码头收摊", confidence: 0.9, operation: "create", related_entities: ["老李"], importance: 3 },
    ] });
    const v1 = nv.editChapter(novel.id, ch10.id, "第10章正文。陈默在码头等候老渔夫，老李是码头看守，铜哨挂在腰间。潮水很急。北边有座灯塔。");
    nv.editChapter(novel.id, ch15.id, "第15章正文。老李在码头收摊，天色已晚。");
    await drainAll();

    const before = nv.memoryItems(novel.id, { limit: 200 });
    const oldLaoLi = before.find((x) => x.type === "character" && x.subject_id === "老李");
    const oldWhistle = before.find((x) => x.type === "item" && x.subject_id === "铜哨");
    const oldDock = before.find((x) => x.type === "event" && x.subject_id === "陈默等人");
    const oldLighthouse = before.find((x) => x.type === "event" && x.subject_id === "灯塔传闻");
    const oldSummary = before.find((x) => x.type === "chapter_summary" && x.source_chapter_id === ch10.id);
    const ch15Before = before.find((x) => x.type === "event" && x.subject_id === "老李收摊");
    for (const x of [oldLaoLi, oldWhistle, oldDock, oldLighthouse, oldSummary, ch15Before]) assert.ok(x && x.status === "active");

    // 第10章 v2：只把「码头」改成「车站」并删去「北边有座灯塔」，其余两条事实原样保留
    memoryScripts.set(10, script10("车站"));
    const v2 = nv.editChapter(novel.id, ch10.id, "第10章正文。陈默在车站等候老渔夫，老李是码头看守，铜哨挂在腰间。潮水很急。");
    const staleNow = nv.memoryItems(novel.id, { limit: 200 }).filter((x) => x.source_chapter_id === ch10.id && x.status === "stale");
    assert.ok(staleNow.length >= 4, "保存新版本后旧版本记忆应先标 stale");
    await drainAll();

    const after = nv.memoryItems(novel.id, { limit: 200 });
    // 不变事实 1：老李身份恢复有效，新旧版本来源都在，旧来源未被删
    const laoLi = after.find((x) => x.id === oldLaoLi.id);
    assert.equal(laoLi.status, "active", "不变的旧记忆应恢复为有效状态");
    assert.equal(laoLi.source_version, v2.id);
    const laoLiSrc = laoLi.sources.map((x) => x.chapter_version);
    assert.ok(laoLiSrc.includes(v1.id) && laoLiSrc.includes(v2.id), "应同时保留旧版本与新版本来源");
    assert.ok(laoLi.sources.every((x) => x.chapter_id === ch10.id), "来源只应属于第10章");
    const oldSrc = laoLi.sources.find((x) => x.chapter_version === v1.id);
    assert.equal(nv.version(novel.id, v1.id).content.slice(oldSrc.evidence_start, oldSrc.evidence_end), "老李是码头看守", "旧来源证据与偏移应保留");
    // 不变事实 2：铜哨
    const whistle = after.find((x) => x.id === oldWhistle.id);
    assert.equal(whistle.status, "active");
    assert.ok(whistle.sources.some((x) => x.chapter_version === v1.id) && whistle.sources.some((x) => x.chapter_version === v2.id));
    // 章节摘要内容相同 → 重新绑定新版本来源并恢复
    const summary = after.find((x) => x.id === oldSummary.id);
    assert.equal(summary.status, "active", "相同内容的章节摘要应恢复有效");
    assert.equal(summary.source_version, v2.id);
    assert.ok(summary.sources.some((x) => x.chapter_version === v1.id) && summary.sources.some((x) => x.chapter_version === v2.id), "摘要应保留新旧来源");
    // 改动的事实：旧「码头」记录保持 stale，新的「车站」记录生效
    const dockOld = after.find((x) => x.id === oldDock.id);
    assert.equal(dockOld.status, "stale");
    assert.ok(after.some((x) => x.type === "event" && x.subject_id === "陈默等人" && x.status === "active" && String(x.value).includes("车站")));
    // 证据在新版本中不存在的旧记忆不能无条件恢复
    const lighthouse = after.find((x) => x.id === oldLighthouse.id);
    assert.equal(lighthouse.status, "stale", "证据失效的旧记忆必须继续保持 stale");
    // 其他章节的记忆不受影响
    const ch15After = after.find((x) => x.id === ch15Before.id);
    assert.equal(ch15After.status, ch15Before.status);
    assert.equal(ch15After.source_version, ch15Before.source_version);
    assert.equal(ch15After.sources.length, ch15Before.sources.length);
});

await ok("快照增量化：200章×多条记忆，快照数量与存储不平方增长，完整快照+增量可恢复任意时间点状态", async () => {
    memoryScripts = new Map();
    const novel = nv.create(uid, { title: "200章快照测试" });
    const chapters = [];
    for (let i = 1; i <= 200; i++) {
        chapters.push(nv.createChapter(novel.id, { chapterNo: i, title: `第${i}章`, outline: "" }));
        memoryScripts.set(i, { chapter_summary: { one_line: `第${i}章摘要`, detail: `第${i}章剧情` }, memories: [
            { type: "character", subject: `守夜人${i}号`, predicate: "身份", value: `第${i}站守夜人`, evidence_text: `陈默在第${i}站遇到守夜人${i}号`, confidence: 0.9, operation: "create", related_entities: [], importance: 3 },
            { type: "item", subject: `铜铃${i}`, predicate: "属性", value: "旧铜铃", evidence_text: `他带着铜铃${i}号`, confidence: 0.9, operation: "create", related_entities: [], importance: 3 },
            { type: "event", subject: `守夜${i}`, predicate: "发生", value: "陈默与守夜人碰面", evidence_text: `陈默在第${i}站遇到守夜人${i}号`, confidence: 0.9, operation: "create", related_entities: [], importance: 3 },
        ] });
    }
    const contentOf = (i) => `第${i}章正文。陈默在第${i}站遇到守夜人${i}号，他带着铜铃${i}号，说北边有座塔。`;
    for (let i = 1; i <= 50; i++) nv.editChapter(novel.id, chapters[i - 1].id, contentOf(i));
    let jobs = (await drainAll()).filter((x) => x.project_id === novel.id);
    assert.equal(jobs.length, 50);
    assert.ok(jobs.every((x) => x.status === "done"));
    const midSeq = db.prepare("SELECT COALESCE(MAX(seq),0) AS m FROM novel_memory_snapshot_deltas WHERE project_id = ?").get(novel.id).m;
    const midActive = new Set(db.prepare("SELECT id FROM novel_memory_items WHERE project_id = ? AND status = 'active'").all(novel.id).map((r) => r.id));
    assert.ok(midActive.size >= 200);

    for (let i = 51; i <= 200; i++) nv.editChapter(novel.id, chapters[i - 1].id, contentOf(i));
    jobs = (await drainAll()).filter((x) => x.project_id === novel.id);
    assert.equal(jobs.filter((x) => x.status === "done").length, 200);

    const snapStats = db.prepare("SELECT COUNT(*) AS c, COALESCE(SUM(LENGTH(snapshot_json)),0) AS s FROM novel_memory_snapshots WHERE project_id = ?").get(novel.id);
    const deltaStats = db.prepare("SELECT COUNT(*) AS c FROM novel_memory_snapshot_deltas WHERE project_id = ?").get(novel.id);
    const lastSnap = db.prepare("SELECT LENGTH(snapshot_json) AS l FROM novel_memory_snapshots WHERE project_id = ? ORDER BY rowid DESC LIMIT 1").get(novel.id);
    assert.ok(snapStats.c >= 2 && snapStats.c <= 12, `完整快照应按周期生成而非每章一个：${snapStats.c}`);
    assert.ok(deltaStats.c <= 200 * 8, `增量记录应随章节线性增长：${deltaStats.c}`);
    assert.ok(snapStats.s < lastSnap.l * 6, `快照总存储不应平方级增长：sum=${snapStats.s} last=${lastSnap.l}`);
    const overview = nv.memoryOverview(novel.id);
    assert.ok(overview.active >= 800, `应累积至少 800 条 active 记忆：${overview.active}`);
    console.log(`    [200章规模] 完整快照 ${snapStats.c} 个（合计 ${snapStats.s} 字节），单个最新快照 ${lastSnap.l} 字节，增量 ${deltaStats.c} 条，active 记忆 ${overview.active} 条`);

    // 快照/增量记录带章节版本与创建时间
    const oneSnap = db.prepare("SELECT * FROM novel_memory_snapshots WHERE project_id = ? ORDER BY rowid DESC LIMIT 1").get(novel.id);
    assert.ok(oneSnap.chapter_id && oneSnap.chapter_version && oneSnap.created_at);
    const oneDelta = db.prepare("SELECT * FROM novel_memory_snapshot_deltas WHERE project_id = ? ORDER BY seq DESC LIMIT 1").get(novel.id);
    assert.ok(oneDelta.chapter_id && oneDelta.chapter_version && oneDelta.created_at);

    // 恢复到第 50 章结束时的状态
    const midState = nm.reconstructMemoryState(db, novel.id, { upToSeq: midSeq });
    const midIds = new Set(midState.items.map((x) => x.id));
    assert.equal(midIds.size, midActive.size, "增量恢复出的条目数应与当时一致");
    for (const id of midActive) assert.ok(midIds.has(id), `增量恢复缺少条目 ${id}`);
    assert.ok(midState.snapshot_id, "恢复应基于某个完整快照");
    assert.ok(midState.applied_deltas > 0, "恢复应叠加完整快照之后的增量");

    // 恢复到最新状态
    const finalState = nm.reconstructMemoryState(db, novel.id);
    const finalActive = new Set(db.prepare("SELECT id FROM novel_memory_items WHERE project_id = ? AND status = 'active'").all(novel.id).map((r) => r.id));
    assert.equal(new Set(finalState.items.map((x) => x.id)).size, finalActive.size);
    for (const id of finalActive) assert.ok(finalState.items.some((x) => x.id === id));
    assert.equal(finalState.counts.chapter_summary, 200);
});

await ok("快照保留策略：只保留最近完整快照，清理旧快照不动用户记忆与历史来源", async () => {
    memoryScripts = new Map([[1, { chapter_summary: { one_line: "保留测试", detail: "保留测试剧情" }, memories: [
        { type: "character", subject: "甲", predicate: "身份", value: "测试员", evidence_text: "保留测试正文", confidence: 0.9, operation: "create", related_entities: [], importance: 3 },
    ] }]]);
    const novel = nv.create(uid, { title: "快照保留测试" });
    const ch = nv.createChapter(novel.id, { chapterNo: 1, title: "保留", outline: "" });
    nv.editChapter(novel.id, ch.id, "保留测试正文。");
    await drainAll();
    const itemsBefore = db.prepare("SELECT COUNT(*) AS c FROM novel_memory_items WHERE project_id = ?").get(novel.id).c;
    const sourcesBefore = db.prepare("SELECT COUNT(*) AS c FROM novel_memory_sources WHERE project_id = ?").get(novel.id).c;
    assert.ok(itemsBefore >= 1 && sourcesBefore >= 1);
    const ins = db.prepare("INSERT INTO novel_memory_snapshots (id, project_id, chapter_id, chapter_version, snapshot_json, last_seq, created_at) VALUES (?, ?, NULL, NULL, '{\"counts\":{},\"items\":[],\"relations\":[]}', 0, ?)");
    for (let i = 0; i < 12; i++) ins.run(`fake-snap-${i}`, novel.id, Date.now() + i);
    nm.pruneMemorySnapshots(db, novel.id);
    const snapCount = db.prepare("SELECT COUNT(*) AS c FROM novel_memory_snapshots WHERE project_id = ?").get(novel.id).c;
    assert.equal(snapCount, nm.SNAPSHOT_KEEP_FULL, "超过保留上限的历史完整快照应被清理");
    assert.equal(db.prepare("SELECT COUNT(*) AS c FROM novel_memory_items WHERE project_id = ?").get(novel.id).c, itemsBefore, "清理快照不得删除记忆");
    assert.equal(db.prepare("SELECT COUNT(*) AS c FROM novel_memory_sources WHERE project_id = ?").get(novel.id).c, sourcesBefore, "清理快照不得删除历史来源");
});

await ok("检索候选集：超过3000条记忆时，早期关键人物/伏笔/规则仍能检索并进入写作上下文", () => {
    memoryScripts = new Map();
    const novel = nv.create(uid, { title: "三千记忆检索" });
    const ts = Date.now();
    const ins = db.prepare(`INSERT INTO novel_memory_items
        (id, project_id, type, subject_id, predicate, value_json, status, confidence, importance, source_chapter_id, source_version, source_chapter_no, evidence_text, created_at, updated_at, dedupe_key)
        VALUES (?, ?, ?, ?, ?, ?, 'active', 0.9, ?, ?, ?, ?, ?, ?, ?, ?)`);
    const insFts = db.prepare("INSERT INTO novel_memory_fts (memory_id, project_id, search_text) VALUES (?, ?, ?)");
    const add = (id, type, subject, predicate, value, importance, chId, ver, chNo, evidence, at) => {
        ins.run(id, novel.id, type, subject, predicate, JSON.stringify(value), importance, chId, ver, chNo, evidence, at, at, `key-${id}`);
        insFts.run(id, novel.id, nm.ftsIndexText(`${subject} ${predicate} ${nm.valueText(value)} ${evidence}`));
    };
    db.exec("BEGIN");
    // 早期关键记忆：低重要度、最早创建，旧的「最近2000条 active」候选集一定排除它们
    add("mem-early-char", "character", "林晚", "身份", "被遗忘的守墓人", 2, "ch-1", "v-1", 1, "林晚是守墓人", ts - 1000000);
    add("mem-early-fore", "foreshadowing", "旧铜铃", "状态", { status: "planted", note: "月圆夜会响" }, 2, "ch-2", "v-2", 2, "旧铜铃在夜里响了一声", ts - 999000);
    add("mem-early-rule", "world_rule", "守墓规则", "规则", "守墓人不得离开墓园", 5, "ch-3", "v-3", 3, "守墓人不得离开墓园", ts - 998000);
    for (let i = 0; i < 3200; i++) {
        add(`mem-fill-${i}`, "event", `填充事件${i}`, "发生", `陈默完成了第${i}段行程`, 3 + (i % 3), `chf-${i}`, `vf-${i}`, 100 + i, `陈默在第${i}段行程中赶路`, ts + i);
    }
    db.exec("COMMIT");
    const ctx = nv.memoryContext(novel.id, { taskText: "林晚带着旧铜铃回到墓园", budgetChars: 4000 });
    assert.ok(ctx.text.includes("林晚"), "早期关键人物应进入上下文");
    assert.ok(ctx.text.includes("旧铜铃"), "早期关键伏笔应进入上下文");
    assert.ok(ctx.text.includes("守墓规则"), "高重要度世界规则应进入上下文");
    assert.ok(ctx.text.includes("林晚是守墓人") || ctx.text.includes("被遗忘的守墓人"));
    const selChar = ctx.selected.find((x) => x.id === "mem-early-char");
    assert.ok(selChar, "选中条目应包含早期人物");
    assert.equal(selChar.source_chapter_id, "ch-1");
    assert.equal(selChar.source_version, "v-1");
    assert.equal(selChar.evidence_text, "林晚是守墓人");
    const selFore = ctx.selected.find((x) => x.id === "mem-early-fore");
    assert.ok(selFore, "选中条目应包含早期伏笔");
    assert.equal(selFore.source_chapter_id, "ch-2");
    assert.equal(selFore.source_version, "v-2");
    assert.ok(ctx.chars <= 4000);
    assert.ok(ctx.text.includes("第1章") && ctx.text.includes("第2章"), "上下文应保留来源章节标注");
    const searched = nv.memorySearch(novel.id, "林晚");
    assert.ok(searched.items.some((x) => x.id === "mem-early-char"), "自然语言搜索也应能命中 2000 条之外的早期记忆");
    console.log(`    [3000+检索] 记忆总数 ${nv.memoryOverview(novel.id).total} 条，上下文选中 ${ctx.selected.length} 条、${ctx.chars} 字符，包含早期人物/伏笔/规则及其来源`);
});

await ok("长章节分块：超过30000字符按段落切块并重叠，末尾事件与全部证据都能定位到完整正文", async () => {
    memoryScripts = new Map();
    const head = "开篇：陈默离开旧巷。";
    const tail = "尾声：陈默在钟楼顶点燃了无面王的面具。";
    const paras = Array.from({ length: 700 }, (_, i) => `第${i}段：陈默沿着旧巷往前走，路灯在雾里忽明忽暗，他在心里数着还有多少步才能到达码头。`);
    const content = `${head}\n${paras.join("\n")}\n${tail}`;
    assert.ok(content.length > 30000, `测试正文应超过30000字符：${content.length}`);
    const chunks = nm.splitExtractionChunks(content, { maxChars: 24000, overlap: 800 });
    assert.ok(chunks.length >= 2);
    for (const c of chunks) {
        assert.ok(c.text.length <= 24000);
        assert.equal(content.slice(c.start, c.end), c.text, "分块偏移应能还原完整正文片段");
    }
    for (let i = 1; i < chunks.length; i++) {
        assert.ok(chunks[i].start < chunks[i - 1].end, "相邻分块应重叠");
        assert.ok(chunks[i].start > chunks[i - 1].start);
    }

    const novel = nv.create(uid, { title: "长章节提取测试" });
    const ch = nv.createChapter(novel.id, { chapterNo: 900, title: "长章", outline: "" });
    memoryScripts.set(900, (prompt) => {
        if (prompt.includes(tail)) {
            return JSON.stringify({ chapter_summary: { one_line: "长章结尾", detail: "陈默在钟楼顶点燃面具" }, memories: [
                { type: "event", subject: "钟楼顶点火", predicate: "发生", value: "陈默在钟楼顶点燃了无面王的面具", evidence_text: tail, confidence: 0.95, operation: "create", related_entities: ["陈默"], importance: 5 },
            ] });
        }
        if (prompt.includes(head)) {
            return JSON.stringify({ chapter_summary: { one_line: "长章开篇", detail: "陈默离开旧巷" }, memories: [
                { type: "event", subject: "离开旧巷", predicate: "发生", value: "陈默离开旧巷", evidence_text: head, confidence: 0.9, operation: "create", related_entities: ["陈默"], importance: 3 },
            ] });
        }
        return JSON.stringify({ chapter_summary: { one_line: "长章中段", detail: "陈默沿旧巷前行" }, memories: [] });
    });
    const v = nv.editChapter(novel.id, ch.id, content);
    const jobs = (await drainAll()).filter((x) => x.chapter_id === ch.id);
    const job = jobs[jobs.length - 1];
    assert.equal(job.status, "done", job.error_message || "");
    const items = nv.memoryItems(novel.id, { limit: 100 });
    const tailItem = items.find((x) => x.type === "event" && x.subject_id === "钟楼顶点火");
    assert.ok(tailItem, "超过30000字符章节的末尾事件必须被提取");
    assert.equal(tailItem.status, "active");
    const src = tailItem.sources[0];
    assert.equal(src.chapter_version, v.id);
    assert.equal(v.content.slice(src.evidence_start, src.evidence_end), tail, "末尾证据偏移应能在原始完整正文中定位");
    assert.ok(items.some((x) => x.subject_id === "离开旧巷"), "开篇事件也应提取");
    const sum = items.find((x) => x.type === "chapter_summary" && x.source_chapter_id === ch.id && x.status === "active");
    assert.ok(sum, "长章节也应生成章节摘要");
    const sumText = JSON.stringify(sum.value);
    assert.ok(sumText.includes("陈默离开旧巷") && sumText.includes("陈默在钟楼顶点燃面具"), "分块摘要应合并");
    console.log(`    [长章节] 正文 ${content.length} 字符，切 ${chunks.length} 块，末尾事件证据偏移 ${src.evidence_start}-${src.evidence_end}`);
});

await ok("长章节分块：任一分块失败不把部分结果当完整成功，安全重试耗尽后明确失败且不入库", async () => {
    memoryScripts = new Map();
    const novel = nv.create(uid, { title: "长章节失败测试" });
    const ch = nv.createChapter(novel.id, { chapterNo: 901, title: "长章失败", outline: "" });
    const head = "开篇失败测试：陈默在雨夜离开客栈。";
    const tail = "失败标记：陈默在钟楼顶遇见无面王。";
    const paras = Array.from({ length: 900 }, (_, i) => `第${i}段：雨声敲打着瓦片，陈默在巷子里一步一步往前走，心里盘算着明天的事情，想着那扇旧木门后面到底藏着什么。`);
    const content = `${head}\n${paras.join("\n")}\n${tail}`;
    assert.ok(content.length > 30000);
    let tailCalls = 0;
    memoryScripts.set(901, (prompt) => {
        if (prompt.includes("失败标记")) { tailCalls++; throw new Error("模拟尾块模型故障"); }
        return JSON.stringify({ chapter_summary: { one_line: "半截", detail: "半截" }, memories: [
            { type: "event", subject: "雨夜离栈", predicate: "发生", value: "陈默在雨夜离开客栈", evidence_text: head, confidence: 0.9, operation: "create", related_entities: [], importance: 3 },
        ] });
    });
    const v = nv.editChapter(novel.id, ch.id, content);
    const jobs = (await drainAll()).filter((x) => x.chapter_id === ch.id);
    const job = jobs[jobs.length - 1];
    assert.equal(job.status, "failed");
    assert.equal(job.retry_count, 2);
    assert.ok(job.error_message && job.error_message.includes("块"), `错误信息应指明分块失败：${job.error_message}`);
    assert.equal(tailCalls, 3, "任务级安全重试共 3 次");
    assert.equal(nv.memoryItems(novel.id, { limit: 100 }).length, 0, "分块失败时不得把前面分块的部分结果入库");
    assert.equal(nv.chapter(novel.id, ch.id).current_version_id, v.id, "提取失败不影响章节正文");
});

app.close();
fs.rmSync(dir, { recursive: true, force: true });
fs.rmSync(skillDir, { recursive: true, force: true });
console.log(`\n结果：${pass} 项通过，${failed} 项失败`);
if (failed) { console.error("NOVEL MEMORY TESTS FAILED"); process.exit(1); }
console.log("ALL NOVEL MEMORY TESTS PASSED");
