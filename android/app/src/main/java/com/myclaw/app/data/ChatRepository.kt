package com.myclaw.app.data

import android.content.ContentResolver
import android.content.ContentValues
import android.net.Uri
import android.os.Environment
import android.os.SystemClock
import android.provider.MediaStore
import android.provider.OpenableColumns
import android.webkit.MimeTypeMap
import com.myclaw.app.AppContainer
import com.myclaw.app.MyClawApp
import com.myclaw.app.Notify
import com.myclaw.app.data.db.ConversationEntity
import com.myclaw.app.data.db.MessageEntity
import com.myclaw.app.data.db.TaskEntity
import com.myclaw.app.data.db.TaskEventEntity
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.withContext
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asSharedFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.withTimeoutOrNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonArray
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.decodeFromJsonElement
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put
import okhttp3.HttpUrl.Companion.toHttpUrl
import okhttp3.MediaType
import okhttp3.MediaType.Companion.toMediaTypeOrNull
import okhttp3.Request
import okhttp3.RequestBody
import okio.BufferedSink
import okio.source
import retrofit2.HttpException
import java.io.File
import java.net.URLEncoder
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap

class RepoException(message: String) : Exception(message)

/** 单文件上传上限；Cloudflare 隧道对单请求的硬上限是 100MB。 */
private const val MAX_UPLOAD_BYTES = 100L * 1024 * 1024

/** 固定锚域名：开机用它问当前直连地址，本身走隧道但只传几个字节，慢一点无所谓。 */
private const val DEFAULT_ANCHOR = "https://live.konb.dpdns.org/"

/** 地址规范化：允许只填域名/IP；局域网与 IPv6 走 http，公网默认 https；去掉多余路径。 */
fun normalizeBaseUrl(raw: String): String {
    var s = raw.trim()
    if (s.isEmpty()) throw RepoException("服务器地址不能空")
    if (!s.startsWith("http://") && !s.startsWith("https://")) {
        val slash = s.indexOf('/')
        val hostPart = if (slash >= 0) s.substring(0, slash) else s
        val tail = if (slash >= 0) s.substring(slash) else ""
        var fixedHost = hostPart
        // 裸 IPv6（没带方括号）：8 组地址，末尾若有第 9 段就当端口
        if (!hostPart.startsWith("[") && hostPart.count { it == ':' } >= 2 && !hostPart.contains("::")) {
            val parts = hostPart.split(':')
            if (parts.size == 9) {
                fixedHost = "[" + parts.take(8).joinToString(":") + "]:" + parts[8]
            } else if (parts.size == 8) {
                fixedHost = "[$hostPart]"
            }
        }
        val isLocal = fixedHost == "localhost" ||
            Regex("^\\d{1,3}(\\.\\d{1,3}){3}(:\\d+)?$").matches(fixedHost) ||
            Regex("^\\[[0-9a-fA-F:]+\\](:\\d+)?$").matches(fixedHost)
        s = (if (isLocal) "http://" else "https://") + fixedHost + tail
    }
    val url = runCatching { s.toHttpUrl() }.getOrNull()
        ?: throw RepoException("地址格式不对：$raw")
    val hostPart = if (url.host.contains(':') && !url.host.startsWith("[")) "[${url.host}]" else url.host
    return "${url.scheme}://$hostPart:${url.port}/"
}

class ChatRepository(private val c: AppContainer) {

    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private val json = c.json
    private val msgDao = c.db.messages()
    private val convDao = c.db.conversations()
    private val taskDao = c.db.tasks()

    private val _loggedIn = MutableStateFlow(c.local.isLoggedIn)
    val loggedIn: StateFlow<Boolean> = _loggedIn.asStateFlow()

    private val _session = MutableStateFlow(SessionState())
    val session: StateFlow<SessionState> = _session.asStateFlow()

    private val _activeConversation = MutableStateFlow<String?>(null)
    val activeConversation: StateFlow<String?> = _activeConversation.asStateFlow()

    /** hello 与启动会同时触发 syncDelta；串行化，避免两套全量同步抢游标、重复写库。 */
    private val syncMutex = Mutex()

    /** 消息落库 + 草稿收尾：整页同步和 WS 单条共用同一套规则。 */
    private val applier = ServerMessageApplier(
        msgDao = msgDao,
        convDao = convDao,
        session = _session,
        activeConversation = { _activeConversation.value },
        isForeground = { (c.appContext as? MyClawApp)?.foreground == true },
        onMissingConversation = { scope.launch { runCatching { syncAll() } } },
        onViewingAgentMessage = { dto ->
            msgDao.markReadByConversation(dto.conversationId, System.currentTimeMillis())
            convDao.markRead(dto.conversationId)
            runCatching { c.api().readConversation(dto.conversationId, ReadRequest(dto.seq)) }
        },
        onRealtimeAgentMessage = { dto -> maybeNotifyAgent(dto) },
    )

    private val syncEngine = SyncEngine(
        remote = object : SyncRemote {
            override suspend fun conversations() = c.api().conversations()
            override suspend fun sync(afterSeq: Long, limit: Int) = c.api().sync(afterSeq, limit)
            override suspend fun latestMessages(conversationId: String, limit: Int) =
                c.api().messages(conversationId, 0, limit, latest = limit)
        },
        cursor = object : SyncCursorStore {
            override suspend fun settings() = c.settings.flow.first()
            override suspend fun setLastSyncedSeq(seq: Long) = c.settings.setLastSyncedSeq(seq)
            override suspend fun resetSyncCursorForBackfill() = c.settings.resetSyncCursorForBackfill()
        },
        msgDao = msgDao,
        convDao = convDao,
        applyPage = { msgs -> applier.applyPage(msgs) },
        onCatchUp = { msgs, after -> notifyCatchUp(msgs, after) },
        onLatestSeq = { seq ->
            _session.value = _session.value.copy(latestSeq = maxOf(_session.value.latestSeq, seq))
        },
        mutex = syncMutex,
    )

    private val _toasts = MutableSharedFlow<String>(extraBufferCapacity = 16)
    val toasts: SharedFlow<String> = _toasts.asSharedFlow()

    val settings = c.settings.flow
    val conversations: Flow<List<ConversationEntity>> = convDao.observeAll()
    val tasks: Flow<List<TaskEntity>> = taskDao.observeAll()
    val agentMessages: Flow<List<MessageEntity>> = msgDao.observeAgentMessages()

    private val _imageJobs = MutableStateFlow<List<ImageJobDto>>(emptyList())
    val imageJobs: StateFlow<List<ImageJobDto>> = _imageJobs.asStateFlow()
    private val _imageRunning = MutableStateFlow(0)
    val imageRunning: StateFlow<Int> = _imageRunning.asStateFlow()

    private var realtimeJob: Job? = null

    /** 已在后台提醒过的服务端消息 id：WS 实时帧和补同步可能碰到同一条，别响两次。 */
    private val notifiedIds: MutableSet<String> =
        java.util.Collections.newSetFromMap(java.util.concurrent.ConcurrentHashMap())

    /** 等服务端 prompt.accepted / message.status 的确认；超时后必须靠 client_msg_id 查或重试。 */
    private sealed interface SendAck {
        data class Accepted(val message: MessageDto?) : SendAck
        data class Failed(val message: String, val retryAfter: Int?) : SendAck
    }
    private val pendingAcks = ConcurrentHashMap<String, CompletableDeferred<SendAck>>()
    private val ACK_TIMEOUT_MS = 10_000L

    init {
        c.onAuthLost = {
            scope.launch { forceLogout("登录已失效，请重新登录") }
        }
        if (_loggedIn.value) {
            // 先问一次锚域名，把地址跟到最新直连（IPv6 换了也能自动跟上），再连。
            // 这一步失败不影响：refreshAddressFromAnchor 内部会保留已存地址。
            scope.launch {
                runCatching { refreshAddressFromAnchor() }
                startRealtime()
                runCatching { syncAll() }.onFailure { /* 离线启动不打扰 */ }
            }
        }
    }

    /* ───────────── 流程 ───────────── */

    suspend fun testConnection(rawServer: String): String {
        val base = normalizeBaseUrl(rawServer)
        val api = c.tempApi(base)
        val t0 = SystemClock.elapsedRealtime()
        val health = runCatching { api.health() }.getOrElse {
            throw RepoException("连不上这个地址：${it.message ?: "网络错误"}")
        }
        val ms = SystemClock.elapsedRealtime() - t0
        if (!health.ok || health.service != "myclaw") {
            throw RepoException("这不是 MyClaw 服务（返回 ${health.service.ifBlank { "未知" }}）")
        }
        return "连接正常 · 协议 ${health.protocol} · ${ms}ms"
    }

    suspend fun login(rawServer: String, passphrase: String, deviceName: String, deviceModel: String?) {
        if (passphrase.isBlank()) throw RepoException("口令不能空")
        val base = normalizeBaseUrl(rawServer)
        val probe = c.tempApi(base)
        val health = runCatching { probe.health() }.getOrElse {
            throw RepoException("连不上这个地址：${it.message ?: "网络错误"}")
        }
        if (!health.ok || health.service != "myclaw") throw RepoException("这个地址不是 MyClaw 服务")

        c.setServer(base)
        val res = try {
            c.api().login(
                LoginRequest(
                    passphrase = passphrase,
                    deviceName = deviceName.ifBlank { "安卓设备" },
                    deviceModel = deviceModel,
                )
            )
        } catch (e: HttpException) {
            throw RepoException(httpErrorText(e))
        }
        val dev = res.device
        val saved = c.local.saveSession(
            base = base,
            access = res.accessToken,
            refresh = res.refreshToken,
            deviceId = dev?.id,
            deviceName = dev?.deviceName ?: deviceName,
            deviceModel = deviceModel,
        )
        if (!saved) {
            // 加密/落盘失败：这次登录不算成功，别让 UI 以为已经登录。
            throw RepoException("无法安全保存凭证（系统密钥不可用），请重试或检查设备安全设置")
        }
        // 记住口令（加密存 Keystore），下次登录页自动带出，不用重输。
        runCatching { c.local.savePassphrase(passphrase) }
        // 填的是域名就当锚记住；纯 IP（IPv6 含 a-f 字母，IPv4 是数字点）会变，不当锚。
        val host = runCatching { base.toHttpUrl().host }.getOrDefault("")
        val isIp = host.contains(":") || host.matches(Regex("\\d+(\\.\\d+){3}"))
        if (host.isNotBlank() && !isIp) runCatching { c.local.anchorUrl = base }
        c.settings.setLastSyncedSeq(0)
        _loggedIn.value = true
        _session.value = SessionState(ws = WsState.CONNECTING)
        syncAll()
        startRealtime()
    }

    suspend fun logout() {
        runCatching { c.api().logout() }
        forceLogout(null)
    }

    private suspend fun forceLogout(reason: String?) {
        realtimeJob?.cancel()
        realtimeJob = null
        c.ws.close()
        c.local.clear()
        msgDao.deleteAll()
        taskDao.deleteAllEvents()
        taskDao.deleteAll()
        convDao.deleteAll()
        runCatching { c.settings.setLastSyncedSeq(0) }
        _loggedIn.value = false
        _session.value = SessionState(lastError = reason)
        _activeConversation.value = null
    }

    fun selectConversation(id: String) {
        if (_activeConversation.value == id) return
        _activeConversation.value = id
        markRead(id)
    }

    fun clearError() {
        _session.value = _session.value.copy(lastError = null)
    }

    fun toast(text: String) {
        _toasts.tryEmit(text)
    }

    /* ───────────── 消息读取 ───────────── */

    fun observeMessages(conversationId: String, limit: Int = 60): Flow<List<MessageEntity>> =
        msgDao.observeWindow(conversationId, limit)

    fun searchMessages(conversationId: String, q: String): Flow<List<MessageEntity>> =
        msgDao.search(conversationId, q.trim())

    fun searchAllMessages(q: String): Flow<List<MessageEntity>> =
        msgDao.searchAll(q.trim())

    fun observeTaskEvents(taskId: String): Flow<List<TaskEventEntity>> =
        taskDao.observeEvents(taskId)

    suspend fun syncAll() {
        if (!_loggedIn.value) return
        syncEngine.syncAll()
    }

    /** 手动刷新：拉每个会话真正最新的 N 条（按会话查询），不推进全量同步游标。 */
    suspend fun syncLatest() {
        if (!_loggedIn.value) return
        syncEngine.syncLatest()
    }

    suspend fun syncDelta() {
        if (!_loggedIn.value) return
        syncEngine.syncDelta()
    }

    suspend fun refreshTasks() {
        val res = c.api().tasks()
        val now = System.currentTimeMillis()
        res.tasks.forEach { dto ->
            val prev = runCatching { taskDao.get(dto.id)?.status }.getOrNull()
            taskDao.upsert(dto.toEntity())
            // 只补发最近半小时内结束的，避免首次同步把旧任务全弹一遍
            val finishedAt = dto.finishedAt ?: dto.updatedAt ?: 0L
            if (finishedAt > 0 && now - finishedAt <= 30 * 60_000) maybeNotifyTask(dto, prev)
        }
    }

    /** 拉任务详情 + 工具事件，供详情弹窗使用。 */
    suspend fun loadTaskDetail(taskId: String): TaskDetailResponse {
        val detail = c.api().task(taskId)
        taskDao.upsert(detail.task.toEntity())
        taskDao.upsertEvents(detail.events.map { TaskEventEntity(taskId, it.seq, it.kind, it.payload?.toString(), it.at) })
        return detail
    }

    suspend fun cancelTask(taskId: String) {
        try {
            c.api().cancelTask(taskId)
            toast("已通知停止")
        } catch (e: HttpException) {
            throw RepoException(httpErrorText(e))
        }
    }

    /** 刷新生图任务（列表，不含 base64 大图）。 */
    suspend fun refreshImageJobs() {
        val res = c.api().imageJobs()
        _imageJobs.value = res.jobs
        _imageRunning.value = res.running
    }

    suspend fun cancelImageJob(id: String) {
        try {
            c.api().cancelImageJob(id)
            toast("已停止这次生图")
            refreshImageJobs()
        } catch (e: HttpException) {
            throw RepoException(httpErrorText(e))
        }
    }

    /** 重新生成一张（换种子，覆盖原记录），提交后刷新列表。 */
    suspend fun regenerateImageJob(id: String) {
        try {
            c.api().regenerateImageJob(id)
            toast("已重新生成，稍后刷新看新图")
            refreshImageJobs()
        } catch (e: HttpException) {
            throw RepoException(httpErrorText(e))
        }
    }

    /** 删除一条生图记录（App 创建的和其他来源的都行），删完刷新列表。 */
    suspend fun deleteImageJob(id: String) {
        try {
            c.api().deleteImageJob(id)
            toast("已删除这条生图记录")
            refreshImageJobs()
        } catch (e: HttpException) {
            throw RepoException(httpErrorText(e))
        }
    }

    /** 手动提交一张生图任务，提交后刷新列表。 */
    suspend fun createImageJob(req: ImageJobCreateRequest): ImageJobCreateResponse {
        try {
            val res = c.api().createImageJob(req)
            toast("已提交生图")
            refreshImageJobs()
            return res
        } catch (e: HttpException) {
            throw RepoException(httpErrorText(e))
        }
    }

    /** 可选模型 ID 列表（给手动生图页选模型）。效果好的排前面，未列入的排后面。 */
    suspend fun imageModels(): List<String> {
        return try {
            val all = c.api().imageModels().data.map { it.id }.filter { it.isNotBlank() }
            // 越靠前越好：新一代通用模型在前，老 SD1.5 垫底；未在表里的按原顺序排在这两组之间。
            val priority = listOf(
                "qwen-image-2.1", "krea2-turbo", "moss-image", "anima",
                "Illustrious-XL-v1.0", "animagine-xl-4.0", "Counterfeit-V3.0_fp16",
                "Juggernaut-XL_v9", "RealVisXL_V5.0_fp16", "v1-5-pruned-emaonly",
            )
            val rank = { id: String -> priority.indexOf(id).let { if (it < 0) priority.size else it } }
            all.sortedBy(rank)
        } catch (e: Exception) {
            emptyList()
        }
    }

    /** 记住新建生图上次选的模型。 */
    suspend fun setLastImageModel(model: String) = c.settings.setLastImageModel(model)

    /** 下载生图结果到缓存目录，返回本地文件，供查看详情/分享。 */
    suspend fun downloadImage(path: String, nameHint: String = ""): File = withContext(Dispatchers.IO) {
        val name = path.substringAfterLast('/')
        val safe = nameHint.ifBlank { name }.replace(Regex("[\\\\/:*?\"<>|]"), "_")
        val dir = File(c.appContext.cacheDir, "image_out").apply { mkdirs() }
        val file = File(dir, safe.ifBlank { "image.png" })
        if (file.exists() && file.length() > 0) return@withContext file
        val body = c.api().downloadImage(name)
        body.use { resp ->
            val part = File(dir, "$safe.part")
            java.io.FileOutputStream(part).use { out ->
                resp.byteStream().use { input ->
                    val buf = ByteArray(64 * 1024)
                    while (true) {
                        val n = input.read(buf)
                        if (n <= 0) break
                        out.write(buf, 0, n)
                    }
                    out.flush()
                }
            }
            if (file.exists()) file.delete()
            if (!part.renameTo(file)) { part.copyTo(file, overwrite = true); part.delete() }
        }
        file
    }

    suspend fun resumeTask(taskId: String) {
        try {
            c.api().resumeTask(taskId)
        } catch (e: HttpException) {
            throw RepoException(httpErrorText(e))
        }
    }

    fun markRead(conversationId: String) {
        scope.launch {
            val conv = convDao.get(conversationId) ?: return@launch
            val at = System.currentTimeMillis()
            msgDao.markReadByConversation(conversationId, at)
            convDao.markRead(conversationId)
            val sent = c.ws.send(buildJsonObject {
                put("type", "read")
                put("conversation_id", conversationId)
                put("up_to_seq", conv.lastSeq)
            })
            if (!sent) runCatching { c.api().readConversation(conversationId, ReadRequest(conv.lastSeq)) }
        }
    }

    fun markAllRead() {
        scope.launch {
            val convs = convDao.observeAll().first()
            val at = System.currentTimeMillis()
            for (conv in convs) {
                msgDao.markReadByConversation(conv.id, at)
                convDao.markRead(conv.id)
                val sent = c.ws.send(buildJsonObject {
                    put("type", "read")
                    put("conversation_id", conv.id)
                    put("up_to_seq", conv.lastSeq)
                })
                if (!sent) runCatching { c.api().readConversation(conv.id, ReadRequest(conv.lastSeq)) }
            }
        }
    }

    /* ───────────── 会话 ───────────── */

    suspend fun createConversation(title: String): String {
        try {
            val res = c.api().createConversation(CreateConversationRequest(title.trim().ifBlank { "新会话" }))
            convDao.upsert(res.conversation.toEntity())
            return res.conversation.id
        } catch (e: HttpException) {
            throw RepoException(httpErrorText(e))
        }
    }

    suspend fun renameConversation(id: String, title: String) {
        try {
            val res = c.api().renameConversation(id, CreateConversationRequest(title.trim()))
            convDao.upsert(res.conversation.toEntity())
        } catch (e: HttpException) {
            throw RepoException(httpErrorText(e))
        }
    }

    /* ───────────── 发消息 / 停止 ───────────── */

    fun sendMessage(conversationId: String, text: String, files: List<FileRefDto> = emptyList()) {
        val content = text.trim()
        if (content.isEmpty() && files.isEmpty()) return
        scope.launch {
            val cmid = UUID.randomUUID().toString()
            val now = System.currentTimeMillis()
            msgDao.insertIgnore(
                MessageEntity(
                    uid = "l:$cmid",
                    serverId = null,
                    seq = 0,
                    conversationId = conversationId,
                    agentId = "fairy-a",
                    sender = "user",
                    messageType = "text",
                    content = content.ifBlank { "［发来 ${files.size} 个文件］" },
                    metadataJson = filesMetadata(files),
                    clientMsgId = cmid,
                    createdAt = now,
                    readAt = null,
                    sendStatus = "pending",
                    pending = true,
                )
            )
            convDao.bump(conversationId, now, 0, 0)
            sendPrompt(conversationId, content, files, cmid)
        }
    }

    fun retryMessage(clientMsgId: String) {
        scope.launch {
            val row = msgDao.findByClientMsgId(clientMsgId) ?: return@launch
            if (row.sendStatus == "accepted") return@launch
            // 重试必须带上原始附件，否则文件消息会变成纯文本。
            val files = filesOf(row)
            msgDao.setSendStatus(clientMsgId, "pending", true)
            sendPrompt(row.conversationId, row.content, files, clientMsgId)
        }
    }

    /** 只有拿到服务端 prompt.accepted / message.status=accepted 才算送达。 */
    private suspend fun sendPrompt(conversationId: String, text: String, files: List<FileRefDto>, clientMsgId: String) {
        // 新一轮开始：清掉上一轮残留的草稿，避免旧残句挂在新回复前面。
        _session.value = StreamDraft.clear(_session.value).copy(lastError = null)
        // 手机这条网络的 WS 只连不发（frames 到不了服务端）且几秒就断，
        // 之前走 WS 发要白等 10 秒 ACK 超时再退回 REST，轮询兜底等不起。统一直接走 REST。
        sendViaRest(conversationId, text, files, clientMsgId)
        // 确认消息被服务端收下（这一轮真的开始了）之后，再开始轮询状态/思考。
        pollWhileBusy()
    }

    private suspend fun sendViaRest(conversationId: String, text: String, files: List<FileRefDto>, clientMsgId: String) {
        try {
            val res = c.api().sendMessage(conversationId, SendRequest(text, files, clientMsgId))
            res.message?.let { applyServerMessage(it, realtime = false) }
        } catch (e: HttpException) {
            val body = e.response()?.errorBody()?.string().orEmpty()
            val err = runCatching { json.decodeFromString(ErrorBody.serializer(), body) }.getOrNull()
            when {
                e.code() == 409 && err?.code == "in_flight" -> {
                    // 另一个请求正在发送：等一小会儿按 client_msg_id 查结果
                    if (!awaitClientMessage(conversationId, clientMsgId)) {
                        _session.value = _session.value.copy(lastError = "消息仍在发送中，稍后自动同步")
                    }
                }
                e.code() == 409 && err?.code == "busy" -> {
                    err?.message?.let { applyServerMessage(it, realtime = false) }
                    markFailed(clientMsgId)
                    _session.value = _session.value.copy(lastError = "她还在回上一条，点气泡可重试")
                }
                else -> {
                    markFailed(clientMsgId)
                    _session.value = _session.value.copy(lastError = err?.error ?: "发送失败（HTTP ${e.code()}）")
                }
            }
        } catch (e: Exception) {
            // 网络不确定：保留 pending，等重连后按 client_msg_id 查，不静默丢。
            _session.value = _session.value.copy(lastError = "网络不稳，重连后会自动确认这条消息")
        }
    }

    /** 轮询按 client_msg_id 查服务端是否已有这条（accepted 或 failed）。 */
    private suspend fun awaitClientMessage(conversationId: String, clientMsgId: String): Boolean {
        repeat(6) {
            delay(1000)
            try {
                val res = c.api().messageByClientId(conversationId, clientMsgId)
                val m = res.message ?: return false
                applyServerMessage(m, realtime = false)
                return true
            } catch (e: HttpException) {
                if (e.code() != 404) return false
            } catch (_: Exception) {
                // 网络还没恢复，继续等
            }
        }
        return false
    }

    private suspend fun markFailed(clientMsgId: String) {
        msgDao.setSendStatus(clientMsgId, "failed", true)
    }

    private fun filesMetadata(files: List<FileRefDto>): String? {
        if (files.isEmpty()) return null
        return buildJsonObject {
            put("files", buildJsonArray {
                files.forEach { f ->
                    add(buildJsonObject {
                        put("id", f.id)
                        put("name", f.name)
                        put("mime", f.mime)
                    })
                }
            })
        }.toString()
    }

    private fun filesOf(row: MessageEntity): List<FileRefDto> {
        val raw = row.metadataJson ?: return emptyList()
        return runCatching {
            json.parseToJsonElement(raw).jsonObject["files"]?.jsonArray?.mapNotNull { el ->
                val o = el.jsonObject
                val id = o["id"]?.jsonPrimitive?.contentOrNull ?: return@mapNotNull null
                FileRefDto(
                    id = id,
                    name = o["name"]?.jsonPrimitive?.contentOrNull ?: "",
                    mime = o["mime"]?.jsonPrimitive?.contentOrNull ?: "",
                )
            } ?: emptyList()
        }.getOrElse { emptyList() }
    }

    /**
     * 重连后处理本地 pending：先按 client_msg_id 查服务端；
     * 服务端没有（404）才用同一 id 补发，避免已经跑过的回合再跑一遍烧 token。
     */
    private suspend fun recoverPendingSends() {
        for (row in msgDao.pendingOutgoing().take(10)) {
            val cmid = row.clientMsgId ?: continue
            try {
                val res = c.api().messageByClientId(row.conversationId, cmid)
                val m = res.message
                if (m != null) {
                    applyServerMessage(m, realtime = false)
                } else {
                    sendPrompt(row.conversationId, row.content, filesOf(row), cmid)
                }
            } catch (e: HttpException) {
                if (e.code() == 404) {
                    sendPrompt(row.conversationId, row.content, filesOf(row), cmid)
                }
                // 其他 HTTP 错误：保留 pending，下次再说
            } catch (_: Exception) {
                // 网络不通：保留 pending，等下一次重连
            }
        }
    }

    /**
     * 状态轮询兜底：WS 帧常收不到，靠它把 busy/思考补回来。
     * 关键：轮询是在消息被服务端收下后才启动的，但 busy 也可能晚一两秒才变 true；
     * 之前第一次拿到 busy=false 就直接 return，结果整个回合都没人刷新状态。
     */
    private var pollJob: Job? = null

    private fun pollWhileBusy() {
        pollJob?.cancel()
        pollJob = scope.launch {
            var sawBusy = false
            repeat(70) { i ->
                if (i > 0) delay(2000)
                val s = runCatching { c.api().agentStatus() }.getOrNull() ?: return@launch
                _session.value = _session.value.copy(
                    busy = s.busy,
                    thought = s.thought,
                    tools = s.tools.map { toolOf(it) },
                )
                runCatching { syncDelta() }
                if (s.busy) sawBusy = true
                if (sawBusy && !s.busy) return@launch
                // 一直没见到忙：最多等 16 秒就收手（消息可能被拒/已在别处结束）。
                if (!sawBusy && i >= 7) return@launch
            }
        }
    }

    fun stop() {
        val s = _session.value
        val sent = c.ws.send(buildJsonObject { put("type", "cancel") })
        if (!sent && s.busy) {
            scope.launch {
                // 没有 WS 时靠 REST 取消当前 running 任务
                runCatching { refreshTasks() }
                val running = runCatching { c.api().tasks("running").tasks.firstOrNull() }.getOrNull()
                if (running != null) runCatching { c.api().cancelTask(running.id) }
                else toast("没有正在跑的任务")
                runCatching { syncDelta() }
            }
        }
        _session.value = _session.value.copy(cancelling = true)
    }

    /* ───────────── WebSocket ───────────── */

    /** 手动重连：断流后刷新按钮用，先掐掉旧连接再从头连。 */
    fun reconnectRealtime() {
        if (!_loggedIn.value) return
        c.ws.close()
        startRealtime()
    }

    /** 后台服务/界面恢复用：连接死了才重连，活着就不动。 */
    fun ensureRealtime() {
        if (!_loggedIn.value) return
        if (realtimeJob?.isActive != true) startRealtime()
    }

    /** 回到前台或进程刚被拉起：先补齐离线期间积压的消息与任务，再看连接。 */
    fun catchUp() {
        if (!_loggedIn.value) return
        scope.launch {
            runCatching { syncAll() }
            runCatching { refreshTasks() }
            ensureRealtime()
        }
    }

    /**
     * 开机/重连时问一次固定锚域名，拿当前直连地址（公网 IPv6 / 局域网 IPv4），
     * 逐个测活后切到第一个能用的。这样 IPv6 重拨号换了地址也能自动跟上，
     * 不用手动改。失败就保留已存地址，绝不因问路失败把人踢下线。
     */
    suspend fun refreshAddressFromAnchor(): String? {
        val anchor = c.local.anchorUrl?.takeIf { it.isNotBlank() } ?: DEFAULT_ANCHOR
        val ep = runCatching { c.tempApi(normalizeBaseUrl(anchor)).endpoint() }.getOrNull()
            ?: return null
        if (!ep.ok || ep.service != "myclaw") return null
        // 公网 IPv6 优先（外网/同网都能用），局域网 IPv4 兜底。
        val candidates = (ep.direct + ep.lan).map { it.trim() }.filter { it.isNotBlank() }
        for (candidate in candidates) {
            val base = runCatching { normalizeBaseUrl(candidate) }.getOrNull() ?: continue
            val healthy = runCatching { c.tempApi(base).health() }.getOrNull()
            if (healthy?.ok == true && healthy.service == "myclaw") {
                if (base != c.baseUrl()) c.setServer(base)
                return base
            }
        }
        return null
    }

    fun startRealtime() {
        realtimeJob?.cancel()
        realtimeJob = scope.launch {
            var backoff = 1000L
            while (_loggedIn.value) {
                val token = c.local.accessToken() ?: break
                _session.value = _session.value.copy(ws = WsState.CONNECTING)
                try {
                    c.ws.connect(c.baseUrl(), token).collect { frame ->
                        handleFrame(frame)
                    }
                } catch (e: CancellationException) {
                    throw e
                } catch (_: Exception) {
                    // 连接失败，走重连
                }
                if (!_loggedIn.value) break
                _session.value = _session.value.copy(ws = WsState.OFFLINE, cancelling = false)
                // 连不上多半是直连地址变了（IPv6 重拨号）：退避到 4 秒后问一次锚域名，
                // 拿到新地址就换过去，下一轮用新地址连。问路失败则沿用旧地址继续退避。
                if (backoff >= 4_000L) runCatching { refreshAddressFromAnchor() }
                delay(backoff)
                backoff = (backoff * 2).coerceAtMost(30_000L)
            }
        }
    }

    private suspend fun handleFrame(frame: JsonObject) {
        when (frame["type"]?.jsonPrimitive?.contentOrNull) {
            "__open" -> {
                _session.value = _session.value.copy(ws = WsState.ONLINE)
                _session.value = _session.value.copy(lastError = null)
            }
            "__closed", "__failure" -> {
                _session.value = _session.value.copy(ws = WsState.OFFLINE)
            }
            "hello" -> {
                frame["agent"]?.jsonObject?.let { a ->
                    _session.value = _session.value.copy(
                        busy = a["busy"]?.jsonPrimitive?.contentOrNull?.toBoolean() ?: false,
                        thought = a["thought"]?.jsonPrimitive?.contentOrNull ?: "",
                        tools = a["tools"]?.jsonArray?.mapNotNull { el ->
                            runCatching { toolOf(el.jsonObject) }.getOrNull()
                        } ?: emptyList(),
                    )
                }
                frame["conversations"]?.jsonArray?.let { arr ->
                    val convs = arr.mapNotNull { runCatching { json.decodeFromJsonElement(ConversationDto.serializer(), it) }.getOrNull() }
                    convDao.upsertAll(convs.map { it.toEntity() })
                }
                frame["latest_seq"]?.jsonPrimitive?.contentOrNull?.toLongOrNull()?.let { seq ->
                    _session.value = _session.value.copy(latestSeq = seq)
                }
                // 同步和补发放到后台跑：之前在这里直接 suspend，一同步/网络慢就把
                // 之后紧跟着的 agent.status / agent.thought 帧全堵在队列里，连接一断就全丢。
                scope.launch {
                    runCatching { syncDelta() }
                    // 重连/启动时把没等到 ACK 的消息按 client_msg_id 查清楚，别静默丢。
                    runCatching { recoverPendingSends() }
                }
            }
            "message" -> {
                val dto = frame["message"]?.let { runCatching { json.decodeFromJsonElement(MessageDto.serializer(), it) }.getOrNull() }
                if (dto != null) {
                    if (dto.sender == "user" && dto.clientMsgId != null && dto.status == "accepted") {
                        pendingAcks[dto.clientMsgId]?.complete(SendAck.Accepted(dto))
                    }
                    applyServerMessage(dto, realtime = true)
                }
            }
            "message.delta" -> {
                val conv = frame["conversation_id"]?.jsonPrimitive?.contentOrNull ?: return
                val delta = frame["delta"]?.jsonPrimitive?.contentOrNull ?: return
                val sid = frame["stream_id"]?.jsonPrimitive?.contentOrNull
                val cur = _session.value
                // stream_id 变了说明是新一轮：旧草稿整段丢掉，别拼成「半截 + 新句」。
                _session.value = StreamDraft.applyDelta(cur, conv, sid, delta, System.currentTimeMillis())
            }
            "message.read" -> {
                val at = frame["read_at"]?.jsonPrimitive?.contentOrNull?.toLongOrNull() ?: System.currentTimeMillis()
                val msgId = frame["message_id"]?.jsonPrimitive?.contentOrNull
                val convId = frame["conversation_id"]?.jsonPrimitive?.contentOrNull
                if (msgId != null) msgDao.markReadByServerId(msgId, at)
                if (convId != null) {
                    val upTo = frame["up_to_seq"]?.jsonPrimitive?.contentOrNull?.toLongOrNull()
                    if (upTo != null) msgDao.markReadUpTo(convId, upTo, at)
                    convDao.markRead(convId)
                }
            }
            "message.recall" -> {
                // 服务端撤回了消息：把屏幕上/本地库里已显示的那批移除。
                // 主键用 message_ids；seq 范围兜底，防止个别消息本地没存 serverId。
                val ids = frame["message_ids"]?.jsonArray
                    ?.mapNotNull { it.jsonPrimitive.contentOrNull }
                    ?.filter { it.isNotBlank() }
                    ?: emptyList()
                val convIds = frame["conversation_ids"]?.jsonArray
                    ?.mapNotNull { it.jsonPrimitive.contentOrNull }
                    ?.filter { it.isNotBlank() }
                    ?: emptyList()
                val fromSeq = frame["min_seq"]?.jsonPrimitive?.contentOrNull?.toLongOrNull()
                val toSeq = frame["max_seq"]?.jsonPrimitive?.contentOrNull?.toLongOrNull()
                if (ids.isNotEmpty()) msgDao.deleteByServerIds(ids)
                if (convIds.isNotEmpty() && fromSeq != null && toSeq != null && toSeq >= fromSeq) {
                    msgDao.deleteBySeqRange(convIds, fromSeq, toSeq)
                }
                // 撤回落在当前正在流的草稿里时，草稿引用到的消息可能已被删；不要因此卡住。
            }
            "task" -> {
                val dto = frame["task"]?.let { runCatching { json.decodeFromJsonElement(TaskDto.serializer(), it) }.getOrNull() }
                if (dto != null) {
                    val prev = runCatching { taskDao.get(dto.id)?.status }.getOrNull()
                    taskDao.upsert(dto.toEntity())
                    maybeNotifyTask(dto, prev)
                }
            }
            "task.event" -> {
                val taskId = frame["task_id"]?.jsonPrimitive?.contentOrNull ?: return
                val ev = frame["event"]?.jsonObject ?: return
                runCatching {
                    val seq = ev["seq"]?.jsonPrimitive?.contentOrNull?.toLongOrNull() ?: return@runCatching
                    val kind = ev["kind"]?.jsonPrimitive?.contentOrNull ?: "tool"
                    val at = ev["at"]?.jsonPrimitive?.contentOrNull?.toLongOrNull() ?: System.currentTimeMillis()
                    val payload = ev["payload"]
                    taskDao.upsertEvent(TaskEventEntity(taskId, seq, kind, payload?.toString(), at))
                }
            }
            "agent.status" -> {
                val busy = frame["busy"]?.jsonPrimitive?.contentOrNull?.toBoolean() ?: false
                val thought = frame["thought"]?.jsonPrimitive?.contentOrNull ?: ""
                val tools = frame["tools"]?.jsonArray?.mapNotNull { el ->
                    runCatching { toolOf(el.jsonObject) }.getOrNull()
                } ?: emptyList()
                val cancelling = frame["cancelling"]?.jsonPrimitive?.contentOrNull?.toBoolean() ?: false
                _session.value = _session.value.copy(
                    busy = busy,
                    thought = thought,
                    tools = tools,
                    cancelling = cancelling,
                )
                if (!busy) {
                    // 定稿帧可能先到；若 1.5 秒后草稿还在，说明 message 没来（比如内容为空），清掉。
                    // 必须带着「哪个会话 + 哪一轮」的凭据：用户很快发起下一轮时，旧定时器不能清新草稿。
                    val ticket = StreamDraft.clearTicket(_session.value)
                    if (ticket != null) {
                        scope.launch {
                            delay(1500)
                            _session.value = StreamDraft.runDelayedClear(_session.value, ticket)
                        }
                    }
                }
            }
            "agent.thought" -> {
                val text = frame["text"]?.jsonPrimitive?.contentOrNull
                if (!text.isNullOrBlank()) _session.value = _session.value.copy(thought = text)
            }
            "prompt.accepted" -> {
                val dto = frame["message"]?.let { runCatching { json.decodeFromJsonElement(MessageDto.serializer(), it) }.getOrNull() }
                dto?.let { applyServerMessage(it, realtime = false) }
                frame["task"]?.let { runCatching { json.decodeFromJsonElement(TaskDto.serializer(), it) }.getOrNull() }
                    ?.let { taskDao.upsert(it.toEntity()) }
                val cmid = frame["client_msg_id"]?.jsonPrimitive?.contentOrNull
                if (cmid != null) pendingAcks[cmid]?.complete(SendAck.Accepted(dto))
            }
            "message.status" -> {
                val cmid = frame["client_msg_id"]?.jsonPrimitive?.contentOrNull
                val status = frame["status"]?.jsonPrimitive?.contentOrNull
                if (cmid != null && status != null) {
                    msgDao.setSendStatus(cmid, status, status != "accepted")
                    val ack = pendingAcks[cmid]
                    if (status == "accepted") ack?.complete(SendAck.Accepted(null))
                    else ack?.complete(SendAck.Failed("发送失败，点气泡可重试", frame["retry_after"]?.jsonPrimitive?.contentOrNull?.toIntOrNull()))
                }
            }
            "sync" -> {
                frame["messages"]?.jsonArray?.forEach { el ->
                    runCatching { json.decodeFromJsonElement(MessageDto.serializer(), el) }.getOrNull()
                        ?.let { applyServerMessage(it, realtime = false) }
                }
            }
            "error" -> {
                val text = frame["message"]?.jsonPrimitive?.contentOrNull ?: "出错了"
                val cmid = frame["client_msg_id"]?.jsonPrimitive?.contentOrNull
                if (cmid != null) {
                    markFailed(cmid)
                    pendingAcks[cmid]?.complete(SendAck.Failed(text, null))
                }
                _session.value = _session.value.copy(lastError = text)
            }
        }
    }

    private suspend fun applyServerMessage(dto: MessageDto, realtime: Boolean) {
        applier.applyMessage(dto, realtime)
    }

    /** App 在后台时来消息才提醒；前台/免打扰/开关关掉都不打扰。 */
    private suspend fun maybeNotifyAgent(dto: MessageDto) {
        val app = c.appContext as? MyClawApp ?: return
        if (app.foreground) return
        // 后端把她一轮的几行拆成了多条：只提醒最后一条，免得连震好几次。
        val burstIdx = dto.metadata?.get("burst_index")?.jsonPrimitive?.contentOrNull?.toIntOrNull()
        val burstTotal = dto.metadata?.get("burst_total")?.jsonPrimitive?.contentOrNull?.toIntOrNull()
        if (burstIdx != null && burstTotal != null && burstIdx < burstTotal - 1) return
        val s = runCatching { settings.first() }.getOrNull() ?: return
        if (!s.pushEnabled || !s.notifyAgent || s.dndEnabled) return
        if (!claimNotify(dto.id)) return
        val convTitle = convDao.get(dto.conversationId)?.title ?: ""
        // 没弹出来（权限被关/系统拦了）就不要刷新「最近提醒」，免得设置页说谎
        if (Notify.agentMessage(c.appContext, dto.conversationId, convTitle, snippetOf(dto), vibrate = s.vibrate)) {
            c.settings.setLastNotifyAt(System.currentTimeMillis())
        }
    }

    /**
     * 进程被系统冻结/杀掉后，WS 帧收不到；重新同步到新消息时补一次后台提醒。
     * 只处理游标之后 30 分钟内、她的消息，每个会话合并成一条，重启不会把历史全弹一遍。
     */
    private suspend fun notifyCatchUp(msgs: List<MessageDto>, afterSeq: Long) {
        if (afterSeq <= 0) return
        val app = c.appContext as? MyClawApp ?: return
        if (app.foreground) return
        val s = runCatching { settings.first() }.getOrNull() ?: return
        if (!s.pushEnabled || !s.notifyAgent || s.dndEnabled) return
        val now = System.currentTimeMillis()
        val fresh = msgs.filter {
            it.sender != "user" && it.seq > afterSeq && it.createdAt > 0 && now - it.createdAt <= 30 * 60_000
        }
        fresh.groupBy { it.conversationId }.forEach { (convId, list) ->
            val last = list.maxByOrNull { it.seq } ?: return@forEach
            if (!claimNotify(last.id)) return@forEach
            val convTitle = convDao.get(convId)?.title ?: ""
            val text = if (list.size > 1) "${snippetOf(last)}（共 ${list.size} 条）" else snippetOf(last)
            if (Notify.agentMessage(c.appContext, convId, convTitle, text, vibrate = s.vibrate)) {
                c.settings.setLastNotifyAt(System.currentTimeMillis())
            }
        }
    }

    private fun claimNotify(serverId: String): Boolean {
        if (notifiedIds.size > 800) notifiedIds.clear()
        return notifiedIds.add(serverId)
    }

    private fun snippetOf(dto: MessageDto): String = when (dto.messageType) {
        "image" -> "[图片]"
        "file" -> "[文件]"
        else -> dto.content
    }

    /** 任务刚进入 done/failed 时提醒一次，避免同一状态反复刷通知。 */
    private suspend fun maybeNotifyTask(task: TaskDto, prevStatus: String?) {
        val app = c.appContext as? MyClawApp ?: return
        if (app.foreground) return
        if (task.status != "done" && task.status != "failed") return
        if (prevStatus == task.status) return
        val s = runCatching { settings.first() }.getOrNull() ?: return
        if (!s.pushEnabled) return
        val ok = task.status == "done"
        if (ok && (!s.notifyTaskDone || s.dndEnabled)) return
        if (!ok && !s.notifyTaskError) return
        Notify.taskFinished(
            ctx = c.appContext,
            conversationId = task.conversationId,
            title = task.title,
            ok = ok,
            detail = (task.error ?: task.result).orEmpty(),
            vibrate = s.vibrate,
        )
        c.settings.setLastNotifyAt(System.currentTimeMillis())
    }

    /* ───────────── 文件 ───────────── */

    fun tokenForMedia(): String? = c.local.accessToken()

    fun mediaUrl(id: String, thumbWidth: Int? = null): String = c.fileUrl(id, thumbWidth)

    /** 生图结果图片：8190 返回 /image/{name}，经后端代理成 /api/image/{name}，带 App 登录 token 加载。 */
    fun imageJobImageUrl(path: String): String {
        val name = path.substringAfterLast('/')
        return c.baseUrl().trimEnd('/') + "/api/image/" + name
    }

    suspend fun upload(uri: Uri, name: String, mime: String): UploadResponse = withContext(Dispatchers.IO) {
        val resolver = c.appContext.contentResolver
        val size = resolver.query(uri, arrayOf(OpenableColumns.SIZE), null, null, null)?.use { cur ->
            val idx = cur.getColumnIndex(OpenableColumns.SIZE)
            if (idx >= 0 && cur.moveToFirst() && !cur.isNull(idx)) cur.getLong(idx) else -1L
        } ?: -1L
        if (size > MAX_UPLOAD_BYTES) {
            throw RepoException("文件太大（上限 ${MAX_UPLOAD_BYTES / 1024 / 1024}MB）")
        }
        val req = Request.Builder()
            .url(c.baseUrl().trimEnd('/') + "/api/files/upload")
            .header("Authorization", "Bearer ${c.local.accessToken().orEmpty()}")
            .header("X-File-Name", URLEncoder.encode(name, "UTF-8"))
            .header("Content-Type", mime)
            .post(UriRequestBody(resolver, uri, mime.toMediaTypeOrNull(), size))
            .build()
        c.http.newCall(req).execute().use { res ->
            val text = res.body?.string().orEmpty()
            if (!res.isSuccessful) {
                val err = runCatching { json.decodeFromString(ErrorBody.serializer(), text) }.getOrNull()
                throw RepoException(err?.error ?: "上传失败（HTTP ${res.code}）")
            }
            json.decodeFromString(UploadResponse.serializer(), text)
        }
    }

    /**
     * 下载附件到缓存目录，带进度回调。
     * - 已存在且非空（上次下完的）直接复用，不重复下载。
     * - 先写 .part 临时文件，成功后 rename，避免半截文件被当成完整文件打开。
     */
    suspend fun downloadFile(
        id: String,
        name: String,
        onProgress: (Float, Long) -> Unit = { _, _ -> },
    ): File = withContext(Dispatchers.IO) {
        val dir = File(c.appContext.cacheDir, "downloads").apply { mkdirs() }
        val safe = name.ifBlank { id }.replace(Regex("[\\\\/:*?\"<>|]"), "_")
        val file = File(dir, safe)
        if (file.exists() && file.length() > 0) {
            onProgress(1f, file.length())
            return@withContext file
        }
        val body = c.api().downloadFile(id, 1)
        body.use { resp ->
            // 经过隧道/代理时可能没有 Content-Length：此时用 -1 表示总长未知，界面走不确定进度。
            val total = resp.contentLength()
            val part = File(dir, "$safe.part")
            var written = 0L
            var lastReport = 0L
            java.io.FileOutputStream(part).use { out ->
                resp.byteStream().use { input ->
                    val buf = ByteArray(64 * 1024)
                    while (true) {
                        val n = input.read(buf)
                        if (n <= 0) break
                        out.write(buf, 0, n)
                        written += n
                        // 每 256KB 报一次，避免高频状态更新把主线程刷爆。
                        if (written - lastReport >= 256 * 1024) {
                            lastReport = written
                            onProgress(if (total > 0) (written.toDouble() / total).toFloat().coerceIn(0f, 1f) else -1f, written)
                        }
                    }
                    out.flush()
                }
            }
            if (file.exists()) file.delete()
            if (!part.renameTo(file)) { part.copyTo(file, overwrite = true); part.delete() }
            onProgress(1f, written)
        }
        file
    }

    /**
     * 把下载好的附件另存一份到手机公共「下载」目录（Download），
     * 文件管理器里直接能看到，不用再翻 App 私有缓存。
     * Android 10+ 走 MediaStore，不需要存储权限。
     */
    fun exportToPhoneDownloads(file: File, name: String): String {
        val display = name.ifBlank { file.name }.replace(Regex("[\\/:*?\"<>|]"), "_")
        val ext = display.substringAfterLast('.', "").lowercase()
        val mime = MimeTypeMap.getSingleton().getMimeTypeFromExtension(ext) ?: "application/octet-stream"
        val resolver = c.appContext.contentResolver
        val values = ContentValues().apply {
            put(MediaStore.Downloads.DISPLAY_NAME, display)
            put(MediaStore.Downloads.MIME_TYPE, mime)
            put(MediaStore.Downloads.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS)
            put(MediaStore.Downloads.IS_PENDING, 1)
        }
        val uri = resolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values)
            ?: throw RepoException("无法写入手机「下载」目录")
        try {
            val written = resolver.openOutputStream(uri)?.use { out ->
                file.inputStream().use { input -> input.copyTo(out) }
                true
            } ?: false
            if (!written) throw RepoException("写入手机「下载」目录失败")
            val done = ContentValues().apply { put(MediaStore.Downloads.IS_PENDING, 0) }
            resolver.update(uri, done, null, null)
        } catch (e: Exception) {
            runCatching { resolver.delete(uri, null, null) }
            throw e
        }
        return "${Environment.DIRECTORY_DOWNLOADS}/$display"
    }

    /** 缓存里是否已经有这个附件（下载完成后点开用，不再重新下载）。 */
    fun cachedFile(id: String, name: String): File? {
        val dir = File(c.appContext.cacheDir, "downloads")
        val safe = name.ifBlank { id }.replace(Regex("[\\\\/:*?\"<>|]"), "_")
        val f = File(dir, safe)
        return if (f.exists() && f.length() > 0) f else null
    }

    /* ───────────── 看板 ───────────── */

    suspend fun dashboardState(bot: String? = null): JsonObject = c.api().dashboardState(bot)
    suspend fun dashboardSend(bot: String, text: String): JsonObject =
        c.api().dashboardSend(DashboardSendRequest(bot, text))

    suspend fun dashboardShotBytes(): ByteArray? = runCatching {
        c.api().dashboardShot().use { it.bytes() }
    }.getOrNull()

    /* ───────────── 大脑配置 ───────────── */

    suspend fun loadBrain(): BrainState = c.api().brain()
    suspend fun setBrainActive(body: BrainActiveRequest): BrainState = c.api().setBrainActive(body)
    suspend fun setNovelActive(body: NovelBrainActiveRequest): BrainState = c.api().setNovelActive(body)
    suspend fun applyBrain(): BrainState = c.api().applyBrain()
    suspend fun saveBrainCli(body: CliSaveRequest): BrainState = c.api().saveBrainCli(body)
    suspend fun deleteBrainCli(id: String): BrainState = c.api().deleteBrainCli(id)
    suspend fun saveBrainProvider(body: ProviderSaveRequest): BrainState = c.api().saveBrainProvider(body)
    suspend fun refreshBrainModels(id: String): BrainState = c.api().refreshBrainModels(id)
    suspend fun deleteBrainProvider(id: String): BrainState = c.api().deleteBrainProvider(id)

    /* ───────────── 她的设定 / 清单 ───────────── */

    suspend fun loadPersona(): PersonaResponse = c.api().persona()
    suspend fun savePersona(content: String): PersonaResponse = try {
        c.api().savePersona(PersonaSaveRequest(content))
    } catch (e: HttpException) {
        throw RepoException(httpErrorText(e))
    }
    suspend fun loadInventory(): InventoryResponse = c.api().inventory()

    /* ───────────── 工具 ───────────── */

    private fun toolOf(o: JsonObject): SessionTool {
        val title = o["title"]?.jsonPrimitive?.contentOrNull
            ?: o["t"]?.jsonPrimitive?.contentOrNull
            ?: "工具"
        val status = o["status"]?.jsonPrimitive?.contentOrNull
            ?: o["text"]?.jsonPrimitive?.contentOrNull
            ?: ""
        return SessionTool(title = title, status = status)
    }

    private fun httpErrorText(e: HttpException): String {
        val body = e.response()?.errorBody()?.string().orEmpty()
        val err = runCatching { json.decodeFromString(ErrorBody.serializer(), body) }.getOrNull()
        return err?.error ?: "HTTP ${e.code()}"
    }

    private fun ConversationDto.toEntity() = ConversationEntity(
        id = id,
        agentId = agentId,
        title = title,
        updatedAt = if (updatedAt > 0) updatedAt else createdAt,
        unread = unread,
        lastSeq = lastSeq,
    )

    private fun TaskDto.toEntity() = TaskEntity(
        id = id,
        conversationId = conversationId,
        title = title,
        status = status,
        progress = progress,
        steps = steps,
        result = result,
        error = error,
        createdAt = createdAt,
        updatedAt = updatedAt ?: createdAt,
        finishedAt = finishedAt,
        durationMs = durationMs ?: 0,
    )
}

/** 直接把 ContentResolver 的流写进请求体，避免把上百 MB 的文件整个读进内存。 */
private class UriRequestBody(
    private val resolver: ContentResolver,
    private val uri: Uri,
    private val type: MediaType?,
    private val length: Long,
) : RequestBody() {
    override fun contentType(): MediaType? = type
    override fun contentLength(): Long = length
    override fun writeTo(sink: BufferedSink) {
        val input = resolver.openInputStream(uri) ?: throw java.io.IOException("读不到这个文件")
        input.use { sink.writeAll(it.source()) }
    }
}
