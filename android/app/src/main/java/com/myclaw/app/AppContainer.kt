package com.myclaw.app

import android.content.Context
import com.myclaw.app.data.Api
import com.myclaw.app.data.NovelApi
import com.myclaw.app.data.ChatRepository
import com.myclaw.app.data.LocalStore
import com.myclaw.app.data.NovelRepository
import com.myclaw.app.data.SettingsStore
import com.myclaw.app.data.TokenAuthenticator
import com.myclaw.app.data.WsClient
import com.myclaw.app.data.db.AppDatabase
import kotlinx.serialization.json.Json
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import retrofit2.Retrofit
import retrofit2.converter.kotlinx.serialization.asConverterFactory
import java.util.concurrent.TimeUnit

class AppContainer(context: Context) {
    val appContext: Context = context.applicationContext

    val json = Json {
        ignoreUnknownKeys = true
        explicitNulls = false
        encodeDefaults = true
    }

    val local = LocalStore(appContext)
    val settings = SettingsStore(appContext)
    val db = AppDatabase.get(appContext)

    var onAuthLost: (() -> Unit)? = null

    private val bareClient: OkHttpClient = OkHttpClient.Builder()
        .connectTimeout(15, TimeUnit.SECONDS)
        .readTimeout(30, TimeUnit.SECONDS)
        .build()

    private val authenticator = TokenAuthenticator(local, json, bareClient).also { a ->
        a.onAuthLost = { onAuthLost?.invoke() }
    }

    val http: OkHttpClient = OkHttpClient.Builder()
        .connectTimeout(15, TimeUnit.SECONDS)
        .readTimeout(60, TimeUnit.SECONDS)
        .writeTimeout(120, TimeUnit.SECONDS)
        .pingInterval(25, TimeUnit.SECONDS)
        .addInterceptor { chain ->
            val token = local.accessToken()
            val req = if (token != null) {
                chain.request().newBuilder().header("Authorization", "Bearer $token").build()
            } else chain.request()
            chain.proceed(req)
        }
        .authenticator(authenticator)
        .build()

    /** AI 写作/润色是长请求，单独给小说接口留足超时，不影响普通聊天的 60s 配置。 */
    private val novelHttp: OkHttpClient = http.newBuilder()
        .readTimeout(300, TimeUnit.SECONDS)
        .build()

    private val converter =
        json.asConverterFactory("application/json".toMediaType())

    @Volatile private var apiRef: Api? = null
    @Volatile private var novelApiRef: NovelApi? = null

    fun baseUrl(): String = local.serverUrl ?: ""

    @Synchronized
    fun setServer(base: String) {
        local.serverUrl = base
        apiRef = null
        novelApiRef = null
    }

    fun api(): Api {
        apiRef?.let { return it }
        synchronized(this) {
            apiRef?.let { return it }
            val base = baseUrl()
            require(base.isNotBlank()) { "还没设置服务器地址" }
            val a = Retrofit.Builder()
                .baseUrl(base)
                .client(http)
                .addConverterFactory(converter)
                .build()
                .create(Api::class.java)
            apiRef = a
            return a
        }
    }

    fun novelApi(): NovelApi {
        novelApiRef?.let { return it }
        synchronized(this) {
            novelApiRef?.let { return it }
            val a = Retrofit.Builder()
                .baseUrl(baseUrl())
                .client(novelHttp)
                .addConverterFactory(converter)
                .build()
                .create(NovelApi::class.java)
            novelApiRef = a
            return a
        }
    }

    /** 未登录时的探活/测试连接用：不带令牌，也不走自动刷新。 */
    fun tempApi(base: String): Api = Retrofit.Builder()
        .baseUrl(base)
        .client(bareClient)
        .addConverterFactory(converter)
        .build()
        .create(Api::class.java)

    fun fileUrl(id: String, thumbWidth: Int? = null): String {
        val base = baseUrl().trimEnd('/')
        val suffix = if (thumbWidth != null) "?w=$thumbWidth" else ""
        return "$base/api/files/$id$suffix"
    }

    val ws = WsClient(http, json)

    /**
     * 全局唯一仓库：界面和后台服务共用同一条 WebSocket。
     * 放在容器里而不是 ViewModel 里，进程被系统拉起时前台服务也能自己把连接接上。
     */
    val repo: ChatRepository by lazy { ChatRepository(this) }
    val novelRepo: NovelRepository by lazy { NovelRepository(this) }
}
