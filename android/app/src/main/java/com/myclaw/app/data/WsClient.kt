package com.myclaw.app.data

import kotlinx.coroutines.channels.awaitClose
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.callbackFlow
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener

/**
 * /ws/v2 客户端。连接期间把帧作为 Flow 吐出；断线由上层重连。
 * 特殊帧：__open / __closed / __failure，用于让仓库区分「连上没连上」。
 */
class WsClient(private val client: OkHttpClient, private val json: Json) {

    @Volatile private var socket: WebSocket? = null

    fun connect(base: String, accessToken: String): Flow<JsonObject> = callbackFlow {
        val wsUrl = base.trimEnd('/').replaceFirst("http", "ws") + "/ws/v2"
        val request = Request.Builder()
            .url(wsUrl)
            .header("Authorization", "Bearer $accessToken")
            .build()
        val ws = client.newWebSocket(request, object : WebSocketListener() {
            override fun onOpen(webSocket: WebSocket, response: Response) {
                trySend(buildJsonObject { put("type", "__open") })
            }

            override fun onMessage(webSocket: WebSocket, text: String) {
                val obj = runCatching { json.parseToJsonElement(text) as? JsonObject }.getOrNull()
                if (obj != null) trySend(obj)
            }

            override fun onClosed(webSocket: WebSocket, code: Int, reason: String) {
                trySend(buildJsonObject { put("type", "__closed"); put("code", code) })
                close()
            }

            override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) {
                trySend(buildJsonObject { put("type", "__failure"); put("message", t.message ?: "") })
                close()
            }
        })
        socket = ws
        awaitClose {
            if (socket === ws) socket = null
            ws.cancel()
        }
    }

    fun send(obj: JsonObject): Boolean = runCatching { socket?.send(obj.toString()) == true }.getOrDefault(false)

    fun close() {
        socket?.close(1000, "bye")
        socket = null
    }
}
