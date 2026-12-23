## 0.1.43

- 大脑配置支持「对话通道」与「小说通道」并存：
  - 对话可以继续用 CLI，也可以切 OpenAI 协议；小说（写章、批注、连贯性检查、记忆提取）单独选一个 OpenAI 兼容 API，互不影响。
  - 小说通道默认「跟随对话」；新增 `POST /api/brain/novel_active`（`mode: inherit` 或 `type: api` + `provider_id` / `api_model`），`GET /api/brain` 返回 `novel_active` 与 `novel_runtime`。
  - 删除供应商时，若小说通道正指向它会自动回退为跟随对话；刷新模型列表会同步校正小说选中的模型。
  - App 设置页「她的大脑」新增「小说通道」选择区，可点选供应商或手动换小说模型。
# Changelog

## 0.1.45 连贯性处理状态清晰化

- 检查项新增「需手动处理」状态：条目指向人物档案/章节大纲/世界观等文档，或指向还没有正文的章节时，不再假装处理成功又留在待处理；处理后明确标成「需手动处理」并写明原因，不调用 AI、不改正文。
- 每条检查项显示状态标签（待处理/已处理/需手动处理/已忽略）；已处理显示生成新版本的章节与版本号；需手动处理可「标为已处理」或「忽略」，忽略/需手动可恢复待处理。
- 报告卡片固定显示待处理/已处理/需手动/已忽略计数；修订任务结果与提示明确说明处理了几条、几条需手动处理。

## 0.1.44 连贯性检查进度 + 检查后处理（schema v9）

- 连贯性检查改为后台任务：新增 `novel_consistency_jobs` 表（v8→v9 只加表），接口立即返回任务，App 轮询阶段与百分比进度（收集设定 → 本地规则 → AI 审查设定大纲 → AI 审查正文时间线 → 整理报告），失败明确报错可重试；服务重启中断的任务自动标失败。
- 检查分两段 AI 审查（设定/人物/大纲 + 正文/时间线/伏笔），任一段失败保留另一段结果并标 `partial`，不再一次全丢。
- 检查后处理：每条问题可「AI 处理」或「忽略/恢复待处理」（状态持久化）；整份报告可「AI 修订待处理」，按条目指向的章节用 AI 修订正文，生成新版本且旧版保留可回退；空返回/未改动/明显变短（疑似截断）一律拒收不生成版本；条目回写已处理并记录新版本号。
- 新增接口：`POST /api/novels/:id/consistency/jobs`、`GET /api/novels/:id/consistency/jobs[/:jid]`、`PATCH /api/novels/:id/consistency/reports/:rid/items/:idx`、`POST /api/novels/:id/consistency/reports/:rid/fix`；兼容保留原同步 `POST /consistency/check`。
- App 工具页：检查/修订实时进度条（阶段、百分比、已等待秒数、失败原因）；报告卡片显示待处理计数，每条带「AI 处理」「忽略」，卡片头可一键修订待处理项。
- 测试：后端新增异步检查、忽略持久化、AI 修订生成新版本/旧版保留、空与截断拒收回归测试；Android 新增任务状态与条目状态单测。

## 0.1.42 记忆系统第二轮审查修复（schema v8）

- 旧章节重建恢复：重建时同一内容命中 stale 旧记录，仅在旧记录属于当前重建章节、且原文证据能在新版本正文中重新定位时恢复有效状态并补绑新版本来源；旧版本来源/证据/偏移全部保留；证据失效继续 stale；相同内容的章节摘要也会重新绑定新版本来源；不影响其他章节记忆。
- 记忆快照增量化：不再每章写全量快照，改为逐条增量记录 + 周期性完整快照（每 200 条增量）；新增 `novel_memory_snapshot_deltas` 与快照 `last_seq` 游标；`reconstructMemoryState()` 可用「完整快照 + 之后的增量」恢复任意时间点/序号状态；保留最近 8 个完整快照并清理已覆盖增量，不删除记忆和历史来源；旧 `novel_memory_snapshots` 数据兼容保留。
- 检索候选集去掉「最近 2000 条 active」上限：改为 FTS5 命中 + 结构化 SQL（任务实体）+ 主要人物当前状态 + 高重要度世界规则 + 伏笔 + 检索词兜底的多路召回，合并去重后排序并按字符预算裁剪；上下文返回实际选中条目并保留章节、版本与原文证据。
- 长章节分块提取：超过 24000 字符的章节按段落/句子边界切块并保留 800 字符重叠，逐块提取后统一合并摘要、去重、证据校验与冲突检测；证据仍可在原始完整正文中定位；任意分块失败整任务安全重试，重试耗尽标 failed，不把部分结果入库。
- 数据库 schema v8：只新增列/表（`novel_memory_items.pre_stale_status`、`novel_memory_snapshots.last_seq`、`novel_memory_snapshot_deltas`），v7 旧库向前兼容迁移，不重建库、不改旧数据。
- 测试：新增 stale 恢复、章节摘要重绑、200 章快照规模与增量恢复、快照保留策略、v7→v8 迁移、3203 条记忆检索、31420 字符长章节分块与分块失败回归测试，全部接入 `npm test` 与 CI。

## 0.1.42

- 长篇小说记忆系统 Phase 1（与模型无关，全部存本机 SQLite；schema v7 仅新增表/索引/FTS5，不重建旧库）：
  - 新增 `novel_memory_items / sources / relations / proposals / conflicts / jobs / snapshots` 与 `novel_memory_fts`。
  - 章节保存后后台自动创建提取任务：支持失败重试、同章节同版本幂等、旧版本迟到结果丢弃、新版本任务优先；提取失败不影响正文保存。
  - 原文证据校验：`evidence_text` 必须能在对应章节版本中找到并记录精确偏移，找不到的只标 uncertain 不自动成为正式事实。
  - 风险分级：低风险自动接受，中风险暂存审核，高风险（死亡/复活/身份变化/核心规则冲突等）必须用户确认；新旧设定不一致只生成冲突记录，绝不自动废弃旧记忆。
  - 检索与上下文：结构化 SQL + 实体关系 + FTS5 中文检索；写作/修改前按任务识别人物/地点/物品/组织/关键词并组装分区上下文（必须遵守的事实/当前人物状态/关系/事件/地点物品/世界规则/未回收伏笔/人物认知限制/存在争议记忆），带章节来源与字符预算，预算不足先丢低优先级辅助信息。
  - 旧章节修改：旧版本记忆标 stale 保留，重新提取新版本，依赖同实体的后续章节记忆标 stale 并生成待审核提案；不改写后续章节。
  - 后端接口：`/api/novels/:id/memory/{overview,items,characters,events,foreshadowing,search,proposals,conflicts,rebuild,jobs,snapshots,context}`，含鉴权与跨用户隔离。
  - App 新增「长篇记忆」页：总览、人物、时间线、伏笔、审核（接受/拒绝/手动修改）、自然语言搜索；书架顶栏入口。
  - 测试：新增 `backend/test-novel-memory.mjs`（含 50 章模拟）接入 `npm test` 与 CI；新增 `backend/test-novel-memory-live.mjs` 真实模型集成验证。

## 0.1.41

- 生图页支持删除记录：任一记录（「我的生图」或「其他来源」）卡片和详情页都有删除入口，带确认提示；删除记录时一并清掉对应的结果图文件，进行中的任务需先停止再删。
- 后端新增 `DELETE /api/image/jobs/{id}` 代理，生图服务新增 `DELETE /v1/images/jobs/{id}`。

## 0.1.40

- 修复小说局部修改安全闸：保存选区字符偏移/原文/前后文锚点；支持选中半句与空行分段；重复文本无法唯一定位时拒绝；选区之外逐字符校验（不再使用 80% 段落保留率）；空返回或校验失败不生成新版本。
- 写作真正读取已启用 Skill 的 SKILL.md/manifest 内容，按任务筛选并区分全局/作品专属；停用/卸载后移除文件且不再注入 Prompt。
- 写章返回 revision task ID；App 按 task 的 done/failed 状态判定并按原任务状态保留旧稿与当前版本指针；失败显示明确错误。
- 研究资料嵌套文本字段统一计入 3000 字限制；unknown 授权默认禁止 AI 分析，需用户明确确认后后端才放行。
- 旧版本批注冲突默认返回 version_conflict，不再静默覆盖当前版本；用户可明确选择基于旧版创建新分支。
- backend/test-novel.mjs 接入 npm test 与 CI；补 HTTP API 测试（认证/跨用户隔离/无效章节与版本 ID）与 Android 小说核心状态单测；数据库 schema v6 向前兼容迁移。

## 0.1.39

- 附件下载后自动另存一份到手机公共「下载」文件夹（`Download`），文件管理器可见；已缓存的旧附件点开时补存。

## 0.1.38

- 小说企划与人物档案改为可读排版（卡片化、标签+内容，不再直接显示原始 JSON 与 `
`）。
- 大纲按卷分组；修正作品详情章节计数一直显示 `0/0`。

## 0.1.37

- 生图提示词与负面词支持一键复制、长按选择。

## 0.1.36

- 小说工作室 Phase 4：写作质量评估、Skill 自动测试、多模型写作对比、Dreaming 式后台整理、长期成长记录与快照。

## 0.1.35

- 小说工作室 Phase 3：研究与学习、技法卡库、写作成长记录与反馈分类、Skill 改进草稿与自测、审批审计与回滚。

## 0.1.34

- 小说工作室 Phase 2：Skill 库、连贯性分级检查、伏笔追踪、时间线、自动摘要。

## 0.1.33

- 小说工作室 Phase 1：书架、企划、人物与世界观、分卷大纲、AI 写章、阅读器、段落批注、局部修改安全闸、版本管理。

## 0.1.32

- 发消息直走 REST 并在确认后启动状态轮询；兼容数字 `turn_id`；重连同步移入后台。


## 0.1.22

流式状态收尾可靠性修复（不改变后端 API 协议、`after_seq` / `latest=N` 语义与共享 ACP Session 设计）。

### 修复

- **旧轮次的延迟清理不再误删下一轮草稿**：`SessionState` 新增本地流式轮次号 `streamGeneration`，每次开始新一轮流式输出递增；`agent.status(false)` 时捕获（会话 + generation + stream_id）凭据，1.5 秒后由纯函数 `StreamDraft.runDelayedClear` 校验「仍是同一会话、同一轮次、stream_id 一致、当前空闲」才清理，任一项不匹配直接放弃。旧协议没有 `stream_id` 时同样靠 generation 保护。
- **整页消息 reconcile 具备 Room 事务原子性**：`MessageDao.reconcilePage` 用 `@Transaction` 把「按 `client_msg_id` 删除 pending」和「批量插入服务端正式消息」放进同一事务；插入失败时 pending 不会丢，也不会出现只删不插的中间状态。`ServerMessageApplier.applyPage` 只调用该原子方法。
- **同步不再吞掉协程取消**：`SyncEngine.syncAll` / `syncLatest` 的逐会话兜底改为 `catch (CancellationException) { throw }` + `catch (Exception)`，用户取消刷新/页面销毁后立即停止，不再继续处理后续会话；普通网络/数据库异常仍按原策略跳过。
- **OpenAI 协议 API Key 保存失败**：Android 客户端实际发送 `api_key`（`@SerialName`），后端只读 `apiKey`，导致 Key 被丢弃——保存后仍显示未填、加载模型报「先填 API Key」。后端现在同时接受 `api_key` / `apiKey`（与 `base_url` 一致），编辑时留空仍然保留旧 Key。

### 测试

- 新增 A/B 两轮延迟清理竞态、B 仍 busy、会话切换、stream_id 不匹配、无 stream_id 旧协议等回归测试（纯函数，不依赖真实 1.5 秒等待）。
- 新增 Fake DAO 事务语义测试：正常替换、重复消息、插入失败保 pending、批量部分失败全回滚。
- 新增 Room In-Memory（Robolectric）集成测试：真实 `@Transaction`、`serverId` 唯一索引 + `INSERT IGNORE`、触发器模拟插入失败后的回滚、重复同步不重复。
- 新增 `CancellationException` 向上传播、取消后不处理后继会话、普通异常仍按原策略恢复的测试。

## 0.1.21

- 流式草稿统一判定（同一会话 + 同一 `stream_id` + 旧回合延迟消息保护），多会话同步不再误清草稿。
- 抽出 `SyncEngine` / `ServerMessageApplier`，补同步/落库集成测试与前后端共用分段样例。
- 刷新按会话取真正最新 N 条；新增 GitHub Actions CI。
