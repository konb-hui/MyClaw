/**
 * Literary Engine 接入层（Fairy / MyClaw 小说工作室）。
 * 规则包在 backend/literary-engine/，由 novel-workshop 唯一权威源导出同步，
 * 运行时只读本地包，不依赖 novel-workshop 所在电脑或网络。
 * 所有小说 AI 入口经 wrapNovelAi 统一组装后才发请求；普通聊天不经此层。
 */
import { readFileSync, existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { loadEngine, compilePrompt, sha256 } from "./literary-engine/compiler/prompt-compiler.mjs";
import { checkText } from "./literary-engine/compiler/quality-check.mjs";

const PACKAGE_DIR = join(dirname(fileURLToPath(import.meta.url)), "literary-engine");
let cached = null;

export function getLiteraryEngine() {
    if (!cached) cached = loadEngine(PACKAGE_DIR); // 缺失时抛错明确提示，不静默降级
    return cached;
}

/** 本地规则包自校验：逐文件哈希与 package-manifest.json 对照。 */
export function verifyLocalPackage() {
    const manifestPath = join(PACKAGE_DIR, "package-manifest.json");
    if (!existsSync(manifestPath)) return { ok: false, error: "规则包清单缺失，请运行 npm run literary:sync" };
    const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
    const problems = [];
    for (const [rel, hash] of Object.entries(manifest.files || {})) {
        const p = join(PACKAGE_DIR, rel);
        if (!existsSync(p)) problems.push(`缺失 ${rel}`);
        else if (sha256(readFileSync(p, "utf8")) !== hash) problems.push(`被改动 ${rel}`);
    }
    return { ok: !problems.length, version: manifest.version, package_hash: manifest.package_hash, source: manifest.source, problems };
}

export function literaryStatus() {
    const engine = getLiteraryEngine();
    const verify = verifyLocalPackage();
    return { version: engine.version, hash: engine.hash, tasks: Object.keys(engine.manifest.tasks), package: verify };
}

/**
 * 包装小说 AI runner：按任务编译规则后调用原通道（API 或宿主注入的 ACP 实现，
 * 两者收到同样的已组装 system/prompt）。保持原签名兼容：
 * ai({ system, prompt, maxChars, signal, model, task, profile, projectRules, outputConstraint })
 * 生成后做机检初筛并记录 meta（不含正文）；检查只报告，不改输出、不自动重写。
 */
export function wrapNovelAi(rawAi, { log = () => {}, channel = null } = {}) {
    const engine = getLiteraryEngine();
    const wrapped = async (opts = {}) => {
        const { system: baseSystem = "", prompt = "", task = "general-novel", profile = null,
            projectRules = "", outputConstraint = "", model = null, ...rest } = opts;
        const { system, user, meta } = compilePrompt(engine, {
            task, baseSystem, projectRules, profile,
            instruction: prompt, outputConstraint, model, channel: channel || (opts.channel ?? null),
        });
        const out = await rawAi({ ...rest, system, prompt: user, model });
        const quality = checkText(typeof out === "string" ? out : "", { task });
        wrapped.lastMeta = { ...meta, quality: { status: quality.status, issues: quality.issues } };
        log(`[literary] v${meta.engine_version} task=${meta.task} modules=${meta.modules.join(",")} quality=${quality.status}`);
        return out;
    };
    wrapped.lastMeta = null;
    wrapped.engine = engine;
    return wrapped;
}
