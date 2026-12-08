package com.myclaw.app.data

import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** 用真实的两条落库路径（整页 / 单条）覆盖草稿边界和去重，而不是只测判断函数。 */
class ServerMessageApplierTest {

    private fun harness(active: String? = "A", foreground: Boolean = false) =
        ApplierHarness(foreground = foreground, active = active)

    private fun streaming(h: ApplierHarness, conv: String = "A", sid: String? = "s1") {
        h.session.value = SessionState(
            streamConvId = conv, streamId = sid, streamText = "正在写", streamStartedAt = 1_000L,
        )
    }

    @Test
    fun `整页同步夹着别的会话消息_草稿保留`() = runBlocking {
        val h = harness()
        streaming(h)
        h.applier.applyPage(listOf(msg("b-old", "B", seq = 10, streamId = "b1", createdAt = 1_100L)))
        assertEquals("正在写", h.session.value.streamText)
        assertEquals(1, h.msgDao.rows.size)
    }

    @Test
    fun `整页同步夹着上一轮消息_草稿保留`() = runBlocking {
        val h = harness()
        streaming(h, sid = "new")
        h.applier.applyPage(listOf(msg("a-old", "A", seq = 11, streamId = "old", createdAt = 900L)))
        assertEquals("正在写", h.session.value.streamText)
    }

    @Test
    fun `整页同步包含当前回合定稿_草稿清除`() = runBlocking {
        val h = harness()
        streaming(h)
        h.applier.applyPage(
            listOf(
                msg("b1", "B", seq = 10, streamId = "b1", createdAt = 1_100L),
                msg("a-final", "A", seq = 11, streamId = "s1", createdAt = 1_200L),
            ),
        )
        assertNull(h.session.value.streamConvId)
        assertEquals("", h.session.value.streamText)
    }

    @Test
    fun `实时单条_图片保留草稿_定稿清除并触发提醒`() = runBlocking {
        val h = harness()
        streaming(h)
        h.applier.applyMessage(msg("img", "A", seq = 12, type = "image", streamId = "s1", createdAt = 1_100L), realtime = true)
        assertEquals("正在写", h.session.value.streamText)
        // 图片本身可以提醒（后台看消息用），但不能清文本草稿
        assertEquals(listOf("img"), h.notified)

        h.applier.applyMessage(msg("final", "A", seq = 13, streamId = "s1", createdAt = 1_200L), realtime = true)
        assertEquals("", h.session.value.streamText)
        assertEquals(listOf("img", "final"), h.notified)
    }

    @Test
    fun `当前正在看的会话_收到定稿会补已读回执`() = runBlocking {
        val h = harness(active = "A", foreground = true)
        streaming(h)
        h.applier.applyMessage(msg("final", "A", seq = 14, streamId = "s1", createdAt = 1_200L), realtime = true)
        assertEquals(listOf(14L), h.readSeqs)
    }

    @Test
    fun `WebSocket 先到_HTTP 后到_只保留一条`() = runBlocking {
        val h = harness()
        val dto = msg("same", "A", seq = 20, streamId = "s1")
        h.applier.applyMessage(dto, realtime = true)
        h.applier.applyPage(listOf(dto))
        assertEquals(1, h.msgDao.rows.size)
    }

    @Test
    fun `HTTP 先到_WebSocket 后到_只保留一条`() = runBlocking {
        val h = harness()
        val dto = msg("same", "A", seq = 21, streamId = "s1")
        h.applier.applyPage(listOf(dto))
        h.applier.applyMessage(dto, realtime = true)
        assertEquals(1, h.msgDao.rows.size)
    }

    @Test
    fun `重连后重复拉历史_不会产生重复气泡`() = runBlocking {
        val h = harness()
        val page = listOf(msg("a1", "A", seq = 1), msg("a2", "A", seq = 2))
        h.applier.applyPage(page)
        h.applier.applyPage(page)
        h.applier.applyPage(page)
        assertEquals(2, h.msgDao.rows.size)
    }

    @Test
    fun `pending 变 accepted 时更新已有消息状态`() = runBlocking {
        val h = harness()
        val pending = msg("u1", "A", seq = 30, sender = "user", status = "pending", clientMsgId = "c1")
        h.applier.applyMessage(pending, realtime = true)
        assertEquals("pending", h.msgDao.rows["u1"]?.sendStatus)

        h.applier.applyMessage(pending.copy(status = "accepted"), realtime = true)
        assertEquals("accepted", h.msgDao.rows["u1"]?.sendStatus)
        assertEquals(1, h.msgDao.rows.size)
    }

    @Test
    fun `未知会话的消息会补建会话摘要`() = runBlocking {
        val h = harness()
        h.applier.applyPage(listOf(msg("x", "new-conv", seq = 40, createdAt = 1_234L)))
        assertEquals("new-conv", h.convDao.rows["new-conv"]?.id)
        assertEquals(1, h.missingConversation)
    }
}
