package com.myclaw.app.ui.tasks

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
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.myclaw.app.AppViewModel
import com.myclaw.app.data.TaskDetailResponse
import com.myclaw.app.data.db.TaskEntity
import com.myclaw.app.ui.EmptyState
import com.myclaw.app.ui.StatusChip
import com.myclaw.app.ui.formatDayTime
import com.myclaw.app.ui.formatDuration
import com.myclaw.app.ui.statusColor
import com.myclaw.app.ui.statusLabel
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonPrimitive

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun TasksScreen(vm: AppViewModel) {
    val tasks by vm.tasks.collectAsStateWithLifecycle()
    val detail by vm.taskDetail.collectAsStateWithLifecycle()
    val loading by vm.taskLoading.collectAsStateWithLifecycle()
    val refreshing by vm.tasksRefreshing.collectAsStateWithLifecycle()

    LaunchedEffect(Unit) { vm.refreshTasks() }

    Scaffold(
        containerColor = MaterialTheme.colorScheme.background,
        topBar = {
            TopAppBar(
                title = { Text("任务") },
                colors = TopAppBarDefaults.topAppBarColors(containerColor = MaterialTheme.colorScheme.background),
                actions = {
                    IconButton(onClick = { vm.refreshTasks() }, enabled = !refreshing) {
                        if (refreshing) {
                            CircularProgressIndicator(modifier = Modifier.size(18.dp), strokeWidth = 2.dp)
                        } else {
                            Icon(Icons.Filled.Refresh, contentDescription = "刷新")
                        }
                    }
                },
            )
        },
    ) { pad ->
        if (tasks.isEmpty()) {
            Column(Modifier.padding(pad).fillMaxSize(), horizontalAlignment = Alignment.CenterHorizontally) {
                Spacer(Modifier.height(80.dp))
                EmptyState(
                    title = "还没有任务记录",
                    subtitle = "在聊天里发一句话，这里会出现她这一轮做了什么、用了多久、哪一步卡住了。",
                )
            }
        } else {
            LazyColumn(
                modifier = Modifier.padding(pad).fillMaxSize(),
                contentPadding = androidx.compose.foundation.layout.PaddingValues(12.dp),
                verticalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                items(tasks, key = { it.id }) { task ->
                    TaskCard(
                        task = task,
                        onClick = { vm.openTask(task.id) },
                        onCancel = { vm.cancelTask(task.id) },
                    )
                }
            }
        }
    }

    if (loading && detail == null) {
        // 详情拉取中
    }
    detail?.let { d ->
        TaskDetailDialog(
            detail = d,
            onDismiss = { vm.closeTask() },
            onCancel = { vm.cancelTask(d.task.id) },
            onResume = { vm.resumeTask(d.task.id) },
        )
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun TaskCard(task: TaskEntity, onClick: () -> Unit, onCancel: () -> Unit) {
    Card(
        onClick = onClick,
        colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
        modifier = Modifier.fillMaxWidth(),
    ) {
        Column(Modifier.padding(12.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text(
                    task.title.ifBlank { "（无标题）" },
                    style = MaterialTheme.typography.bodyLarge,
                    maxLines = 2,
                    overflow = TextOverflow.Ellipsis,
                    modifier = Modifier.weight(1f),
                )
                Spacer(Modifier.width(8.dp))
                StatusChip(statusLabel(task.status), statusColor(task.status))
            }
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                Text(
                    formatDayTime(task.createdAt),
                    style = MaterialTheme.typography.labelSmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
                Text(
                    "步骤 ${task.steps}",
                    style = MaterialTheme.typography.labelSmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
                Text(
                    formatDuration(task.durationMs),
                    style = MaterialTheme.typography.labelSmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
                if (task.status == "running") {
                    TextButton(onClick = onCancel) { Text("停止", style = MaterialTheme.typography.labelSmall) }
                }
            }
            (task.result ?: task.error)?.takeIf { it.isNotBlank() }?.let {
                Text(
                    it,
                    style = MaterialTheme.typography.bodyMedium,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    maxLines = 2,
                    overflow = TextOverflow.Ellipsis,
                )
            }
        }
    }
}

@Composable
private fun TaskDetailDialog(
    detail: TaskDetailResponse,
    onDismiss: () -> Unit,
    onCancel: () -> Unit,
    onResume: () -> Unit,
) {
    val task = detail.task
    AlertDialog(
        onDismissRequest = onDismiss,
        title = {
            Column {
                Text(task.title.ifBlank { "任务" })
                Spacer(Modifier.height(4.dp))
                Row(verticalAlignment = Alignment.CenterVertically) {
                    StatusChip(statusLabel(task.status), statusColor(task.status))
                    Spacer(Modifier.width(8.dp))
                    Text(
                        "${formatDayTime(task.createdAt)} · ${formatDuration(task.durationMs ?: 0)}",
                        style = MaterialTheme.typography.labelSmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                }
            }
        },
        text = {
            Column(
                modifier = Modifier
                    .heightIn(max = 420.dp)
                    .verticalScroll(rememberScrollState()),
                verticalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                Row {
                    Text("步骤", style = MaterialTheme.typography.labelMedium)
                    Spacer(Modifier.width(8.dp))
                    Text("${task.steps}", style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
                }
                task.result?.takeIf { it.isNotBlank() }?.let {
                    Text("结果", style = MaterialTheme.typography.labelMedium)
                    Text(it, style = MaterialTheme.typography.bodyMedium)
                }
                task.error?.takeIf { it.isNotBlank() }?.let {
                    Text("错误", style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.error)
                    Text(it, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.error)
                }
                if (detail.events.isNotEmpty()) {
                    HorizontalDivider()
                    Text("过程", style = MaterialTheme.typography.labelMedium)
                    detail.events.takeLast(60).forEach { ev ->
                        val payload = ev.payload
                        val text = remember(ev) {
                            listOfNotNull(
                                payload?.get("title")?.jsonPrimitive?.contentOrNull,
                                payload?.get("detail")?.jsonPrimitive?.contentOrNull,
                                payload?.get("status")?.jsonPrimitive?.contentOrNull?.let { "→ $it" },
                            ).joinToString(" · ").ifBlank { payload?.toString()?.take(120) ?: "" }
                        }
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            Text(
                                "#${ev.seq}",
                                style = MaterialTheme.typography.labelSmall,
                                color = MaterialTheme.colorScheme.onSurfaceVariant,
                                modifier = Modifier.width(36.dp),
                            )
                            Text(
                                text.ifBlank { ev.kind },
                                style = MaterialTheme.typography.bodySmall,
                                color = MaterialTheme.colorScheme.onSurfaceVariant,
                            )
                        }
                    }
                }
            }
        },
        confirmButton = {
            TextButton(onClick = onDismiss) { Text("关闭") }
        },
        dismissButton = {
            Row {
                if (task.status == "running") {
                    TextButton(onClick = onCancel) { Text("停止") }
                } else {
                    TextButton(onClick = onResume) { Text("续跑") }
                }
            }
        },
    )
}
