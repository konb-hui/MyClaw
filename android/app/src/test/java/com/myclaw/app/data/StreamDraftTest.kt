package com.myclaw.app.data

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * P0 回归：草稿只属于「当前会话 + 当前 stream_id 的那一轮」，
 * /api/sync 整页里混着别的会话或上一轮的消息时，绝对不能把正在显示的草稿清掉。
 */
class StreamDraftTest {

    private fun streaming(conv: String = "A", sid: String? = "s1", text: String = "半句", startedAt: Long = 1_000L) =
        SessionState(streamConvId = conv, streamId = sid, streamText = text, streamStartedAt = startedAt)

    @Test
    fun `A 会话流式中收到 B 会话旧消息_草稿保留`() {
        val state = streaming()
        val bOld = msg("b1", "B", streamId = "b-old", createdAt = 900L)
        assertFalse(StreamDraft.shouldClearForMessage(state, bOld))
        assertEquals("半句", StreamDraft.clearForMessage(state, bOld).streamText)
    }

    @Test
    fun `A 会话流式中收到 A 上一轮的消息_新草稿保留`() {
        val state = streaming(sid = "new-turn")
        val lastTurn = msg("a-old", "A", streamId = "old-turn", createdAt = 900L)
        assertFalse(StreamDraft.shouldClearForMessage(state, lastTurn))
    }

    @Test
    fun `当前 stream_id 的定稿文字_草稿清除`() {
        val state = streaming(sid = "s1")
        val final = msg("a-final", "A", streamId = "s1", createdAt = 1_200L)
        assertTrue(StreamDraft.shouldClearForMessage(state, final))
        val cleared = StreamDraft.clearForMessage(state, final)
        assertEquals(null, cleared.streamConvId)
        assertEquals(null, cleared.streamId)
        assertEquals("", cleared.streamText)
        assertEquals(0L, cleared.streamStartedAt)
    }

    @Test
    fun `干活途中收到图片_草稿保留`() {
        val state = streaming(sid = "s1")
        val image = msg("img", "A", type = "image", streamId = "s1", content = "图")
        assertFalse(StreamDraft.shouldClearForMessage(state, image))
    }

    @Test
    fun `干活途中收到文件_草稿保留`() {
        val state = streaming(sid = "s1")
        val file = msg("file", "A", type = "file", streamId = "s1", content = "文件")
        assertFalse(StreamDraft.shouldClearForMessage(state, file))
    }

    @Test
    fun `新一轮 stream_id 到来_旧草稿不会残留`() {
        val first = StreamDraft.applyDelta(SessionState(), "A", "s1", "第一轮", now = 100L)
        assertEquals("第一轮", first.streamText)
        val second = StreamDraft.applyDelta(first, "A", "s2", "第二轮", now = 200L)
        assertEquals("第二轮", second.streamText)
        assertEquals("s2", second.streamId)
        assertEquals(200L, second.streamStartedAt)
        // 同一轮继续追加
        val more = StreamDraft.applyDelta(second, "A", "s2", "后半句", now = 300L)
        assertEquals("第二轮后半句", more.streamText)
    }

    @Test
    fun `旧协议无 stream_id 时_早于本轮开始的延迟消息不清草稿`() {
        val state = streaming(sid = null, startedAt = 1_000L)
        val delayed = msg("old", "A", streamId = null, createdAt = 900L)
        val fresh = msg("fresh", "A", streamId = null, createdAt = 1_100L)
        assertFalse(StreamDraft.shouldClearForMessage(state, delayed))
        assertTrue(StreamDraft.shouldClearForMessage(state, fresh))
    }

    @Test
    fun `当前草稿没有 stream_id 但消息带一个具体回合 id_不清`() {
        val state = streaming(sid = null)
        val otherTurn = msg("x", "A", streamId = "other-turn", createdAt = 1_100L)
        assertFalse(StreamDraft.shouldClearForMessage(state, otherTurn))
    }

    @Test
    fun `整页同步只清当前会话当前回合的定稿`() {
        val state = streaming(sid = "s1", text = "还在写")
        val page = listOf(
            msg("b1", "B", streamId = "b1", createdAt = 1_100L),
            msg("a-old", "A", streamId = "s0", createdAt = 900L),
            msg("img", "A", type = "image", streamId = "s1", createdAt = 1_200L),
        )
        assertEquals("还在写", StreamDraft.clearForPage(state, page).streamText)

        val withFinal = page + msg("a-final", "A", streamId = "s1", createdAt = 1_300L)
        assertEquals("", StreamDraft.clearForPage(state, withFinal).streamText)
    }

    @Test
    fun `用户自己发的文字不清草稿`() {
        val state = streaming(sid = "s1")
        val mine = msg("u1", "A", sender = "user", streamId = "s1")
        assertFalse(StreamDraft.shouldClearForMessage(state, mine))
    }

    @Test
    fun `正常结束但没有定稿文本_空闲后延迟清理生效`() {
        val state = streaming(sid = "s1").copy(busy = false)
        val cleared = StreamDraft.clearIfIdle(state)
        assertEquals("", cleared.streamText)
        assertEquals(null, cleared.streamConvId)

        // 仍在干活时不能被延迟任务误清
        val working = state.copy(busy = true)
        assertEquals("半句", StreamDraft.clearIfIdle(working).streamText)
    }

    /* ───────── 0.1.22：agent.status(false) 延迟清理的轮次保护 ───────── */

    @Test
    fun `A 轮旧延迟清理不会清掉 B 轮草稿`() {
        // A 轮出字
        val aState = StreamDraft.applyDelta(SessionState(), "A", "s-a", "A 半句", now = 100L)
        val aTicket = StreamDraft.clearTicket(aState)!!
        // A 轮结束（busy=false），A 的延迟任务启动
        var state = aState.copy(busy = false)
        // 用户马上发起 B 轮：sendPrompt 先清草稿，B 开始出字
        state = StreamDraft.clear(state)
        state = StreamDraft.applyDelta(state, "A", "s-b", "B 半句", now = 200L)
        val bTicket = StreamDraft.clearTicket(state)!!
        // B 轮也结束，但正式消息还没到
        state = state.copy(busy = false)

        // A 的旧定时器先触发：必须原样保留 B 的草稿
        state = StreamDraft.runDelayedClear(state, aTicket)
        assertEquals("B 半句", state.streamText)
        assertEquals("s-b", state.streamId)

        // B 自己的定时器触发后才允许清理
        state = StreamDraft.runDelayedClear(state, bTicket)
        assertEquals("", state.streamText)
        assertEquals(null, state.streamConvId)
        assertEquals(null, state.streamId)
    }

    @Test
    fun `旧清理触发时 B 仍处于 busy_不能清理`() {
        val aState = StreamDraft.applyDelta(SessionState(), "A", "s-a", "A 半句", now = 100L)
        val aTicket = StreamDraft.clearTicket(aState)!!
        var state = StreamDraft.clear(aState.copy(busy = false))
        state = StreamDraft.applyDelta(state, "A", "s-b", "B 半句", now = 200L)
        state = state.copy(busy = true)

        // 不管是 A 的旧凭据还是 B 自己的凭据，忙的时候都不能清
        assertEquals("B 半句", StreamDraft.runDelayedClear(state, aTicket).streamText)
        assertEquals("B 半句", StreamDraft.runDelayedClear(state, StreamDraft.clearTicket(state)).streamText)
    }

    @Test
    fun `会话切换后旧定时器不能清新会话草稿`() {
        val aState = StreamDraft.applyDelta(SessionState(), "A", "same", "A 半句", now = 100L)
        val aTicket = StreamDraft.clearTicket(aState)!!
        var state = StreamDraft.clear(aState.copy(busy = false))
        // 即使用户切到 B 且 B 的 stream_id 恰好与 A 相同，会话不同也不能清
        state = StreamDraft.applyDelta(state, "B", "same", "B 半句", now = 200L)
        state = state.copy(busy = false)

        assertEquals("B 半句", StreamDraft.runDelayedClear(state, aTicket).streamText)
        assertEquals("B", StreamDraft.clearTicket(state)?.conversationId)
    }

    @Test
    fun `stream_id 与凭据不一致时不清草稿`() {
        val state = streaming(sid = "s1")
        val ticket = StreamDraft.clearTicket(state)!!
        // 模拟：轮次号被硬改回旧值（极端情况），但 stream_id 已经换成 s2
        val newer = state.copy(streamId = "s2", streamText = "新内容", busy = false)
        assertEquals("新内容", StreamDraft.runDelayedClear(newer, ticket).streamText)
    }

    @Test
    fun `旧协议没有 stream_id 时 generation 仍然挡住旧定时器`() {
        // A 轮（旧协议：无 stream_id）
        val aState = StreamDraft.applyDelta(SessionState(), "A", null, "A 半句", now = 100L)
        val aTicket = StreamDraft.clearTicket(aState)!!
        var state = aState.copy(busy = false)
        // 发起 B 轮：sendPrompt 清草稿后 B 出字
        state = StreamDraft.clear(state)
        state = StreamDraft.applyDelta(state, "A", null, "B 半句", now = 200L)
        val bTicket = StreamDraft.clearTicket(state)!!
        state = state.copy(busy = false)

        // 两轮都没有 stream_id，只能靠 generation：A 的凭据必须失效
        assertTrue(bTicket.generation > aTicket.generation)
        assertEquals("B 半句", StreamDraft.runDelayedClear(state, aTicket).streamText)
        assertEquals("", StreamDraft.runDelayedClear(state, bTicket).streamText)
    }

    @Test
    fun `新的流式轮次会递增 generation`() {
        val first = StreamDraft.applyDelta(SessionState(), "A", "s1", "一", now = 100L)
        val second = StreamDraft.applyDelta(first, "A", "s2", "二", now = 200L)
        val append = StreamDraft.applyDelta(second, "A", "s2", "半句", now = 300L)
        assertEquals(1L, first.streamGeneration)
        assertEquals(2L, second.streamGeneration)
        // 同一轮追加不递增
        assertEquals(2L, append.streamGeneration)
        // 清理草稿不能把 generation 退回，否则旧凭据可能重新匹配
        assertEquals(2L, StreamDraft.clear(append).streamGeneration)
    }
}
