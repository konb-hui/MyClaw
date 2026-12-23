package com.myclaw.app

import android.app.Application
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.net.Uri
import android.provider.OpenableColumns
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import com.myclaw.app.data.AppSettings
import com.myclaw.app.data.ApiProvider
import com.myclaw.app.data.BrainActiveRequest
import com.myclaw.app.data.NovelBrainActiveRequest
import com.myclaw.app.data.BrainState
import com.myclaw.app.data.CliProfile
import com.myclaw.app.data.CliSaveRequest
import com.myclaw.app.data.FileRefDto
import com.myclaw.app.data.ImageJobCreateRequest
import com.myclaw.app.data.ImageJobCreateResponse
import com.myclaw.app.data.ProviderSaveRequest
import com.myclaw.app.data.RepoException
import com.myclaw.app.data.SessionState
import com.myclaw.app.data.TaskDetailResponse
import com.myclaw.app.data.db.ConversationEntity
import com.myclaw.app.data.db.MessageEntity
import com.myclaw.app.data.db.TaskEntity
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.flatMapLatest
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import java.io.File
import java.util.UUID

data class LoginUi(val loading: Boolean = false, val error: String? = null)

data class BrainUi(
    val loading: Boolean = false,
    val saving: Boolean = false,
    val modelLoadingId: String? = null,
    val error: String? = null,
    val state: BrainState? = null,
)

data class PersonaUi(
    val loading: Boolean = false,
    val saving: Boolean = false,
    val error: String? = null,
    val info: com.myclaw.app.data.PersonaResponse? = null,
)

data class InventoryUi(
    val loading: Boolean = false,
    val error: String? = null,
    val info: com.myclaw.app.data.InventoryResponse? = null,
)

enum class DownloadStatus { IDLE, RUNNING, DONE, FAILED }

data class DownloadState(
    val status: DownloadStatus = DownloadStatus.IDLE,
    /** 0~1；负值表示服务端没给 Content-Length，总长未知。 */
    val progress: Float = 0f,
    val file: File? = null,
    val bytes: Long = 0,
)

data class DashBot(
    val id: String = "",
    val name: String = "",
    val preset: String = "",
    val pid: Int? = null,
    val alive: Boolean? = null,
    val inFlight: Boolean = false,
    val turnSec: Int = 0,
    val via: String = "",
    val lastAt: String = "",
    val broken: Boolean = false,
)

data class DashDetail(
    val thought: String = "",
    val tools: List<String> = emptyList(),
    val events: List<String> = emptyList(),
    val src: String = "",
)

data class DashInfo(
    val nowLocal: String = "",
    val bots: List<DashBot> = emptyList(),
    val current: DashDetail? = null,
)

class AppViewModel(app: Application) : AndroidViewModel(app) {

    private val container = (app as MyClawApp).container
    val repo = container.repo

    /* ───────────── 基础状态 ───────────── */

    val settings: StateFlow<AppSettings> = repo.settings
        .stateIn(viewModelScope, SharingStarted.WhileSubscribed(5000), AppSettings())

    val loggedIn: StateFlow<Boolean> = repo.loggedIn
    val session: StateFlow<SessionState> = repo.session
    val conversations: StateFlow<List<ConversationEntity>> = repo.conversations
        .stateIn(viewModelScope, SharingStarted.WhileSubscribed(5000), emptyList())
    val tasks: StateFlow<List<TaskEntity>> = repo.tasks
        .stateIn(viewModelScope, SharingStarted.WhileSubscribed(5000), emptyList())
    val agentMessages: StateFlow<List<MessageEntity>> = repo.agentMessages
        .stateIn(viewModelScope, SharingStarted.WhileSubscribed(5000), emptyList())

    val unreadTotal: StateFlow<Int> = repo.conversations
        .map { list -> list.sumOf { it.unread } }
        .stateIn(viewModelScope, SharingStarted.WhileSubscribed(5000), 0)

    /* ───────────── 会话选择 / 消息 ───────────── */

    private val _selectedConversation = MutableStateFlow("conv-main")
    val selectedConversation: StateFlow<String> = _selectedConversation.asStateFlow()

    private val _searchQuery = MutableStateFlow("")
    private val _searchAll = MutableStateFlow(false)
    private val _windowSize = MutableStateFlow(30)

    val searchAll: StateFlow<Boolean> = _searchAll.asStateFlow()
    val windowSize: StateFlow<Int> = _windowSize.asStateFlow()

    private data class MsgScope(val id: String, val q: String, val window: Int, val all: Boolean)

    val messages: StateFlow<List<MessageEntity>> =
        combine(_selectedConversation, _searchQuery, _windowSize, _searchAll) { id, q, window, all ->
            MsgScope(id, q, window, all)
        }.flatMapLatest { s ->
            when {
                s.q.isBlank() -> repo.observeMessages(s.id, s.window)
                s.all -> repo.searchAllMessages(s.q)
                else -> repo.searchMessages(s.id, s.q)
            }
        }.stateIn(viewModelScope, SharingStarted.WhileSubscribed(5000), emptyList())

    val activeTitle: StateFlow<String> = combine(_selectedConversation, repo.conversations) { id, list ->
        list.firstOrNull { it.id == id }?.title ?: "聊天"
    }.stateIn(viewModelScope, SharingStarted.WhileSubscribed(5000), "聊天")

    fun loadOlder() {
        _windowSize.value = minOf(_windowSize.value + 30, 3000)
    }

    fun setSearchQuery(q: String) {
        _searchQuery.value = q
    }

    fun setSearchAll(all: Boolean) {
        _searchAll.value = all
    }

    fun selectConversation(id: String) {
        if (_selectedConversation.value == id) {
            repo.markRead(id)
            return
        }
        _selectedConversation.value = id
        _windowSize.value = 30
        _searchQuery.value = ""
        _searchAll.value = false
        repo.selectConversation(id)
    }

    /** 搜索里点一条跨会话结果：跳到那个会话并清空搜索。 */
    fun openConversationFromSearch(conversationId: String) {
        _searchQuery.value = ""
        _searchAll.value = false
        selectConversation(conversationId)
    }

    /* ───────────── 登录 ───────────── */

    private val _loginUi = MutableStateFlow(LoginUi())
    val loginUi: StateFlow<LoginUi> = _loginUi.asStateFlow()

    val defaultServer: String get() = container.local.serverUrl ?: ""
    /** 记住的口令，登录页自动带出；没存过就是空。 */
    val savedPassphrase: String get() = container.local.passphrase() ?: ""
    val deviceHint: String get() = android.os.Build.MODEL ?: "安卓设备"

    fun login(server: String, passphrase: String, deviceName: String) {
        _loginUi.value = LoginUi(loading = true)
        viewModelScope.launch {
            try {
                repo.login(server, passphrase, deviceName, android.os.Build.MODEL)
                _selectedConversation.value = "conv-main"
                _windowSize.value = 30
                _searchQuery.value = ""
                _searchAll.value = false
                repo.selectConversation("conv-main")
                _loginUi.value = LoginUi()
            } catch (e: Exception) {
                _loginUi.value = LoginUi(error = e.message ?: "登录失败")
            }
        }
    }

    fun testConnection(server: String) {
        _loginUi.value = LoginUi(loading = true)
        viewModelScope.launch {
            try {
                val msg = repo.testConnection(server)
                _loginUi.value = LoginUi(error = null)
                repo.toast(msg)
            } catch (e: Exception) {
                _loginUi.value = LoginUi(error = e.message ?: "连接失败")
            }
        }
    }

    fun logout() {
        viewModelScope.launch { runCatching { repo.logout() } }
    }

    fun clearError() = repo.clearError()

    /* ───────────── 发消息 ───────────── */

    private val _attachments = MutableStateFlow<List<FileRefDto>>(emptyList())
    val attachments: StateFlow<List<FileRefDto>> = _attachments.asStateFlow()

    private val _uploading = MutableStateFlow(false)
    val uploading: StateFlow<Boolean> = _uploading.asStateFlow()

    fun attachFile(uri: Uri) {
        viewModelScope.launch {
            _uploading.value = true
            try {
                val resolver = getApplication<Application>().contentResolver
                var name = "file"
                resolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use { c ->
                    if (c.moveToFirst()) name = c.getString(0) ?: name
                }
                val mime = resolver.getType(uri) ?: "application/octet-stream"
                val up = repo.upload(uri, name, mime)
                _attachments.value = _attachments.value + FileRefDto(
                    id = up.id,
                    name = up.name.ifBlank { name },
                    mime = up.mime.ifBlank { mime },
                )
            } catch (e: Exception) {
                repo.toast(e.message ?: "上传失败")
            } finally {
                _uploading.value = false
            }
        }
    }

    fun removeAttachment(id: String) {
        _attachments.value = _attachments.value.filterNot { it.id == id }
    }

    fun sendMessage(text: String) {
        val files = _attachments.value
        if (text.isBlank() && files.isEmpty()) return
        repo.sendMessage(_selectedConversation.value, text, files)
        _attachments.value = emptyList()
    }

    fun retry(clientMsgId: String) = repo.retryMessage(clientMsgId)

    fun stop() = repo.stop()

    /* ───────────── 附件下载 ───────────── */

    private val _downloads = MutableStateFlow<Map<String, DownloadState>>(emptyMap())
    val downloads: StateFlow<Map<String, DownloadState>> = _downloads.asStateFlow()

    private fun setDownload(id: String, st: DownloadState) {
        _downloads.value = _downloads.value + (id to st)
    }

    /** 本次进程里已经另存到手机「下载」文件夹的附件，避免重复写。 */
    private val exportedDownloads = mutableSetOf<String>()

    /**
     * 把附件另存到手机公共「下载」目录（Download），文件管理器里能直接找到。
     * 只存一次；失败会提示，不影响从缓存里点开。
     */
    fun ensureExportedToDownloads(id: String, name: String, file: File? = null) {
        val f = file ?: repo.cachedFile(id, name) ?: return
        if (!exportedDownloads.add(id)) return
        viewModelScope.launch {
            try {
                withContext(Dispatchers.IO) { repo.exportToPhoneDownloads(f, name) }
                repo.toast("已保存到手机「下载」文件夹")
            } catch (e: Exception) {
                exportedDownloads.remove(id)
                repo.toast("存到手机「下载」失败：${e.message ?: "未知原因"}")
            }
        }
    }

    /** 点一下下载：缓存里已有就秒开，否则流式下载并更新进度。下载完由界面弹出打开动作。 */
    fun downloadAttachment(id: String, name: String) {
        val cur = _downloads.value[id]
        if (cur?.status == DownloadStatus.RUNNING || cur?.status == DownloadStatus.DONE) return
        repo.cachedFile(id, name)?.let {
            setDownload(id, DownloadState(DownloadStatus.DONE, 1f, it, it.length()))
            ensureExportedToDownloads(id, name, it)
            return
        }
        setDownload(id, DownloadState(DownloadStatus.RUNNING, 0f))
        viewModelScope.launch {
            try {
                val file = repo.downloadFile(id, name) { p, b ->
                    setDownload(id, DownloadState(DownloadStatus.RUNNING, p, bytes = b))
                }
                setDownload(id, DownloadState(DownloadStatus.DONE, 1f, file, file.length()))
                ensureExportedToDownloads(id, name, file)
            } catch (e: Exception) {
                setDownload(id, DownloadState(DownloadStatus.FAILED, 0f))
                repo.toast(e.message ?: "下载失败")
            }
        }
    }

    /* ───────────── 会话管理 ───────────── */

    fun newConversation(title: String) {
        viewModelScope.launch {
            try {
                val id = repo.createConversation(title)
                selectConversation(id)
            } catch (e: Exception) {
                repo.toast(e.message ?: "新建会话失败")
            }
        }
    }

    fun renameConversation(id: String, title: String) {
        viewModelScope.launch {
            runCatching { repo.renameConversation(id, title) }
                .onFailure { repo.toast(it.message ?: "改名失败") }
        }
    }

    fun markAllRead() = repo.markAllRead()

    private val _refreshing = MutableStateFlow(false)
    val refreshing: StateFlow<Boolean> = _refreshing.asStateFlow()

    fun refresh() {
        if (_refreshing.value) return
        _refreshing.value = true
        viewModelScope.launch {
            try {
                // 手动刷新只拉最新一页；不在这里做全量历史补齐，否则一万多条会卡很久。
                runCatching { repo.syncLatest() }
                runCatching { repo.refreshTasks() }
                // 「离线（点刷新重连）」靠这里真的把 WebSocket 掐掉重来
                runCatching { repo.reconnectRealtime() }
            } finally {
                _refreshing.value = false
            }
        }
    }

    /* ───────────── 任务 ───────────── */

    private val _taskDetail = MutableStateFlow<TaskDetailResponse?>(null)
    val taskDetail: StateFlow<TaskDetailResponse?> = _taskDetail.asStateFlow()

    private val _taskLoading = MutableStateFlow(false)
    val taskLoading: StateFlow<Boolean> = _taskLoading.asStateFlow()

    fun openTask(taskId: String) {
        _taskLoading.value = true
        viewModelScope.launch {
            try {
                _taskDetail.value = repo.loadTaskDetail(taskId)
            } catch (e: Exception) {
                repo.toast(e.message ?: "任务详情拉取失败")
            } finally {
                _taskLoading.value = false
            }
        }
    }

    fun closeTask() { _taskDetail.value = null }

    fun cancelTask(taskId: String) {
        viewModelScope.launch {
            runCatching { repo.cancelTask(taskId) }
                .onFailure { repo.toast(it.message ?: "取消失败") }
        }
    }

    fun resumeTask(taskId: String) {
        viewModelScope.launch {
            runCatching { repo.resumeTask(taskId) }
                .onFailure { e -> repo.toast(e.message ?: "续跑失败") }
        }
    }

    private val _tasksRefreshing = MutableStateFlow(false)
    val tasksRefreshing: StateFlow<Boolean> = _tasksRefreshing.asStateFlow()

    fun refreshTasks() {
        if (_tasksRefreshing.value) return
        _tasksRefreshing.value = true
        viewModelScope.launch {
            try {
                runCatching { repo.refreshTasks() }
            } finally {
                _tasksRefreshing.value = false
            }
        }
    }

    /* ───────────── 生图任务 ───────────── */

    val imageJobs: StateFlow<List<com.myclaw.app.data.ImageJobDto>> = repo.imageJobs
    val imageRunning: StateFlow<Int> = repo.imageRunning

    private val _imageRefreshing = MutableStateFlow(false)
    val imageRefreshing: StateFlow<Boolean> = _imageRefreshing.asStateFlow()

    fun refreshImageJobs() {
        if (_imageRefreshing.value) return
        _imageRefreshing.value = true
        viewModelScope.launch {
            try {
                runCatching { repo.refreshImageJobs() }
                    .onFailure { repo.toast(it.message ?: "生图任务拉取失败") }
            } finally {
                _imageRefreshing.value = false
            }
        }
    }

    fun cancelImageJob(id: String) {
        viewModelScope.launch {
            runCatching { repo.cancelImageJob(id) }
                .onFailure { repo.toast(it.message ?: "停止失败") }
        }
    }

    /** 删除一条生图记录；成功的回调给界面关弹窗用。 */
    fun deleteImageJob(id: String, onDeleted: () -> Unit = {}) {
        viewModelScope.launch {
            runCatching { repo.deleteImageJob(id) }
                .onSuccess { onDeleted() }
                .onFailure { repo.toast(it.message ?: "删除失败") }
        }
    }

    private val _imageModels = MutableStateFlow<List<String>>(emptyList())
    val imageModels: StateFlow<List<String>> = _imageModels.asStateFlow()

    /** 新建生图上次选的模型，默认选中用。 */
    val lastImageModel: StateFlow<String> = repo.settings
        .map { it.lastImageModel }
        .stateIn(viewModelScope, SharingStarted.Eagerly, "")

    private val _imageSubmitting = MutableStateFlow(false)
    val imageSubmitting: StateFlow<Boolean> = _imageSubmitting.asStateFlow()

    private val _imageRegenerating = MutableStateFlow<String?>(null)
    val imageRegenerating: StateFlow<String?> = _imageRegenerating.asStateFlow()

    fun loadImageModels() {
        viewModelScope.launch {
            val models = repo.imageModels()
            _imageModels.value = models
        }
    }

    /** 记住新建生图选的模型。 */
    fun saveLastImageModel(model: String) {
        viewModelScope.launch { repo.setLastImageModel(model) }
    }

    /** 提交手动生图，返回任务号；失败返回 null。 */
    suspend fun createImageJob(req: ImageJobCreateRequest): ImageJobCreateResponse? {
        if (_imageSubmitting.value) return null
        _imageSubmitting.value = true
        return try {
            val res = repo.createImageJob(req)
            res
        } catch (e: Exception) {
            repo.toast(e.message ?: "提交失败")
            null
        } finally {
            _imageSubmitting.value = false
        }
    }

    /** 重新生成一条生图（换种子覆盖原记录）。 */
    suspend fun regenerateImageJob(id: String) {
        if (_imageRegenerating.value != null) return
        _imageRegenerating.value = id
        try {
            repo.regenerateImageJob(id)
        } catch (e: Exception) {
            repo.toast(e.message ?: "重新生成失败")
        } finally {
            _imageRegenerating.value = null
        }
    }

    /** 下载生图结果到本地缓存文件，供查看/分享。 */
    suspend fun downloadImage(path: String, nameHint: String = ""): File? {
        return try {
            repo.downloadImage(path, nameHint)
        } catch (e: Exception) {
            repo.toast(e.message ?: "下载失败")
            null
        }
    }

    /* ───────────── 看板 ───────────── */

    private val _dash = MutableStateFlow<DashInfo?>(null)
    val dash: StateFlow<DashInfo?> = _dash.asStateFlow()

    private val _dashShot = MutableStateFlow<Bitmap?>(null)
    val dashShot: StateFlow<Bitmap?> = _dashShot.asStateFlow()

    private val _dashLoading = MutableStateFlow(false)
    val dashLoading: StateFlow<Boolean> = _dashLoading.asStateFlow()

    private val _dashError = MutableStateFlow<String?>(null)
    val dashError: StateFlow<String?> = _dashError.asStateFlow()

    fun refreshDashboard(bot: String? = null) {
        if (_dashLoading.value) return
        _dashLoading.value = true
        viewModelScope.launch {
            try {
                _dash.value = parseDash(repo.dashboardState(bot))
                _dashError.value = null
            } catch (e: Exception) {
                _dashError.value = e.message ?: "看板连不上"
            } finally {
                _dashLoading.value = false
            }
        }
    }

    private val _shotLoading = MutableStateFlow(false)
    val shotLoading: StateFlow<Boolean> = _shotLoading.asStateFlow()

    fun refreshShot() {
        if (_shotLoading.value) return
        _shotLoading.value = true
        viewModelScope.launch {
            try {
                val bytes = repo.dashboardShotBytes()
                _dashShot.value = bytes?.let { BitmapFactory.decodeByteArray(it, 0, it.size) }
            } finally {
                _shotLoading.value = false
            }
        }
    }

    /* ───────────── 大脑配置 ───────────── */

    private val _brain = MutableStateFlow(BrainUi())
    val brain: StateFlow<BrainUi> = _brain.asStateFlow()

    fun loadBrain(force: Boolean = false) {
        val cur = _brain.value
        if (cur.loading || (cur.state != null && !force)) return
        _brain.value = cur.copy(loading = true, error = null)
        viewModelScope.launch {
            try {
                _brain.value = _brain.value.copy(loading = false, state = repo.loadBrain(), error = null)
            } catch (e: Exception) {
                _brain.value = _brain.value.copy(loading = false, error = e.message ?: "大脑配置加载失败")
            }
        }
    }

    private fun brainMutation(block: suspend () -> BrainState) {
        if (_brain.value.saving) return
        _brain.value = _brain.value.copy(saving = true, error = null)
        viewModelScope.launch {
            try {
                _brain.value = _brain.value.copy(saving = false, state = block())
                // 切换 CLI 后服务端可能在空闲时自动重启适配器：稍后再拉两次真实状态
                scheduleBrainVerify()
            } catch (e: Exception) {
                val msg = e.message ?: "保存失败"
                _brain.value = _brain.value.copy(saving = false, error = msg)
                repo.toast(msg)
            }
        }
    }

    private fun scheduleBrainVerify() {
        viewModelScope.launch {
            for (wait in listOf(2000L, 5000L)) {
                delay(wait)
                if (_brain.value.saving) continue
                runCatching { repo.loadBrain() }.onSuccess { st ->
                    if (!_brain.value.saving) _brain.value = _brain.value.copy(state = st)
                }
            }
        }
    }

    /** 让适配器立刻按当前选择重启（空闲时即时；忙时这轮结束后）。 */
    fun applyBrainNow() {
        brainMutation { repo.applyBrain() }
    }

    fun selectBrainType(type: String) {
        val st = _brain.value.state ?: return
        if (type == st.active.type) return
        if (type == "api") {
            val p = st.providers.firstOrNull()
            if (p == null) {
                repo.toast("先添加一个 API 供应商")
                return
            }
            brainMutation {
                repo.setBrainActive(
                    BrainActiveRequest(type = "api", providerId = p.id, apiModel = p.model.ifBlank { p.models.firstOrNull() })
                )
            }
        } else {
            val c = st.clis.firstOrNull() ?: return
            brainMutation { repo.setBrainActive(BrainActiveRequest(type = "cli", cliId = c.id, model = c.model)) }
        }
    }

    fun selectBrainCli(cli: CliProfile, model: String? = null) {
        brainMutation { repo.setBrainActive(BrainActiveRequest(type = "cli", cliId = cli.id, model = model ?: cli.model)) }
    }

    fun selectBrainProvider(provider: ApiProvider, model: String? = null) {
        brainMutation {
            repo.setBrainActive(
                BrainActiveRequest(
                    type = "api", providerId = provider.id,
                    apiModel = model ?: provider.model.ifBlank { provider.models.firstOrNull() },
                )
            )
        }
    }

    /** 小说通道：跟随对话，或单独选一个 OpenAI 兼容供应商（不影响对话用的通道）。 */
    fun selectNovelChannel(mode: String, provider: ApiProvider? = null, model: String? = null) {
        if (mode == "inherit") {
            brainMutation { repo.setNovelActive(NovelBrainActiveRequest(mode = "inherit")) }
            return
        }
        if (provider == null) {
            repo.toast("先添加一个 API 供应商")
            return
        }
        brainMutation {
            repo.setNovelActive(
                NovelBrainActiveRequest(
                    type = "api", providerId = provider.id,
                    apiModel = model ?: provider.model.ifBlank { provider.models.firstOrNull() },
                )
            )
        }
    }

    fun saveBrainCli(id: String?, name: String, command: String, args: String, model: String) {
        brainMutation { repo.saveBrainCli(CliSaveRequest(id, name, command, args, model)) }
    }

    /** 改某个 CLI 档案的模型；如果它正是当前通道，顺手切过去。 */
    fun setCliModel(cli: CliProfile, model: String) {
        brainMutation {
            // 当前进程这个档案不能改（它是 server 自己的启动方式），只能改「用哪个模型」
            if (cli.builtin) {
                repo.setBrainActive(BrainActiveRequest(type = "cli", cliId = cli.id, model = model))
            } else {
                val state = repo.saveBrainCli(CliSaveRequest(cli.id, cli.name, cli.command, cli.args.joinToString(" "), model))
                if (state.active.type == "cli" && state.active.cliId == cli.id) {
                    repo.setBrainActive(BrainActiveRequest(type = "cli", cliId = cli.id, model = model))
                } else {
                    state
                }
            }
        }
    }

    fun deleteBrainCli(id: String) {
        brainMutation { repo.deleteBrainCli(id) }
    }

    fun saveBrainProvider(id: String?, name: String, baseUrl: String, apiKey: String?, model: String?) {
        brainMutation { repo.saveBrainProvider(ProviderSaveRequest(id, name, baseUrl, apiKey, model)) }
    }

    fun deleteBrainProvider(id: String) {
        brainMutation { repo.deleteBrainProvider(id) }
    }

    fun refreshBrainModels(id: String) {
        if (_brain.value.modelLoadingId != null) return
        _brain.value = _brain.value.copy(modelLoadingId = id, error = null)
        viewModelScope.launch {
            try {
                _brain.value = _brain.value.copy(modelLoadingId = null, state = repo.refreshBrainModels(id))
                repo.toast("模型列表已更新")
            } catch (e: Exception) {
                val msg = e.message ?: "加载模型失败"
                _brain.value = _brain.value.copy(modelLoadingId = null, error = msg)
                repo.toast(msg)
            }
        }
    }

    /* ───────────── 她的设定 / 技能工具 ───────────── */

    private val _persona = MutableStateFlow(PersonaUi())
    val persona: StateFlow<PersonaUi> = _persona.asStateFlow()

    fun loadPersona(force: Boolean = false) {
        val cur = _persona.value
        if (cur.loading || (cur.info != null && !force)) return
        _persona.value = cur.copy(loading = true, error = null)
        viewModelScope.launch {
            try {
                _persona.value = _persona.value.copy(loading = false, info = repo.loadPersona(), error = null)
            } catch (e: Exception) {
                _persona.value = _persona.value.copy(loading = false, error = e.message ?: "读取设定失败")
            }
        }
    }

    fun savePersona(content: String, onDone: (Boolean) -> Unit = {}) {
        if (_persona.value.saving) return
        _persona.value = _persona.value.copy(saving = true, error = null)
        viewModelScope.launch {
            try {
                val info = repo.savePersona(content)
                _persona.value = PersonaUi(info = info)
                repo.toast("设定已保存（旧版有备份）")
                onDone(true)
            } catch (e: Exception) {
                val msg = e.message ?: "保存失败"
                _persona.value = _persona.value.copy(saving = false, error = msg)
                repo.toast(msg)
                onDone(false)
            }
        }
    }

    private val _inventory = MutableStateFlow(InventoryUi())
    val inventory: StateFlow<InventoryUi> = _inventory.asStateFlow()

    fun loadInventory(force: Boolean = false) {
        val cur = _inventory.value
        if (cur.loading || (cur.info != null && !force)) return
        _inventory.value = cur.copy(loading = true, error = null)
        viewModelScope.launch {
            try {
                _inventory.value = _inventory.value.copy(loading = false, info = repo.loadInventory(), error = null)
            } catch (e: Exception) {
                _inventory.value = _inventory.value.copy(loading = false, error = e.message ?: "读取清单失败")
            }
        }
    }

    fun dashboardSend(bot: String, text: String, onDone: (Boolean) -> Unit) {        if (text.isBlank()) return
        viewModelScope.launch {
            try {
                repo.dashboardSend(bot, text)
                repo.toast("已投递给 ${bot}")
                onDone(true)
                refreshDashboard(bot)
            } catch (e: Exception) {
                repo.toast(e.message ?: "投递失败")
                onDone(false)
            }
        }
    }

    private fun parseDash(o: JsonObject): DashInfo {
        val bots = o["bots"]?.jsonArray?.mapNotNull { el ->
            runCatching {
                val b = el.jsonObject
                DashBot(
                    id = b["id"]?.jsonPrimitive?.contentOrNull ?: "",
                    name = b["name"]?.jsonPrimitive?.contentOrNull ?: "",
                    preset = b["preset"]?.jsonPrimitive?.contentOrNull ?: "",
                    pid = b["pid"]?.jsonPrimitive?.contentOrNull?.toIntOrNull(),
                    alive = b["alive"]?.jsonPrimitive?.booleanOrNull,
                    inFlight = b["inFlight"]?.jsonPrimitive?.booleanOrNull ?: false,
                    turnSec = b["turnSec"]?.jsonPrimitive?.contentOrNull?.toIntOrNull() ?: 0,
                    via = b["via"]?.jsonPrimitive?.contentOrNull ?: "",
                    lastAt = b["lastAt"]?.toString()?.removeSurrounding("\"") ?: "",
                    broken = b["broken"]?.jsonPrimitive?.booleanOrNull ?: false,
                )
            }.getOrNull()
        } ?: emptyList()

        val cur = o["cur"]?.let { runCatching { it.jsonObject }.getOrNull() }
        val detail = cur?.let {
            DashDetail(
                thought = it["thought"]?.jsonPrimitive?.contentOrNull ?: "",
                tools = it["tools"]?.jsonArray?.mapNotNull { t ->
                    runCatching {
                        val tob = t.jsonObject
                        tob["text"]?.jsonPrimitive?.contentOrNull
                            ?: tob["title"]?.jsonPrimitive?.contentOrNull
                    }.getOrNull()
                } ?: emptyList(),
                events = it["events"]?.jsonArray?.mapNotNull { ev ->
                    runCatching { ev.jsonObject["text"]?.jsonPrimitive?.contentOrNull }.getOrNull()
                } ?: emptyList(),
                src = it["src"]?.jsonPrimitive?.contentOrNull ?: "",
            )
        }
        return DashInfo(
            nowLocal = o["nowLocal"]?.jsonPrimitive?.contentOrNull ?: "",
            bots = bots,
            current = detail,
        )
    }

    /* ───────────── 设置项 ───────────── */

    fun setPush(enabled: Boolean) {
        viewModelScope.launch { container.settings.setPushEnabled(enabled) }
    }

    fun setDnd(enabled: Boolean) {
        viewModelScope.launch { container.settings.setDndEnabled(enabled) }
    }

    fun setNotifyAgent(enabled: Boolean) {
        viewModelScope.launch { container.settings.setNotifyAgent(enabled) }
    }

    fun setNotifyTaskDone(enabled: Boolean) {
        viewModelScope.launch { container.settings.setNotifyTaskDone(enabled) }
    }

    fun setNotifyTaskError(enabled: Boolean) {
        viewModelScope.launch { container.settings.setNotifyTaskError(enabled) }
    }

    fun setVibrate(enabled: Boolean) {
        viewModelScope.launch { container.settings.setVibrate(enabled) }
    }

    fun setTheme(id: String) {
        viewModelScope.launch { container.settings.setTheme(id) }
    }

    /** 设置页「测试通知」：权限关了就直接说清楚，别让人以为功能坏了。 */
    fun testNotification() {
        val ok = Notify.test(getApplication(), vibrate = settings.value.vibrate)
        if (!ok) repo.toast("通知被系统关掉了：点「通知设置」打开权限，小米还要允许自启动")
    }

    val deviceInfo: String
        get() {
            val name = container.local.deviceName ?: deviceHint
            val id = container.local.deviceId?.take(8) ?: "—"
            return "$name · $id"
        }

    val serverUrl: String get() = container.baseUrl()
}
