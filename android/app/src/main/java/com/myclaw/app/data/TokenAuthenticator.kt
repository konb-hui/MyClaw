package com.myclaw.app.data

import kotlinx.serialization.json.Json
import okhttp3.Authenticator
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import okhttp3.Response
import okhttp3.Route

/**
 * 401 时自动用 refresh 换新令牌并重放原请求。
 * - 单个进程内串行刷新（synchronized），避免两个请求同时刷新把 refresh 用废。
 * - 刷新请求走独立的 bareClient（无 Authenticator），不会递归。
 */
class TokenAuthenticator(
    private val local: LocalStore,
    private val json: Json,
    private val bareClient: OkHttpClient,
) : Authenticator {

    var onAuthLost: (() -> Unit)? = null
    private val lock = Any()

    override fun authenticate(route: Route?, response: Response): Request? {
        if (response.request.url.encodedPath.startsWith("/api/auth/")) return null
        val oldAccess = response.request.header("Authorization")
            ?.removePrefix("Bearer ")?.trim()
        synchronized(lock) {
            val current = local.accessToken()
            if (current != null && current != oldAccess) {
                return response.request.newBuilder()
                    .header("Authorization", "Bearer $current")
                    .build()
            }
            val refresh = local.refreshToken() ?: return lost()
            val base = local.serverUrl ?: return lost()
            val body = json.encodeToString(RefreshRequest.serializer(), RefreshRequest(refresh))
            val req = Request.Builder()
                .url(base.trimEnd('/') + "/api/auth/refresh")
                .post(body.toRequestBody("application/json; charset=utf-8".toMediaType()))
                .build()
            return try {
                bareClient.newCall(req).execute().use { r ->
                    if (!r.isSuccessful) {
                        lost()
                    } else {
                        val text = r.body?.string().orEmpty()
                        val tr = json.decodeFromString(TokenResponse.serializer(), text)
                        // 新令牌必须真正加密落盘；失败就当登录失效，绝不带着内存里的临时值继续跑。
                        if (!local.setTokens(tr.accessToken, tr.refreshToken)) return lost()
                        response.request.newBuilder()
                            .header("Authorization", "Bearer ${tr.accessToken}")
                            .build()
                    }
                }
            } catch (_: Exception) {
                null
            }
        }
    }

    private fun lost(): Request? {
        local.clearTokens()
        onAuthLost?.invoke()
        return null
    }
}
