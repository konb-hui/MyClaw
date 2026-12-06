package com.myclaw.app

import android.app.Activity
import android.app.Application
import android.os.Bundle

class MyClawApp : Application() {
    lateinit var container: AppContainer
        private set

    /** 是否至少有一个界面处于「已启动」状态；后台时用来决定要不要发通知。 */
    @Volatile
    var foreground: Boolean = false
        private set

    private var startedCount = 0

    override fun onCreate() {
        super.onCreate()
        container = AppContainer(this)
        Notify.ensureChannels(this)
        registerActivityLifecycleCallbacks(object : ActivityLifecycleCallbacks {
            override fun onActivityStarted(activity: Activity) {
                startedCount++
                foreground = true
            }

            override fun onActivityStopped(activity: Activity) {
                startedCount = (startedCount - 1).coerceAtLeast(0)
                foreground = startedCount > 0
            }

            override fun onActivityCreated(activity: Activity, savedInstanceState: Bundle?) = Unit
            override fun onActivityResumed(activity: Activity) = Unit
            override fun onActivityPaused(activity: Activity) = Unit
            override fun onActivitySaveInstanceState(activity: Activity, outState: Bundle) = Unit
            override fun onActivityDestroyed(activity: Activity) = Unit
        })
    }
}
