# Changelog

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
