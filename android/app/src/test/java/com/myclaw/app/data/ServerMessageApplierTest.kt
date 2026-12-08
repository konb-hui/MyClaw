package com.myclaw.app.data

import com.myclaw.app.data.db.MessageEntity
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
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

    /* ───────── 0.1.22：整页 reconcile 的事务原子性（Fake DAO 覆写为快照回滚） ───────── */

    private fun pendingRow(clientMsgId: String, content: String = "本地待发") = MessageEntity(
        uid = "l:$clientMsgId",
        serverId = null,
        seq = 0,
        conversationId = "A",
        agentId = "fairy-a",
        sender = "user",
        messageType = "text",
        content = content,
        metadataJson = null,
        clientMsgId = clientMsgId,
        createdAt = 900L,
        readAt = null,
        sendStatus = "pending",
        pending = true,
    )

    @Test
    fun `正常 reconcile_pending 被服务端正式消息替换`() = runBlocking {
        val h = harness()
        h.msgDao.rows["l:c1"] = pendingRow("c1")
        h.applier.applyPage(
            listOf(msg("u1", "A", seq = 5, sender = "user", clientMsgId = "c1", content = "本地待发", createdAt = 1_000L)),
        )
        assertEquals(1, h.msgDao.rows.size)
        assertEquals("u1", h.msgDao.rows["u1"]?.serverId)
        assertEquals(false, h.msgDao.rows["u1"]?.pending)
        assertFalse(h.msgDao.rows.containsKey("l:c1"))
    }

    @Test
    fun `同一页内重复的服务端消息不会产生重复记录`() = runBlocking {
        val h = harness()
        val dto = msg("dup", "A", seq = 1)
        h.applier.applyPage(listOf(dto, dto))
        assertEquals(1, h.msgDao.rows.size)

        // 重复同步同一页（游标没前进时的重试）仍然只有一条
        h.applier.applyPage(listOf(dto))
        assertEquals(1, h.msgDao.rows.size)
    }

    @Test
    fun `正式消息插入失败时原 pending 仍然存在`() = runBlocking {
        val h = harness()
        h.msgDao.rows["l:c1"] = pendingRow("c1")
        h.msgDao.failInsertOf = "boom"

        val r = runCatching {
            h.applier.applyPage(
                listOf(msg("boom", "A", seq = 6, sender = "user", clientMsgId = "c1", createdAt = 1_000L)),
            )
        }

        assertTrue(r.isFailure)
        // 没有出现「pending 已删、正式消息没进来」的中间状态
        assertEquals(1, h.msgDao.rows.size)
        assertEquals("pending", h.msgDao.rows["l:c1"]?.sendStatus)
        assertFalse(h.msgDao.rows.containsKey("boom"))
    }

    @Test
    fun `批量 reconcile 中途失败不会留下部分提交`() = runBlocking {
        val h = harness()
        h.msgDao.rows["l:c1"] = pendingRow("c1")
        h.msgDao.failInsertOf = "m2"

        val r = runCatching {
            h.applier.applyPage(
                listOf(
                    msg("u1", "A", seq = 10, sender = "user", clientMsgId = "c1", createdAt = 1_000L),
                    msg("m2", "A", seq = 11, createdAt = 1_001L),
                    msg("m3", "A", seq = 12, createdAt = 1_002L),
                ),
            )
        }

        assertTrue(r.isFailure)
        // 整批回滚：前面已插入的 m1 也不能留下
        assertEquals(1, h.msgDao.rows.size)
        assertEquals("pending", h.msgDao.rows["l:c1"]?.sendStatus)
        assertFalse(h.msgDao.rows.containsKey("u1"))
        assertFalse(h.msgDao.rows.containsKey("m3"))
    }
}
