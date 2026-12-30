/**
 * Literary Engine 接入层（Fairy / MyClaw 小说工作室）。
 * 规则包在 backend/literary-engine/，由 novel-workshop 唯一权威源导出同步，
 * 运行时只读本地包。首次加载先做完整性校验（逐文件 SHA-256、manifest、
 * 版本、package hash），失败 fail-closed：小说请求拒绝执行并明确报告，
 * 普通聊天不经此层、不受影响。校验成功后缓存；规则包更新后调用
 * resetLiteraryEngine() 重新校验。
 * 所有小说 AI 入口经 wrapNovelAi 统一组装；每次请求留结构化记录
 * （不含正文与密钥），可追踪实际加载的规则。
 */
import { readFileSync, existsSync, statSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { randomUUID } from "node:crypto";
import { loadEngine, compilePrompt, sha256 } from "./literary-engine/compiler/prompt-compiler.mjs";
import { checkText } from "./literary-engine/compiler/quality-check.mjs";

const PACKAGE_DIR = join(dirname(fileURLToPath(import.meta.url)), "literary-engine");
let cached = null; // { engine, manifest, fingerprint }
// 缓存失效：每次小说请求比对清单指纹 + 全部受管理规则文件的 mtime/size（只 stat 不读内容，
// 正常命中不重解析规则）；任一变化即自动全量 SHA-256 重校验，不依赖手动 reset。
// 同步期间文件先替换、manifest 最后落盘，中间状态校验必然失败 -> 短暂 fail-closed，
// manifest 落盘后下一次请求自动恢复，绝不加载半更新状态或回退旧缓存。
const requestRecords = []; // 最近 100 条结构化记录（内存环形缓冲）

export function verifyLocalPackage(dir = PACKAGE_DIR) {
    const manifestPath = join(dir, "package-manifest.json");
    if (!existsSync(manifestPath)) return { ok: false, problems: ["规则包清单 package-manifest.json 缺失"] };
    let manifest;
    try { manifest = JSON.parse(readFileSync(manifestPath, "utf8")); }
    catch { return { ok: false, problems: ["规则包清单不是合法 JSON"] }; }
    const problems = [];
    const files = manifest.files || {};
    if (!Object.keys(files).length) problems.push("规则包清单 files 为空");
    for (const [rel, hash] of Object.entries(files)) {
        const p = join(dir, rel);
        if (!existsSync(p)) problems.push(`缺失 ${rel}`);
        else if (sha256(readFileSync(p, "utf8")) !== hash) problems.push(`哈希不匹配 ${rel}`);
    }
    const recomputed = sha256(Object.keys(files).sort().map((k) => `${k}:${files[k]}`).join("\n"));
    if (recomputed !== manifest.package_hash) problems.push("package hash 不匹配");
    try {
        const engineJson = JSON.parse(readFileSync(join(dir, "engine.json"), "utf8"));
        if (engineJson.version !== manifest.version) problems.push(`版本不匹配：engine.json v${engineJson.version}，清单 v${manifest.version}`);
        if (engineJson.name !== manifest.name) problems.push("规则包名称不匹配");
    } catch { problems.push("engine.json 缺失或不合法"); }
    return { ok: !problems.length, version: manifest.version, package_hash: manifest.package_hash, source: manifest.source, problems };
}

function packageFingerprint(dir = PACKAGE_DIR) {
    const p = join(dir, "package-manifest.json");
    if (!existsSync(p)) return "missing";
    const raw = readFileSync(p, "utf8");
    let files = [];
    try { files = Object.keys(JSON.parse(raw).files || {}).sort(); } catch { return `bad-manifest:${sha256(raw)}`; }
    const parts = [`manifest:${statSync(p).mtimeMs}:${sha256(raw)}`];
    for (const rel of files) {
        const fp = join(dir, rel);
        if (!existsSync(fp)) parts.push(`${rel}:missing`);
        else { const st = statSync(fp); parts.push(`${rel}:${st.mtimeMs}:${st.size}`); }
    }
    return sha256(parts.join("\n"));
}

export function getLiteraryEngine(dir = PACKAGE_DIR) {
    const fingerprint = packageFingerprint(dir);
    if (cached && cached.dir === dir && cached.fingerprint === fingerprint) return cached.engine;
    const verify = verifyLocalPackage(dir);
    if (!verify.ok) {
        cached = null; // 更新失败/损坏：不保留旧缓存，避免不确定规则状态
        throw Object.assign(
            new Error(`Literary Engine 规则包损坏，小说功能已停止（fail-closed）：${verify.problems.join("；")}。请运行 npm run literary:sync 重新同步。`),
            { status: 503, code: "literary_engine_corrupt", problems: verify.problems });
    }
    const engine = loadEngine(dir);
    cached = { engine, manifest: verify, fingerprint, dir };
    return engine;
}

/** 规则包更新后调用：清缓存，下次小说请求重新校验。 */
export function resetLiteraryEngine() { cached = null; }

export function literaryStatus() {
    const engine = getLiteraryEngine();
    return { version: engine.version, hash: engine.hash, tasks: Object.keys(engine.manifest.tasks), package: cached.manifest };
}

export function literaryRequestRecords() { return [...requestRecords]; }

/**
 * 按小说项目选 profile：项目显式配置 literary_profile 优先（须是引擎已有 profile）；
 * 《忘川》项目使用 wangchuan；其他小说默认 default。wangchuan 不是全局默认值。
 */
export function resolveNovelProfile(novel, engine = getLiteraryEngine()) {
    const configured = String(novel?.literary_profile || "").trim();
    if (configured && engine.modules[`profile-${configured}`]) return configured;
    if (String(novel?.title || "").trim() === "忘川") return "wangchuan";
    return "default";
}

/**
 * 包装小说 AI runner：按任务+项目 profile 编译规则后调用原通道
 * （API 与宿主注入的 ACP 收到同样的已组装 system/prompt，同一选择逻辑）。
 * opts: { system, prompt, maxChars, signal, model, task, novelId, profile,
 *         projectRules, outputConstraint }
 * resolveProfile(novelId) 由 novel.mjs 注入，按当前小说项目解析。
 */
export function wrapNovelAi(rawAi, { log = () => {}, channel = null, resolveProfile = null } = {}) {
    const wrapped = async (opts = {}) => {
        const engine = getLiteraryEngine(); // 校验失败在此 fail-closed，请求不发出
        const { system: baseSystem = "", prompt = "", task = "general-novel", novelId = null,
            profile = null, projectRules = "", outputConstraint = "", model = null, ...rest } = opts;
        const chosenProfile = profile || (resolveProfile && novelId ? resolveProfile(novelId) : "default");
        const { system, user, meta } = compilePrompt(engine, {
            task, baseSystem, projectRules, profile: chosenProfile,
            instruction: prompt, outputConstraint, model, channel: channel || (opts.channel ?? null),
        });
        const record = {
            request_id: randomUUID(),
            novel_id: novelId,
            task: meta.task,
            profile: chosenProfile,
            engine_version: meta.engine_version,
            package_hash: cached.manifest.package_hash,
            modules: meta.modules,
            model: model || null,
            channel: meta.channel,
            rules_injected: true,
            quality: null,
            success: false,
            at: new Date().toISOString(),
        };
        try {
            const out = await rawAi({ ...rest, system, prompt: user, model });
            const quality = checkText(typeof out === "string" ? out : "", { task });
            record.quality = { status: quality.status, issues: quality.issues.map((i) => i.kind) };
            record.success = true;
            wrapped.lastMeta = { ...meta, quality: { status: quality.status, issues: quality.issues }, request_id: record.request_id };
            return out;
        } finally {
            requestRecords.push(record);
            if (requestRecords.length > 100) requestRecords.shift();
            log(`[literary] ${JSON.stringify(record)}`);
        }
    };
    wrapped.lastMeta = null;
    return wrapped;
}
