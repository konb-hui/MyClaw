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
    val streamText: String = "",
    val latestSeq: Long = 0,
    val lastError: String? = null,
)
