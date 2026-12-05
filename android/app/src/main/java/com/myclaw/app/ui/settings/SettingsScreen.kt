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
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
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
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.myclaw.app.AppViewModel
import com.myclaw.app.BuildConfig
import com.myclaw.app.DashBot
import com.myclaw.app.data.WsState

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun SettingsScreen(vm: AppViewModel) {
    val settings by vm.settings.collectAsStateWithLifecycle()
    val session by vm.session.collectAsStateWithLifecycle()
    val dash by vm.dash.collectAsStateWithLifecycle()
    var confirmLogout by remember { mutableStateOf(false) }

    LaunchedEffect(Unit) { vm.refreshDashboard() }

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
                        OutlinedButton(onClick = { vm.testConnection(vm.serverUrl) }) { Text("测试连接") }
                        OutlinedButton(onClick = { vm.refresh() }) { Text("刷新数据") }
                    }
                }
            }

            /* 通知 */
            item {
                SettingsCard(title = "通知") {
                    SwitchRow(
                        title = "推送总开关",
                        subtitle = "小米推送在 Phase 2 接入；关掉后不会收到离线通知",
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
                        IconButton(onClick = { vm.refreshDashboard() }) {
                            Icon(Icons.Filled.Refresh, contentDescription = "刷新")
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
private fun SettingsCard(title: String, content: @Composable () -> Unit) {
    Card(
        colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
        modifier = Modifier.fillMaxWidth(),
    ) {
        Column(Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            Text(title, style = MaterialTheme.typography.titleMedium)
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
