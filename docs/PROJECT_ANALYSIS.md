# PROJECT_ANALYSIS — MyClaw 接入现有 Fairy 系统审查报告

审查日期：2026-12-05　审查范围：`D:\Fairy`（主实例 a=阿尔茜娅）、`D:\Fairy2` / `D:\Fairy3`、`F:\workspace`（工具链与历史工程）
审查方式：只读。全部结论附证据（文件 + 行号/函数名）。未修改任何运行中服务。

---

## 0. 结论摘要

| 维度 | 结论 |
|---|---|
| 前端 | 单文件原生 HTML/JS（688 行），零框架、零 CDN、无 Markdown、无语音、无会话列表 |
| 后端 | Node 24 原生 `node:http` + `ws`，**无数据库**，一切状态落文件或内存 |
| 认证 | 单一共享口令，走 `?k=` query 或 `Authorization: Bearer`，无登录、无设备、无多用户 |
| Agent 调用 | ACP over stdio → `codebuddy.exe --acp --model deepseek-v4.1-flash`，**全局单会话、单回合、并发直接拒绝** |
| 主动消息 | 网页侧**没有文本主动推送通道**，只有图片/文件靠 2.5s 轮询 jsonl 被动出现；主动文本只走微信 `inject\pending` |
| 实时协议 | WebSocket，无消息 id、无 seq/游标、无心跳，重连只能全量重拉 |
| 任务 | 网页侧**没有任务表**（工具调用只进内存 + 状态文件尾 8 条）；worker 侧有 `tasks.json` 模型但 2026-11-18 后停更 |
| 推送 | **全仓无任何 push / notification 代码** |
| 多实例 | 只有主实例有网页端（`D:\Fairy2\tools`、`D:\Fairy3\tools` 不存在），b/c 目前只能通过微信桥交互 |
| Android 工具链 | **已就绪**：F 盘 JDK 21 + SDK 36 + Gradle 8.14.3/AGP 8.13.0，`ai-phone` 工程曾成功产出 APK；maven 可达 |

**一句话**：现有系统是「一个口令 + 一条 ACP 会话 + 一堆文件」的极简架构。任务书要求的**消息表、会话表、任务表、设备表、推送、游标同步、主动消息通道全部不存在**，需要新增；但 **Agent 调用链、媒体服务（稳定 id/ETag/缩略图）、微信侧 inject 原子队列模式**可以直接复用。

---

## 1. 现有拓扑

```
手机浏览器 ──HTTPS──> Cloudflare 命名隧道 live.konb.dpdns.org
                         ├─ /chat  → 127.0.0.1:7317  acp-ws（server.mjs，HTTP+WS）
                         └─ 其它   → 127.0.0.1:7077  live-view.mjs（看板，HTTP 轮询）

acp-ws 7317 ──stdio ACP──> acp-cli-adapter.mjs ──> codebuddy.exe（Agent 本体，cwd=D:\Fairy\chat-bot）
live-view 7077 ──读文件──> bridge 日志 / turns.jsonl / acp-ws-status.json / adb 截图
微信桥 wechat-acp-bridge ──inject\pending──> Agent（另一条独立回合通道，与网页共用 history/ledger）
```

实测运行态（2026-12-05 09:5x）：7317 由 live-view（pid 8996）拉起为 `E:\node\node.exe server.mjs`，**绑定 0.0.0.0**；今天 08:27 自动重启过一次，09:55 有一条成功手机轮（`turn stopReason=end_turn`）。acp-ws 在 12-04 11:47、12-05 08:27 两次被自动重启 —— **任何新增状态都必须落盘，重启不能丢消息**（与任务书 Outbox Pattern 要求一致）。

---

## 2. 逐项审查

### A. 前端技术栈 — 单文件、零依赖
- `D:\Fairy\tools\acp-ws\public\index.html`（688 行 / 30KB），内联 `<style>` L8-204、`<script>` L247-685，无 `<script src>` / `<link>` / CDN。
- 状态：模块级散装变量 L260 + `act` 对象 L388（`freshAct()` L391）；持久化只有 `localStorage("fairy-ui")` L274、`sessionStorage("fairy_k")` L250-251。
- WebSocket `connect()` L573-665，连 `/ws?k=token` L575，断线指数退避重连 L586-587。
- **不支持 Markdown**（纯 `textContent` L342/L622，只剥 `<deliver-assets>` L262-265）；**无语音输入**；**无会话列表 / 多会话 / 搜索 / 设置页**。
- 现有模块：连接状态点 L209、消息气泡（文/图/文件）L329-376、时间分隔 L322、输入中三点 L377、思考与动作折叠卡 L395-411、工具行 L431、桌面右侧栏 L228-238、附件 chip L523-545、大图查看器 L240-246、错误 banner L290、贴底滚动 L299-321。
- 上传 `fetch("/upload")` L512-521，前端 canvas 压到 1600px JPEG L498-510。

### B. 后端与部署结构
- `server.mjs` 772 行，ESM，运行时 `E:\node\node.exe` v24.16.0。`package.json` 只声明 `@rebornix/stdio-to-ws`（代码未使用）；实际唯一第三方依赖是 `node_modules/ws@8.23.0`（L18，未在 package.json 声明）。
- HTTP：原生 `node:http`（L12、L581），无 express。
- 存储全是文件：`chat-history.md` L32、`storage\ledger\turns.jsonl` L33、`phone-files` L34、`phone-media.jsonl` L35、`wechat-media.jsonl` L37、`acp-ws-status.json` L39、`media-thumbs` L54、日志 `storage\acp-ws.log` L31。
- 启动：`start-ws.cmd`（7317）或 `live-view.mjs:572-616 startAcpWs()`。代码默认 `HOST=127.0.0.1`（L24），**实际被 live-view 覆盖为 0.0.0.0**（live-view L598）。
- 周边脚本：`restart-when-idle.mjs`、`restart-bridge-when-idle.mjs`、`make-thumb.ps1`、`smoke-*.mjs`、`test/`。

### C. 身份验证
- 首次启动 `randomBytes(16)` 写 `D:\Fairy\storage\acp-ws-token.txt`（L62-72）。
- 校验 `authed()` L571-574：`?k=` 或 `Authorization: Bearer`。HTTP 统一拦截 L583，WS upgrade 拦截 L691（失败 401 直接断连，**未发 1008**，而前端 L585 按 1008 判定）。
- 无登录接口、无用户表、无设备概念。看板会把该 token 拼进 `/chat` 链接（live-view L72-75、L917、L991）。

### D. Agent 调用接口
- `startAgent` L329-358 spawn `acp-cli-adapter.mjs`（L29）→ 后者 spawn `codebuddy.exe`（`acp-cli-adapter.mjs:31,415`）。今日日志实证参数：`["--acp","--acp-transport","stdio","--model","deepseek-v4.1-flash"]`，cwd=`D:\Fairy\chat-bot`。
- `session/new` L364；`session/prompt` L748；权限请求自动放行 L371-378。
- prompt = `buildPrelude` L288-301（北京时间 + 禁用 `send_wechat_*` + history 尾 48 行 + ledger pack 4000 字）+ 用户文本 + 附件（≤8MB 图转 base64 `{type:"image",mimeType,data}` L735-738）。
- 事件映射：`agent_message_chunk`→`{type:"delta",text}` L397；`tool_call(_update)`→`{type:"tool",id,title,status,detail}` L428（detail 取 `rawInput.command|path|file|query|description` 截 140 字 L408-412）；`agent_thought_chunk`→`{type:"thought",text}`（**全量快照**，350ms 限频 L433-451）。
- 取消：`{type:"cancel"}` → `session/cancel` L756-758，**前端没有取消按钮**。
- 落历史：`appendHistory` L181-196 → `chat-history.md` 行 `- [YYYY-MM-DD HH:MM] 我: 文本`（L188），保留 2000 行 L190-192；ledger 行 `{"t","w":"her|user","x"}`（`ledger.js:266-272`，`_trim` L282-287）；图片另写 `{"t","w","p","n"}` L209-211。
- **单会话单回合**：`turn` 全局单例 L311、`sessionId` 单例 L309、并发 `if (turn) { send busy; return; }` L720 —— 直接拒绝，不排队。

### E. Agent 主动发消息的现有机制
- **网页侧无任何主动文本通道**：没有投递端点、没有 chat-history watcher。唯一被动通道 `startMediaWatcher` L541-567，每 **2.5s** 增量读两份 media jsonl → `pushMedia` L527-540 广播 `image|file`。
- 微信侧投递口 `storage\inject\pending\*.json`，消费方 `wechat-acp-local\dist\src\inject\monitor.js`（`POLL_INTERVAL_MS=2000` L3），原子 rename pending→processing→done/failed（L111/160/182/194），字段强校验 `id/createdAt/target/text/source=="cli"`（L198-209），保鲜 45/15/10 分钟（L10/26/32），defer 退避 30s L99。
- 桥侧 `bridge.js:2425-2513 enqueueInjectedMessage`；另有 `startProactiveStatusTimer` L3017-3031 每 5 分钟直推后台进度。
- 人工投递入口 `live-view.mjs:951-974 POST /api/send`（`x-live-token` 校验）→ `sendToBot`。

### F. WebSocket 协议现状
- 握手 `/ws?k=` L691；首帧 `hello` L700-708：`{type:"hello", history[], busy, startedAt, partial, thought, tools[]}`；history 元素 `{t,who,ts,kind:"image"|"file",url,text}`（L243-286，取 history 尾 120 行 + 媒体 160 条，图片按 ±120s 匹配占位符 L268-278）。
- C→S：`prompt{text, files:[{id,mime,name}]}` L719、`cancel` L756。
- S→C：`delta{text}`、`thought{text}`、`tool{id,title,status,detail}`、`image{url,who,ts,text}`、`file{url,name,who,ts}`、`busy{}`、`done{text,thought,tools[]}`、`error{message}`。
- **无消息 id、无 seq/since/游标、无 ping/pong 心跳**；前端靠 `onclose` 退避重连，重连后全量重拉（前端 L593 清空重绘）。

### G. 文件上传与下载
- `POST /upload` L655-679：文件名走 `X-File-Name` header，mime 取 `Content-Type`，**裸 body 流**（非 multipart、非 base64），落 `phone-files\<randomBytes(10).hex><ext>` L660-661，上限 **40MB**（L45，超限 413）。
- media id 两套：上传件 = 随机 hex L660；归档图 = `sha1(路径|size|mtimeMs)` 前 16 位 L110-112（重启稳定）。
- 下载 `GET /media/<id>?k=&dl=1` L596-653，ETag = size-mtime，`immutable` 长缓存 L635-648。
- 缩略图 `?w=` L605-630（本次刚加）：宽度夹 320~1200 按 80 取整 L609，`ensureThumb` L157-173 落 `media-thumbs\<id>-w<w>.jpg`，并发 2 L132-154，调 `make-thumb.ps1`（System.Drawing，Quality 80），仅 png/jpeg/webp/bmp L127；mime 只存内存 Map L99，老记录靠扩展名兜底 L607。实测 8,098,810B PNG → 196,837B JPEG。

### H. 任务管理机制
- 网页通道**没有任务概念**：tool 事件只进 `turn.tools`（上限 60 L423）与状态文件尾 8 条（L424/481），进程重启即丢。
- `acp-ws-status.json` 字段（L82/L88/L479-482）：`busy, startedAt, lastEventAt, turnId, replyChars, updatedAt, thought(尾1200字), tools[{t,id,title,status,detail}](尾8), source:"phone", pid`，1.5s 节流落盘 L96。
- worker 侧有完整模型但与网页无关联：`D:\Fairy\worker\home\task-ledger.mjs` 头注释 L26-30 → `storage\worker\tasks.json`（状态机 queued/running/blocked/done/failed/cancelled L38-45）+ `events.jsonl`（带 seq）；daemon 轮询 `POLL_MS=2000`（`daemon.mjs:65,2000`）。实测 `tasks.json` 字段 `id,status,lastActivity,elapsedMs,createdAt,updatedAt,budget{deadlineMs,maxRepeat},lastEvent{seq,kind,at},finishedAt,provider,model,result`；**最后更新 2026-11-18（已停更）**。

### I. 看板 live-view
- `D:\Fairy\wechat-acp-bridge\live-view.mjs`（1022 行），原生 http + 内联单文件 HTML（`PAGE` L634-850），端口 7077 / 0.0.0.0 L52-53。
- 数据源：三只 bot 的 bridge 日志 L23-48、`ledger\turns.jsonl` 尾 8 条 L309-315、inject pending/processing 计数 L317-325、`acp-ws-status.json` L331-336、`acp-ws.log` 兜底 L345-371、`config.json` 取 preset L162-171、adb screencap L620-631。
- 刷新：tick 2s L847、截图 5s L820，**无 WS**；日志按 offset 增量读 L267-306。
- 面板 L699-747：状态胶囊、bot 页签、模拟器屏幕、发消息框、最近动作、思考、工具调用、微信对话。
- 鉴权 `?k=` / cookie `lvk` / `x-live-token` L853-863，失败 12 次/10 分钟封 IP L864-879。
- **已有 JSON 端点（可直接喂给 App）**：`GET /api/state?bot=` L929-949（返回 `{ok, nowLocal, publicUrl, urlFile, bots[], cur}`）、`POST /api/send` L951-974、`GET /api/shot` L976-986、`GET /qr.png` L921、`/chat` 转发 L989+。

### J. 可复用 vs 必须新增

**可直接复用**
1. `/media/<id>` 稳定 id + ETag + immutable + `?w=` 缩略图（图片/文件传输零改动可用）。
2. ACP → delta / thought / tool 的事件映射逻辑（AgentAdapter 内部直接沿用）。
3. `acp-ws-status.json` 的 busy / startedAt / thought / tools 语义（做「Agent 状态」接口的现成数据源）。
4. `inject\pending` + `InjectionMonitor` 的原子队列模式（pending→processing→done/failed + 保鲜期 + 退避），可直接作为「Agent 主动消息 → 统一消息服务」的入口范式。
5. `turns.jsonl` 行格式与 `chat-history.md` 写入逻辑（保持她的大脑不变）。
6. worker 的 `tasks.json` + `events.jsonl`（带 seq）数据模型，可作为统一 tasks 表的设计参考。
7. live-view `/api/state`、`/api/send`、`/api/shot` —— **看板融入 App 不需要新后端**，App 直接调这三个端点即可。

**必须新增**
1. 持久化消息表 / 会话表（**完全不存在**；现有 history 会被截断：chat-history 保留 2000 行 L190-192，ledger 有 `_trim`）。
2. 消息唯一 id + seq/游标增量同步（**不存在**）。
3. 多会话（现在是单例 `sessionId` + 单例 `turn`）。
4. 设备表、设备级凭证、登录/刷新/撤销（**不存在**，只有共享口令）。
5. 推送与通知事件（**全仓 0 行相关代码**）。
6. Agent 主动文本消息通道（网页侧不存在）。
7. 取消按钮 / 停止当前回复的 UI（后端 `cancel` 已有）。
8. Markdown 渲染、语音输入、消息搜索、设置页（前端全部不存在）。

---

## 3. 与目标架构冲突 / 需注意的现有约束

1. **单会话单回合**：`turn` L311 / `sessionId` L309 单例，L720 并发直接拒绝。做多会话必须重构为「每会话一个 adapter 进程 + 每会话一个 turn」——**代价是 token 地板 ×N**（新会话头一步实测 42,376 prompt token，且 prompt 缓存为零）。
2. **文件当数据库且会截断**：chat-history 2000 行、ledger `_trim`，不能当消息表用；消息表必须独立（SQLite）。
3. **无 id / seq / 游标**：`hello` 全量重拉；离线补齐与去重无从谈起，必须新增 `seq` 与 `since` 语义。
4. **大量内存态**：media Map L99、`turn.tools`、`sentImages` L495、`toolNames`，重启即失。
5. **共享口令走 URL query**，且被看板拼进页面链接（live-view L917）—— 不适配多设备；需要新增设备级 access/refresh token，老口令只作为「登录时的一次性账号口令」。
6. **前端强依赖 hello 全量帧**（L593 清空重绘、busy 禁发 L552/568）—— 新旧协议必须并存，网页版不能被改坏。
7. **双通道写同一份 history**：网页与微信桥都 appendHistory / ledger，且 prompt 明令禁用 `send_wechat_*`（L291）—— 统一消息服务要处理写入竞争与「同一条回复两处落账」。
8. **无心跳**：隧道 / NAT 下易半开连接，App 侧必须自带 ping 与重连。
9. **端口实际 0.0.0.0**（代码默认 127.0.0.1），且由 live-view 反复拉起 —— 新服务若独立进程，需考虑被 live-view 覆盖或抢端口。
10. **b/c 实例无网页端**：`D:\Fairy2\tools`、`D:\Fairy3\tools` 不存在，多 Agent 需要先给它们各起一个 acp-ws（或让 App 走主实例 + 微信桥数据）。

---

## 4. Android 侧可行性（本机已具备）

- 工具链：`F:\workspace\.android-toolchain`（1.3G）—— Temurin JDK **21.0.12.1**、SDK `platforms/android-36`、`build-tools/35.0.0 + 36.0.0`、`cmdline-tools/latest`、Gradle wrapper 缓存；`F:\workspace\.gradle-home` 有依赖缓存。
- 参考工程：`F:\workspace\ai-phone\android`（Capacitor 混合应用，**AGP 8.13.0 / Gradle 8.14.3 / compileSdk 36 / minSdk 24**，已产出 `app/build/outputs/apk/debug/app-debug.apk`）——版本组合已被验证可用；本项目按任务书要求写**原生 Kotlin + Compose**，不复用其 WebView 壳。
- 网络：`dl.google.com` 200（0.31s）、`repo1.maven.org` 200（0.69s）、`services.gradle.org` 307 → Compose / Kotlin 依赖可拉。
- 磁盘：C 8.4G / D 61G / F 191G 可用 —— 工具链与工程都放 F 盘，不落 C 盘。

---

## 5. 建议的目标架构（供 Phase 1 落地）

```
Android App (Kotlin/Compose, Room, DataStore, OkHttp/Retrofit, FCM/厂商 Push)
   │  HTTPS + WSS（live.konb.dpdns.org）
   ▼
acp-ws 7317（现有进程内新增模块，不重写）
   ├─ /api/auth/*        设备级 access/refresh token（登录用现有口令换）
   ├─ /api/devices/*     设备注册 / 撤销 / push token 更新
   ├─ /api/conversations/* + /api/messages/*   SQLite 消息表（seq 游标）
   ├─ /api/tasks/*       任务表（由 turn + tool 事件派生）
   ├─ /api/files/*       复用现有 /upload + /media
   ├─ /ws                协议 v2：带 id/seq 的 message 事件 + 心跳；v1 帧继续发给网页版
   └─ AgentAdapter       抽象 sendMessage/receiveEvent/getHistory/getStatus/executeCommand/cancelTask/uploadFile
          └─ AcpCliAdapter（现有 codebuddy ACP 链，第一个实现）
   ▲
   │  Agent 主动消息：新增 /api/agent/push（本地）+ inject\pending 复用 → 先落 messages 表 → 再 WS 广播 + Outbox 推送
   ▼
推送服务（Phase 2）：notification_events + Outbox Pattern → PushProvider（个推 / 华为 / 小米 / OPPO / vivo / 荣耀）

看板：App 直接调 live-view 7077 的 /api/state、/api/send、/api/shot（无需新后端）
```

存储选型建议：**Node 24 内置 `node:sqlite`**（已实测可用，零依赖、无需原生编译），库文件 `D:\Fairy\storage\myclaw.db`；`chat-history.md` / `turns.jsonl` 继续照旧生成，保证她的大脑与微信桥不受影响。

---

## 6. 前置条件与风险

| 项 | 状态 | 说明 |
|---|---|---|
| Android 工具链 | ✅ 已具备 | F 盘 JDK21 + SDK36 + AGP 8.13 |
| 依赖网络 | ✅ 可达 | google maven / maven central 200 |
| 推送通道账号 | ❌ 缺 | 厂商开放平台或个推账号需**用户本人注册**（实名 + 应用签名 + 包名） |
| 真实设备 | ⚠️ 待确认 | 推送必须真机实测；需确认手机品牌以决定第一版接哪条通道 |
| 多会话 token 成本 | ⚠️ 红线 | 每会话独立 ACP session = 每轮 42k 地板起，缓存为零 |
| 现有网页版 | ✅ 必须保留 | 微信桥与网页共用 history/ledger，改动需向后兼容 |
| 微信下行静默限制 | ⚠️ 观察中 | 与本项目无关，但影响「用微信当通知兜底」的可行性 |

---

## 7. 与任务书要求的差距矩阵

| 任务书要求 | 现状 | 动作 |
|---|---|---|
| 登录 / refresh / 设备注册 / 撤销 | 无（共享口令） | 新增 |
| conversations / messages 表 + UUID + 游标 | 无 | 新增（node:sqlite） |
| tasks 表 + 进度/日志/暂停/取消 | 无（内存态 tool 列表） | 新增（由 turn 派生） |
| notification_events + Outbox | 无 | 新增（Phase 2） |
| 统一 API + 认证 + 校验 | 无 | 新增 |
| AgentAdapter 抽象 | 无（直接 spawn ACP） | 新增封装，ACP 作为首个实现 |
| Agent 主动消息进消息服务 | 网页侧无通道 | 新增 |
| WS 新消息/状态/任务/已读事件 | 部分（delta/thought/tool/busy/done），无 id/已读 | 扩展为 v2，v1 并存 |
| 图片/文件传输 | ✅ 已有（上传/下载/缩略图/ETag） | 直接复用 |
| Markdown / 代码块 / 语音 / 搜索 | 无 | App 侧实现 |
| 推送（国内厂商 / 聚合） | 无 | Phase 2，需账号 + 真机 |
| 看板 | ✅ 已有 JSON 端点 | App 侧直接对接 |
