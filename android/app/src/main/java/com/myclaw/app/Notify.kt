package com.myclaw.app

import android.Manifest
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.provider.Settings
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
    private const val CH_SERVICE = "service"

    /** 前台服务常驻通知的固定 id：只更新，不叠加。 */
    const val SERVICE_ID = 9000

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
        nm.createNotificationChannel(
            NotificationChannel(CH_SERVICE, "后台常驻", NotificationManager.IMPORTANCE_LOW).apply {
                description = "保持与服务器的实时连接，以便她在后台也能提醒你"
                setShowBadge(false)
            }
        )
    }

    /** 常驻通知：低优先级、无声、不可滑掉；它的存在让进程不被系统冻结。 */
    fun serviceNotification(ctx: Context): Notification {
        val open = PendingIntent.getActivity(
            ctx,
            0,
            Intent(ctx, MainActivity::class.java).apply {
                flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP
            },
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
        return NotificationCompat.Builder(ctx, CH_SERVICE)
            .setSmallIcon(R.drawable.ic_notify)
            .setContentTitle("MyClaw 正在守着")
            .setContentText("她的消息和任务进展会实时提醒你")
            .setOngoing(true)
            .setSilent(true)
            .setShowWhen(false)
            .setPriority(NotificationCompat.PRIORITY_LOW)
            .setCategory(NotificationCompat.CATEGORY_SERVICE)
            .setContentIntent(open)
            .build()
    }

    /** 通知权限是否可用（系统总开关 + Android 13 运行时权限）。 */
    fun canNotify(ctx: Context): Boolean = allowed(ctx)

    /** 从设置里发一条测试通知；返回 false 时调用方负责提示去开权限。 */
    fun test(ctx: Context): Boolean {
        ensureChannels(ctx)
        if (!allowed(ctx)) return false
        post(
            ctx = ctx,
            channel = CH_AGENT,
            title = "测试通知",
            text = "看到这条，说明她在后台也能叫醒你了。",
            target = PendingIntent.getActivity(
                ctx,
                ids.incrementAndGet(),
                Intent(ctx, MainActivity::class.java).apply {
                    flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP
                },
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
            ),
            highPriority = true,
        )
        return true
    }

    /** 打开本 App 的通知设置（渠道开关、免打扰都在里面）。 */
    fun openNotificationSettings(ctx: Context) {
        val intent = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS)
                .putExtra(Settings.EXTRA_APP_PACKAGE, ctx.packageName)
        } else {
            Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS)
                .setData(Uri.parse("package:${ctx.packageName}"))
        }
        runCatching { ctx.startActivity(intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) }
    }

    /** 打开系统里的 App 详情页：小米/澎湃在这里关省电限制、开自启动。 */
    fun openBatterySettings(ctx: Context) {
        val intent = Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS)
            .setData(Uri.parse("package:${ctx.packageName}"))
        runCatching { ctx.startActivity(intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) }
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
