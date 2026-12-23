/**
 * 长篇小说记忆系统 —— 真实模型调用集成验证。
 *
 * 用法：node backend/test-novel-memory-live.mjs
 * 行为：
 * - 不修改真实 myclaw.db：用 VACUUM INTO 复制一份到临时目录，沿用副本里的模型配置；
 * - 配了 OpenAI 兼容通道时真实调用模型做章节记忆提取，并验证证据校验、入库与检索；
 * - 没配通道/不可用时输出 SKIP，不影响 Mock 自动化测试。
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { DatabaseSync } from "node:sqlite";

const LIVE_DB = process.env.MYCLAW_LIVE_DB || "D:/Fairy/storage/myclaw.db";
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "myclaw-memory-live-"));
const skillDir = fs.mkdtempSync(path.join(os.tmpdir(), "myclaw-live-skills-"));
process.env.MYCLAW_NOVEL_SKILLS_HOME = path.join(skillDir, ".myclaw", "novel-skills");

function skip(reason) {
    console.log(`SKIP: ${reason}`);
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ }
    try { fs.rmSync(skillDir, { recursive: true, force: true }); } catch { /* ignore */ }
    process.exit(0);
}

if (!fs.existsSync(LIVE_DB)) skip(`未找到本机配置库 ${LIVE_DB}`);
const copyPath = path.join(dir, "live-copy.db");
try {
    const src = new DatabaseSync(LIVE_DB);
    src.exec(`VACUUM INTO '${copyPath.replace(/'/g, "''")}'`);
    src.close();
} catch (e) {
    skip(`无法复制本机配置库：${e.message}`);
}

const { createMyClaw } = await import("./index.mjs");
const nm = await import("./novel-memory.mjs");
let app;
try {
    app = createMyClaw({ dbPath: copyPath, sharedToken: "live-test", log: () => {}, memoryAutoRun: false });
} catch (e) {
    skip(`初始化失败：${e.message}`);
}
let rt = app.brain.runtimeForTurn();
let model = rt.model || "(默认模型)";
let via = "myclaw API 通道";
let lastRaw = "";
// 本机只配了 CLI 通道时，允许用环境变量临时指定 OpenAI 兼容通道做真实调用验证（不写入库）
if (rt.kind !== "api") {
    const baseUrl = process.env.MYCLAW_LIVE_BASE_URL || "";
    const apiKey = process.env.MYCLAW_LIVE_API_KEY || "";
    if (baseUrl && apiKey) {
        model = process.env.MYCLAW_LIVE_MODEL || "MiniMax-M2.7";
        via = "env OpenAI 兼容通道";
        const { runApiChat } = await import("./brain.mjs");
        const liveAi = async ({ system, prompt, maxChars = 8000, signal }) => {
            let text = "";
            const out = await runApiChat({
                baseUrl, apiKey, model,
                messages: [{ role: "system", content: system || "你是小说创作助手，输出中文。" }, { role: "user", content: prompt }],
                signal: signal || AbortSignal.timeout(240000),
                onDelta: (t) => { text += t; },
                onThought: () => {},
            });
            const final = String(out?.text || text || "").trim();
            lastRaw = final;
            if (!final) throw new Error("AI 没有返回内容");
            return final.slice(0, maxChars);
        };
        app.close();
        app = createMyClaw({ dbPath: copyPath, sharedToken: "live-test", log: () => {}, memoryAutoRun: false, novelAi: liveAi });
        rt = { kind: "api", model, provider: { name: "env-override", baseUrl } };
    } else {
        // 最后退路：用本机已登录的 opencode CLI 做一次性真实模型调用（只注入测试脚本，不进生产链路）
        const exeCandidates = [
            process.env.MYCLAW_LIVE_OPENCODE_BIN,
            "E:/node/node_global/node_modules/@opencode/cli/bin/opencode.exe",
        ].filter(Boolean);
        const bin = exeCandidates.find((p) => fs.existsSync(p)) || "opencode.exe";
        const probe = spawnSync(bin, ["--version"], { encoding: "utf8", timeout: 15000 });
        if (probe.status !== 0) skip(`当前未配置 OpenAI 兼容通道（${rt.kind}），也没有可用的 opencode CLI`);
        model = process.env.MYCLAW_LIVE_MODEL || "opencode/deepseek-v4.1-flash-free";
        via = "opencode CLI 一次性调用（测试脚本注入）";
        const liveAi = async ({ prompt }) => {
            const r = spawnSync(bin, ["run", "-m", model, prompt], {
                encoding: "utf8", timeout: 240000, maxBuffer: 16 * 1024 * 1024,
            });
            const out = String(r.stdout || "").trim();
            lastRaw = out;
            if (r.status !== 0 || !out) throw new Error(`真实模型调用失败（exit=${r.status}）: ${(r.stderr || "").slice(0, 200)}`);
            return out.slice(-20000);
        };
        app.close();
        app = createMyClaw({ dbPath: copyPath, sharedToken: "live-test", log: () => {}, memoryAutoRun: false, novelAi: liveAi });
        rt = { kind: "cli-test", model, provider: { name: "opencode-cli" } };
    }
}

const nv = app.novel;
const uid = "owner";
console.log(`真实模型集成验证：model=${model}（${via}）`);

const novel = nv.create(uid, { title: "记忆系统实机验证", genre: "奇幻", summary: "验证真实模型提取与检索" });
nv.saveCharacter(novel.id, { name: "陈默", role: "protagonist", profile: { 身份: "普通社畜" } });
nv.saveCharacter(novel.id, { name: "老瞎子", role: "supporting", profile: { 身份: "锁匠" } });
const ch = nv.createChapter(novel.id, { chapterNo: 1, title: "青铜钥匙", outline: "陈默在地铁口捡到青铜钥匙，老瞎子警告他月圆之夜不能打开地下室的门" });
const content = "第1章正文。傍晚，陈默在地铁口捡到一把冰凉的青铜钥匙。锁匠老瞎子盯着钥匙看了很久，压低声音说：月圆之夜，千万别打开地下室的门。陈默把钥匙攥进兜里，左腕的旧疤忽然一阵发烫。";
const v = nv.editChapter(novel.id, ch.id, content);

const started = Date.now();
await nv.drainMemoryJobs();
const elapsed = ((Date.now() - started) / 1000).toFixed(1);
const job = nv.memoryJobs(novel.id, { chapterId: ch.id })[0];
if (!job || job.status !== "done") {
    console.error(`FAIL: 真实模型记忆提取未成功：${job?.status} / ${job?.error_message || "未知错误"} (${elapsed}s)`);
    console.error("RAW_OUTPUT_HEAD:", lastRaw.slice(0, 1500));
    console.error("RAW_OUTPUT_TAIL:", lastRaw.slice(-800));
    app.close();
    process.exit(1);
}

const overview = nv.memoryOverview(novel.id);
const items = nv.memoryItems(novel.id, { limit: 200 });
assert.ok(overview.total >= 1, "真实模型应至少提取出章节摘要或记忆");
assert.ok(nv.chapter(novel.id, ch.id).current_version_id === v.id, "正文版本保持不变");
let exactEvidence = 0, missingEvidence = 0;
for (const it of items) {
    if (it.type === "chapter_summary") continue;
    if (it.evidence_text && content.includes(it.evidence_text)) exactEvidence++;
    else if (it.status === "uncertain") missingEvidence++;
    else if (it.sources.length >= 1 && it.sources[0].evidence_start != null) {
        const s = it.sources[0];
        assert.ok(v.content.slice(s.evidence_start, s.evidence_end) === s.evidence_text, "证据偏移必须能切出原文");
        exactEvidence++;
    } else if (it.evidence_text) {
        missingEvidence++;
    }
}
// 没有原文证据的条目必须标 uncertain 且不自动成为正式事实
for (const it of items) {
    if (it.type === "chapter_summary") continue;
    const src = it.sources[0];
    const found = it.evidence_text && content.includes(it.evidence_text);
    if (!found && it.status === "active") {
        // 可能证据做了空白归一化，退一步检查来源偏移
        const okRange = src && src.evidence_start != null && v.content.slice(src.evidence_start, src.evidence_end) === src.evidence_text;
        assert.ok(okRange, `没有原文证据的记忆不能作为正式事实：${it.subject_id}·${it.predicate}`);
    }
}

const ctx = nv.memoryContext(novel.id, { chapterId: ch.id, taskText: "陈默 青铜钥匙 老瞎子 地下室 月圆之夜", budgetChars: 2000 });
assert.ok(ctx.chars > 0 && ctx.chars <= 2000, "检索上下文应生成且受预算限制");
const obj = { job: job.status, elapsed_s: Number(elapsed), overview: { total: overview.total, active: overview.active, characters: overview.characters, events: overview.events, world_rules: overview.world_rules, pending_proposals: overview.pending_proposals }, exact_evidence: exactEvidence, uncertain_missing_evidence: missingEvidence, context_chars: ctx.chars, sample: items.slice(0, 5).map((x) => ({ type: x.type, subject: x.subject_id, predicate: x.predicate, status: x.status, value: nm.valueText(x.value).slice(0, 60) })) };
console.log(JSON.stringify(obj, null, 2));
console.log("LIVE NOVEL MEMORY TEST PASSED");

app.close();
try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ }
try { fs.rmSync(skillDir, { recursive: true, force: true }); } catch { /* ignore */ }
