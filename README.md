# MyClaw

个人 AI Agent 的手机原生客户端（Android，Kotlin + Jetpack Compose），对接自建的
acp-ws 统一消息服务。不是 WebView 套壳：聊天、任务、消息、设置四个原生页面，
WebSocket 实时流、离线游标同步、多会话共享同一个 Agent 大脑。

## 目录

```
android/    Android Studio 工程（Kotlin 2.0 + Compose Material 3 + Room + Retrofit）
backend/    服务端 MyClaw 模块（Node 24，node:sqlite，零依赖），挂在 acp-ws 上
docs/       接口规范（API_SPEC）、构建说明（BUILD）、配置说明（CONFIG）、项目分析（PROJECT_ANALYSIS）
tools/      本机辅助脚本（投递 APK、只读查库等）
```

## 快速开始

- 先配置本机路径：仓库不保存任何个人目录，复制 `.env.example` 为 `.env` 或直接
  设置 `FAIRY_HOME`，详见 `docs/CONFIG.md`。
- 客户端：见 `docs/BUILD.md`（工具链要求、`./gradlew assembleDebug`、安装与登录步骤）。
- 服务端：`backend/` 为嵌入模块，接入方式见 `backend/patch-server.mjs`、`docs/CONFIG.md`
  与 `docs/API_SPEC.md`；协议为 `/api/*` REST + `/ws/v2` WebSocket。

## 设计要点

- 共享大脑：所有会话共用同一个 ACP Agent 会话，UI 侧只做分组。
- 离线优先：服务端全局自增 `seq` 作为同步游标，客户端 Room 缓存 + 去重。
- 投递可靠：消息与通知事件同事务落盘（Outbox Pattern）。
- 凭证：登录用一次性共享口令换设备 access/refresh token，refresh 单次轮换；
  Android 侧 token 存 Keystore 加密，不写入明文。

## 说明

仓库不含任何服务器口令、设备凭证或密钥文件；推送（MiPush）为二期规划，
未包含第三方 SDK 凭据。
