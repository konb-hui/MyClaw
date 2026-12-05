package com.myclaw.app.data

import android.content.Context
import androidx.datastore.preferences.core.booleanPreferencesKey
import androidx.datastore.preferences.core.edit
import androidx.datastore.preferences.core.emptyPreferences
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
            )
        }

    suspend fun setPushEnabled(v: Boolean) = put(PUSH, v)
    suspend fun setDndEnabled(v: Boolean) = put(DND, v)
    suspend fun setNotifyAgent(v: Boolean) = put(AGENT, v)
    suspend fun setNotifyTaskDone(v: Boolean) = put(TASK_DONE, v)
    suspend fun setNotifyTaskError(v: Boolean) = put(TASK_ERROR, v)

    private suspend fun put(key: androidx.datastore.preferences.core.Preferences.Key<Boolean>, v: Boolean) {
        context.dataStore.edit { it[key] = v }
    }

    private companion object {
        val PUSH = booleanPreferencesKey("push_enabled")
        val DND = booleanPreferencesKey("dnd_enabled")
        val AGENT = booleanPreferencesKey("notify_agent")
        val TASK_DONE = booleanPreferencesKey("notify_task_done")
        val TASK_ERROR = booleanPreferencesKey("notify_task_error")
    }
}
