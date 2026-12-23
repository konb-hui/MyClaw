package com.myclaw.app.ui.novel

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.myclaw.app.ui.StatusChip
import com.myclaw.app.ui.statusColor

fun novelStatusLabel(status: String): String = when (status) {
    "draft" -> "草稿"
    "planning" -> "企划中"
    "writing" -> "创作中"
    "archived" -> "已归档"
    "open" -> "待处理"
    "applying" -> "AI 修改中"
    "applied" -> "已改好"
    "failed" -> "修改失败"
    "conflict" -> "版本冲突"
    "accepted" -> "已接受"
    "rejected" -> "已拒绝"
    "ignored" -> "已忽略"
    "resolved" -> "已处理"
    "manual" -> "需手动处理"
    "queued" -> "排队中"
    "running" -> "进行中"
    "done" -> "已完成"
    else -> status
}

fun chapterStatusLabel(status: String): String = when (status) {
    "outline" -> "待写"
    "writing" -> "创作中"
    "review" -> "待审阅"
    "revising" -> "修改中"
    "approved" -> "已确认"
    "archived" -> "已归档"
    else -> status
}

fun sourceLabel(source: String): String = when (source) {
    "ai_initial" -> "AI 初稿"
    "ai_local" -> "AI 局部修改"
    "ai_polish" -> "AI 整章润色"
    "ai_restructure" -> "AI 剧情重构"
    "user_edit" -> "手动编辑"
    "restore" -> "版本恢复"
    else -> source
}

@Composable
fun NovelCard(
    modifier: Modifier = Modifier,
    content: @Composable () -> Unit,
) {
    Card(
        modifier = modifier.fillMaxWidth(),
        shape = RoundedCornerShape(12.dp),
        colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.55f)),
    ) {
        Column(Modifier.padding(14.dp)) { content() }
    }
}

@Composable
fun NovelStatusChip(status: String, label: String = novelStatusLabel(status)) {
    StatusChip(label, statusColor(status))
}

@Composable
fun SectionTitle(title: String, action: (@Composable () -> Unit)? = null) {
    Row(Modifier.fillMaxWidth().padding(top = 6.dp, bottom = 6.dp), verticalAlignment = androidx.compose.ui.Alignment.CenterVertically) {
        Text(title, style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.SemiBold)
        Spacer(Modifier.weight(1f))
        action?.invoke()
    }
}

/** 逐行差异展示：新增绿、删除红，不修改正文。 */
@Composable
fun DiffBlock(added: List<String>, removed: List<String>) {
    if (added.isEmpty() && removed.isEmpty()) {
        Text("没有发现段落级变化", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
        return
    }
    Column(Modifier.fillMaxWidth()) {
        removed.forEach {
            Text("- $it", style = MaterialTheme.typography.bodySmall, color = Color(0xFFFF8A80), modifier = Modifier.padding(vertical = 2.dp))
        }
        added.forEach {
            Text("+ $it", style = MaterialTheme.typography.bodySmall, color = Color(0xFF81C784), modifier = Modifier.padding(vertical = 2.dp))
        }
        Spacer(Modifier.height(4.dp))
    }
}

fun computeDiff(before: String, after: String): Pair<List<String>, List<String>> {
    val a = before.split(Regex("\\n+")).map { it.trim() }.filter { it.isNotEmpty() }.toSet()
    val b = after.split(Regex("\\n+")).map { it.trim() }.filter { it.isNotEmpty() }.toSet()
    return (b - a).toList().take(40) to (a - b).toList().take(40)
}
