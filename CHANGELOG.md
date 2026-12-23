# Changelog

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
