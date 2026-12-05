package com.myclaw.app.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonObject
import java.text.SimpleDateFormat
import java.util.Calendar
import java.util.Date
import java.util.Locale

private val looseJson = Json { ignoreUnknownKeys = true }

fun parseMetadata(raw: String?): JsonObject? = runCatching {
    raw?.let { looseJson.parseToJsonElement(it).jsonObject }
}.getOrNull()

fun formatClock(ms: Long): String =
    SimpleDateFormat("HH:mm", Locale.CHINA).format(Date(ms))

fun formatDayTime(ms: Long): String {
    if (ms <= 0) return ""
    val now = Calendar.getInstance()
    val then = Calendar.getInstance().apply { timeInMillis = ms }
    val sameYear = now.get(Calendar.YEAR) == then.get(Calendar.YEAR)
    val sameDay = sameYear && now.get(Calendar.DAY_OF_YEAR) == then.get(Calendar.DAY_OF_YEAR)
    return when {
        sameDay -> "今天 " + formatClock(ms)
        sameYear -> SimpleDateFormat("M月d日 HH:mm", Locale.CHINA).format(Date(ms))
        else -> SimpleDateFormat("yyyy年M月d日 HH:mm", Locale.CHINA).format(Date(ms))
    }
}

fun formatSeconds(total: Int): String {
    if (total < 60) return "${total}s"
    val m = total / 60
    val s = total % 60
    return if (s == 0) "${m}m" else "${m}m${s}s"
}

fun formatDuration(ms: Long): String {
    if (ms <= 0) return "—"
    val sec = ms / 1000
    return when {
        sec < 60 -> "${sec}s"
        sec < 3600 -> "${sec / 60}m${if (sec % 60 > 0) "${sec % 60}s" else ""}"
        else -> "${sec / 3600}h${(sec % 3600) / 60}m"
    }
}

fun statusLabel(status: String): String = when (status) {
    "queued" -> "排队中"
    "running" -> "进行中"
    "done" -> "已完成"
    "failed" -> "出错"
    "cancelled" -> "已取消"
    else -> status
}

@Composable
fun statusColor(status: String): Color = when (status) {
    "running" -> Color(0xFFFFB74D)
    "done" -> Color(0xFF81C784)
    "failed" -> MaterialTheme.colorScheme.error
    "cancelled" -> MaterialTheme.colorScheme.onSurfaceVariant
    else -> Color(0xFF90CAF9)
}

@Composable
fun StatusChip(text: String, color: Color, modifier: Modifier = Modifier) {
    Row(
        modifier = modifier
            .background(color.copy(alpha = 0.16f), RoundedCornerShape(50))
            .padding(horizontal = 8.dp, vertical = 2.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(4.dp),
    ) {
        Spacer(
            Modifier
                .size(6.dp)
                .background(color, CircleShape)
        )
        Text(text, style = MaterialTheme.typography.labelSmall, color = color)
    }
}

@Composable
fun EmptyState(title: String, subtitle: String, modifier: Modifier = Modifier) {
    Column(
        modifier = modifier.fillMaxWidth().padding(32.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        Text(
            title,
            style = MaterialTheme.typography.titleMedium,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
            textAlign = TextAlign.Center,
        )
        Spacer(Modifier.height(6.dp))
        Text(
            subtitle,
            style = MaterialTheme.typography.bodyMedium,
            color = MaterialTheme.colorScheme.onSurfaceVariant.copy(alpha = 0.75f),
            textAlign = TextAlign.Center,
        )
    }
}
