# MyClaw

> 给你自己的 AI Agent 配一部手机：Android 原生客户端 + 共享大脑的实时消息服务。
> 不是 WebView 套壳，聊天、任务、消息、设置都是原生页面。

[![Platform](https://img.shields.io/badge/Android-10%2B-3DDC84?logo=android&logoColor=white)](#环境要求)
[![Kotlin](https://img.shields.io/badge/Kotlin-2.0-7F52FF?logo=kotlin&logoColor=white)](#技术栈)
[![Node](https://img.shields.io/badge/Node-24%2B-339933?logo=node.js&logoColor=white)](#服务端)
[![Protocol](https://img.shields.io/badge/MyClaw%20protocol-2-blue)](#接口一览)
[![Version](https://img.shields.io/badge/version-0.1.47-orange)](docs/BUILD.md)
[![CI](https://github.com/konb-hui/MyClaw/actions/workflows/ci.yml/badge.svg)](https://github.com/konb-hui/MyClaw/actions/workflows/ci.yml)

MyClaw 由两部分组成：

- **Android App**（`android/`）：Kotlin + Jetpack Compose，深色/浅色共 5 套主题，Room 本地缓存，断线也能翻历史。
- **服务端模块**（`backend/`）：嵌入到你已有的 acp-ws 服务里，提供设备登录、统一消息库、`/api/*` REST 与 `/ws/v2` WebSocket。

它解决的是同一件事：**你桌上跑着一个 ACP Agent（CodeBuddy / Qoder / OpenCode 等），人不在电脑前时，怎么用手机继续和她说话、看她干活、收提醒。**

---

## 目录

- [功能](#功能)
- [架构](#架构)
- [环境要求](#环境要求)
- [快速开始](#快速开始)
  - [1. 准备 Agent 机器](#1-准备-agent-机器)
  - [2. 部署后端模块](#2-部署后端模块)
  - [3. 准备访问地址（局域网或域名）](#3-准备访问地址局域网或域名)
  - [4. 构建并安装 App](#4-构建并安装-app)
  - [5. 登录与首次配置](#5-登录与首次配置)
- [配置项](#配置项)
- [接口一览](#接口一览)
- [目录结构](#目录结构)
- [测试](#测试)
- [安全设计](#安全设计)
- [已知限制](#已知限制)
- [常见问题](#常见问题)
- [版本记录](#版本记录)
- [文档](#文档)
- [License](#license)

---

## 功能

### 聊天

- [x] 原生聊天界面，WebSocket 实时流式回复，支持思考过程与工具调用卡片
- [x] 流式阶段就按她的换行分气泡，定稿前后显示一致；回答支持 Markdown（表格、代码块、链接、嵌套列表、任务清单）
- [x] 多会话 = 多个 UI 分组，**共享同一个 Agent 大脑**（不会把上下文翻倍烧 token）
- [x] 图片/文件发送、下载、图片双指缩放；APK 下载后可直接调起系统安装器
- [x] 附件下载后自动另存一份到手机公共「下载」文件夹（`Download`），文件管理器可见；已缓存的老附件点开时补存
- [x] 离线游标同步：服务端全局 `seq` 做游标，Room 去重落库，断线重连补齐
- [x] 发送确认（`client_msg_id` 去重）、超时可重试，消息不会静默丢

### 任务

- [x] 任务列表、状态（进行中 / 完成 / 出错 / 待恢复）
- [x] 取消、恢复任务；工具调用与事件时间线
- [x] 前台「干活中」状态、看板实例状态汇总

### 生图

- [x] 「生图」页签：任务提示词、负面词、阶段、实时进度、模型、尺寸；进行中可一键停止
- [x] 手动新建生图：自定义提示词/负面词/模型/尺寸/步数/CFG/种子；模型按画质排序、下拉选择并记住上次
- [x] 任务分「我的生图 / 其他来源」两栏；MyClaw 建的任务可「重新生成」（同 id 覆盖、换新种子）
- [x] 成图卡片与详情预览、看图/下载；提示词与负面词一键复制、长按选择
- [x] 任务记录永久保存；后端代理 `/api/image/*`，配置路径走 `IMAGE_API_CONFIG`（不写死本机路径）

### 小说工作室

- [x] 书架与作品详情：作品状态、字数、章节列表，入口「长篇记忆」「研究与学习」「持续成长」
- [x] 企划（Bible）多版本：世界观、人物档案、人物关系、主线、分卷与章节大纲、时间线、伏笔、叙事视角、写作风格与红线；卡片式可读排版，大纲按卷分组
- [x] 章节正文：AI 写章（当前需切在 OpenAI 兼容 API 通道；共享 ACP 会话有 busy 锁，留 `novelAi` 一次性推理注入口）、阅读器、段落批注
- [x] 局部修改安全闸：AI 若改丢选区之外的正文直接拒收，保住原稿
- [x] 版本历史：每次写作/润色/编辑/恢复都生成新版本，不覆盖原稿，可查看与恢复；附纯汉字字数统计
- [x] Skill 库：发现/安装/启用/停用/升级/卸载，路径穿越与未批准的可执行插件一律拦截
- [x] 创作工具：连贯性分级检查（只出报告，绝不擅改正文）、伏笔追踪、时间线、自动摘要
- [x] 研究与学习：研究资料（来源/作者/授权状态可追溯，单次摘录 ≤3000 字）、技法卡库、写作成长记录（反馈分为长期偏好/作品专属/章节临时/通用经验）
- [x] 学习审批与审计：归纳只停在候选；应用经验、覆盖核心 Skill、删除重要资料需确认，变更留审计可回滚
- [x] 持续成长：写作质量评估（只出报告）、Skill 自动测试、多模型写作对比（采纳才写成新版本）、Dreaming 式后台整理（只给候选建议）、长期成长记录与快照
- [x] Literary Engine：与 novel-workshop 共用一套文学规则（唯一权威源在 novel-workshop，本地规则包在 `backend/literary-engine/`，含版本/源 commit/哈希清单）；所有小说 AI 入口经统一 Prompt Compiler 按任务注入规则（写作/润色/审查规则组合不同），生成后机检分级只报告不改正文；普通聊天不加载。按小说项目自动选 profile（《忘川》→wangchuan、其他→default、项目可配置 `literary_profile`）；常识与逻辑七维专项审查入口 `POST /api/novels/:id/commonsense-review`，作者逐项确认（confirmed）前绝不改正式正文；规则包损坏时小说请求 fail-closed、普通聊天不受影响；每次请求留结构化记录（不含正文）。更新规则：`npm run literary:sync`（需 novel-workshop 检出，`NOVEL_WORKSHOP_DIR` 可指定路径，文件级安全同步保留额外文件），校验：`npm run literary:verify`
- [x] 长篇小说记忆系统（Phase 1）：独立于模型的本地结构化记忆（人物/状态/关系/事件/世界规则/地点/物品/组织/伏笔/章节摘要/人物认知），每条可追溯到章节版本与原文证据；章节保存后后台自动提取（失败重试不影响正文，改稿旧记忆只标 stale 不删除）；低风险自动接受、中风险暂存审核、高风险必须确认，冲突单独记录绝不自动废弃旧设定；写作前按任务用 FTS5 + 结构化 SQL + 人物状态/规则/伏笔多路召回并按优先级组装有限长度上下文；快照采用增量记录 + 周期完整快照；长章节按段落重叠分块提取；App 内「长篇记忆」页提供总览/人物/时间线/伏笔/审核/搜索

### 通知与后台

- [x] App 在后台收到她的新消息 / 任务完成时弹出系统通知
- [x] 震动开关（微信式提醒），按通知渠道拆分以适配 Android 8+ 的渠道不可变限制
- [x] 前台服务（specialUse）+ 开机自启 + 电池优化白名单入口
- [x] 「最近提醒」时间与「测试通知」自检，方便排查小米/澎湃克后台
- [ ] 厂商推送（MiPush 等）离线必达：二期，需要厂商账号

### 大脑与 CLI

- [x] 设置页直接切换大脑：**已装的 CLI 一键切换**（启动时自动识别 CodeBuddy / OpenCode）
- [x] CLI 通道与 OpenAI 兼容 API 通道二选一；可填自定义 CLI 命令与参数
- [x] 模型切换（CodeBuddy 给出有效模型 id 列表）、适配器空闲时自动重启生效
- [x] 适配器真实运行状态回报（运行中 / 未启动 / 待重启）

### 她的设定与工具

- [x] 查看 / 编辑她的设定文件（默认 `AGENTS.md`），保存前自动备份、原子写入
- [x] 她正在干活时拒绝保存（409），避免改到一半的提示词
- [x] 已安装 Skills 清单（名称、描述、来源目录）
- [x] 已连接 MCP 服务器清单（名称、传输方式、目标），**不暴露任何 header / token**

### 外观与安全

- [x] 5 套主题：炭火、深海、暮紫、松林、白昼，即时切换并持久化
- [x] 登录口令只用来换设备令牌，access / refresh 存 Android Keystore
- [x] 服务端只存 `sha256(token)`；刷新令牌单次轮换；设备可单独撤销

---

## 架构

```
┌──────────────────────────┐        HTTPS /api/*        ┌──────────────────────────────┐
│   Android App (Kotlin)   │  ───────────────────────▶  │  acp-ws (Node, 默认 7317)     │
│  Compose · Room · OkHttp │                            │  ├─ myclaw/  ← 本仓库 backend │
│  DataStore · Keystore    │  ◀───────────────────────  │  │   login / messages / sync │
└──────────────────────────┘      WSS /ws/v2            │  │   tasks / files / brain   │
                                                        │  │   agent persona/inventory │
                                                        │  └─ adapter 子进程           │
                                                        │        │ ACP (stdio JSON-RPC) │
                                                        │        ▼                      │
                                                        │  CodeBuddy / Qoder / OpenCode │
                                                        │  工作目录：AGENTS.md、skills、 │
                                                        │  MCP 服务器、memory.md …       │
                                                        └──────────────────────────────┘
                                                                  ▲
                                                                  │ 网页版 / 看板（可选）
```

- 所有 UI 会话共用一个 ACP session；每条消息带 `conversation_id`，只在 UI 侧分组。
- 通知事件与消息同事务写入 Outbox（`myclaw-push/`），由推送 watcher 投递，避免「先推后落库」丢事件。
- App 与网页版可以同时在线，消息、任务、已读状态共享同一个库。

---

## 环境要求

| 组件 | 要求 | 说明 |
| --- | --- | --- |
| 一台常开的服务器 | Windows / Linux 均可 | 跑着你的 Agent CLI；Windows 上建议配计划任务保活 |
| 已有 acp-ws | Node **24+** | 本项目是它的扩展模块，不是独立聊天服务器；依赖宿主已有的 `ws` |
| Agent CLI | 支持 ACP（stdio JSON-RPC） | 例如 CodeBuddy、Qoder、OpenCode；至少装一个并确认能跑 |
| 手机 | Android **10+**（minSdk 29） | 小米/澎湃需要在系统里放行自启动与省电限制 |
| 域名（可选） | 任意可用的 HTTPS 域名 | 只在**外网访问**时需要；同一 WiFi 可以直连局域网 IP |

> 没有现成的 acp-ws？先按你所用 ACP 客户端的文档把服务跑起来，再回来接 MyClaw。

---

## 快速开始

### 1. 准备 Agent 机器

确认三件事：

1. Agent CLI 能在服务器上直接启动（例如 `codebuddy --acp --acp-transport stdio`）。
2. 有一个「她的工作目录」，里面有 `AGENTS.md`（设定）、可选的 `memory.md`、`skills/`、`.mcp.json`。
3. acp-ws 已经在跑，`GET http://127.0.0.1:7317/api/health` 返回 `{"ok":true,"service":"myclaw",...}`。

### 2. 部署后端模块

仓库不保存任何本机路径。把下面命令里的 `$FAIRY_HOME` 换成你放 acp-ws 的目录（示例：`/srv/fairy`、`D:/Fairy`）：

```bash
# 1) 克隆
git clone https://github.com/konb-hui/MyClaw.git
cd MyClaw

# 2) 后端模块放进 acp-ws 的 myclaw/ 子目录
mkdir -p "$FAIRY_HOME/tools/acp-ws/myclaw"
cp backend/*.mjs "$FAIRY_HOME/tools/acp-ws/myclaw/"

# 3) 给宿主的 server.mjs 打补丁（先预览，再 --apply；会自动备份）
export FAIRY_HOME=/srv/fairy          # Windows: export FAIRY_HOME="D:/Fairy"
node backend/patch-server.mjs
node backend/patch-server.mjs --apply
node backend/patch-brain-cli.mjs
node backend/patch-brain-cli.mjs --apply
node backend/patch-brain-status.mjs
node backend/patch-brain-status.mjs --apply

# 4) 重启 acp-ws / live-view，确认健康检查
curl http://127.0.0.1:7317/api/health
```

说明：

- 补丁脚本在 `server.mjs` 版本不匹配时会直接退出，不会写半截文件，可用 `ACP_WS_SERVER` 指定路径。
- 如果系统里用了 live-view（7077 看板），请重启它，让它重新拉起 7317；不要用 `restart-when-idle.mjs` 拉一个**不受监管的孤儿进程**。
- 登录口令在 `$FAIRY_HOME/storage/acp-ws-token.txt`，App 登录时填这个，**不要把口令提交到任何地方**。

### 3. 准备访问地址（局域网或域名）

**A. 同一 WiFi（最简单）**

手机和电脑同一局域网，App 登录页填：

```
http://192.168.1.23:7317
```

纯 IP 会自动按 `http` 处理，适合 debug 包。Release 包默认禁止明文 HTTP。

**B. 外网访问（需要域名）**

服务端只监听 HTTP/WS。外网访问必须有一层 HTTPS 反向代理或隧道，并且 **WebSocket 要透传升级头**：

<details>
<summary>Cloudflare Tunnel（推荐，不开放端口）</summary>

```yaml
# ~/.cloudflared/config.yml
tunnel: <你的-tunnel-id>
credentials-file: /root/.cloudflared/<tunnel-id>.json
ingress:
  - hostname: myclaw.example.com
    service: http://127.0.0.1:7317
  - service: http_status:404
```

```bash
cloudflared tunnel run <tunnel-name>
```

App 里填 `https://myclaw.example.com`（会自动走 `wss://.../ws/v2`）。
</details>

<details>
<summary>Caddy</summary>

```caddyfile
myclaw.example.com {
    reverse_proxy 127.0.0.1:7317
}
```

Caddy 会自动处理 WebSocket 升级与证书。
</details>

<details>
<summary>Nginx</summary>

```nginx
server {
    listen 443 ssl;
    server_name myclaw.example.com;
    # ssl_certificate ...; ssl_certificate_key ...;

    location /api/ {
        proxy_pass http://127.0.0.1:7317;
        proxy_set_header Host $host;
    }

    location /ws/v2 {
        proxy_pass http://127.0.0.1:7317;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_read_timeout 3600s;
    }
}
```
</details>

> 如果同一域名还要给 7077 看板用，按路径分流即可：`/api/*` 与 `/ws/v2` 去 7317，其余去 7077。
> 隧道/反代只负责传输，口令校验仍在 MyClaw 内完成。

### 4. 构建并安装 App

需要 JDK 21、Android SDK Platform 36。详见 [docs/BUILD.md](docs/BUILD.md)。

```bash
cd android
JAVA_HOME="<你的 JDK 21 路径>" \
GRADLE_USER_HOME="<你的 Gradle 用户目录>" \
./gradlew assembleDebug --console=plain
```

产物：`android/app/build/outputs/apk/debug/app-debug.apk`（约 60 MB，debug 未压缩）。
传到手机安装，或 `adb install -r app-debug.apk`。

### 5. 登录与首次配置

1. 打开 App，填服务器地址与口令（`acp-ws-token.txt`），设备名默认取手机型号。
2. 进入 **设置 → 通知**：
   - 允许通知权限；
   - 点「把本应用加入电池白名单」；
   - 小米/澎湃再去系统设置允许「自启动」、省电策略选「无限制」、最近任务里锁定本应用；
   - 点「测试通知」，确认通知栏能弹、手机能震。
3. **设置 → 她的大脑**：确认列表里出现 CodeBuddy / OpenCode 等已装 CLI，点一下即可切换。
4. **设置 → 她的设定**：能看到 `AGENTS.md` 内容与备份；改动保存后，她的**下一轮**对话生效。
5. **设置 → 技能与工具**：核对已安装的 Skills 与 MCP 服务器是否齐全。

---

## 配置项

后端模块全部通过环境变量配置，默认值不会写死任何本机路径：

| 变量 | 默认 | 说明 |
| --- | --- | --- |
| `MYCLAW_AGENT_HOME` | `$FAIRY_HOME/chat-bot` → 模块上三级 `/chat-bot` → 当前目录 | 她的工作目录（`AGENTS.md`、skills、`.mcp.json` 所在处） |
| `MYCLAW_PERSONA_FILE` | `$MYCLAW_AGENT_HOME/AGENTS.md` | 设定文件路径，必须是单文件 |
| `MYCLAW_BRIDGE_CONFIG` | `$FAIRY_HOME/wechat-acp-bridge/config.json` → 模块上三级同名文件 | bridge 配置，用于自动识别已装 CLI |
| `ACP_WS_MYCLAW_DB` | `$FAIRY_HOME/storage/myclaw.db` | 消息/设备/任务库（`node:sqlite`） |
| `ACP_WS_MYCLAW_PUSH` | `$FAIRY_HOME/storage/myclaw-push` | 通知 Outbox 目录 |
| `FAIRY_HOME` | 无 | 工具脚本与相对默认路径的根目录 |

App 不需要这些变量：服务器地址在登录页填，其余都在设置里改。

完整说明（补丁脚本、`myclaw.config.json`、只读查库工具）见 [docs/CONFIG.md](docs/CONFIG.md)。

---

## 接口一览

认证：`Authorization: Bearer <access_token>`；WebSocket 用同一令牌。详细结构见 [docs/API_SPEC.md](docs/API_SPEC.md)。

| 分类 | 端点 | 说明 |
| --- | --- | --- |
| 健康 | `GET /api/health` | 无需鉴权，`service=myclaw`、`latest_seq` |
| 认证 | `POST /api/auth/login` | 共享口令换设备 access/refresh |
|  | `POST /api/auth/refresh` | 单次轮换 refresh |
|  | `POST /api/auth/logout` | 撤销当前 access |
| 设备 | `GET/POST /api/devices*` | 设备列表、注册推送令牌、撤销 |
| 会话 | `GET/POST/PATCH /api/conversations*` | 分组会话 |
| 消息 | `GET/POST /api/conversations/{id}/messages*` | 历史、发送、已读 |
| 同步 | `GET /api/sync` | 按 `after_seq` 增量拉消息与任务 |
| 实时 | `WS /ws/v2` | `hello` / `delta` / `thought` / `tool` / `message` / `task.event` / `agent.status` |
| 任务 | `GET/POST /api/tasks*` | 列表、详情、取消、恢复 |
| 文件 | `POST /api/files/upload`、`GET /media/{id}` | 上传与媒体（缩略图/原图） |
| 大脑 | `GET /api/brain`、`POST /api/brain/active|apply|clis|providers` | CLI/API 通道、模型、适配器状态 |
| 智能体状态 | `GET /api/agent/status` | 是否在忙、思考摘要、工具调用 |
| 设定 | `GET/POST /api/agent/persona` | 读/写 `AGENTS.md`，写前备份、忙时 409 |
| 工具清单 | `GET /api/agent/inventory` | Skills + MCP，不含凭据 |
| 看板（可选） | `GET/POST /api/dashboard/*` | 代理 7077，看板不在时优雅降级 |

---

## 目录结构

```
MyClaw/
├── android/                     Android Studio 工程
│   └── app/src/main/java/com/myclaw/app/
│       ├── data/                Api、Room、DataStore、ChatRepository
│       ├── ui/                  chat / tasks / messages / imagejobs / novel / settings / login / theme
│       ├── AppViewModel.kt      页面状态与操作
│       ├── Notify.kt            通知渠道（震动/静音拆分）
│       ├── RealtimeService.kt   前台服务，保活 /ws/v2
│       └── BootReceiver.kt      开机与覆盖安装后拉起服务
├── backend/                     acp-ws 扩展模块（零 npm 依赖，仅用宿主已有的 ws）
│   ├── index.mjs                装配入口
│   ├── http.mjs                 REST 路由
│   ├── ws2.mjs                  /ws/v2
│   ├── service.mjs              消息/任务/通知钩子
│   ├── store.mjs / db.mjs       SQLite 与查询
│   ├── auth.mjs                 设备令牌
│   ├── brain.mjs                大脑（CLI/API）与适配器切换
│   ├── presets.mjs              自动识别已装 CLI
│   ├── agentapi.mjs             她的设定 / Skills / MCP 清单
│   ├── novel*.mjs               小说工作室（存储/工具/学习/成长/长篇记忆）
│   └── patch-*.mjs              给宿主 server.mjs 打补丁
├── docs/                        API_SPEC / BUILD / CONFIG / PROJECT_ANALYSIS
├── tools/                       本机辅助脚本（投递 APK、只读查库）
└── dist/                        本地构建产物（不入库）
```

---

## 测试

后端自测不碰真实服务（临时端口 + 假 Agent + 临时库）：

```bash
cd backend
node test-literary.mjs     # Literary Engine：规则包校验/任务注入/API 与 ACP 组装/普通聊天隔离
node test-store.mjs        # 存储层：57 项
node test-segments.mjs     # 分段器边界：25 项（围栏/缩进代码/引用/超长行）
node test-reliability.mjs  # 一轮回复原子性：16 项（回滚/通知/广播失败）
node test-e2e.mjs          # 端到端：93 项（认证/权限/同步/断线/多设备/老协议回归）
node test-brain.mjs        # 大脑切换与适配器状态
node test-novel.mjs        # 小说工作室：企划/章节/版本/批注/连贯性/Skill/研究/成长
node test-novel-memory.mjs # 长篇小说记忆：数据/提取/冲突/检索/版本重建/50 章长篇模拟/HTTP
node test-novel-memory-live.mjs # 可选：真实模型调用集成验证（未配通道时 SKIP）
```

Android：

```bash
cd android
./gradlew testDebugUnitTest   # 同步/草稿状态机/分段一致性单测
./gradlew assembleDebug
./gradlew lintDebug           # 0 error
```

CI：`.github/workflows/ci.yml` 在每次 push 和 PR 上跑 Node 24 后端全部自测 + JDK 21 的
`testDebugUnitTest` / `lintDebug` / `assembleDebug`；不需要真实 Agent、API Key 或线上服务，
也不会发布 APK。

---

## 安全设计

- **口令不落盘**：共享口令只用于换取设备令牌；服务端存 `sha256(token)`，不存明文。
- **令牌在 Keystore**：Android 侧 access/refresh 用 EncryptedSharedPreferences（Keystore 主密钥）。
- **设备可撤销**：`DELETE /api/devices/{id}` 后该设备所有令牌立即失效。
- **设定写入保护**：只接受白名单文件、写前备份、临时文件 + 原子替换、忙时拒绝。
- **清单最小化**：Skills/MCP 接口只回名称/传输/目标，不返回 `env`、header、token。
- **仓库零凭据**：不含口令、token、证书或厂商 SDK 密钥；`.env`、`storage/` 均不入库。
- **传输**：外网访问走 HTTPS/WSS；Release 包禁止明文 HTTP。

---

## 已知限制

- **厂商推送尚未接入**：进程被系统杀掉期间收不到提醒；重新打开 App 会补拉并最多补发一次 30 分钟内的提醒。要做到微信那种「离线必达」需要 MiPush/FCM 等通道。
- **同一时刻只允许一轮**：沿用 ACP 单会话约束，忙时再发消息会 409。
- **多会话不隔离上下文**：这是刻意设计（共享大脑，省 token）。
- **仅 Android**：没有 iOS / Web 客户端；网页版是同一个 acp-ws 的页面，不是本仓库。
- **debug 包体积大**：未开 R8，Release 需自备签名并开启压缩。
- 主题里的登录页是独立视觉，暂不跟浅色主题走。

---

## 常见问题

**登录提示「口令不对」**
填的是 `$FAIRY_HOME/storage/acp-ws-token.txt` 的内容；注意不要带换行，也不要用设备 token 代替口令。

**能登录但实时通道一直「连接中/离线」**
反向代理没透传 WebSocket。检查 `/ws/v2` 的 `Upgrade` / `Connection` 头，或换成 Cloudflare Tunnel / Caddy。

**后台收不到通知**
按顺序排查：通知权限 → 电池白名单 → 厂商自启动/省电策略 → 「测试通知」。小米上把 App 从最近任务里划掉后，本地提醒会等下次拉起，属系统限制。

**切到 OpenCode 后回复报模型错误**
OpenCode 的模型由它自己的配置决定，不要在 MyClaw 里给它塞 CodeBuddy 的模型名。

**CodeBuddy 选 `hy4free` 报错**
模型 id 必须完整：免费档是 `hy4flash-free`，不是 `hy4free`。设置里已给出有效列表。

**改了设定什么时候生效**
她**下一轮**对话读取新文件；正在进行的回合不会中途换提示词（保存也会被 409 拒绝）。

**`/api/agent/persona` 返回 503**
宿主的 `server.mjs` 还没打补丁或没重启；确认 `myclaw/agentapi.mjs` 已在目录里并重启 7317。

---

## 版本记录

| 版本 | 内容 |
| --- | --- |
| 0.1.47 | 阅读器改为整章只读文本框，支持跨多段自由拖选，选中即出现底部操作条（复制 / 加批注 / AI 改这段）；保存准确字符起止与前后文锚点，跨段局部改写及超长选区通过安全闸且选区外正文逐字符保留；补 Android 与后端回归测试 |
| 0.1.46 | 连贯性检查的设定/人物档案/大纲/章节大纲改由 AI 直接修订：AI 返回结构化修改，后端校验原文片段唯一命中后落库；企划生成新版本保留旧版，人物/大纲/章节大纲记录改动前后；校验失败整条拒收不改文档；需手动条目可再点 AI 处理；补后端回归测试 |
| 0.1.45 | 检查项处理状态清晰化：无正文等条目给明确原因，每条显示待处理/已处理/需手动/已忽略，已处理带新版本号，报告头显示各类计数 |
| 0.1.44 | 连贯性检查改后台任务并带阶段/百分比进度；检查后每条可让 AI 修订或忽略，整份报告可一键修订并生成新版本（旧版保留可回退，空/截断结果拒收）；schema v9 新增连贯性任务表；补后端与 Android 单测 |
| 0.1.43 | 大脑支持对话/小说双通道：对话可继续用 CLI 也可切 OpenAI 协议，小说写作（写章、批注、连贯性检查、记忆提取）可单独选 OpenAI 兼容 API，互不影响；小说默认跟随对话；新增 `POST /api/brain/novel_active` 与 `novel_active`/`novel_runtime` 状态；删除供应商自动回退跟随，刷新模型同步校正；App 设置页新增「小说通道」选择区；补后端与 Android 单测 |
| 0.1.42（二轮修复） | 记忆系统增量修复（schema v8）：重建旧章节时按证据恢复 stale 记忆并保留新旧来源、章节摘要重绑；快照改为增量记录 + 周期完整快照（可恢复时间点、保留策略，200 章仅 4 个完整快照）；检索候选集改为 FTS5 + 结构化 SQL + 人物状态/规则/伏笔多路召回，去掉 2000 条上限；超过 24000 字符的长章节按段落重叠分块提取、任一块失败安全重试不误报成功；补 v7→v8 迁移、200 章规模、3203 条记忆检索、31420 字符长章分块等回归测试并接入 CI |
| 0.1.42 | 长篇小说记忆系统 Phase 1：新增 7 张记忆表 + FTS5（schema v7 向前兼容迁移）；章节保存后台提取 + 原文证据校验 + 低/中/高风险审核与冲突记录 + 改稿 stale/依赖标记/重建任务；写作前按任务检索并注入有限长度记忆上下文（保留章节来源）；App 新增「长篇记忆」页（总览/人物/时间线/伏笔/审核/搜索，支持接受/拒绝/手改）；补 Mock 回归与 50 章模拟测试并接入 CI，另附真实模型集成验证脚本 |
| 0.1.40 | 小说工作室代码审查修复：局部修改安全闸（选区精确偏移/半句选区/空行分段/重复文本歧义拒绝/选区外逐字符校验，移除 80% 保留率）；写作真实注入启用 Skill 内容并按任务筛选、区分全局/作品专属；写章返回 revision task ID、App 按 task done/failed 判定并保留旧稿；研究资料嵌套文本计入 3000 字、unknown 授权默认禁分析需用户确认；旧版本批注冲突默认拒绝并可明确基于旧版建分支；小说测试接入 CI 并补 HTTP API 与 Android 单测；schema v6 向前兼容迁移 |
| 0.1.41 | 生图记录支持删除：App「我的生图」与「其他来源」都能删单条记录（含结果图文件），进行中的任务需先停止；后端补 `DELETE /api/image/jobs/{id}` 代理与生图服务删除接口 |
| 0.1.39 | 附件下载后自动另存一份到手机公共「下载」文件夹（`Download`），文件管理器可见；已缓存的旧附件点开时补存 |
| 0.1.38 | 小说企划与人物档案改为可读排版（卡片化、标签+内容，不再直接显示原始 JSON 与 `
`）；大纲按卷分组；修正作品详情章节计数一直显示 `0/0` |
| 0.1.37 | 生图提示词与负面词支持一键复制、长按选择 |
| 0.1.36 | 小说工作室 Phase 4：写作质量评估（只报告）、Skill 自动测试、多模型写作对比（采纳才成新版本）、Dreaming 式后台整理（只给候选）、长期成长记录与快照；同步 App versionName/versionCode |
| 0.1.35 | 小说工作室 Phase 3：研究与学习（研究资料/技法卡库/写作成长记录与反馈分类/Skill 改进草稿与自测清单/审批、审计与回滚） |
| 0.1.34 | 小说工作室 Phase 2：Skill 库（安装/启用/停用/升级/卸载，路径穿越与未批准插件拦截）、连贯性分级检查、伏笔追踪、时间线、自动摘要 |
| 0.1.33 | 小说工作室 Phase 1：书架/企划/人物与世界观/分卷大纲/AI 写章/阅读器/段落批注/局部修改安全闸/版本管理 |
| 0.1.32 | 发消息直走 REST 并在确认后启动状态轮询；兼容数字 `turn_id`；重连同步移入后台 |
| 0.1.30 | 生图任务分「我的生图 / 其他来源」两栏可切换；MyClaw 建的图可「重新生成」（同 id 覆盖、换新种子）。后端加生图代理路由（列表/详情/停止/重新生成/提交/模型），配置路径走 `IMAGE_API_CONFIG` 环境变量，不写死本机路径 |
| 0.1.29 | 新建生图弹窗：模型按画质排序、改为下拉选择、记住上次所选模型 |
| 0.1.28 | 手动新建生图入口（自定义提示词/负面词/模型/尺寸等），进度、看图、下载齐；生图任务记录改为永久保存 |
| 0.1.27 | 生图页卡片与详情显示成图，可查看/下载 |
| 0.1.26 | 新增「生图」页签：任务提示词、阶段、实时进度、模型、尺寸；进行中可一键停止 |
| 0.1.25 | 锚域名自动发现直连地址；记住口令；消息撤回；大文件流式上传 |
| 0.1.23 | 大图预览改用 1200px 高清并先铺缩略图；补齐 CodeBuddy 18 个模型；兼容客户端 `api_key` 字段 |
| 0.1.22 | 流式收尾可靠性：延迟清理带轮次 generation，旧轮次定时器不再误清下一轮草稿；整页消息 reconcile 改为 Room `@Transaction` 原子替换 pending；补 Room In-Memory 集成测试；同步不再吞掉 `CancellationException`；修复 OpenAI 协议 API Key 保存（兼容客户端 `api_key` 字段） |
| 0.1.21 | 聊天状态一致性：流式草稿统一判定（同一会话 + 同一 `stream_id` + 旧回合延迟消息保护），多会话同步不再误清草稿；补同步/落库集成测试、前后端共用分段样例；刷新按会话取真正最新 N 条；新增 GitHub Actions |
| 0.1.20 | 修复「完成时出现重复消息」：残留的流式草稿只在干活时显示、按 `stream_id` 整段重置，她中途发图/文件不再把草稿截断 |
| 0.1.19 | 流式回复实时按换行分气泡，规则与定稿分段一致，不再「干活时挤成一坨、干完才拆开」 |
| 0.1.18 | 刷新只拉最新一批、去掉消息总数；Markdown 渲染增强（表格横向滚动、可点击链接、嵌套列表、任务清单、删除线等） |
| 0.1.17 | CLI 预设直接带可选模型：CodeBuddy 8 档、Qoder 2 档、OpenCode 启动时跑 `opencode models`（本机 44 个），App 设置里点选即可；新增 Qoder 预设 |
| 0.1.16 | 可靠性修复：冷启动历史同步补扫（游标不再被本地最大 seq 污染）；一轮回复整轮原子落库后再广播；分段器补 ~~~/缩进代码/多行引用/超长行保护；补齐分页、断线、多设备回归测试 |
| 0.1.15 | 她的换行就是消息边界：服务端一行落一条，App 不再拆句；一轮只推一次通知 |
| 0.1.14 | 发送后收键盘；思考在正文流式期间不再消失；长回复按段落拆泡（已在 0.1.15 撤掉） |
| 0.1.13 | 修 lint 的 MissingPermission；「最近提醒」只在通知真弹出后更新；设定备份同秒不覆盖 |
| 0.1.12 | 5 套主题；震动开关与电池白名单；开机自启；她的设定查看/编辑；Skills/MCP 清单；CLI 一键切换 |
| 0.1.11 | 前台服务保活实时通道，后台/重启后补发消息与任务通知 |
| 0.1.10 | 大脑切换状态可查、可手动重启适配器；刷新重连通道 |
| 0.1.9 | 图片双指缩放、刷新加载态、后台本地通知、设置里切换 CLI/API 大脑 |

---

## 文档

- [docs/BUILD.md](docs/BUILD.md) —— 构建、安装、签名
- [docs/CONFIG.md](docs/CONFIG.md) —— 环境变量、补丁脚本、本机路径
- [docs/API_SPEC.md](docs/API_SPEC.md) —— REST / WS 协议细节
- [docs/PROJECT_ANALYSIS.md](docs/PROJECT_ANALYSIS.md) —— 架构取舍与项目分析

---

## License

本项目暂未添加开源许可证（All rights reserved）。个人使用、学习、二次开发请保留出处；如需商用请先联系作者。
