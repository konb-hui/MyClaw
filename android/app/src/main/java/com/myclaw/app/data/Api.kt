package com.myclaw.app.data

import kotlinx.serialization.json.JsonObject
import okhttp3.ResponseBody
import retrofit2.http.Body
import retrofit2.http.DELETE
import retrofit2.http.GET
import retrofit2.http.PATCH
import retrofit2.http.POST
import retrofit2.http.Path
import retrofit2.http.Query
import retrofit2.http.Streaming

interface Api {

    @GET("api/health")
    suspend fun health(): HealthResponse

    /** 问固定域名要当前直连地址；不需要凭证。 */
    @GET("api/endpoint")
    suspend fun endpoint(): EndpointResponse

    @POST("api/auth/login")
    suspend fun login(@Body body: LoginRequest): TokenResponse

    @POST("api/auth/refresh")
    suspend fun refresh(@Body body: RefreshRequest): TokenResponse

    @POST("api/auth/logout")
    suspend fun logout(): SimpleOk

    @GET("api/conversations")
    suspend fun conversations(): ConversationListResponse

    @POST("api/conversations")
    suspend fun createConversation(@Body body: CreateConversationRequest): ConversationResponse

    @PATCH("api/conversations/{id}")
    suspend fun renameConversation(@Path("id") id: String, @Body body: CreateConversationRequest): ConversationResponse

    @GET("api/conversations/{id}/messages")
    suspend fun messages(
        @Path("id") id: String,
        @Query("after_seq") afterSeq: Long = 0,
        @Query("limit") limit: Int = 100,
        /** 传了 latest 就按会话取最近 N 条（seq 倒序取再正序返回）；不传仍是旧的 after_seq 语义。 */
        @Query("latest") latest: Int? = null,
    ): MessagesPage

    /** 按 client_msg_id 查一条消息：ACK 超时/掉线后确认到底进没进服务端。 */
    @GET("api/conversations/{id}/messages")
    suspend fun messageByClientId(
        @Path("id") id: String,
        @Query("client_msg_id") clientMsgId: String,
    ): MessageLookupResponse

    @POST("api/conversations/{id}/messages")
    suspend fun sendMessage(@Path("id") id: String, @Body body: SendRequest): SendMessageResponse

    @POST("api/conversations/{id}/read")
    suspend fun readConversation(@Path("id") id: String, @Body body: ReadRequest): ReadConversationResponse

    @POST("api/messages/{id}/read")
    suspend fun readMessage(@Path("id") id: String): ReadMessageResponse

    @GET("api/sync")
    suspend fun sync(@Query("after_seq") afterSeq: Long, @Query("limit") limit: Int = 200): MessagesPage

    @GET("api/tasks")
    suspend fun tasks(@Query("status") status: String? = null, @Query("limit") limit: Int = 50): TaskListResponse

    @GET("api/tasks/{id}")
    suspend fun task(@Path("id") id: String, @Query("events_after") eventsAfter: Long = 0): TaskDetailResponse

    @POST("api/tasks/{id}/cancel")
    suspend fun cancelTask(@Path("id") id: String): SimpleOk

    @POST("api/tasks/{id}/resume")
    suspend fun resumeTask(@Path("id") id: String): SimpleOk

    /* 生图任务 */
    @GET("api/image/jobs")
    suspend fun imageJobs(): ImageJobListResponse

    @POST("api/image/jobs")
    suspend fun createImageJob(@Body body: ImageJobCreateRequest): ImageJobCreateResponse

    @GET("api/image/models")
    suspend fun imageModels(): ImageModelsResponse

    @GET("api/image/jobs/{id}")
    suspend fun imageJob(@Path("id") id: String): ImageJobDto

    @POST("api/image/jobs/{id}/cancel")
    suspend fun cancelImageJob(@Path("id") id: String): SimpleOk

    /** 重新生成：沿用这条任务的提示词换种子出一张，覆盖原记录。 */
    @POST("api/image/jobs/{id}/regenerate")
    suspend fun regenerateImageJob(@Path("id") id: String): ImageJobCreateResponse

    /** 删除一条生图记录（不限来源）。 */
    @DELETE("api/image/jobs/{id}")
    suspend fun deleteImageJob(@Path("id") id: String): SimpleOk

    /** 生图结果图：经后端代理 /api/image/{name}，后端补 8190 key。 */
    @Streaming
    @GET("api/image/{name}")
    suspend fun downloadImage(@Path("name") name: String): ResponseBody

    @GET("api/agent/status")
    suspend fun agentStatus(): AgentStatusResponse

    /* 她的设定 / 技能工具 */
    @GET("api/agent/persona")
    suspend fun persona(): PersonaResponse

    @POST("api/agent/persona")
    suspend fun savePersona(@Body body: PersonaSaveRequest): PersonaResponse

    @GET("api/agent/inventory")
    suspend fun inventory(): InventoryResponse

    /* 大脑配置 */
    @GET("api/brain")
    suspend fun brain(): BrainState

    @POST("api/brain/active")
    suspend fun setBrainActive(@Body body: BrainActiveRequest): BrainState

    @POST("api/brain/apply")
    suspend fun applyBrain(): BrainState

    @POST("api/brain/novel_active")
    suspend fun setNovelActive(@Body body: NovelBrainActiveRequest): BrainState

    @POST("api/brain/clis")
    suspend fun saveBrainCli(@Body body: CliSaveRequest): BrainState

    @DELETE("api/brain/clis/{id}")
    suspend fun deleteBrainCli(@Path("id") id: String): BrainState

    @POST("api/brain/providers")
    suspend fun saveBrainProvider(@Body body: ProviderSaveRequest): BrainState

    @POST("api/brain/providers/{id}/models")
    suspend fun refreshBrainModels(@Path("id") id: String): BrainState

    @DELETE("api/brain/providers/{id}")
    suspend fun deleteBrainProvider(@Path("id") id: String): BrainState

    @GET("api/devices")
    suspend fun devices(): DeviceListResponse

    @POST("api/devices/register")
    suspend fun registerDevice(@Body body: RegisterDeviceRequest): DeviceResponse

    @DELETE("api/devices/{id}")
    suspend fun deleteDevice(@Path("id") id: String): SimpleOk

    @GET("api/dashboard/state")
    suspend fun dashboardState(@Query("bot") bot: String? = null): JsonObject

    @POST("api/dashboard/send")
    suspend fun dashboardSend(@Body body: DashboardSendRequest): JsonObject

    @Streaming
    @GET("api/dashboard/shot")
    suspend fun dashboardShot(): ResponseBody

    @Streaming
    @GET("api/files/{id}")
    suspend fun downloadFile(@Path("id") id: String, @Query("dl") dl: Int? = null): ResponseBody
}
