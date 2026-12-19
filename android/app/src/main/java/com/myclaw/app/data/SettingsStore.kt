package com.myclaw.app.data

import android.content.Context
import androidx.datastore.preferences.core.booleanPreferencesKey
import androidx.datastore.preferences.core.edit
import androidx.datastore.preferences.core.emptyPreferences
import androidx.datastore.preferences.core.longPreferencesKey
import androidx.datastore.preferences.core.stringPreferencesKey
import androidx.datastore.preferences.preferencesDataStore
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.catch
import kotlinx.coroutines.flow.map
import java.io.IOException

private val Context.dataStore by preferencesDataStore(name = "settings")

data class AppSettings(
    val pushEnabled: Boolean = true,
    val dndEnabled: Boolean = false,
    val notifyAgent: Boolean = true,
    val notifyTaskDone: Boolean = true,
    val notifyTaskError: Boolean = true,
    /** 后台提醒时手机是否震动（微信式提醒默认开）。 */
    val vibrate: Boolean = true,
    /** 主题 id：ember / ocean / violet / forest / light */
    val theme: String = "ember",
    /** 最近一次真的弹出后台通知的时间，用来在设置页自检。 */
    val lastNotifyAt: Long = 0,
    /** 已确认写入本地的同步游标：只有消息落库成功后才推进。 */
    val lastSyncedSeq: Long = 0,
    /** 同步策略版本；低于 SyncPolicy.CURRENT 时一次性从 seq=0 补齐历史。 */
    val syncPolicyVersion: Int = 0,
    /** 新建生图时上次选的模型 id，下次新建默认选中它。 */
    val lastImageModel: String = "",
)

class SettingsStore(private val context: Context) {

    val flow: Flow<AppSettings> = context.dataStore.data
        .catch { e -> if (e is IOException) emit(emptyPreferences()) else throw e }
        .map { p ->
            AppSettings(
                pushEnabled = p[PUSH] ?: true,
                dndEnabled = p[DND] ?: false,
                notifyAgent = p[AGENT] ?: true,
                notifyTaskDone = p[TASK_DONE] ?: true,
                notifyTaskError = p[TASK_ERROR] ?: true,
                vibrate = p[VIBRATE] ?: true,
                theme = p[THEME] ?: "ember",
                lastNotifyAt = p[LAST_NOTIFY_AT] ?: 0L,
                lastSyncedSeq = p[LAST_SYNCED_SEQ] ?: 0L,
                syncPolicyVersion = p[SYNC_POLICY_VERSION] ?: 0,
                lastImageModel = p[LAST_IMAGE_MODEL] ?: "",
            )
        }

    suspend fun setPushEnabled(v: Boolean) = put(PUSH, v)
    suspend fun setDndEnabled(v: Boolean) = put(DND, v)
    suspend fun setNotifyAgent(v: Boolean) = put(AGENT, v)
    suspend fun setNotifyTaskDone(v: Boolean) = put(TASK_DONE, v)
    suspend fun setNotifyTaskError(v: Boolean) = put(TASK_ERROR, v)
    suspend fun setVibrate(v: Boolean) = put(VIBRATE, v)

    suspend fun setTheme(id: String) {
        context.dataStore.edit { it[THEME] = id.take(20) }
    }

    suspend fun setLastNotifyAt(at: Long) {
        context.dataStore.edit { it[LAST_NOTIFY_AT] = at }
    }

    suspend fun setLastSyncedSeq(seq: Long) {
        context.dataStore.edit { it[LAST_SYNCED_SEQ] = seq }
    }

    suspend fun setLastImageModel(model: String) {
        context.dataStore.edit { it[LAST_IMAGE_MODEL] = model.take(80) }
    }

    /** 0.1.15 及以前游标可能被本地最大序号污染：一次性清回 0，并按新策略重扫历史。 */
    suspend fun resetSyncCursorForBackfill() {
        context.dataStore.edit {
            it[LAST_SYNCED_SEQ] = 0L
            it[SYNC_POLICY_VERSION] = SyncPolicy.CURRENT
        }
    }

    private suspend fun put(key: androidx.datastore.preferences.core.Preferences.Key<Boolean>, v: Boolean) {
        context.dataStore.edit { it[key] = v }
    }

    private companion object {
        val PUSH = booleanPreferencesKey("push_enabled")
        val DND = booleanPreferencesKey("dnd_enabled")
        val AGENT = booleanPreferencesKey("notify_agent")
        val TASK_DONE = booleanPreferencesKey("notify_task_done")
        val TASK_ERROR = booleanPreferencesKey("notify_task_error")
        val VIBRATE = booleanPreferencesKey("vibrate")
        val THEME = stringPreferencesKey("theme")
        val LAST_NOTIFY_AT = longPreferencesKey("last_notify_at")
        val LAST_SYNCED_SEQ = longPreferencesKey("last_synced_seq")
        val SYNC_POLICY_VERSION = androidx.datastore.preferences.core.intPreferencesKey("sync_policy_version")
        val LAST_IMAGE_MODEL = stringPreferencesKey("last_image_model")
    }
}
