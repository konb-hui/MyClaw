# 配置说明（环境变量）

仓库里不保存任何本机路径、口令或设备凭证。所有脚本用到的本机位置都通过环境变量读取：

- `backend/patch-server.mjs`：给 acp-ws 打 MyClaw 补丁
- `tools/announce-apk.mjs`：把 APK 投递到手机聊天框
- `tools/check-import.mjs` / `tools/check-myclaw-db.mjs`：只读查看消息库

Android 客户端不需要这些变量：服务器地址在 App 登录页填写，见 [BUILD.md](BUILD.md)。

## 从零开始

1. 准备一台已部署 acp-ws（默认 7317）的机器，Node 24+。`FAIRY_HOME` 指向包含
   `tools/acp-ws/server.mjs` 和 `storage/` 的目录。
2. 复制配置模板并改成自己的路径：

   ```bash
   cp .env.example .env
   # 编辑 .env，把 FAIRY_HOME 改成实际目录
   ```

3. 把后端模块放进 acp-ws 的 `myclaw/` 子目录（`server.mjs` 里 import 的就是它）：

   ```bash
   mkdir -p "$FAIRY_HOME/tools/acp-ws/myclaw"
   cp backend/*.mjs "$FAIRY_HOME/tools/acp-ws/myclaw/"
   ```

4. 先预览补丁，再应用（会自动备份 `server.mjs`）：

   ```bash
   node backend/patch-server.mjs
   node backend/patch-server.mjs --apply
   ```

5. 大脑切换补丁（让设置里换 CLI / 模型能真正重启 adapter，并回报适配器真实状态；可重复执行，已打过会跳过）：

   ```bash
   node backend/patch-brain-cli.mjs
   node backend/patch-brain-cli.mjs --apply
   node backend/patch-brain-status.mjs
   node backend/patch-brain-status.mjs --apply
   ```

6. 重启 acp-ws，确认 `GET /api/health` 正常。
7. 按 [BUILD.md](BUILD.md) 构建 Android App，在登录页填服务器地址和共享口令。

如果 `server.mjs` 与补丁适配的版本不一致，第 3 步会提示锚点找不到并退出，不会改动文件。

## 配置方式（按优先级）

1. **环境变量**：直接 `export` / `set`，最优先。
2. **仓库根目录 `.env`**：脚本启动时会自动加载（Node 20.12+ 的 `process.loadEnvFile`）。
3. **`myclaw.config.json`**：不想用 `.env` 时，放一个 JSON：

   ```json
   { "fairyHome": "D:/Fairy" }
   ```

`.env` 和 `myclaw.config.json` 都已加入 `.gitignore`，不会被提交。

## 变量表

| 变量 | 必填 | 说明 |
| --- | --- | --- |
| `FAIRY_HOME` | 工具脚本必填 | Fairy 数据目录。该目录下应有 `tools/acp-ws/server.mjs`、`storage/`、`wechat-acp-bridge/` 等。 |
| `MYCLAW_CONFIG` | 否 | 自定义 `myclaw.config.json` 的路径。 |
| `ACP_WS_SERVER` | 否 | 直接指定要打补丁的 `server.mjs` 路径，优先于 `FAIRY_HOME/tools/acp-ws/server.mjs`。 |
| `ACP_WS_MYCLAW_DB` | 否 | 消息库路径，默认 `$FAIRY_HOME/storage/myclaw.db`。 |
| `ACP_WS_MYCLAW_PUSH` | 否 | 推送 Outbox 目录，默认 `$FAIRY_HOME/storage/myclaw-push`。 |
| `ACP_WS_LIVEVIEW` | 否 | 看板地址，默认 `http://127.0.0.1:7077`。 |
| `ACP_WS_LIVEVIEW_TOKEN` | 否 | 看板口令文件路径，默认 `$FAIRY_HOME/storage/.live-view-token`。 |
| `MYCLAW_AGENT_HOME` | 否 | 她的工作目录（`AGENTS.md`、`skills/`、`.mcp.json`）。默认依次尝试 `$FAIRY_HOME/chat-bot`、模块上三级 `/chat-bot`、当前目录。 |
| `MYCLAW_PERSONA_FILE` | 否 | 设定文件完整路径，默认 `$MYCLAW_AGENT_HOME/AGENTS.md`。 |
| `MYCLAW_BRIDGE_CONFIG` | 否 | bridge 的 `config.json`，用于自动识别已装 CLI；默认依次尝试 `$FAIRY_HOME/wechat-acp-bridge/config.json`、模块上三级同名文件。 |
| `ADAPTER_CLI` / `ADAPTER_ARGS` | 否 | live server 启动 adapter 的 CLI/参数。App 设置里选的 CLI 档案会覆盖这两个值，无需手填。 |

后几个变量由补丁写进 `server.mjs`，服务端运行时也可以覆盖。

## 示例

Windows（Git Bash / PowerShell）：

```bash
# 方式一：临时环境变量
export FAIRY_HOME="D:/Fairy"
node backend/patch-server.mjs

# 方式二：写入仓库根目录 .env（推荐，一次配好）
printf 'FAIRY_HOME=D:/Fairy\n' > .env
```

Linux / macOS：

```bash
export FAIRY_HOME="/srv/fairy"
node backend/patch-server.mjs
```

## 各脚本怎么用

```bash
# 1. 预览补丁会改哪些地方（不写盘）
node backend/patch-server.mjs
node backend/patch-brain-cli.mjs

# 2. 确认后应用补丁（会先备份 server.mjs）
node backend/patch-server.mjs --apply
node backend/patch-brain-cli.mjs --apply

# 3. 把 APK 投递到手机聊天框（需要看板的 phone-media.jsonl 链路）
node tools/announce-apk.mjs dist/MyClaw-0.1.9.apk MyClaw-0.1.9.apk

# 4. 只读检查消息库
node tools/check-import.mjs
node tools/check-myclaw-db.mjs
```

如果目标 `server.mjs` 和本项目适配的版本不一致，补丁会在找不到锚点时直接退出，不会写半截文件。此时用 `ACP_WS_SERVER` 指向正确的文件，或按 [API_SPEC.md](API_SPEC.md) 手动接入。

## 安全提示

- 只读脚本（`check-*.mjs`）以 `readOnly: true` 打开数据库。
- `.env` / `myclaw.config.json` 只放路径，不要放口令、token 或密钥；这些仍由现有 `acp-ws-token.txt` 等机制管理。
- 不要把 `myclaw.config.json`、`.env` 或 `storage/` 下的数据提交到仓库。
