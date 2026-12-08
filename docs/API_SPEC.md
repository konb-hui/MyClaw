# MyClaw 后端 API 规范（协议 v2）

> 对应代码：`backend/*`（服务层 `service.mjs`、REST `http.mjs`、WebSocket `ws2.mjs`、存储 `store.mjs`）。
> 部署形态：与现有 acp-ws 同进程，默认端口 `7317`；老网页版走 `/ws`，App 走 `/ws/v2`，互不影响。
> 最后核对时间：2026-12-05（隔离环境跑 `test-store.mjs` / `test-e2e.mjs` 全绿）。

## 0. 总约定

| 项目 | 约定 |
|---|---|
| Base URL | `http(s)://<主机>:7317` |
| 内容类型 | 请求/响应均 `application/json; charset=utf-8`（文件端点除外） |
| 时间 | 一律 epoch **毫秒**（整数），字段名以 `_at` 结尾 |
| ID | UUID 字符串；另有全局自增 `seq` 作为同步游标 |
| 鉴权 | 除 `/api/health`、`/api/auth/login`、`/api/auth/refresh`、`/api/agent/push` 外，全部要设备 token |
| Token 传递 | 仅 `Authorization: Bearer <access_token>`（REST 与 WebSocket 升级一致）；不再接受 URL Query，避免代理访问日志泄露凭证 |
| 分页/同步 | 一律用 `after_seq`（只增游标）+ `limit`，不用页码 |
| 错误体 | `{ "error": "人话", "code": "机器码" }`，HTTP 状态码承载语义 |

**为什么要 `seq`**：旧系统消息没有 ID、也无法增量拉取。v2 中每条消息落库即分配全局自增 `seq`（`INTEGER PRIMARY KEY AUTOINCREMENT`），客户端保存 `last_seq`，断线后 `after_seq=last_seq` 补齐，天然去重、天然有序。

---

## 1. 认证

### 1.1 设备登录 `POST /api/auth/login`

App 首次配置服务器时，用**现有共享口令**（即网页版 `?k=` 后面那串）换取设备凭证。口令不进 APK、不落库，库里只存令牌的 sha256。

请求：

```json
{
  "passphrase": "网页版那串口令",
  "device_name": "小米 15",
  "device_model": "Xiaomi 24129PN74C",
  "platform": "android",
  "push_provider": "mipush",
  "push_token": "小米推送 regId（可空）"
}
```

成功 `200`：

```json
{
  "ok": true,
  "device": { "id": "b6f0…", "user_id": "owner", "device_name": "小米 15", "device_model": "…",
              "platform": "android", "push_provider": "mipush", "push_token": null,
              "last_active_at": 1796400000000, "created_at": 1796400000000, "revoked_at": null },
  "token_type": "Bearer",
  "access_token": "…43 字符 base64url…",
  "refresh_token": "…",
  "expires_in": 3600
}
```

失败：

| 状态 | code | 含义 |
|---|---|---|
| 401 | — | 口令不对 |
| 429 | — | 同一 IP 10 分钟内失败 10 次，冷却 10 分钟；计数落库（重启不清零）。默认只信任回环地址的 `X-Forwarded-For`，反代部署需设 `ACP_WS_TRUST_PROXY=1` 才按代理头取真实客户端 IP |
| 503 | — | 服务端没配置口令 |

### 1.2 刷新 `POST /api/auth/refresh`

access 有效期 1 小时，refresh 30 天。**refresh 单次使用**：换新时旧 refresh 立即作废（防重放）。客户端必须原子替换存储里的一对 token；刷新失败 = 重新登录。

请求：`{ "refresh_token": "…" }`
成功 `200`：同 login 的 `device / access_token / refresh_token / expires_in`。
失败 `401`：refresh 无效/过期/设备被撤销。

### 1.3 登出 `POST /api/auth/logout`

撤销当前 access（refresh 由设备撤销接口处理）。`200 { ok: true }`。

服务端规则（`auth.mjs`）：令牌表存 `sha256(token)`；设备被 `DELETE /api/devices/{id}` 撤销后，其所有 access/refresh 一并失效；`verifyAccess` 每次顺带更新 `last_active_at`。

---

## 2. 健康检查与 Agent 状态

### 2.1 `GET /api/health`（无需鉴权）

```json
{ "ok": true, "service": "myclaw", "protocol": 2, "server_time": 1796438892502, "latest_seq": 6 }
```

App「设置 → 连接测试」建议判定：HTTP 200 且 `service === "myclaw"`，同时记录往返耗时。

### 2.2 `GET /api/agent/status`

```json
{
  "busy": false,
  "started_at": null,
  "turn_id": null,
  "task_id": null,
  "thought": "她最近的思考摘要（≤1200 字）",
  "tools": [ { "title": "…", "status": "completed" } ],
  "latest_seq": 6
}
```

注意：**全服务同一时刻只允许一轮**（沿用现有 ACP 单会话约束）。`busy=true` 时再发消息会 409。

### 2.3 `GET /api/agent/persona`

读取她的设定文件（默认 `D:\Fairy\chat-bot\AGENTS.md`，可用 `MYCLAW_PERSONA_FILE` / `MYCLAW_AGENT_HOME` 覆盖）。

```json
{
  "path": "D:\\Fairy\\chat-bot\\AGENTS.md",
  "exists": true,
  "content": "# …",
  "bytes": 23816,
  "limit": 32768,
  "max_edit": 200000,
  "updated_at": 1796438892502,
  "backups": ["AGENTS.md.bak-20261206120000"],
  "related": [
    { "name": "memory.md", "bytes": 4021, "updated_at": 1796438892502 }
  ]
}
```

`limit` 是运行时真正喂给她的字节数上限，超出部分她看不到；`max_edit` 是允许保存的最大体积。

### 2.4 `POST /api/agent/persona`

```json
{ "content": "# 新设定 …" }
```

- 服务在忙（`svc.active`）时返回 `409 { code: "busy" }`，避免改到一半她还在读。
- 成功时先把旧文件备份为 `AGENTS.md.bak-<YYYYMMDDHHmmss>`，再原子写回；返回结构同 2.3。
- 超过 `max_edit` 返回 400。

### 2.5 `GET /api/agent/inventory`

已安装的 skill 与 MCP 服务器清单（只返回名称/传输方式/目标，**不含任何 header、token**）。

```json
{
  "home": "D:\\Fairy\\chat-bot",
  "skills": [ { "name": "ste80-humanizer", "description": "…", "source": ".mcode-home/skills", "updated_at": 1796438892502 } ],
  "mcp": [ { "name": "claw-memory", "transport": "stdio", "target": "…/memory-mcp/server.mjs" } ],
  "updated_at": 1796438892502
}
```

skill 目录按 `.codebuddy/skills` → `.qoder/skills` → `.mcode-home/skills` 的优先级取第一个存在的；MCP 从 `.mcp.json` 与 `.qoder/mcp.json` 合并。

---

## 3. 会话

### 3.1 `GET /api/conversations`

```json
{
  "conversations": [
    { "id": "conv-main", "user_id": "owner", "agent_id": "fairy-a", "title": "阿尔茜娅",
      "created_at": 1796390000000, "updated_at": 1796438823008,
      "unread": 0, "last_seq": 6 }
  ],
  "latest_seq": 6
}
```

- 默认会话 `conv-main`（她的主脑子）在服务启动时自动创建。
- `unread` = 未读的她发的消息数；`last_seq` = 本会话最后一条消息的 seq。

### 3.2 `POST /api/conversations`

```json
{ "title": "装修预算", "agent_id": "fairy-a" }
```

`201 { "conversation": { … } }`。

> 产品取舍（已与用户确认）：多个 UI 会话 = **共享同一个大脑**的分组，彼此不隔离上下文。每条消息都带 `conversation_id`，她那边看到的仍是同一条连续对话。这样不会因为「每会话一个 ACP session」把每轮 prompt 从 4 万 token 再翻倍。

### 3.3 `PATCH /api/conversations/{id}`

`{ "title": "新标题" }` → `200 { conversation }`；空标题 400；不存在 404。

---

## 4. 消息

### 4.1 拉历史 `GET /api/conversations/{id}/messages?after_seq=0&limit=100`

```json
{
  "messages": [
    { "seq": 5, "id": "…", "conversation_id": "conv-main", "agent_id": "fairy-a",
      "sender": "user", "message_type": "text", "content": "…",
      "metadata": { "source": "web", "files": [] },
      "status": "accepted",
      "client_msg_id": null, "created_at": 1796438780752, "read_at": null }
  ],
  "latest_seq": 6,
  "has_more": false
}
```

- `limit` 默认 100，范围 1–500；`has_more = 返回条数 === limit`。
- 首屏建议：先拿最新一页（`after_seq` 取 `max(0, latest_seq-200)`），之后一律增量。
- 需要「该会话真正最新的 N 条」时用 `latest=N`（1–500）：服务端按 `conversation_id` 限定、`seq` 倒序取 N 条后翻成正序返回；不传 `latest` 时保持原有 `after_seq` 语义，老客户端不受影响。

### 4.2 发消息 `POST /api/conversations/{id}/messages`

请求：

```json
{
  "content": "帮我看下这条新闻",
  "files": [ { "id": "phone-175…png", "name": "截图.png", "mime": "image/png" } ],
  "client_msg_id": "安卓端生成的 UUID"
}
```

成功 `201`：

```json
{ "accepted": true, "message": { …status="accepted" 的用户消息… }, "task_id": "…", "client_msg_id": "…" }
```

失败：

| 状态 | code | 场景 | 响应要点 | App 处理 |
|---|---|---|---|---|
| 409 | `busy` | 她还在回上一条（`retry_after: 3` 秒） | `accepted:false`，带一条 `status:"failed"` 的消息占位 | 提示「她还在回上一条」，可 3 秒后重试 |
| 409 | `in_flight` | 同 `client_msg_id` 的另一请求正在发送 | `accepted:false`，带 `status:"pending"` 的消息 | 不要重发，稍后按 `client_msg_id` 查询 |
| 400 | `bad_request` | 内容空 / 超 8000 字 | — | 直接提示 |
| 404 | `not_found` | 会话不存在（或不属于当前设备） | — | 刷新会话列表 |

**消息状态**：`pending`（已落库、Agent 尚未确认接手）→ `accepted`（已成功起跑）/ `failed`（抢占失败或起轮异常，可重试）。服务端每次状态变化广播 `message.status`。

**关键顺序**：服务端先在同步代码里抢占 Agent turn 所有权（`starting` 锁 + busy 判定，中间没有 `await`），抢占成功才把消息置 `pending` 并调 Agent；起轮成功置 `accepted`，失败置 `failed`。**不会留下一条看起来已成功发送的消息**。

**幂等重发（关键）**：带同一个 `client_msg_id` 再发——已 `accepted` 直接返回原消息、**不会**再起一轮（`task_id` 为 `null`）；`failed` 复用同一行重试；`pending` 返回 `409 in_flight`。也可以用 `GET /api/conversations/{id}/messages?client_msg_id=…` 查询单条（返回 `{ message, latest_seq }`，找不到 404）。

流式回复不在这里返回：`POST` 只代表「已收下、已起跑」，正文通过 WebSocket 的 `message.delta` / `message` 事件送达。**WebSocket 发送成功 ≠ 服务端收到**：客户端必须等 `prompt.accepted` ACK，超时/掉线后按同一 `client_msg_id` 查询或重试。

### 4.3 已读

- `POST /api/conversations/{id}/read`，body `{ "up_to_seq": 6 }`（缺省 = 当前最新）→ `200 { ok, changed, read_at }`
- `POST /api/messages/{id}/read` → `200 { ok, message }`

已读会广播给**所有**在线设备（`message.read`），方便多端同步小红点。

### 4.4 全局增量同步 `GET /api/sync?after_seq=0&limit=200`

```json
{ "messages": [ …跨会话、按 seq 升序… ], "latest_seq": 6, "has_more": false }
```

离线回来的标准流程：

1. 读本地 `last_synced_seq`（只表示「从 0 开始连续分页确认完成」的位置，不能拿 Room 的 `MAX(seq)` 反推）；
2. `GET /api/sync?after_seq=last_synced_seq` 循环直到 `has_more=false`；
3. 每页成功后按 `seq` 落入 Room（`seq` 做主键冲突策略 `IGNORE` → 天然去重），再把游标推进到该页最后一条 `seq`；整页写库失败时不推进，重试会重拉该页；
4. 循环结束后再用 `latest_seq` 做 UI 提示，不要把它当跨页游标；
5. 再连 `/ws/v2` 进入实时模式。

> 0.1.16 起：旧客户端的游标可能被本地最大序号污染，首次启动会把游标归零做一次全量补扫；重复拉取由 `seq`/`id` 幂等吸收，不会产生重复消息。

---

## 5. 任务

任务 = 一次「用户提问 → 她跑完」的过程记录，消息是正文，任务是过程（工具步骤、耗时、成败）。

### 5.1 `GET /api/tasks?status=running&limit=50`

```json
{ "tasks": [ { "id": "…", "agent_id": "fairy-a", "conversation_id": "conv-main",
               "title": "为啥我手机的qoder又断了", "status": "done", "progress": null,
               "steps": 3, "result": "…前 2000 字…", "error": null,
               "created_at": 1796438780000, "updated_at": 1796438823000, "finished_at": 1796438823000,
               "duration_ms": 43000 } ] }
```

`status` 枚举：`queued | running | done | failed | cancelled`。

### 5.2 `GET /api/tasks/{id}?events_after=0`

```json
{
  "task": { …含 duration_ms… },
  "events": [ { "id": 17, "task_id": "…", "seq": 3, "kind": "tool",
                "payload": { "title": "读文件", "status": "completed" }, "at": 1796438800000 } ]
}
```

`kind`：`tool`（工具调用）| `status`（状态变化）| `log`（预留）。

### 5.3 取消 `POST /api/tasks/{id}/cancel`

- `202 { ok: true, task_id, status: "cancelling" }` — 已转发 `session/cancel` 给 ACP，稍后任务变 `cancelled`，并落一条 notice 消息。
- `409 code=not_running` — 任务已结束。
- `409 code=not_active` — 库里是 running，但进程当前这一轮不是它（重启后的残留记录）。

### 5.4 续跑 `POST /api/tasks/{id}/resume`

**固定 `501 code=not_supported`**。ACP 协议没有暂停/续跑原语，接口保留是为了让 App 有诚实的拒绝可显示，而不是假装成功。UI 文案：「这一轮没法从中间续上，重新发一条即可」。

---

## 6. 文件

### 6.1 上传 `POST /api/files/upload`

复用现有网页版上传逻辑（multipart，字段名与网页版一致），成功返回：

```json
{ "id": "phone-175…png", "name": "截图.png", "mime": "image/png", "size": 123456,
  "url": "/api/files/phone-175…png" }
```

上限沿用现有实现；图片会走缩略图归档（`?w=800` 的 webp/jpeg 由网页层处理）。

### 6.2 下载/预览 `GET /api/files/{id}`

直接返回字节流（`Content-Type` 按扩展名），支持 Range 由现有媒体逻辑决定。**鉴权同样要设备 token**（网页版用共享口令，v2 用设备 token，两者都接受）。

---

## 7. 设备管理（设置页用）

- `GET /api/devices` → `{ devices: [...] }`（不含已撤销）
- `POST /api/devices/register` — 更新本机信息/推送 token：
  ```json
  { "device_name": "小米 15", "push_provider": "mipush", "push_token": "新 regId" }
  ```
- `DELETE /api/devices/{id}` → 撤销设备（连同其全部令牌）。`404` = 不存在或已撤销。

推送接入后，**换 token 必须调 register**（小米 regId 会轮换），否则离线推送会打到旧 token。

---

## 8. WebSocket v2：`/ws/v2`

### 8.1 建连

```
wss://<主机>:7317/ws/v2
Header: Authorization: Bearer <access_token>
```

**只接受 Authorization Header**，`?access_token=` 已移除（避免 Nginx/隧道访问日志记录凭证）。token 无效 → HTTP 401 后断开。心跳：服务端每 25s `ping`，客户端必须回 `pong`（OkHttp 默认自动回），连续一轮未回 → 服务端 `terminate`。

### 8.2 服务端首帧 `hello`

```json
{
  "type": "hello",
  "protocol": 2,
  "server_time": 1796438892502,
  "latest_seq": 6,
  "agent": { "busy": false, "started_at": null, "turn_id": null, "task_id": null, "thought": "", "tools": [] },
  "conversations": [ …同 3.1… ],
  "device": { "id": "…", "name": "小米 15" }
}
```

客户端收到 hello 后：比对 `latest_seq` 与本地，差得多就走 4.4 的 REST 同步，再进入实时。

### 8.3 客户端 → 服务端

| type | 字段 | 说明 |
|---|---|---|
| `ping` | `t`（可选） | 应用层保活，回 `pong` |
| `sync` | `after_seq`, `limit≤500` | 走 WS 补齐（与 REST /api/sync 等价） |
| `read` | `message_id` 或 `conversation_id`+`up_to_seq` | 标已读，广播 `message.read` |
| `prompt` | `conversation_id`, `text`, `files[]`, `client_msg_id` | 发消息；成功回 `prompt.accepted`（带 `client_msg_id`），忙/错回 `error`（同样回带 `client_msg_id`） |
| `cancel` | — | 等价于取消当前任务 |

### 8.4 服务端 → 客户端（广播）

| type | 关键字段 | 场景 |
|---|---|---|
| `message` | `message` | 新消息落库（用户消息、她的完整回复、notice、图片/文件）；`message.status` 为 `pending/accepted/failed` |
| `message.status` | `message_id`, `conversation_id`, `client_msg_id`, `status` | 用户消息状态变化（pending→accepted/failed），发送方据此结束「发送中」 |
| `message.delta` | `stream_id`, `conversation_id`, `delta` | 正文流式增量；`stream_id` 同一轮不变，拼完以 `message` 为准 |
| `message.read` | `message_id` 或 `conversation_id`+`up_to_seq`, `read_at` | 已读回执（多端同步） |
| `task` | `task` | 任务状态/步骤数变化 |
| `task.event` | `task_id`, `event{seq,kind,payload,at}` | 单条工具事件（详情页时间线） |
| `agent.status` | `busy`, `started_at`, `turn_id`, `task_id`, `thought`, `tools`, `cancelling?` | 她开始/结束/取消中 |
| `agent.thought` | `conversation_id`, `text` | 思考摘要（限频推送） |
| `prompt.accepted` | `message`, `task` | 对 `prompt` 的确认（仅发给发送方） |
| `sync` | `messages`, `latest_seq`, `has_more` | 对 `sync` 的应答 |
| `pong` | `t`, `server_time` | 保活应答 |
| `error` | `code`, `message`, `message_obj?` | 指令失败；`code=busy` 时带已落盘的用户消息 |

**流式拼装规则**：按 `stream_id` 聚合 `delta`；收到该轮 `message`（或 `agent.status busy:false`）即定稿，以 `message.content` 覆盖本地草稿，防止丢尾。收到 `prompt.accepted` 后先本地插入灰色「发送中」，等 `message` 事件替换。

### 8.5 断线重连建议

指数退避 1s→2s→5s→10s→30s；重连成功收到 hello → 若是主动重连（非首次）立即 `sync(after_seq=last_seq)`。App 被杀后重开走 4.4 REST 同步，不依赖 WS 在线。

---

## 9. 看板代理（把 live-view 融进 App）

App 不直接持有 live-view 口令；服务端读 `<Fairy 数据目录>/storage/.live-view-token` 并代发，token 不出服务器。

| 接口 | 上游 | 说明 |
|---|---|---|
| `GET /api/dashboard/state?bot=fairy\|fairy-b\|fairy-c` | `/api/state` | 三只机器人的状态、PID、当前动作 |
| `POST /api/dashboard/send` | `/api/send` | body `{ "bot": "fairy", "text": "…≤2000 字" }` |
| `GET /api/dashboard/shot` | `/api/shot` | 模拟器截图 PNG 流 |

错误映射：上游 401/403 → `503 code=dashboard_auth`（别让 App 误判成自己登录失效）；连不上 → `502 code=dashboard_unreachable`；未配置 → `503 code=dashboard_off`。

---

## 10. Agent 主动消息（推送的地基）

她的主动消息必须**先落消息表、再进通知队列**（Outbox Pattern），不允许「只在 WS 里喊一声」。

> **当前状态：厂商推送（MiPush 等）尚未实现。** `notification_events` / `outbox_events` 已按最终接口落库，推送 worker 留待二期。App 端已做**本地通知**：登录后用前台服务（`specialUse`，一条低优先级常驻通知）保住进程与 `/ws/v2`，收到 agent 消息或任务结束会在通知栏提醒（会话级去重，前台或正在看该会话时不响）；进程真被系统杀掉后，靠 `START_STICKY` 拉起并按同步游标补发最近 30 分钟内的消息 / 任务提醒。彻底离线（进程不被拉起）仍要等二期厂商推送。设置页提供「测试通知 / 通知设置 / 省电设置」用于排查小米的权限与省电限制。

两条入口：

### 10.1 HTTP `POST /api/agent/push`（仅本机回环，或带 `x-agent-token: <共享口令>`）

```json
{ "text": "该吃药了", "conversation_id": "conv-main", "priority": "HIGH",
  "category": "reminder", "message_type": "text", "metadata": { "deeplink": "conv-main" } }
```

`201 { ok: true, message }`。

### 10.2 投递箱（她不会写 HTTP 也能发）

写一个 JSON 文件到 `<Fairy 数据目录>/storage/myclaw-push/*.json`，服务端每 2 秒扫一次：

```json
{ "text": "早上好，今天有三件事", "priority": "NORMAL", "category": "agent_message",
  "conversation_id": "conv-main" }
```

处理完移入 `myclaw-push\done\<时间戳>-<原因>-<原名>`（`ok|badjson|err`）。这是**写文件即可推送**的最低耦合通道，后面接 MiPush 时无需她改任何习惯。

---

## 11. 数据模型速查

| 表 | 关键列 | 说明 |
|---|---|---|
| `devices` | id, device_name, platform, push_provider, push_token, revoked_at | 设备与推送 token |
| `auth_tokens` | device_id, kind(access/refresh), token_hash, expires_at, revoked_at | 只存哈希 |
| `conversations` | id, user_id, agent_id, title, updated_at | 多会话分组，按 user_id 隔离 |
| `messages` | **seq**, id, conversation_id, sender, message_type, content, metadata(JSON), client_msg_id, **status**(pending/accepted/failed), read_at | seq 即同步游标 |
| `tasks` | id, user_id, status, progress, steps, result, error, finished_at | 过程留痕 |
| `task_events` | task_id, seq, kind, payload(JSON)；唯一索引 `(task_id, seq)` | 工具时间线，seq 事务内分配 |
| `login_attempts` | ip, at | 登录失败限流（持久化） |
| `notification_events` | message_id, priority, category, status, attempts, sent/delivered/clicked_at | 推送生命周期 |
| `outbox_events` | event_type, payload, status, attempts, next_attempt_at | 事务性发件箱 |
| `audit_log` | at, device_id, action, detail | 审计 |

`message_type`：`text | image | file | notice`。`sender`：`user | agent | system`。
`metadata.files[]`：`{id,name,mime}`；图片消息 `metadata.media_id`。
`metadata.burst_index / burst_total`：她一轮的回复按自己的换行落成多条消息时出现（`0..total-1`）。
客户端应把它们当独立消息展示；后台通知只提醒 `burst_index = burst_total-1` 的最后一条，避免连震。

---

## 12. 数据库与迁移

- 引擎：Node 24 内置 `node:sqlite`（`DatabaseSync`），WAL 模式，零外部依赖。
- 位置：`<Fairy 数据目录>/storage/myclaw.db`（可用 `ACP_WS_MYCLAW_DB` 覆盖）。
- 建库是**幂等**的：服务启动即 `CREATE TABLE IF NOT EXISTS`，不存在「先手动执行迁移脚本」这一步；`schema_meta.schema_version` 当前为 `2`，升级在 `db.mjs` 里按版本号追加。
- v1→v2 自动迁移：补 `messages.status`（默认 `accepted`）与 `tasks.user_id`（默认 `owner`），建 `login_attempts`，去重后建 `task_events(task_id, seq)` 唯一索引；启动时还会把残留的 `running` 任务标为 `failed(server_restart)`、`pending` 消息标为 `failed`。
- 备份：停机窗口直接拷贝 `myclaw.db` + `myclaw.db-wal`；在线备份先用 `sqlite3 .backup` 或让服务空闲 2 秒后拷贝 `-wal` 一并带走。
- **不影响旧数据**：`chat-history.md`、`storage\ledger\turns.jsonl`、`phone-media.jsonl` 等照旧写入，v2 库只是旁路增量，她的大脑文件格式未改。

---

## 13. 兼容性承诺

| 面 | 状态 |
|---|---|
| 网页版 `GET /?k=…` 聊天页 | 不变（e2e 回归：页面 200、`/ws` hello 历史、delta、done、tool、上传全过） |
| 网页版 `/ws` 协议 | 一个字节未改 |
| `?k=` 共享口令 | 仍可访问网页与媒体；v2 设备 token 在 `authed()` 里被额外接受（仅限旧 `/ws` 与网页/媒体，v2 接口只认 Header） |
| 微信桥 / b、c 实例 | 未触碰 |
| 重启方式 | 仍走 `restart-when-idle.mjs` / live-view 守护链 |

---

## 14. 错误码总表

| code | HTTP | 含义 |
|---|---|---|
| `unauthorized` | 401 | 设备 token 缺失/过期/被撤销 |
| `busy` | 409 | 上一轮未结束 |
| `in_flight` | 409 | 同 `client_msg_id` 的消息正在发送中 |
| `bad_request` | 400 | 参数不合法 |
| `not_found` | 404 | 会话/消息/任务不存在 |
| `not_running` | 409 | 任务已结束，无需取消 |
| `not_active` | 409 | running 记录与当前回合不符 |
| `not_supported` | 501 | 协议不支持（暂停/续跑） |
| `dashboard_auth` | 503 | 看板口令不匹配 |
| `dashboard_unreachable` | 502 | 看板进程没起 |
| `dashboard_off` | 503 | 服务端未配置看板 |
| `unknown_type` | — | WS 未知指令（仅 WS error 帧） |
| `internal` | 500 | 服务端异常（已记日志） |

---

## 15. Android 端实现要点

1. **Token 存储**：`EncryptedSharedPreferences`/Keystore 加密；access/refresh 成对原子替换（DataStore `edit {}` 单事务）。刷新并发用单飞（Mutex），避免两个请求同时刷导致旧 refresh 被判失效。
2. **登录**：`/api/health` 探活 → `/api/auth/login` 换 token → `/api/devices/register` 补推 token → 拉 `/api/conversations` 与首屏消息。
3. **发消息**：本地先生成 `client_msg_id`（UUID），Room 先插「发送中」（`sendStatus=pending`）；**必须等服务端 ACK（`prompt.accepted` 或 REST 201）才算送达**，`WebSocket.send()` 返回 true 只代表写进本地缓冲。ACK 超时/掉线/重连后按同一 id 查询或重试；收到 409 `busy` 显示倒计时，收到 `in_flight` 只查询不重发。
4. **实时**：OkHttp WebSocket 接 `/ws/v2`；`message.delta` 进内存草稿（按 stream_id），`message` 定稿落 Room；`task.event` 更新任务时间线。
5. **重连/冷启**：单独持久化 `last_synced_seq`（不要用消息表 `MAX(seq)` 推断，否则本地缺中间段时游标会跳过缺口），冷启先 REST `/api/sync` 再连 WS；WS 断了 UI 显示「重连中」，不影响已落库内容。待发消息在 hello 后按 `client_msg_id` 查询/重试，不静默丢弃。
6. **推送**（Phase 2）：收到 MiPush 通知点开 → deeplink `myclaw://conversation/conv-main` → 进会话 → 先 `/api/sync` 拉到那条 `message_id` 再定位。推送 payload **只放 message_id/conversation_id/priority**，正文由 App 拉取（不把敏感内容交给厂商通道）。
7. **镜像/自签证书**：生产走 HTTPS（既有域名 + 隧道）；自签调试可用 `network_security_config` 放行单域名。

---

## 16. 大脑设置（CLI / OpenAI 兼容 API）

App 的「设置 → 大脑」就是这一组接口。数据存在同一个 sqlite 的 `settings` 表（键 `brain.clis` / `brain.providers` / `brain.active`），不新增表、不升 schema 版本。

| 接口 | 说明 |
|---|---|
| `GET /api/brain` | 当前选择、内置 CLI、CLI 档案、API 供应商（Key 只回尾号）、`apply.hint` |
| `POST /api/brain/active` | 切换通道。`{ "type":"cli", "cli_id":"…", "model":"…" }` 或 `{ "type":"api", "provider_id":"…", "api_model":"…" }` |
| `POST /api/brain/apply` | 手动让适配器立刻按当前选择重启（空闲时立即；忙时这轮结束后），返回最新状态 |
| `POST /api/brain/clis` | 新增/修改 CLI 档案。`{ id?, name, command, args, model }`，`args` 可用空格分隔的字符串 |
| `DELETE /api/brain/clis/{id}` | 删除 CLI 档案（内置的 `runtime` 不可删） |
| `POST /api/brain/providers` | 新增/修改 API 供应商。`{ id?, name, base_url, api_key?, model? }`；`api_key` 留空表示沿用旧 Key |
| `POST /api/brain/providers/{id}/models` | 用保存的 Key 请求 `GET {base_url}/models`，把模型列表存下来并返回 `{ ...state, models }` |
| `DELETE /api/brain/providers/{id}` | 删除供应商；如果正在用就退回内置 CLI |

约定：

- **CLI 预设自带模型**：`GET /api/brain` 的 `clis[]` 里，预设 CLI 会带 `models[]`（CodeBuddy 常用档、Qoder、启动时 `opencode models` 探测到的列表），App 直接点选；`POST /api/brain/clis` 不接受 `models`，编辑命令/参数时后端会保留原列表。
- **API 通道即时生效**：`sendUserMessage` 发现当前是 API，就在 MyClaw 进程内直接 POST `/chat/completions`（`stream:true`），不再经过 live server 的 ACP 会话。思考字段 `delta.reasoning_content` 会转发成 WS 的 thought。
- **CLI 通道换进程**：CLI 只决定「adapter 怎么起」（`ADAPTER_CLI` / `ADAPTER_ARGS`）。运行过 `backend/patch-brain-cli.mjs --apply` 的 server 会在切换后、adapter 空闲时自动重启一次；没打这个补丁时，档案只保存不生效，需要手动重启后端。
- **状态可信**：打过 `backend/patch-brain-status.mjs --apply` 后，`runtime.adapter_running / adapter_cli / adapter_model` 是适配器真实状态；`apply.pending=true` 表示适配器还没启动（下次对话自动用新配置），`apply.needs_restart=true` 表示旧进程还在跑新配置、空闲时会自动重启。
- **Key 不回明文**：接口只回 `has_key` 与 `key_hint`（如 `sk-…abcd`）；`api_key` 只在写入时出现。
- **内置 CLI**：`runtime` 代表当前进程实际使用的 CLI/模型，不能编辑或删除，但可以把它作为一个可选档案直接切换。
