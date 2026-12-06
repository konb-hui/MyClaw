package com.myclaw.app

import android.Manifest
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import com.myclaw.app.ui.MainActivity
import java.util.concurrent.atomic.AtomicInteger

/**
 * 本机通知。没有走厂商推送通道（Phase 2 才接），
 * 只负责 App 进程还活着、WebSocket 收到新消息/任务结束时在通知栏提醒。
 */
object Notify {
    private const val CH_AGENT = "agent"
    private const val CH_TASK = "task"
    private val ids = AtomicInteger(1000)

    fun ensureChannels(ctx: Context) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
        val nm = ctx.getSystemService(NotificationManager::class.java) ?: return
        nm.createNotificationChannel(
            NotificationChannel(CH_AGENT, "她的消息", NotificationManager.IMPORTANCE_HIGH).apply {
                description = "智能体主动发来的消息"
            }
        )
        nm.createNotificationChannel(
            NotificationChannel(CH_TASK, "任务进展", NotificationManager.IMPORTANCE_DEFAULT).apply {
                description = "任务完成或出错"
            }
        )
    }

    fun agentMessage(ctx: Context, conversationId: String, conversationTitle: String, message: String) {
        if (!allowed(ctx)) return
        val title = conversationTitle.ifBlank { "她" }
        post(
            ctx = ctx,
            channel = CH_AGENT,
            title = title,
            text = snippet(message, "发来一条消息"),
            target = conversationIntent(ctx, conversationId),
            highPriority = true,
        )
    }

    fun taskFinished(ctx: Context, conversationId: String?, title: String, ok: Boolean, detail: String) {
        if (!allowed(ctx)) return
        post(
            ctx = ctx,
            channel = CH_TASK,
            title = if (ok) "任务完成" else "任务出错",
            text = snippet(listOf(title, detail).filter { it.isNotBlank() }.joinToString(" · "), "她这一轮结束了"),
            target = if (conversationId.isNullOrBlank()) {
                PendingIntent.getActivity(
                    ctx,
                    ids.incrementAndGet(),
                    Intent(ctx, MainActivity::class.java).apply {
                        action = Intent.ACTION_VIEW
                        data = Uri.parse("myclaw://tasks")
                        flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP
                    },
                    PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
                )
            } else {
                conversationIntent(ctx, conversationId)
            },
            highPriority = !ok,
        )
    }

    private fun conversationIntent(ctx: Context, conversationId: String): PendingIntent {
        val intent = Intent(ctx, MainActivity::class.java).apply {
            action = Intent.ACTION_VIEW
            data = Uri.parse("myclaw://conversation/$conversationId")
            flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP
        }
        return PendingIntent.getActivity(
            ctx,
            conversationId.hashCode(),
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
    }

    private fun post(
        ctx: Context,
        channel: String,
        title: String,
        text: String,
        target: PendingIntent,
        highPriority: Boolean,
    ) {
        val n = NotificationCompat.Builder(ctx, channel)
            .setSmallIcon(R.drawable.ic_notify)
            .setContentTitle(title)
            .setContentText(text)
            .setStyle(NotificationCompat.BigTextStyle().bigText(text))
            .setAutoCancel(true)
            .setContentIntent(target)
            .setPriority(if (highPriority) NotificationCompat.PRIORITY_HIGH else NotificationCompat.PRIORITY_DEFAULT)
            .setCategory(if (highPriority) NotificationCompat.CATEGORY_MESSAGE else NotificationCompat.CATEGORY_STATUS)
            .build()
        runCatching { NotificationManagerCompat.from(ctx).notify(ids.incrementAndGet(), n) }
    }

    private fun allowed(ctx: Context): Boolean {
        if (Build.VERSION.SDK_INT >= 33 &&
            ContextCompat.checkSelfPermission(ctx, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED
        ) {
            return false
        }
        return NotificationManagerCompat.from(ctx).areNotificationsEnabled()
    }

    private fun snippet(text: String, fallback: String): String {
        val oneLine = text.replace(Regex("\\s+"), " ").trim()
        if (oneLine.isEmpty()) return fallback
        return if (oneLine.length > 160) oneLine.take(160) + "…" else oneLine
    }
}
