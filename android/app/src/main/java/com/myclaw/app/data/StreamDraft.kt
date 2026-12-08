package com.myclaw.app.data

import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonPrimitive

/**
 * 流式草稿状态机。
 *
 * 草稿只属于「一个会话 + 一轮（stream_id）」：消息定稿、切换会话、换 stream_id 都必须
 * 走这里，避免 /api/sync 整页消息里夹着别的会话或上一轮的消息时，把正在显示的草稿误清。
 */
object StreamDraft {

    /** 只有她定稿的文字/提示消息才算「这一轮的最终输出」；图片、文件不能清文本草稿。 */
    private val FINAL_TYPES = setOf("text", "notice")

    fun applyDelta(state: SessionState, conversationId: String, streamId: String?, delta: String, now: Long): SessionState {
        // stream_id 变了说明是新一轮：旧草稿整段丢掉，别拼成「半截 + 新句」。
        val same = state.streamConvId == conversationId && (streamId == null || state.streamId == streamId)
        return if (same) {
            state.copy(streamText = state.streamText + delta)
        } else {
            state.copy(
                streamConvId = conversationId,
                streamId = streamId,
                streamText = delta,
                streamStartedAt = now,
            )
        }
    }

    /**
     * 这条服务端消息是否代表「当前草稿这一轮」已经定稿。
     *
     * 条件必须同时满足：同一会话、是她发的文字/提示、不是图片/文件、stream_id 对得上。
     * 旧协议没有 stream_id 时用本轮草稿开始时间兜底：严格早于本轮开始的延迟消息属于上一轮，
     * 不能清新草稿；时间缺失才退回旧行为。
     */
    fun shouldClearForMessage(state: SessionState, message: MessageDto): Boolean {
        if (message.sender == "user") return false
        if (message.messageType !in FINAL_TYPES) return false
        if (state.streamConvId == null || state.streamConvId != message.conversationId) return false

        val msgStreamId = message.metadata?.get("stream_id")?.jsonPrimitive?.contentOrNull
        val curStreamId = state.streamId
        if (curStreamId != null) return msgStreamId == curStreamId
        // 当前草稿没有 stream_id（旧协议/旧后端），但来消息带了一个具体回合 id：不是这一轮。
        if (msgStreamId != null) return false
        if (state.streamStartedAt > 0 && message.createdAt > 0) {
            return message.createdAt >= state.streamStartedAt
        }
        return true
    }

    fun clear(state: SessionState): SessionState = state.copy(
        streamConvId = null,
        streamId = null,
        streamText = "",
        streamStartedAt = 0,
    )

    fun clearForMessage(state: SessionState, message: MessageDto): SessionState =
        if (shouldClearForMessage(state, message)) clear(state) else state

    /**
     * agent.status(false) 后草稿的兜底清理：定稿帧可能先到、也可能根本没来（内容为空）。
     * 若协程延迟结束时已经不忙，说明这一轮确实结束了，草稿不能继续留在界面上。
     */
    fun clearIfIdle(state: SessionState): SessionState =
        if (state.busy) state else clear(state).copy(cancelling = false)

    /** 整页同步逐条判断：页里可能有多个会话、上一轮的旧消息，不能看到 agent 文本就清。 */
    fun clearForPage(state: SessionState, messages: List<MessageDto>): SessionState {
        var next = state
        for (m in messages) next = clearForMessage(next, m)
        return next
    }
}
