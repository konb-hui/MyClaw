package com.myclaw.app

import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder
import androidx.core.app.ServiceCompat
import androidx.core.content.ContextCompat

/**
 * 后台常驻：让进程和 /ws/v2 连接在 App 退到后台后继续活着。
 *
 * 没有厂商推送通道（Phase 2 才接），系统在 Doze / 小米省电策略下会冻结或杀掉普通进程，
 * 冻结后 WebSocket 收不到帧，自然也就没有通知。前台服务带一条低优先级常驻通知，
 * 让系统把本进程当"正在为用户做事"，从而保留网络与 CPU 配额。
 *
 * 生命周期：登录后由 MainActivity 启动；退出登录时停掉。被系统回收后 START_STICKY 会拉起。
 */
class RealtimeService : Service() {

    override fun onCreate() {
        super.onCreate()
        val app = application as MyClawApp
        Notify.ensureChannels(this)
        ServiceCompat.startForeground(
            this,
            Notify.SERVICE_ID,
            Notify.serviceNotification(this),
            if (Build.VERSION.SDK_INT >= 34) ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE else 0,
        )
        running = true
        if (app.container.local.isLoggedIn) app.container.repo.ensureRealtime()
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        val app = application as MyClawApp
        if (!app.container.local.isLoggedIn) {
            stopSelf()
            return START_NOT_STICKY
        }
        app.container.repo.ensureRealtime()
        // 进程刚被拉起时，把离线期间的消息补齐；补发通知由仓库按游标判断。
        app.container.repo.catchUp()
        return START_STICKY
    }

    override fun onDestroy() {
        running = false
        super.onDestroy()
    }

    override fun onBind(intent: Intent?): IBinder? = null

    companion object {
        /** 仅表示"本进程里服务在跑"，进程被杀后自然归 false。设置页用它做诊断。 */
        @Volatile
        var running: Boolean = false
            private set

        fun start(ctx: Context) {
            val app = ctx.applicationContext as? MyClawApp ?: return
            if (!app.container.local.isLoggedIn) return
            runCatching {
                ContextCompat.startForegroundService(app, Intent(app, RealtimeService::class.java))
            }
        }

        fun stop(ctx: Context) {
            val app = ctx.applicationContext
            runCatching { app.stopService(Intent(app, RealtimeService::class.java)) }
            running = false
        }
    }
}
