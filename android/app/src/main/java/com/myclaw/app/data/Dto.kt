package com.myclaw.app.data

import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject

/* ───────────── 认证 / 设备 ───────────── */

@Serializable
data class LoginRequest(
    val passphrase: String,
    @SerialName("device_name") val deviceName: String,
    @SerialName("device_model") val deviceModel: String? = null,
    val platform: String = "android",
    @SerialName("push_provider") val pushProvider: String? = null,
    @SerialName("push_token") val pushToken: String? = null,
)

@Serializable
data class RefreshRequest(@SerialName("refresh_token") val refreshToken: String)

@Serializable
data class DeviceDto(
    val id: String,
    @SerialName("user_id") val userId: String? = null,
    @SerialName("device_name") val deviceName: String = "",
    @SerialName("device_model") val deviceModel: String? = null,
    val platform: String? = null,
    @SerialName("push_provider") val pushProvider: String? = null,
    @SerialName("push_token") val pushToken: String? = null,
    @SerialName("last_active_at") val lastActiveAt: Long? = null,
    @SerialName("created_at") val createdAt: Long? = null,
    @SerialName("revoked_at") val revokedAt: Long? = null,
)

@Serializable
data class TokenResponse(
    val ok: Boolean = true,
    val device: DeviceDto? = null,
    @SerialName("token_type") val tokenType: String? = null,
    @SerialName("access_token") val accessToken: String,
    @SerialName("refresh_token") val refreshToken: String,
    @SerialName("expires_in") val expiresIn: Long? = null,
)

@Serializable
data class RegisterDeviceRequest(
    @SerialName("device_name") val deviceName: String? = null,
    @SerialName("device_model") val deviceModel: String? = null,
    @SerialName("push_provider") val pushProvider: String? = null,
    @SerialName("push_token") val pushToken: String? = null,
)

@Serializable
data class DeviceResponse(val device: DeviceDto? = null)

@Serializable
data class DeviceListResponse(val devices: List<DeviceDto> = emptyList())

/* ───────────── 健康 / 状态 ───────────── */

@Serializable
data class HealthResponse(
    val ok: Boolean = false,
    val service: String = "",
    val protocol: Int = 0,
    @SerialName("server_time") val serverTime: Long = 0,
    @SerialName("latest_seq") val latestSeq: Long = 0,
)

/** 后端报上来的当前直连地址（公网 IPv6 + 局域网 IPv4）。 */
@Serializable
data class EndpointResponse(
    val ok: Boolean = false,
    val service: String = "",
    val port: Int = 0,
    val direct: List<String> = emptyList(),
    val lan: List<String> = emptyList(),
)

@Serializable
data class AgentStatusResponse(
    val busy: Boolean = false,
    @SerialName("started_at") val startedAt: Long? = null,
    // 服务端 turn_id 现在可能是数字（nextId++）也可能是字符串，用 JsonElement 兼容，
    // 否则反序列化抛异常会让 /api/agent/status 整个拿不到。
    @SerialName("turn_id") val turnId: JsonElement? = null,
    @SerialName("task_id") val taskId: String? = null,
    val thought: String = "",
    val tools: List<JsonObject> = emptyList(),
    @SerialName("latest_seq") val latestSeq: Long = 0,
)

/* ───────────── 她的设定 / 技能工具 ───────────── */

@Serializable
data class RelatedFile(
    val name: String = "",
    val bytes: Long = 0,
    @SerialName("updated_at") val updatedAt: Long = 0,
)

@Serializable
data class PersonaResponse(
    val path: String = "",
    val exists: Boolean = false,
    val content: String = "",
    val bytes: Long = 0,
    /** 运行时只喂前这么多字节 */
    val limit: Int = 32768,
    @SerialName("max_edit") val maxEdit: Int = 200000,
    @SerialName("updated_at") val updatedAt: Long = 0,
    val backups: List<String> = emptyList(),
    val related: List<RelatedFile> = emptyList(),
)

@Serializable
data class PersonaSaveRequest(val content: String)

@Serializable
data class SkillItem(
    val name: String = "",
    val description: String = "",
    val source: String = "",
    @SerialName("updated_at") val updatedAt: Long = 0,
)

@Serializable
data class McpTool(
    val name: String = "",
    val transport: String = "",
    val target: String = "",
)

@Serializable
data class InventoryResponse(
    val home: String = "",
    val skills: List<SkillItem> = emptyList(),
    val mcp: List<McpTool> = emptyList(),
    @SerialName("updated_at") val updatedAt: Long = 0,
)

/* ───────────── 会话 / 消息 ───────────── */

@Serializable
data class ConversationDto(
    val id: String,
    val agentId: String = "fairy-a",
    val title: String = "新会话",
    @SerialName("updated_at") val updatedAt: Long = 0,
    @SerialName("created_at") val createdAt: Long = 0,
    val unread: Int = 0,
    @SerialName("last_seq") val lastSeq: Long = 0,
)

@Serializable
data class ConversationListResponse(
    val conversations: List<ConversationDto> = emptyList(),
    @SerialName("latest_seq") val latestSeq: Long = 0,
)

@Serializable
data class CreateConversationRequest(
    val title: String,
    @SerialName("agent_id") val agentId: String = "fairy-a",
)

@Serializable
data class ConversationResponse(val conversation: ConversationDto)

@Serializable
data class MessageDto(
    val seq: Long = 0,
    val id: String,
    @SerialName("conversation_id") val conversationId: String,
    @SerialName("agent_id") val agentId: String = "fairy-a",
    val sender: String = "agent",
    @SerialName("message_type") val messageType: String = "text",
    val content: String = "",
    val metadata: JsonObject? = null,
    @SerialName("client_msg_id") val clientMsgId: String? = null,
    /** pending | accepted | failed（服务端发送状态） */
    val status: String = "accepted",
    @SerialName("created_at") val createdAt: Long = 0,
    @SerialName("read_at") val readAt: Long? = null,
)

@Serializable
data class MessagesPage(
    val messages: List<MessageDto> = emptyList(),
    @SerialName("latest_seq") val latestSeq: Long = 0,
    @SerialName("has_more") val hasMore: Boolean = false,
)

/** 按 client_msg_id 查单条（ACK 丢失/重连恢复用）。 */
@Serializable
data class MessageLookupResponse(
    val message: MessageDto? = null,
    @SerialName("latest_seq") val latestSeq: Long = 0,
)

@Serializable
data class SendRequest(
    val content: String,
    val files: List<FileRefDto> = emptyList(),
    @SerialName("client_msg_id") val clientMsgId: String? = null,
)

@Serializable
data class FileRefDto(val id: String, val name: String = "", val mime: String = "")

@Serializable
data class SendMessageResponse(
    val accepted: Boolean = true,
    val message: MessageDto? = null,
    @SerialName("task_id") val taskId: String? = null,
)

@Serializable
data class ReadRequest(@SerialName("up_to_seq") val upToSeq: Long)

@Serializable
data class ReadConversationResponse(
    val ok: Boolean = true,
    val changed: Boolean = false,
    @SerialName("read_at") val readAt: Long? = null,
)

@Serializable
data class ReadMessageResponse(val ok: Boolean = true, val message: MessageDto? = null)

/* ───────────── 任务 ───────────── */

@Serializable
data class TaskDto(
    val id: String,
    @SerialName("agent_id") val agentId: String? = null,
    @SerialName("conversation_id") val conversationId: String? = null,
    val title: String = "",
    val status: String = "queued",
    val progress: Int? = null,
    val steps: Int = 0,
    val result: String? = null,
    val error: String? = null,
    @SerialName("created_at") val createdAt: Long = 0,
    @SerialName("updated_at") val updatedAt: Long? = null,
    @SerialName("finished_at") val finishedAt: Long? = null,
    @SerialName("duration_ms") val durationMs: Long? = null,
)

@Serializable
data class TaskListResponse(val tasks: List<TaskDto> = emptyList())

@Serializable
data class TaskEventDto(
    val seq: Long = 0,
    val kind: String = "tool",
    val payload: JsonObject? = null,
    val at: Long = 0,
)

@Serializable
data class TaskDetailResponse(
    val task: TaskDto,
    val events: List<TaskEventDto> = emptyList(),
)

@Serializable
data class SimpleOk(val ok: Boolean = true)

/* ───────────── 生图任务 ───────────── */

@Serializable
data class ImageProgressDto(val step: Int = 0, val total: Int = 0)

@Serializable
data class ImageParamsDto(
    val size: String = "",
    val steps: Int = 0,
    val cfg: Double = 0.0,
    val sampler: String = "",
    val scheduler: String = "",
    val seed: Long = 0,
    val lora: String = "",
)

@Serializable
data class ImageJobDto(
    val id: String = "",
    val status: String = "",
    val model: String = "",
    /** 来源：myclaw=App 手动创建；other=角色卡/其他地方调用。 */
    val source: String = "",
    @SerialName("created_at") val createdAt: Long = 0,
    @SerialName("started_at") val startedAt: Long? = null,
    @SerialName("finished_at") val finishedAt: Long? = null,
    val stage: String = "",
    val progress: ImageProgressDto = ImageProgressDto(),
    val prompt: String = "",
    val negative: String = "",
    val params: ImageParamsDto? = null,
    val error: String? = null,
    val count: Int = 0,
    val images: List<String> = emptyList(),
)

@Serializable
data class ImageJobListResponse(
    val jobs: List<ImageJobDto> = emptyList(),
    val running: Int = 0,
)

/** 手动生图提交参数。缺省交给接口按模型默认处理。 */
@Serializable
data class ImageJobCreateRequest(
    val prompt: String,
    val negative: String = "",
    val model: String = "anima",
    val size: String = "",
    val steps: Int? = null,
    val cfg: Double? = null,
    val seed: Long? = null,
    val sampler: String = "",
    val scheduler: String = "",
)

@Serializable
data class ImageJobCreateResponse(
    val id: String = "",
    val status: String = "",
)

@Serializable
data class ImageModelsResponse(
    val data: List<ImageModelDto> = emptyList(),
)

@Serializable
data class ImageModelDto(val id: String = "")

/* ───────────── 大脑配置 ───────────── */

@Serializable
data class BrainActive(
    val type: String = "cli",
    @SerialName("cli_id") val cliId: String? = null,
    val model: String? = null,
    @SerialName("provider_id") val providerId: String? = null,
    @SerialName("api_model") val apiModel: String? = null,
)

@Serializable
data class BrainRuntime(
    @SerialName("cli_id") val cliId: String = "runtime",
    @SerialName("cli_name") val cliName: String = "",
    val command: String = "",
    val model: String = "",
    @SerialName("adapter_running") val adapterRunning: Boolean? = null,
    @SerialName("adapter_cli") val adapterCli: String? = null,
    @SerialName("adapter_model") val adapterModel: String? = null,
)

@Serializable
data class BrainApply(
    @SerialName("needs_restart") val needsRestart: Boolean = false,
    val pending: Boolean = false,
    val hint: String = "",
    @SerialName("can_apply") val canApply: Boolean = false,
)

@Serializable
data class CliProfile(
    val id: String,
    val name: String = "",
    val command: String = "",
    val args: List<String> = emptyList(),
    val model: String = "",
    /** 预设里提前探测好的可选模型（CodeBuddy / Qoder / `opencode models`）。 */
    val models: List<String> = emptyList(),
    val builtin: Boolean = false,
)

@Serializable
data class ApiProvider(
    val id: String,
    val name: String = "",
    @SerialName("base_url") val baseUrl: String = "",
    @SerialName("has_key") val hasKey: Boolean = false,
    @SerialName("key_hint") val keyHint: String = "",
    val models: List<String> = emptyList(),
    val model: String = "",
)

@Serializable
data class NovelBrainActive(
    /** inherit = 跟随对话通道；api = 单独用一个 OpenAI 兼容供应商 */
    val type: String = "inherit",
    @SerialName("provider_id") val providerId: String? = null,
    @SerialName("api_model") val apiModel: String? = null,
)

@Serializable
data class NovelBrainRuntime(
    val kind: String = "",
    @SerialName("provider_id") val providerId: String? = null,
    @SerialName("provider_name") val providerName: String? = null,
    val model: String? = null,
    val error: String? = null,
)

@Serializable
data class BrainState(
    val active: BrainActive = BrainActive(),
    val runtime: BrainRuntime = BrainRuntime(),
    val clis: List<CliProfile> = emptyList(),
    val providers: List<ApiProvider> = emptyList(),
    val apply: BrainApply = BrainApply(),
    @SerialName("novel_active") val novelActive: NovelBrainActive = NovelBrainActive(),
    @SerialName("novel_runtime") val novelRuntime: NovelBrainRuntime = NovelBrainRuntime(),
)

@Serializable
data class NovelBrainActiveRequest(
    /** inherit / api */
    val mode: String? = null,
    val type: String? = null,
    @SerialName("provider_id") val providerId: String? = null,
    @SerialName("api_model") val apiModel: String? = null,
)

@Serializable
data class BrainActiveRequest(
    val type: String,
    @SerialName("cli_id") val cliId: String? = null,
    val model: String? = null,
    @SerialName("provider_id") val providerId: String? = null,
    @SerialName("api_model") val apiModel: String? = null,
)

@Serializable
data class CliSaveRequest(
    val id: String? = null,
    val name: String,
    val command: String,
    val args: String = "",
    val model: String = "",
)

@Serializable
data class ProviderSaveRequest(
    val id: String? = null,
    val name: String,
    @SerialName("base_url") val baseUrl: String,
    @SerialName("api_key") val apiKey: String? = null,
    val model: String? = null,
)

/* ───────────── 文件 / 看板 ───────────── */

@Serializable
data class UploadResponse(
    val id: String,
    val name: String = "",
    val mime: String = "",
    val size: Long = 0,
    val url: String? = null,
)

@Serializable
data class DashboardSendRequest(val bot: String, val text: String)

@Serializable
data class ErrorBody(
    val error: String = "",
    val code: String? = null,
    val accepted: Boolean? = null,
    @SerialName("client_msg_id") val clientMsgId: String? = null,
    @SerialName("retry_after") val retryAfter: Int? = null,
    val message: MessageDto? = null,
)
