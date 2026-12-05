# MyClaw Android 构建说明

本机已产出可安装的 debug APK：

```
F:\workspace\MyClaw\dist\MyClaw-0.1.0-debug.apk
```

- 包名 `com.myclaw.app`，versionCode 1 / versionName 0.1.0
- minSdk 29（Android 10）、targetSdk / compileSdk 36
- 已用 Android Debug 证书签名（`apksigner verify` 通过），可直接 `adb install` 或拷到手机安装。

## 本机工具链（都在 F 盘，不落 C 盘）

| 组件 | 路径 |
| --- | --- |
| JDK 21 | `F:\workspace\.android-toolchain\jdk\jdk-21.0.12.1+1` |
| Android SDK | `F:\workspace\.android-toolchain\sdk` |
| Gradle 用户目录（含 8.14.3 分发包缓存） | `F:\workspace\.gradle-home` |
| 项目 | `F:\workspace\MyClaw\android` |

`android/local.properties` 已写入 `sdk.dir=F:/workspace/.android-toolchain/sdk`，gradle wrapper 固定 8.14.3。

## 构建命令（Git Bash）

```bash
cd F:/workspace/MyClaw/android
JAVA_HOME="F:/workspace/.android-toolchain/jdk/jdk-21.0.12.1+1" \
GRADLE_USER_HOME="F:/workspace/.gradle-home" \
./gradlew assembleDebug --console=plain
```

产物：`app/build/outputs/apk/debug/app-debug.apk`。首次构建约 4 分钟（下载/校验依赖），增量约 1 分钟。

Release 构建（需要正式签名，交给用户自己的 keystore）：

```bash
./gradlew assembleRelease
# 未配 signingConfig 时产物未签名；用 apksigner 手动签：
# apksigner sign --ks your.jks --ks-key-alias ... --out MyClaw-release.apk app-release-unsigned.apk
```

## 安装

```bash
adb install -r F:/workspace/MyClaw/dist/MyClaw-0.1.0-debug.apk
```

或直接把 APK 拷到小米/红米手机点安装（需允许「安装未知应用」）。

登录时填写：

- 服务器：
  - **公网（已配好，12-05 起可用）**：`https://live.konb.dpdns.org`。隧道已把 `/api/(auth/|health|agent/|devices|conversations|messages|sync|tasks|files/|dashboard/)` 指到 7317，看板自己的 `/api/state|shot|send` 仍走 7077；`/ws/v2` 由现有 `^/(chat|ws|...)` 规则覆盖。
  - **局域网（同为 WiFi 时更快）**：`http://<电脑局域网 IP>:7317`（台式机是 `192.168.x.x`，以 `ipconfig` 为准）。
  - 纯 IP 走 HTTP 时 App 自动按 http 处理；域名自动补 https。
- 口令：`acp-ws-token.txt` 里的共享口令（登录成功后会换取设备 access/refresh token，口令本身不落盘）。
- 设备名：默认取手机型号，可改。

## 构建期已知点

- 依赖全部来自 google()/mavenCentral()，Gradle 缓存已在本机；离线环境需先在线跑过一次。
- `converter-kotlinx-serialization:2.11.0` 的 Kotlin 扩展是 `json.asConverterFactory(mediaType)`（JVM 名 `KotlinSerializationConverterFactory.create`），不是直接调用类名。
- debug 包约 60 MB 属正常（未开启 R8/资源压缩）。后续出 release 会开 `minifyEnabled`，体积可降到 ~10 MB。
- 编译 SDK 36 与 AGP 8.13.0 匹配；如升级 AGP 需同步检查该组合。
