package com.myclaw.app.ui.settings

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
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
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.myclaw.app.AppViewModel
import com.myclaw.app.BrainUi
import com.myclaw.app.BuildConfig
import com.myclaw.app.DashBot
import com.myclaw.app.Notify
import com.myclaw.app.RealtimeService
import com.myclaw.app.data.ApiProvider
import com.myclaw.app.data.BrainState
import com.myclaw.app.data.CliProfile
import com.myclaw.app.data.WsState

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
    var confirmLogout by remember { mutableStateOf(false) }

    LaunchedEffect(Unit) {
        vm.refreshDashboard()
        vm.loadBrain()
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

            /* 大脑 */
            item {
                BrainCard(vm, brain)
            }

            /* 通知 */
            item {
                SettingsCard(title = "通知") {
                    val ctx = LocalContext.current
                    var canNotify by remember { mutableStateOf(Notify.canNotify(ctx)) }
                    var serviceOn by remember { mutableStateOf(RealtimeService.running) }
                    LaunchedEffect(Unit) {
                        canNotify = Notify.canNotify(ctx)
                        serviceOn = RealtimeService.running
                    }
                    InfoRow("后台常驻", if (serviceOn) "运行中 · 实时连接保活" else "未运行（登录后自动开启）")
                    InfoRow(
                        "通知权限",
                        if (canNotify) "已允许" else "已关闭",
                    )
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        OutlinedButton(onClick = {
                            vm.testNotification()
                            canNotify = Notify.canNotify(ctx)
                        }) { Text("测试通知") }
                        OutlinedButton(onClick = { Notify.openNotificationSettings(ctx) }) { Text("通知设置") }
                        OutlinedButton(onClick = { Notify.openBatterySettings(ctx) }) { Text("省电设置") }
                    }
                    Text(
                        "小米 / 澎湃：系统设置里把本应用设为「自启动」、省电策略选「无限制」，后台才不会被杀。",
                        style = MaterialTheme.typography.labelSmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                    HorizontalDivider()
                    SwitchRow(
                        title = "推送总开关",
                        subtitle = "关掉后不会收到后台提醒；离线推送要等 Phase 2 接厂商通道",
                        checked = settings.pushEnabled,
                        onChange = vm::setPush,
                    )
                    SwitchRow(
                        title = "免打扰",
                        subtitle = "只收 HIGH / URGENT 级别的消息",
                        checked = settings.dndEnabled,
                        onChange = vm::setDnd,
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
    val presets = listOf("deepseek-v4.1-flash", "hy4free", "qwen3.8-flash", "GLM-5.3-Flash", "Auto")
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text("${cli.name} 的模型") },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    presets.take(3).forEach {
                        FilterChip(selected = model == it, onClick = { model = it }, label = { Text(it, style = MaterialTheme.typography.labelSmall) })
                    }
                }
                Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    presets.drop(3).forEach {
                        FilterChip(selected = model == it, onClick = { model = it }, label = { Text(it, style = MaterialTheme.typography.labelSmall) })
                    }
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
