# MyClaw Android 构建说明

当前版本：versionCode 23 / versionName 0.1.22。

- 包名 `com.myclaw.app`
- minSdk 29（Android 10）、targetSdk / compileSdk 36
- debug 包使用 Android Debug 证书签名（`apksigner verify` 通过），可直接 `adb install` 或拷到手机安装。
- 0.1.17：CLI 预设带 `models[]`（CodeBuddy / Qoder / OpenCode 本机可用模型），App 模型弹窗直接点选；新增 Qoder 预设，OpenCode 不再需要手敲 provider/model。
- 0.1.16：可靠性修复——冷启动不再把「预加载的本地最大 seq」当同步游标，旧版本游标一次性归零补扫历史；一轮回复的消息/任务状态/通知在同一事务提交后才广播；分段器补齐 `~~~`、缩进代码、多行引用、超长单行等边界。
- 0.1.15：撤掉 App 端的句子拆分——她的换行由服务端落成多条独立消息（后端 `segments.mjs`），一条多长都按原样显示；后台通知每轮只响最后一次。
- 0.1.14：发送后自动收起键盘并清除焦点；思考卡片在开始出正文后仍保留（之前一开始流式就消失，像「只看到她半截回复」）；她的长回复按段落/句子拆成多口气泡，逐条显示（代码块、表格、列表不拆散）。
- 0.1.13：修 lint 的 MissingPermission 报错；「最近提醒」只在通知真的弹出后更新；后端设定备份支持同一秒连存不互相覆盖。
- 0.1.12：5 套主题（炭火/深海/暮紫/松林/白昼）、通知震动开关与电池白名单入口、开机自启、设置页新增「她的设定」查看/编辑、「技能与工具」清单、大脑一键切换已装 CLI（CodeBuddy / OpenCode 预设）。

## 工具链要求

| 组件 | 版本 / 说明 |
| --- | --- |
| JDK | 21（如 Temurin 21.0.12.1） |
| Android SDK | Platform 36、Build-Tools 36.0.0（35.0.0 也可） |
| Gradle | 8.14.3（wrapper 已固定，无需本机安装） |
| AGP | 8.13.0 |

`android/local.properties` 里的 `sdk.dir` 指向你自己的 Android SDK 路径，该文件不入库。依赖全部来自 `google()` / `mavenCentral()`，首次构建需要联网。

## 构建命令

```bash
cd android
JAVA_HOME="<你的 JDK 21 路径>" \
GRADLE_USER_HOME="<你的 Gradle 用户目录>" \
./gradlew assembleDebug --console=plain
```

Windows 下同样用 Git Bash / WSL 执行，把路径换成自己的即可，例如 `JAVA_HOME="C:/path/to/jdk-21"`。

产物：`android/app/build/outputs/apk/debug/app-debug.apk`。首次构建约 4 分钟（下载/校验依赖），增量约 1 分钟。

Release 构建（需要正式签名，交给用户自己的 keystore）：

```bash
./gradlew assembleRelease
# 未配 signingConfig 时产物未签名；用 apksigner 手动签：
# apksigner sign --ks your.jks --ks-key-alias ... --out MyClaw-release.apk app-release-unsigned.apk
```

## 安装

```bash
adb install -r android/app/build/outputs/apk/debug/app-debug.apk
```

或直接把 APK 拷到小米/红米手机点安装（需允许「安装未知应用」）。

登录时填写：

- 服务器（填你自己的地址）：
  - **公网**：`https://<你的域名>`。需要你自己把 `/api/*` 与 `/ws/v2` 反代/隧道到 7317；看板自己的 `/api/state|shot|send` 仍走 7077。WebSocket 走 `wss://<你的域名>/ws/v2`。
  - **局域网（同为 WiFi 时更快）**：`http://<电脑局域网 IP>:7317`（用 `ipconfig` / `ifconfig` 查本机 IP）。
  - 纯 IP 走 HTTP 时 App 自动按 http 处理；域名自动补 https。Release 包禁止明文 HTTP，局域网调试请用 debug 包。
- 口令：后端数据目录里 `acp-ws-token.txt` 保存的共享口令（登录成功后会换取设备 access/refresh token，口令本身不落盘）。
- 设备名：默认取手机型号，可改。

## 构建期已知点

- `converter-kotlinx-serialization:2.11.0` 的 Kotlin 扩展是 `json.asConverterFactory(mediaType)`（JVM 名 `KotlinSerializationConverterFactory.create`），不是直接调用类名。
- debug 包约 60 MB 属正常（未开启 R8/资源压缩）。后续出 release 会开 `minifyEnabled`，体积可降到 ~10 MB。
- 编译 SDK 36 与 AGP 8.13.0 匹配；如升级 AGP 需同步检查该组合。
