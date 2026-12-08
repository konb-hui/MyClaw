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
}
