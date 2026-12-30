# Literary Engine

一套文学规则、两套执行适配、统一质量标准。唯一权威源在本目录（novel-workshop）；MyClaw / Fairy 使用导出的本地规则包，运行时不依赖本仓库或网络。

## 结构

- `engine.json`：版本、模块注册表、任务配置（11+ 种任务各自的规则组合与输出约束）。
- `core/`：文风、人物认知与信息差、人物自主性、语体匹配、叙事节奏、规则优先级。
- `profiles/`：文风配置（default / wangchuan；项目红线仍由项目规则层注入，不在此复制设定全文）。
- `quality/`：质量检查清单、常识与逻辑专项审查流程。
- `schemas/`：engine 与导出包清单的结构规范。
- `compiler/prompt-compiler.mjs`：统一提示词组装（分层注入 + 可观测 meta），随规则包一起导出，两边共用同一代码。
- `compiler/quality-check.mjs`：生成后机检初筛（pass/warning/blocked，只报告不改正文）。
- `scripts/export-package.mjs` / `verify-package.mjs`：规则包导出与一致性校验。
- `tests/`：compiler、质量检查、导出/校验的自动化测试与跨模型测试样例。

## 规则如何进入真实模型请求

不能只在 README 写明、也不能只告诉 AI「请阅读某文件」。两个入口都必须在请求发出前由程序组装：

1. 基础系统规则；2. Engine 核心规则（按任务选模块）；3. 项目规则（已确认设定）；4. 任务输出约束 → system。
5. 当前任务上下文 + 用户指令 → user。

`compilePrompt(engine, { task, baseSystem, projectRules, profile, context, instruction, model, channel })` 返回 `{ system, user, meta }`；meta 记录引擎版本/哈希、任务、加载模块、模型与通道、结构摘要，不记录正文。

- Muse（本仓库）：模型调用不由项目代码控制，接入方式见 `CLAUDE-INTEGRATION.md`——每次写作前用 compiler 生成规则块并纳入当次任务指令，配合检查清单自检；不假装程序级注入。
- Fairy（MyClaw）：`backend/novel.mjs` 的所有小说 AI 入口经统一包装调用本地规则包的 compiler；普通聊天不加载。API 通道直接注入 system/user；ACP 通道若宿主注入 novelAi，同样收到已组装的 system/prompt。

## 同步 MyClaw 规则包

在 novel-workshop 修改规则后：

```bash
node literary-engine/scripts/export-package.mjs --target <MyClaw>/backend/literary-engine
node literary-engine/scripts/verify-package.mjs --package <MyClaw>/backend/literary-engine
```

或在 MyClaw 仓库执行 `npm run literary:sync`（需能访问 novel-workshop 检出，见 MyClaw README）。导出可重复执行；目标包被手工改动时拒绝覆盖（`--force` 才丢弃）；清单记录版本、源 commit、逐文件哈希与包哈希。改规则时同步递增 `engine.json` 的 version。

## 质量控制

提示词注入不保证模型遵守。生成后：机检初筛（quality-check）→ 审查任务（logic-review / commonsense-review / consistency-check）→ 作者逐项确认 → 才允许改正式正文。检查不擅自改正文、不默认自动重写。

## 跨模型

核心规则不绑定模型。OpenAI 兼容 API 直接用 system/user；上下文较短或遵循能力弱的模型，可由调用方裁剪 context 长度或重复强调输出约束，但不维护第二套规则。
