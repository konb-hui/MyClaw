package com.myclaw.app

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent

/**
 * 开机 / 覆盖安装后把实时服务接回来。
 * 已登录才启动；没登录就什么都不做，避免空跑一条常驻通知。
 */
class BootReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent?) {
        val action = intent?.action ?: return
        if (action != Intent.ACTION_BOOT_COMPLETED && action != Intent.ACTION_MY_PACKAGE_REPLACED) return
        val app = context.applicationContext as? MyClawApp ?: return
        if (!app.container.local.isLoggedIn) return
        Notify.ensureChannels(context)
        RealtimeService.start(context)
    }
}
