/**
 * Literary Engine Prompt Compiler（无依赖，Node >= 18）。
 * 唯一规则源在 novel-workshop/literary-engine；MyClaw 使用导出的本地规则包，
 * 两边共用同一份 compiler 代码（随规则包一起导出），保证组装逻辑一致。
 *
 * 分层：基础系统规则 → Engine 核心规则（按任务选模块）→ 项目规则 →
 *       任务配置/输出约束（system）；当前任务上下文与用户指令（user）。
 */
import { readFileSync, existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";

export const sha256 = (s) => createHash("sha256").update(s).digest("hex");

/** 加载规则包目录（源目录或导出包目录均可）。缺失时抛错，绝不静默降级。 */
export function loadEngine(dir) {
  const root = dir || join(dirname(fileURLToPath(import.meta.url)), "..");
  const manifestPath = join(root, "engine.json");
  if (!existsSync(manifestPath)) {
    throw Object.assign(new Error(`Literary Engine 规则包缺失：找不到 ${manifestPath}，请先同步规则包`), { code: "literary_engine_missing" });
  }
  const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
  const modules = {};
  for (const [id, m] of Object.entries(manifest.modules || {})) {
    const p = join(root, m.path);
    if (!existsSync(p)) throw Object.assign(new Error(`Literary Engine 模块缺失：${id} (${m.path})`), { code: "literary_engine_missing" });
    modules[id] = { ...m, content: readFileSync(p, "utf8").trim() };
  }
  for (const [taskId, t] of Object.entries(manifest.tasks || {})) {
    for (const id of t.modules || []) {
      if (!modules[id]) throw new Error(`任务 ${taskId} 引用了不存在的模块 ${id}`);
    }
  }
  const hash = sha256(JSON.stringify(manifest) + Object.keys(modules).sort().map((id) => modules[id].content).join("\n"));
  return { root, manifest, modules, version: manifest.version, hash };
}

/**
 * 组装一次小说 AI 请求。
 * @returns {{system:string,user:string,meta:object}} meta 供可观测性记录（不含正文）。
 */
export function compilePrompt(engine, {
  task = "general-novel",
  baseSystem = "",
  projectRules = "",
  profile = null,
  context = "",
  instruction = "",
  outputConstraint = "",
  model = null,
  channel = null,
} = {}) {
  const cfg = engine.manifest.tasks[task];
  if (!cfg) throw new Error(`未知 Literary Engine 任务类型：${task}（可选：${Object.keys(engine.manifest.tasks).join(", ")}）`);
  const moduleIds = [...cfg.modules];
  if (profile) {
    const pid = `profile-${profile}`;
    if (!engine.modules[pid]) throw new Error(`未知文风配置：${profile}`);
    if (!moduleIds.includes(pid)) moduleIds.push(pid);
  }
  const ruleBlocks = moduleIds.map((id) => `【Literary Engine · ${engine.modules[id].title}】\n${engine.modules[id].content}`);
  const system = [
    baseSystem.trim(),
    `【Literary Engine v${engine.version} · 任务：${cfg.label}】以下文学规则必须遵守；与项目已确认设定冲突时按「规则优先级」处理。`,
    ...ruleBlocks,
    projectRules.trim() ? `【项目规则（作者已确认设定与决定）】\n${projectRules.trim()}` : "",
    `【输出约束】${outputConstraint.trim() || cfg.output}`,
  ].filter(Boolean).join("\n\n");
  const user = [context.trim(), instruction.trim()].filter(Boolean).join("\n\n");
  return {
    system,
    user,
    meta: {
      engine: engine.manifest.name,
      engine_version: engine.version,
      engine_hash: engine.hash,
      task,
      task_label: cfg.label,
      kind: cfg.kind,
      modules: moduleIds,
      profile,
      model,
      channel,
      rules_loaded: true,
      system_chars: system.length,
      user_chars: user.length,
      structure: ["base-system", "engine-rules", projectRules.trim() ? "project-rules" : null, "output-constraint", "context+instruction"].filter(Boolean),
    },
  };
}
