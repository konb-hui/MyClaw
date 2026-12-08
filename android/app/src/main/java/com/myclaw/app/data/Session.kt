package com.myclaw.app.data

enum class WsState { OFFLINE, CONNECTING, ONLINE }

data class SessionTool(val title: String, val status: String)

data class SessionState(
    val ws: WsState = WsState.OFFLINE,
    val busy: Boolean = false,
    val thought: String = "",
    val tools: List<SessionTool> = emptyList(),
    val cancelling: Boolean = false,
    val streamConvId: String? = null,
    /** 当前流式回复的 stream_id：换了一轮就整段重来，避免把上一轮的残句拼进来。 */
    val streamId: String? = null,
    val streamText: String = "",
    /** 本轮草稿开始时间（本机时钟），旧协议没有 stream_id 时用来挡住上一轮的延迟消息。 */
    val streamStartedAt: Long = 0,
    /**
     * 本地流式轮次标识：每开始新的一轮流式输出就递增，只增不减。
     * agent.status(false) 的延迟清理必须带着它，旧轮次的定时器不能动新轮次的草稿。
     */
    val streamGeneration: Long = 0,
    val latestSeq: Long = 0,
    val lastError: String? = null,
)
