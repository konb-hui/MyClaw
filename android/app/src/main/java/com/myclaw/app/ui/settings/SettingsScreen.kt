package com.myclaw.app.ui.settings

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.Delete
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilterChip
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.RadioButton
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.myclaw.app.AppViewModel
import com.myclaw.app.BrainUi
import com.myclaw.app.BuildConfig
import com.myclaw.app.DashBot
import com.myclaw.app.InventoryUi
import com.myclaw.app.Notify
import com.myclaw.app.PersonaUi
import com.myclaw.app.RealtimeService
import com.myclaw.app.data.ApiProvider
import com.myclaw.app.data.BrainState
import com.myclaw.app.data.CliProfile
import com.myclaw.app.data.McpTool
import com.myclaw.app.data.PersonaResponse
import com.myclaw.app.data.SkillItem
import com.myclaw.app.data.WsState
import com.myclaw.app.ui.theme.ThemeOption
import com.myclaw.app.ui.theme.themeOptions
import java.util.Locale

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun SettingsScreen(vm: AppViewModel) {
    val settings by vm.settings.collectAsStateWithLifecycle()
    val session by vm.session.collectAsStateWithLifecycle()
    val dash by vm.dash.collectAsStateWithLifecycle()
    val loginUi by vm.loginUi.collectAsStateWithLifecycle()
    val refreshing by vm.refreshing.collectAsStateWithLifecycle()
    val dashLoading by vm.dashLoading.collectAsStateWithLifecycle()
    val brain by vm.brain.collectAsStateWithLifecycle()
    val persona by vm.persona.collectAsStateWithLifecycle()
    val inventory by vm.inventory.collectAsStateWithLifecycle()
    var confirmLogout by remember { mutableStateOf(false) }
    var showPersona by remember { mutableStateOf(false) }

    LaunchedEffect(Unit) {
        vm.refreshDashboard()
        vm.loadBrain()
        vm.loadPersona()
        vm.loadInventory()
    }

    Scaffold(
        containerColor = MaterialTheme.colorScheme.background,
        topBar = {
            TopAppBar(
                title = { Text("设置") },
                colors = TopAppBarDefaults.topAppBarColors(containerColor = MaterialTheme.colorScheme.background),
            )
        },
    ) { pad ->
        LazyColumn(
            modifier = Modifier.padding(pad).fillMaxSize(),
            contentPadding = androidx.compose.foundation.layout.PaddingValues(12.dp),
            verticalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            /* 连接 */
            item {
                SettingsCard(title = "连接") {
                    InfoRow("服务器", vm.serverUrl.ifBlank { "未设置" })
                    val (wsText, wsColor) = when (session.ws) {
                        WsState.ONLINE -> "已连接" to Color(0xFF81C784)
                        WsState.CONNECTING -> "连接中…" to Color(0xFF90CAF9)
                        WsState.OFFLINE -> "离线（点刷新重连）" to MaterialTheme.colorScheme.onSurfaceVariant
                    }
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Text("实时通道", style = MaterialTheme.typography.bodyMedium, modifier = Modifier.width(92.dp))
                        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                            androidx.compose.foundation.layout.Box(
                                Modifier.size(8.dp).background(wsColor, CircleShape)
                            )
                            Text(wsText, style = MaterialTheme.typography.bodyMedium, color = wsColor)
                        }
                    }
                    InfoRow("协议", "v2 · latest_seq ${session.latestSeq}")
                    Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                        OutlinedButton(onClick = { vm.testConnection(vm.serverUrl) }, enabled = !loginUi.loading) {
                            if (loginUi.loading) {
                                CircularProgressIndicator(modifier = Modifier.size(16.dp), strokeWidth = 2.dp)
                                Spacer(Modifier.width(8.dp))
                            }
                            Text(if (loginUi.loading) "测试中…" else "测试连接")
                        }
                        OutlinedButton(onClick = { vm.refresh() }, enabled = !refreshing) {
                            if (refreshing) {
                                CircularProgressIndicator(modifier = Modifier.size(16.dp), strokeWidth = 2.dp)
                                Spacer(Modifier.width(8.dp))
                            }
                            Text(if (refreshing) "刷新中…" else "刷新数据")
                        }
                    }
                }
            }

            /* 主题 */
            item {
                SettingsCard(title = "主题") {
                    Text(
                        "换一套配色，点一下立刻生效。",
                        style = MaterialTheme.typography.labelSmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                    Row(
                        modifier = Modifier.horizontalScroll(rememberScrollState()),
                        horizontalArrangement = Arrangement.spacedBy(14.dp),
                    ) {
                        themeOptions.forEach { opt ->
                            ThemeSwatch(opt, selected = settings.theme == opt.id) { vm.setTheme(opt.id) }
                        }
                    }
                }
            }

            /* 大脑 */
            item {
                BrainCard(vm, brain)
            }

            /* 她的设定 */
            item {
                SettingsCard(
                    title = "她的设定",
                    trailing = {
                        if (persona.loading) {
                            CircularProgressIndicator(Modifier.size(18.dp), strokeWidth = 2.dp)
                        } else {
                            IconButton(onClick = { vm.loadPersona(true) }) {
                                Icon(
                                    Icons.Filled.Refresh, contentDescription = "重新读取设定",
                                    tint = MaterialTheme.colorScheme.primary, modifier = Modifier.size(20.dp),
                                )
                            }
                        }
                    },
                ) {
                    val info = persona.info
                    when {
                        persona.loading && info == null -> Row(
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(8.dp),
                        ) {
                            CircularProgressIndicator(Modifier.size(16.dp), strokeWidth = 2.dp)
                            Text("读取中…", style = MaterialTheme.typography.bodySmall)
                        }

                        info == null -> {
                            Text(
                                persona.error ?: "还没拿到她的设定，后端更新后可用。",
                                style = MaterialTheme.typography.bodySmall,
                                color = MaterialTheme.colorScheme.error,
                            )
                            TextButton(onClick = { vm.loadPersona(true) }, enabled = !persona.loading) { Text("重试") }
                        }

                        else -> {
                            InfoRow("文件", info.path)
                            InfoRow("大小", "${info.bytes} 字节 · 运行时只读前 ${info.limit}")
                            InfoRow(
                                "备份",
                                when {
                                    !info.exists -> "还没有设定文件"
                                    info.backups.isEmpty() -> "没有历史备份"
                                    else -> "${info.backups.size} 份 · 最近 ${info.backups.first()}"
                                },
                            )
                            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                Button(onClick = { showPersona = true }, enabled = !persona.saving) {
                                    Text("查看 / 编辑")
                                }
                                OutlinedButton(onClick = { vm.loadPersona(true) }, enabled = !persona.loading) {
                                    Text(if (persona.loading) "读取中…" else "重新读取")
                                }
                            }
                            persona.error?.let {
                                Text(it, style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.error)
                            }
                            Text(
                                "保存会先备份旧版（AGENTS.md.bak-时间戳），她的下一轮对话就按新设定走。",
                                style = MaterialTheme.typography.labelSmall,
                                color = MaterialTheme.colorScheme.onSurfaceVariant,
                            )
                        }
                    }
                }
            }

            /* 技能与工具 */
            item {
                SettingsCard(
                    title = "技能与工具",
                    trailing = {
                        if (inventory.loading) {
                            CircularProgressIndicator(Modifier.size(18.dp), strokeWidth = 2.dp)
                        } else {
                            IconButton(onClick = { vm.loadInventory(true) }) {
                                Icon(
                                    Icons.Filled.Refresh, contentDescription = "重新扫描",
                                    tint = MaterialTheme.colorScheme.primary, modifier = Modifier.size(20.dp),
                                )
                            }
                        }
                    },
                ) {
                    val inv = inventory.info
                    when {
                        inventory.loading && inv == null -> Row(
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(8.dp),
                        ) {
                            CircularProgressIndicator(Modifier.size(16.dp), strokeWidth = 2.dp)
                            Text("扫描中…", style = MaterialTheme.typography.bodySmall)
                        }

                        inv == null -> {
                            Text(
                                inventory.error ?: "还没拿到技能清单，后端更新后可用。",
                                style = MaterialTheme.typography.bodySmall,
                                color = MaterialTheme.colorScheme.error,
                            )
                            TextButton(onClick = { vm.loadInventory(true) }, enabled = !inventory.loading) { Text("重试") }
                        }

                        else -> {
                            Text("技能 · ${inv.skills.size} 个", style = MaterialTheme.typography.titleSmall)
                            if (inv.skills.isEmpty()) {
                                Text(
                                    "没扫到 skill：她的目录下没有 skills 文件夹。",
                                    style = MaterialTheme.typography.labelSmall,
                                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                                )
                            } else {
                                inv.skills.forEach { s -> SkillRow(s) }
                            }
                            HorizontalDivider()
                            Text("MCP 工具 · ${inv.mcp.size} 个", style = MaterialTheme.typography.titleSmall)
                            if (inv.mcp.isEmpty()) {
                                Text(
                                    "没扫到 MCP 服务器。",
                                    style = MaterialTheme.typography.labelSmall,
                                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                                )
                            } else {
                                inv.mcp.forEach { m -> McpRow(m) }
                            }
                            Text(
                                "扫描目录：${inv.home}",
                                style = MaterialTheme.typography.labelSmall,
                                color = MaterialTheme.colorScheme.onSurfaceVariant,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis,
                            )
                        }
                    }
                }
            }

            /* 通知 */
            item {
                SettingsCard(title = "通知") {
                    val ctx = LocalContext.current
                    var canNotify by remember { mutableStateOf(Notify.canNotify(ctx)) }
                    var serviceOn by remember { mutableStateOf(RealtimeService.running) }
                    var exempt by remember { mutableStateOf(Notify.ignoringBatteryOptimizations(ctx)) }
                    LaunchedEffect(Unit) {
                        canNotify = Notify.canNotify(ctx)
                        serviceOn = RealtimeService.running
                        exempt = Notify.ignoringBatteryOptimizations(ctx)
                    }
                    InfoRow("后台常驻", if (serviceOn) "运行中 · 实时连接保活" else "未运行（登录后自动开启）")
                    InfoRow(
                        "通知权限",
                        if (canNotify) "已允许" else "已关闭",
                    )
                    InfoRow("电池白名单", if (exempt) "已加入" else "未加入（小米容易杀后台）")
                    InfoRow(
                        "最近提醒",
                        if (settings.lastNotifyAt > 0) {
                            android.text.format.DateUtils.getRelativeTimeSpanString(settings.lastNotifyAt).toString()
                        } else {
                            "还没有（App 在后台收到新消息才会响）"
                        },
                    )
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        OutlinedButton(onClick = {
                            vm.testNotification()
                            canNotify = Notify.canNotify(ctx)
                        }) { Text("测试通知") }
                        OutlinedButton(onClick = { Notify.openNotificationSettings(ctx) }) { Text("通知设置") }
                        OutlinedButton(onClick = { Notify.openBatterySettings(ctx) }) { Text("省电设置") }
                    }
                    if (!exempt) {
                        OutlinedButton(
                            onClick = {
                                Notify.requestIgnoreBatteryOptimizations(ctx)
                            },
                            modifier = Modifier.fillMaxWidth(),
                        ) { Text("把本应用加入电池白名单") }
                    }
                    Text(
                        "小米 / 澎湃：还要在系统设置里允许「自启动」、省电策略选「无限制」、最近任务里锁定本应用。进程被系统杀掉后，本地提醒要等 App 被重新拉起；要做到微信那种离线必达，得等接厂商推送通道。",
                        style = MaterialTheme.typography.labelSmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                    HorizontalDivider()
                    SwitchRow(
                        title = "推送总开关",
                        subtitle = "关掉后不会收到后台提醒",
                        checked = settings.pushEnabled,
                        onChange = vm::setPush,
                    )
                    SwitchRow(
                        title = "免打扰",
                        subtitle = "只收 HIGH / URGENT 级别的消息",
                        checked = settings.dndEnabled,
                        onChange = vm::setDnd,
                    )
                    SwitchRow(
                        title = "震动",
                        subtitle = "后台提醒时手机震动（和微信一样）",
                        checked = settings.vibrate,
                        onChange = vm::setVibrate,
                    )
                    HorizontalDivider()
                    SwitchRow("智能体消息", "她主动发来的话", settings.notifyAgent, vm::setNotifyAgent)
                    SwitchRow("任务完成", "每轮结束的完成通知", settings.notifyTaskDone, vm::setNotifyTaskDone)
                    SwitchRow("任务出错", "出错立即通知", settings.notifyTaskError, vm::setNotifyTaskError)
                }
            }

            /* 设备 */
            item {
                SettingsCard(title = "设备") {
                    InfoRow("设备", vm.deviceInfo)
                    InfoRow("敏感信息", "令牌加密存于系统 Keystore，不放进 APK")
                }
            }

            /* 智能体 */
            item {
                SettingsCard(title = "智能体") {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Text("看板里的实例", style = MaterialTheme.typography.bodyMedium, modifier = Modifier.weight(1f))
                        IconButton(onClick = { vm.refreshDashboard() }, enabled = !dashLoading) {
                            if (dashLoading) {
                                CircularProgressIndicator(modifier = Modifier.size(18.dp), strokeWidth = 2.dp)
                            } else {
                                Icon(Icons.Filled.Refresh, contentDescription = "刷新")
                            }
                        }
                    }
                    val bots: List<DashBot> = dash?.bots ?: emptyList()
                    if (bots.isEmpty()) {
                        Text(
                            "没拿到看板数据。live-view 在 7077 跑着时这里会列出各实例的状态。",
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                        )
                    } else {
                        bots.forEach { bot ->
                            Row(
                                modifier = Modifier.fillMaxWidth().padding(vertical = 4.dp),
                                verticalAlignment = Alignment.CenterVertically,
                            ) {
                                val color = when {
                                    bot.broken -> MaterialTheme.colorScheme.error
                                    bot.inFlight -> Color(0xFFFFB74D)
                                    bot.alive == true -> Color(0xFF81C784)
                                    else -> MaterialTheme.colorScheme.onSurfaceVariant
                                }
                                androidx.compose.foundation.layout.Box(Modifier.size(8.dp).background(color, CircleShape))
                                Spacer(Modifier.width(8.dp))
                                Text(
                                    "${bot.name.ifBlank { bot.id }}（${bot.id}）",
                                    style = MaterialTheme.typography.bodyMedium,
                                    modifier = Modifier.weight(1f),
                                )
                                Text(
                                    if (bot.inFlight) "干活中" else if (bot.alive == true) "在线" else "离线",
                                    style = MaterialTheme.typography.labelSmall,
                                    color = color,
                                )
                            }
                        }
                    }
                    Text(
                        "b / c 实例暂未提供网页入口，只能查看状态。",
                        style = MaterialTheme.typography.labelSmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                }
            }

            /* 关于 */
            item {
                SettingsCard(title = "关于") {
                    InfoRow("版本", "${BuildConfig.VERSION_NAME} (${BuildConfig.VERSION_CODE})")
                    InfoRow("本地缓存", "Room · 断线也能看历史")
                    InfoRow("后端", "MyClaw 协议 2 · 与网页版共用同一个她")
                }
            }

            item {
                OutlinedButton(
                    onClick = { confirmLogout = true },
                    modifier = Modifier.fillMaxWidth(),
                ) {
                    Text("退出登录", color = MaterialTheme.colorScheme.error)
                }
            }
        }
    }

    if (showPersona) {
        persona.info?.let { info ->
            PersonaDialog(
                info = info,
                saving = persona.saving,
                onSave = { text -> vm.savePersona(text) { ok -> if (ok) showPersona = false } },
                onDismiss = { if (!persona.saving) showPersona = false },
            )
        }
    }

    if (confirmLogout) {
        AlertDialog(
            onDismissRequest = { confirmLogout = false },
            title = { Text("退出登录？") },
            text = { Text("会清掉本机缓存的历史消息与凭证，服务器上的记录不受影响。") },
            confirmButton = {
                TextButton(onClick = {
                    confirmLogout = false
                    vm.logout()
                }) { Text("退出", color = MaterialTheme.colorScheme.error) }
            },
            dismissButton = { TextButton(onClick = { confirmLogout = false }) { Text("取消") } },
        )
    }
}

@Composable
private fun SettingsCard(
    title: String,
    trailing: (@Composable () -> Unit)? = null,
    content: @Composable () -> Unit,
) {
    Card(
        colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
        modifier = Modifier.fillMaxWidth(),
    ) {
        Column(Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text(title, style = MaterialTheme.typography.titleMedium, modifier = Modifier.weight(1f))
                trailing?.invoke()
            }
            content()
        }
    }
}

@Composable
private fun InfoRow(label: String, value: String) {
    Row(verticalAlignment = Alignment.CenterVertically) {
        Text(label, style = MaterialTheme.typography.bodyMedium, modifier = Modifier.width(92.dp))
        Text(
            value,
            style = MaterialTheme.typography.bodyMedium,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
            maxLines = 2,
            overflow = TextOverflow.Ellipsis,
            modifier = Modifier.weight(1f),
        )
    }
}

@Composable
private fun SwitchRow(title: String, subtitle: String, checked: Boolean, onChange: (Boolean) -> Unit) {
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .clickable { onChange(!checked) },
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Column(Modifier.weight(1f)) {
            Text(title, style = MaterialTheme.typography.bodyMedium)
            Text(
                subtitle,
                style = MaterialTheme.typography.labelSmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
        }
        Switch(checked = checked, onCheckedChange = onChange)
    }
}

/* ───────────── 主题 ───────────── */

@Composable
private fun ThemeSwatch(opt: ThemeOption, selected: Boolean, onClick: () -> Unit) {
    Column(
        modifier = Modifier
            .clickable { onClick() }
            .padding(vertical = 2.dp, horizontal = 2.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(5.dp),
    ) {
        androidx.compose.foundation.layout.Box(
            modifier = Modifier
                .size(46.dp)
                .background(opt.background, CircleShape)
                .then(
                    if (selected) Modifier.border(2.dp, MaterialTheme.colorScheme.primary, CircleShape)
                    else Modifier.border(1.dp, MaterialTheme.colorScheme.outline, CircleShape)
                ),
            contentAlignment = Alignment.Center,
        ) {
            androidx.compose.foundation.layout.Box(
                Modifier
                    .size(20.dp)
                    .background(opt.primary, CircleShape)
            )
        }
        Text(
            opt.label,
            style = MaterialTheme.typography.labelSmall,
            color = if (selected) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.onSurfaceVariant,
        )
    }
}

/* ───────────── 技能 / MCP ───────────── */

@Composable
private fun SkillRow(s: SkillItem) {
    Column(Modifier.fillMaxWidth()) {
        Text(
            s.name,
            style = MaterialTheme.typography.bodyMedium,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
        )
        if (s.description.isNotBlank()) {
            Text(
                s.description,
                style = MaterialTheme.typography.labelSmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                maxLines = 2,
                overflow = TextOverflow.Ellipsis,
            )
        }
        if (s.source.isNotBlank()) {
            Text(
                "来源 · ${s.source}",
                style = MaterialTheme.typography.labelSmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
        }
    }
}

@Composable
private fun McpRow(m: McpTool) {
    Row(
        modifier = Modifier.fillMaxWidth(),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        Text(m.name, style = MaterialTheme.typography.bodyMedium, maxLines = 1, overflow = TextOverflow.Ellipsis)
        if (m.transport.isNotBlank()) {
            Text(
                m.transport,
                style = MaterialTheme.typography.labelSmall,
                color = MaterialTheme.colorScheme.primary,
            )
        }
        if (m.target.isNotBlank()) {
            Text(
                m.target,
                style = MaterialTheme.typography.labelSmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
                modifier = Modifier.weight(1f),
            )
        }
    }
}

/* ───────────── 她的设定 ───────────── */

@Composable
private fun PersonaDialog(
    info: PersonaResponse,
    saving: Boolean,
    onSave: (String) -> Unit,
    onDismiss: () -> Unit,
) {
    var text by remember(info.updatedAt, info.content) { mutableStateOf(info.content) }
    var confirmOverwrite by remember { mutableStateOf(false) }
    val changed = text != info.content
    val bytes = remember(text) { text.toByteArray().size }
    val tooBig = bytes > info.maxEdit
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text("她的设定") },
        text = {
            Column(
                modifier = Modifier.heightIn(max = 460.dp).verticalScroll(rememberScrollState()),
                verticalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                Text(
                    info.path,
                    style = MaterialTheme.typography.labelSmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
                if (!info.exists) {
                    Text(
                        "还没有设定文件，保存后会新建一份。",
                        style = MaterialTheme.typography.labelSmall,
                        color = MaterialTheme.colorScheme.tertiary,
                    )
                }
                OutlinedTextField(
                    value = text,
                    onValueChange = {
                        text = it
                        confirmOverwrite = false
                    },
                    label = { Text("设定内容（Markdown）") },
                    textStyle = MaterialTheme.typography.bodySmall.copy(fontFamily = FontFamily.Monospace),
                    modifier = Modifier
                        .fillMaxWidth()
                        .heightIn(min = 220.dp, max = 320.dp),
                )
                Text(
                    "$bytes 字节 · 上限 ${info.maxEdit}；运行时只喂前 ${info.limit} 字节",
                    style = MaterialTheme.typography.labelSmall,
                    color = if (tooBig) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.onSurfaceVariant,
                )
                if (info.related.isNotEmpty()) {
                    HorizontalDivider()
                    Text("同目录的设定文件", style = MaterialTheme.typography.titleSmall)
                    info.related.forEach { f ->
                        Text(
                            "· ${f.name} · ${f.bytes} 字节",
                            style = MaterialTheme.typography.labelSmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                        )
                    }
                }
                if (info.backups.isNotEmpty()) {
                    Text(
                        "旧版备份：${info.backups.size} 份，最近 ${info.backups.first()}",
                        style = MaterialTheme.typography.labelSmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                }
                if (tooBig) {
                    Text(
                        "超过 ${info.maxEdit} 字节，保存会被拒绝，先精简。",
                        style = MaterialTheme.typography.labelSmall,
                        color = MaterialTheme.colorScheme.error,
                    )
                }
                if (confirmOverwrite) {
                    Text(
                        "改动会直接写进她的设定文件，旧版自动备份。再点一次「确认覆盖」才会保存。",
                        style = MaterialTheme.typography.labelSmall,
                        color = MaterialTheme.colorScheme.tertiary,
                    )
                }
            }
        },
        confirmButton = {
            TextButton(
                onClick = {
                    if (confirmOverwrite) onSave(text) else confirmOverwrite = true
                },
                enabled = !saving && changed && !tooBig,
            ) {
                Text(
                    when {
                        saving -> "保存中…"
                        confirmOverwrite -> "确认覆盖"
                        else -> "保存"
                    }
                )
            }
        },
        dismissButton = { TextButton(onClick = onDismiss, enabled = !saving) { Text("取消") } },
    )
}

/* ───────────── 大脑配置 ───────────── */

@Composable
private fun BrainCard(vm: AppViewModel, ui: BrainUi) {
    val st = ui.state
    var addCli by remember { mutableStateOf(false) }
    var editCli by remember { mutableStateOf<CliProfile?>(null) }
    var modelCli by remember { mutableStateOf<CliProfile?>(null) }
    var removeCli by remember { mutableStateOf<CliProfile?>(null) }
    var addProvider by remember { mutableStateOf(false) }
    var editProvider by remember { mutableStateOf<ApiProvider?>(null) }
    var modelProvider by remember { mutableStateOf<ApiProvider?>(null) }
    var removeProvider by remember { mutableStateOf<ApiProvider?>(null) }
    var novelModelProvider by remember { mutableStateOf<ApiProvider?>(null) }

    SettingsCard(
        title = "她的大脑",
        trailing = {
            if (ui.loading) {
                CircularProgressIndicator(Modifier.size(18.dp), strokeWidth = 2.dp)
            } else {
                IconButton(onClick = { vm.loadBrain(true) }, enabled = !ui.saving) {
                    Icon(
                        Icons.Filled.Refresh, contentDescription = "刷新大脑状态",
                        tint = MaterialTheme.colorScheme.primary, modifier = Modifier.size(20.dp),
                    )
                }
            }
        },
    ) {
        when {
            ui.loading && st == null -> Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                CircularProgressIndicator(Modifier.size(16.dp), strokeWidth = 2.dp)
                Text("读取配置…", style = MaterialTheme.typography.bodySmall)
            }

            st == null -> {
                Text(
                    ui.error ?: "后端还没有提供大脑配置接口，更新后端后可用。",
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.error,
                )
                TextButton(onClick = { vm.loadBrain(true) }, enabled = !ui.loading) { Text("重试") }
            }

            else -> {
                val active = st.active
                val current = if (active.type == "api") {
                    val p = st.providers.find { it.id == active.providerId }
                    "${p?.name ?: "API"} · ${active.apiModel ?: "未选模型"}"
                } else {
                    val c = st.clis.find { it.id == active.cliId }
                    "${c?.name ?: st.runtime.cliName} · ${active.model ?: st.runtime.model}"
                }
                InfoRow("当前", current)
                st.runtime.adapterRunning?.let { running ->
                    InfoRow(
                        "适配器",
                        if (running) {
                            "运行中 · ${st.runtime.adapterCli ?: "?"} · ${st.runtime.adapterModel ?: "?"}"
                        } else {
                            "未启动（下次对话自动拉起）"
                        },
                    )
                }
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Text(
                        st.apply.hint,
                        style = MaterialTheme.typography.labelSmall,
                        color = when {
                            st.apply.needsRestart -> Color(0xFFFFB74D)
                            st.apply.pending -> MaterialTheme.colorScheme.tertiary
                            else -> MaterialTheme.colorScheme.onSurfaceVariant
                        },
                        modifier = Modifier.weight(1f),
                    )
                    if (st.apply.needsRestart && st.apply.canApply) {
                        TextButton(
                            onClick = { vm.applyBrainNow() },
                            enabled = !ui.saving && !ui.loading,
                        ) { Text(if (ui.saving) "重启中…" else "重启适配器", style = MaterialTheme.typography.labelSmall) }
                    }
                }
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    FilterChip(
                        selected = active.type == "cli",
                        enabled = !ui.saving,
                        onClick = { vm.selectBrainType("cli") },
                        label = { Text("CLI 通道") },
                    )
                    FilterChip(
                        selected = active.type == "api",
                        enabled = !ui.saving,
                        onClick = { vm.selectBrainType("api") },
                        label = { Text("OpenAI 协议") },
                    )
                }

                // 一键切换：已经装好的 CLI 直接点名字，不用看命令和参数
                val presets = st.clis.filter { !it.builtin }
                if (presets.isNotEmpty()) {
                    Text(
                        "一键切换（已装的 CLI）",
                        style = MaterialTheme.typography.titleSmall,
                    )
                    Row(
                        modifier = Modifier.horizontalScroll(rememberScrollState()),
                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                    ) {
                        presets.forEach { cli ->
                            val isOn = active.type == "cli" && active.cliId == cli.id
                            FilterChip(
                                selected = isOn,
                                enabled = !ui.saving,
                                onClick = { vm.selectBrainCli(cli) },
                                label = {
                                    Text(
                                        cli.name + if (isOn) "" else if (cli.model.isNotBlank()) " · ${cli.model}" else "",
                                        style = MaterialTheme.typography.labelMedium,
                                    )
                                },
                            )
                        }
                    }
                }

                HorizontalDivider()
                Text("CLI 通道", style = MaterialTheme.typography.titleSmall)
                st.clis.forEach { cli ->
                    CliRow(
                        cli = cli,
                        selected = active.type == "cli" && active.cliId == cli.id,
                        displayModel = if (active.type == "cli" && active.cliId == cli.id) active.model else null,
                        saving = ui.saving,
                        onSelect = { vm.selectBrainCli(cli) },
                        onModel = {
                            modelCli = if (cli.builtin && active.type == "cli" && active.cliId == cli.id) {
                                cli.copy(model = active.model ?: cli.model)
                            } else {
                                cli
                            }
                        },
                        onEdit = { editCli = cli },
                        onDelete = { removeCli = cli },
                    )
                }
                OutlinedButton(onClick = { addCli = true }, enabled = !ui.saving, modifier = Modifier.fillMaxWidth()) {
                    Icon(Icons.Filled.Add, null, modifier = Modifier.size(16.dp))
                    Spacer(Modifier.width(6.dp))
                    Text("添加 CLI")
                }

                HorizontalDivider()
                Text("OpenAI 协议 API", style = MaterialTheme.typography.titleSmall)
                Text(
                    "地址填到 /v1 为止（例如 https://api.openai.com/v1）。Key 只存后端本机，手机只看到尾号。",
                    style = MaterialTheme.typography.labelSmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
                if (st.providers.isEmpty()) {
                    Text(
                        "还没有配置 API。",
                        style = MaterialTheme.typography.labelSmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                }
                st.providers.forEach { p ->
                    ProviderRow(
                        provider = p,
                        selected = active.type == "api" && active.providerId == p.id,
                        saving = ui.saving,
                        modelLoading = ui.modelLoadingId == p.id,
                        onSelect = { vm.selectBrainProvider(p) },
                        onModels = { vm.refreshBrainModels(p.id) },
                        onPickModel = { modelProvider = p },
                        onEdit = { editProvider = p },
                        onDelete = { removeProvider = p },
                    )
                }
                OutlinedButton(onClick = { addProvider = true }, enabled = !ui.saving, modifier = Modifier.fillMaxWidth()) {
                    Icon(Icons.Filled.Add, null, modifier = Modifier.size(16.dp))
                    Spacer(Modifier.width(6.dp))
                    Text("添加 API")
                }
                HorizontalDivider()
                Text("小说通道", style = MaterialTheme.typography.titleSmall)
                Text(
                    "写章、批注、连贯性检查、记忆提取都走这条通道，不影响对话用的通道。没单独选就跟随对话。",
                    style = MaterialTheme.typography.labelSmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
                val novelActive = st.novelActive
                val novelRt = st.novelRuntime
                val novelCurrent = when {
                    novelRt.kind == "api" && !novelRt.error.isNullOrBlank() -> novelRt.error
                    novelRt.kind == "api" -> "${novelRt.providerName ?: "API"} · ${novelRt.model ?: "未选模型"}" +
                        if (novelActive.type == "inherit") "（跟随对话）" else ""
                    novelRt.kind == "cli" -> "未配置：对话是 CLI 通道，请给小说单独选一个 API"
                    !novelRt.error.isNullOrBlank() -> novelRt.error
                    else -> "不可用"
                }
                InfoRow("小说当前", novelCurrent)
                Row(
                    modifier = Modifier.horizontalScroll(rememberScrollState()),
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    FilterChip(
                        selected = novelActive.type == "inherit",
                        enabled = !ui.saving,
                        onClick = { vm.selectNovelChannel("inherit") },
                        label = { Text("跟随对话") },
                    )
                    st.providers.forEach { p ->
                        val on = novelActive.type == "api" && novelActive.providerId == p.id
                        FilterChip(
                            selected = on,
                            enabled = !ui.saving,
                            onClick = { vm.selectNovelChannel("api", p) },
                            label = {
                                Text(
                                    if (on && !novelActive.apiModel.isNullOrBlank()) "${p.name} · ${novelActive.apiModel}" else p.name
                                )
                            },
                        )
                    }
                }
                if (novelActive.type == "api") {
                    val novelProvider = st.providers.find { it.id == novelActive.providerId }
                    if (novelProvider != null) {
                        TextButton(
                            onClick = {
                                novelModelProvider = novelProvider.copy(model = novelActive.apiModel ?: novelProvider.model)
                            },
                            enabled = !ui.saving,
                        ) { Text("换小说模型", style = MaterialTheme.typography.labelSmall) }
                    }
                }
                if (!novelRt.error.isNullOrBlank()) {
                    Text(novelRt.error, style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.error)
                }

                ui.error?.let {
                    Text(it, style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.error)
                }
            }
        }
    }

    if (addCli) {
        CliEditDialog(
            initial = null,
            saving = ui.saving,
            onSave = { n, c, a, m -> vm.saveBrainCli(null, n, c, a, m); addCli = false },
            onDismiss = { addCli = false },
        )
    }
    editCli?.let { cli ->
        CliEditDialog(
            initial = cli,
            saving = ui.saving,
            onSave = { n, c, a, m -> vm.saveBrainCli(cli.id, n, c, a, m); editCli = null },
            onDismiss = { editCli = null },
        )
    }
    modelCli?.let { cli ->
        CliModelDialog(
            cli = cli,
            saving = ui.saving,
            onSave = { m -> vm.setCliModel(cli, m); modelCli = null },
            onDismiss = { modelCli = null },
        )
    }
    removeCli?.let { cli ->
        ConfirmDialog(
            title = "删除 CLI？",
            text = "只删这条配置，不影响正在跑的进程。",
            onConfirm = { vm.deleteBrainCli(cli.id); removeCli = null },
            onDismiss = { removeCli = null },
        )
    }
    if (addProvider) {
        ProviderEditDialog(
            initial = null,
            saving = ui.saving,
            onSave = { n, b, k, m -> vm.saveBrainProvider(null, n, b, k, m); addProvider = false },
            onDismiss = { addProvider = false },
        )
    }
    editProvider?.let { p ->
        ProviderEditDialog(
            initial = p,
            saving = ui.saving,
            onSave = { n, b, k, m -> vm.saveBrainProvider(p.id, n, b, k, m); editProvider = null },
            onDismiss = { editProvider = null },
        )
    }
    modelProvider?.let { p ->
        ProviderModelDialog(
            provider = p,
            onPick = { m -> vm.selectBrainProvider(p, m); modelProvider = null },
            onDismiss = { modelProvider = null },
        )
    }
    novelModelProvider?.let { p ->
        ProviderModelDialog(
            provider = p,
            onPick = { m -> vm.selectNovelChannel("api", p, m); novelModelProvider = null },
            onDismiss = { novelModelProvider = null },
        )
    }
    removeProvider?.let { p ->
        ConfirmDialog(
            title = "删除 API？",
            text = "会同时删掉本机保存的 Key。当前通道若正用它，会自动切回 CLI。",
            onConfirm = { vm.deleteBrainProvider(p.id); removeProvider = null },
            onDismiss = { removeProvider = null },
        )
    }
}

@Composable
private fun CliRow(
    cli: CliProfile,
    selected: Boolean,
    displayModel: String? = null,
    saving: Boolean,
    onSelect: () -> Unit,
    onModel: () -> Unit,
    onEdit: () -> Unit,
    onDelete: () -> Unit,
) {
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .clickable(enabled = !saving) { onSelect() },
        verticalAlignment = Alignment.CenterVertically,
    ) {
        RadioButton(selected = selected, onClick = { if (!saving) onSelect() }, enabled = !saving)
        Column(Modifier.weight(1f)) {
            Text(
                cli.name + if (cli.builtin) "（当前进程）" else "",
                style = MaterialTheme.typography.bodyMedium,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
            val cmd = (listOf(cli.command) + cli.args).filter { it.isNotBlank() }.joinToString(" ")
            Text(
                cmd.ifBlank { "—" },
                style = MaterialTheme.typography.labelSmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
            val shownModel = displayModel ?: cli.model
            Text(
                "模型：${shownModel.ifBlank { "未设置" }}",
                style = MaterialTheme.typography.labelSmall,
                color = if (shownModel.isBlank()) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.onSurfaceVariant,
            )
        }
        TextButton(onClick = onModel, enabled = !saving) { Text("模型", style = MaterialTheme.typography.labelSmall) }
        if (!cli.builtin) {
            TextButton(onClick = onEdit, enabled = !saving) { Text("编辑", style = MaterialTheme.typography.labelSmall) }
            IconButton(onClick = onDelete, enabled = !saving) {
                Icon(
                    Icons.Filled.Delete, contentDescription = "删除",
                    tint = MaterialTheme.colorScheme.error, modifier = Modifier.size(16.dp),
                )
            }
        }
    }
}

@Composable
private fun ProviderRow(
    provider: ApiProvider,
    selected: Boolean,
    saving: Boolean,
    modelLoading: Boolean,
    onSelect: () -> Unit,
    onModels: () -> Unit,
    onPickModel: () -> Unit,
    onEdit: () -> Unit,
    onDelete: () -> Unit,
) {
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .clickable(enabled = !saving) { onSelect() },
        verticalAlignment = Alignment.CenterVertically,
    ) {
        RadioButton(selected = selected, onClick = { if (!saving) onSelect() }, enabled = !saving)
        Column(Modifier.weight(1f)) {
            Text(provider.name.ifBlank { "未命名 API" }, style = MaterialTheme.typography.bodyMedium, maxLines = 1, overflow = TextOverflow.Ellipsis)
            Text(
                provider.baseUrl,
                style = MaterialTheme.typography.labelSmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
            Text(
                (if (provider.hasKey) "Key ${provider.keyHint}" else "未填 Key") +
                    " · 模型 ${provider.model.ifBlank { "未选" }}" +
                    " · ${provider.models.size} 个可选",
                style = MaterialTheme.typography.labelSmall,
                color = if (provider.hasKey) MaterialTheme.colorScheme.onSurfaceVariant else MaterialTheme.colorScheme.error,
            )
            Row(horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                TextButton(onClick = onModels, enabled = !saving && !modelLoading) {
                    if (modelLoading) {
                        CircularProgressIndicator(Modifier.size(12.dp), strokeWidth = 2.dp)
                        Spacer(Modifier.width(4.dp))
                    }
                    Text(if (modelLoading) "加载中…" else "加载模型", style = MaterialTheme.typography.labelSmall)
                }
                TextButton(onClick = onPickModel, enabled = !saving && provider.models.isNotEmpty()) {
                    Text("选模型", style = MaterialTheme.typography.labelSmall)
                }
                TextButton(onClick = onEdit, enabled = !saving) { Text("编辑", style = MaterialTheme.typography.labelSmall) }
            }
        }
        IconButton(onClick = onDelete, enabled = !saving) {
            Icon(
                Icons.Filled.Delete, contentDescription = "删除",
                tint = MaterialTheme.colorScheme.error, modifier = Modifier.size(16.dp),
            )
        }
    }
}

@Composable
private fun CliEditDialog(
    initial: CliProfile?,
    saving: Boolean,
    onSave: (name: String, command: String, args: String, model: String) -> Unit,
    onDismiss: () -> Unit,
) {
    var name by remember(initial) { mutableStateOf(initial?.name ?: "") }
    var command by remember(initial) { mutableStateOf(initial?.command ?: "") }
    var args by remember(initial) { mutableStateOf(initial?.args?.joinToString(" ") ?: "--acp --acp-transport stdio") }
    var model by remember(initial) { mutableStateOf(initial?.model ?: "deepseek-v4.1-flash") }
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text(if (initial == null) "添加 CLI" else "编辑 CLI") },
        text = {
            Column(
                modifier = Modifier.heightIn(max = 420.dp).verticalScroll(rememberScrollState()),
                verticalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                OutlinedTextField(name, { name = it }, label = { Text("名称") }, singleLine = true, modifier = Modifier.fillMaxWidth())
                OutlinedTextField(
                    command, { command = it }, label = { Text("命令 / 可执行文件") }, singleLine = true,
                    placeholder = { Text("例如 C:/tools/other-cli.exe") }, modifier = Modifier.fillMaxWidth(),
                )
                OutlinedTextField(
                    args, { args = it }, label = { Text("启动参数（空格分隔）") }, singleLine = true,
                    modifier = Modifier.fillMaxWidth(),
                )
                OutlinedTextField(
                    model, { model = it }, label = { Text("模型") }, singleLine = true,
                    modifier = Modifier.fillMaxWidth(),
                )
                Text(
                    "切换后适配器空闲时会自动重启；模型名以这个 CLI 自己支持的为准。",
                    style = MaterialTheme.typography.labelSmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
        },
        confirmButton = {
            TextButton(
                onClick = { onSave(name, command.trim(), args, model.trim()) },
                enabled = !saving && command.isNotBlank(),
            ) { Text(if (saving) "保存中…" else "保存") }
        },
        dismissButton = { TextButton(onClick = onDismiss, enabled = !saving) { Text("取消") } },
    )
}

@Composable
private fun CliModelDialog(
    cli: CliProfile,
    saving: Boolean,
    onSave: (String) -> Unit,
    onDismiss: () -> Unit,
) {
    var model by remember(cli) { mutableStateOf(cli.model) }
    // 后端预设会带上本机可用的模型（CodeBuddy 常用档 / Qoder / `opencode models`）；
    // 老服务端没带 models 时，CodeBuddy 仍回退到这几个常用 id。
    val codebuddy = cli.command.contains("codebuddy", ignoreCase = true)
    val presets = cli.models.ifEmpty {
        if (codebuddy) {
            listOf(
                "hy4flash-free",
                "hy4flash",
                "hy4std",
                "deepseek-v4.1-flash",
                "glm-5.4",
                "glm-5.3-flash",
                "glm-5.3",
                "glm-5.2",
                "minimax-m4",
                "minimax-m3.1-flash",
                "minimax-m2.7",
                "kimi-k3.1-pro",
                "kimi-k3-1",
                "kimi-k2.8-preview",
                "deepseek-v4-pro",
                "step-5",
                "mimo-v2.6-pro",
                "space-bunny",
            )
        } else {
            emptyList()
        }
    }
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text("${cli.name} 的模型") },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                if (presets.isNotEmpty()) {
                    Column(
                        modifier = Modifier
                            .heightIn(max = 220.dp)
                            .verticalScroll(rememberScrollState()),
                        verticalArrangement = Arrangement.spacedBy(6.dp),
                    ) {
                        presets.forEach {
                            FilterChip(
                                selected = model == it,
                                onClick = { model = it },
                                label = { Text(it, style = MaterialTheme.typography.labelSmall) },
                            )
                        }
                    }
                    Text(
                        if (codebuddy) {
                            "hy4flash-free 是免费额度；hy4flash / hy4std 等是付费档，按账号额度计费；hy4、hy4free 这种简写不认。"
                        } else {
                            "列表来自这个 CLI 在本机可用的模型；选一个即可，也可以手填。"
                        },
                        style = MaterialTheme.typography.labelSmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                }
                OutlinedTextField(
                    model, { model = it }, label = { Text("模型名") }, singleLine = true,
                    modifier = Modifier.fillMaxWidth(),
                )
                Text(
                    "保存并在列表里选中后，适配器空闲时自动换成这个模型。",
                    style = MaterialTheme.typography.labelSmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
        },
        confirmButton = {
            TextButton(onClick = { onSave(model.trim()) }, enabled = !saving && model.isNotBlank()) {
                Text(if (saving) "保存中…" else "保存")
            }
        },
        dismissButton = { TextButton(onClick = onDismiss, enabled = !saving) { Text("取消") } },
    )
}

@Composable
private fun ProviderEditDialog(
    initial: ApiProvider?,
    saving: Boolean,
    onSave: (name: String, baseUrl: String, apiKey: String?, model: String?) -> Unit,
    onDismiss: () -> Unit,
) {
    var name by remember(initial) { mutableStateOf(initial?.name ?: "") }
    var baseUrl by remember(initial) { mutableStateOf(initial?.baseUrl ?: "") }
    var apiKey by remember(initial) { mutableStateOf("") }
    var model by remember(initial) { mutableStateOf(initial?.model ?: "") }
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text(if (initial == null) "添加 API" else "编辑 API") },
        text = {
            Column(
                modifier = Modifier.heightIn(max = 440.dp).verticalScroll(rememberScrollState()),
                verticalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                OutlinedTextField(name, { name = it }, label = { Text("名称") }, singleLine = true, modifier = Modifier.fillMaxWidth())
                OutlinedTextField(
                    baseUrl, { baseUrl = it }, label = { Text("API 地址") }, singleLine = true,
                    placeholder = { Text("https://api.openai.com/v1") }, modifier = Modifier.fillMaxWidth(),
                )
                OutlinedTextField(
                    apiKey, { apiKey = it }, label = { Text("API Key") }, singleLine = true,
                    visualTransformation = PasswordVisualTransformation(),
                    placeholder = { Text(if (initial?.hasKey == true) "留空 = 保持已存的 Key" else "sk-…") },
                    modifier = Modifier.fillMaxWidth(),
                )
                if (initial?.hasKey == true) {
                    Text(
                        "已保存 ${initial.keyHint}；留空不会覆盖。",
                        style = MaterialTheme.typography.labelSmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                }
                OutlinedTextField(
                    model, { model = it }, label = { Text("默认模型（可留空）") }, singleLine = true,
                    modifier = Modifier.fillMaxWidth(),
                )
                Text(
                    "保存后点「加载模型」拉取这个 API 的模型列表，再选一个。",
                    style = MaterialTheme.typography.labelSmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
        },
        confirmButton = {
            TextButton(
                onClick = { onSave(name.trim(), baseUrl.trim(), apiKey.takeIf { it.isNotBlank() }, model.trim().takeIf { it.isNotBlank() }) },
                enabled = !saving && baseUrl.isNotBlank(),
            ) { Text(if (saving) "保存中…" else "保存") }
        },
        dismissButton = { TextButton(onClick = onDismiss, enabled = !saving) { Text("取消") } },
    )
}

@Composable
private fun ProviderModelDialog(
    provider: ApiProvider,
    onPick: (String) -> Unit,
    onDismiss: () -> Unit,
) {
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text("选择模型 · ${provider.name.ifBlank { "API" }}") },
        text = {
            if (provider.models.isEmpty()) {
                Text("还没加载到模型，先点「加载模型」。")
            } else {
                LazyColumn(Modifier.heightIn(max = 360.dp)) {
                    items(provider.models) { m ->
                        Row(
                            modifier = Modifier
                                .fillMaxWidth()
                                .clickable { onPick(m) },
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            RadioButton(selected = m == provider.model, onClick = { onPick(m) })
                            Text(m, style = MaterialTheme.typography.bodySmall, maxLines = 1, overflow = TextOverflow.Ellipsis)
                        }
                    }
                }
            }
        },
        confirmButton = { TextButton(onClick = onDismiss) { Text("关闭") } },
    )
}

@Composable
private fun ConfirmDialog(
    title: String,
    text: String,
    onConfirm: () -> Unit,
    onDismiss: () -> Unit,
) {
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text(title) },
        text = { Text(text) },
        confirmButton = {
            TextButton(onClick = onConfirm) { Text("删除", color = MaterialTheme.colorScheme.error) }
        },
        dismissButton = { TextButton(onClick = onDismiss) { Text("取消") } },
    )
}
