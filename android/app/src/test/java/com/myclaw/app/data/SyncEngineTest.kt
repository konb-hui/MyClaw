package com.myclaw.app.data

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.IOException

/**
 * 同步流程集成测试：Fake API → SyncEngine → 消息落库（Fake DAO 实现的是生产 Room 接口）
 * → 游标（内存 DataStore）。覆盖写库失败、游标写失败、重启续传、冷启动、多会话最新页。
 */
class SyncEngineTest {

    private class Harness(initialSettings: AppSettings = AppSettings(syncPolicyVersion = SyncPolicy.CURRENT)) {
        val msgDao = FakeMessageDao()
        val convDao = FakeConversationDao()
        val cursor = FakeSyncCursor(initialSettings)
        val remote = FakeSyncRemote()

        val applierHarness = ApplierHarness(msgDao, convDao)
        var latestSeq = 0L

        val engine = SyncEngine(
            remote = remote,
            cursor = cursor,
            msgDao = msgDao,
            convDao = convDao,
            applyPage = { applierHarness.applier.applyPage(it) },
            onLatestSeq = { latestSeq = it },
        )
    }

    private fun conv(id: String, lastSeq: Long) = ConversationDto(id = id, lastSeq = lastSeq)

    @Test
    fun `Room 写入失败时游标不前进`() = runBlocking {
        val h = Harness()
        h.remote.conversations += conv("A", 3)
        h.remote.all += listOf(msg("m1", "A", seq = 1), msg("m2", "A", seq = 2), msg("m3", "A", seq = 3))
        h.msgDao.failWrites = true

        val r = runCatching { h.engine.syncDelta() }
        assertTrue(r.isFailure)
        assertEquals(0L, h.cursor.state.lastSyncedSeq)
        assertEquals(0, h.msgDao.rows.size)
    }

    @Test
    fun `前一页成功后一页失败_重启后从正确位置继续`() = runBlocking {
        val h = Harness()
        h.remote.conversations += conv("A", 250)
        for (i in 1..250) h.remote.all += msg("m$i", "A", seq = i.toLong())
        h.remote.failSyncAtCall = 2

        val first = runCatching { h.engine.syncDelta() }
        assertTrue(first.isFailure)
        assertEquals(200L, h.cursor.state.lastSyncedSeq)
        assertEquals(200, h.msgDao.rows.size)

        h.remote.failSyncAtCall = null
        h.engine.syncDelta()
        assertEquals(250L, h.cursor.state.lastSyncedSeq)
        assertEquals(250, h.msgDao.rows.size)
        assertTrue(h.msgDao.rows.containsKey("m250"))
    }

    @Test
    fun `写库成功但游标保存前中断_重启后重拉不重复插入`() = runBlocking {
        val h = Harness()
        h.remote.conversations += conv("A", 3)
        h.remote.all += listOf(msg("m1", "A", seq = 1), msg("m2", "A", seq = 2), msg("m3", "A", seq = 3))
        h.cursor.failWrites = true

        val r = runCatching { h.engine.syncDelta() }
        assertTrue(r.isFailure)
        assertEquals(3, h.msgDao.rows.size) // 消息已落库
        assertEquals(0L, h.cursor.state.lastSyncedSeq) // 游标没保存

        h.cursor.failWrites = false
        h.engine.syncDelta()
        assertEquals(3L, h.cursor.state.lastSyncedSeq)
        assertEquals(3, h.msgDao.rows.size) // 重拉后仍然只有三条
    }

    @Test
    fun `冷启动先预加载尾巴再补历史_不丢不重`() = runBlocking {
        val h = Harness()
        h.remote.conversations += listOf(conv("A", 5), conv("B", 7))
        for (i in 1..5) h.remote.all += msg("a$i", "A", seq = i.toLong())
        for (i in 6..7) h.remote.all += msg("b$i", "B", seq = i.toLong())

        h.engine.syncAll()

        assertEquals(setOf("A", "B"), h.remote.latestCalls.map { it.first }.toSet())
        assertEquals(7, h.msgDao.rows.size)
        assertEquals(7L, h.cursor.state.lastSyncedSeq)
        assertEquals(7L, h.latestSeq)
    }

    @Test
    fun `多页历史同步_所有会话都补齐且不重复`() = runBlocking {
        val h = Harness()
        h.remote.conversations += listOf(conv("A", 300), conv("B", 500))
        for (i in 1..500) h.remote.all += msg("m$i", if (i <= 300) "A" else "B", seq = i.toLong())

        h.engine.syncAll()

        assertEquals(500, h.msgDao.rows.size)
        assertEquals(500L, h.cursor.state.lastSyncedSeq)
        assertTrue(h.msgDao.rows.containsKey("m1"))
        assertTrue(h.msgDao.rows.containsKey("m500"))
    }

    @Test
    fun `全局 seq 有间隙时不会漏掉当前用户消息`() = runBlocking {
        val h = Harness()
        h.remote.conversations += conv("A", 999)
        // 其他用户/会话占掉的 seq 在服务端已被过滤，页里只剩这些
        h.remote.all += listOf(
            msg("m1", "A", seq = 1),
            msg("m50", "A", seq = 50),
            msg("m51", "A", seq = 51),
            msg("m999", "A", seq = 999),
        )
        h.engine.syncDelta()
        assertEquals(4, h.msgDao.rows.size)
        assertEquals(999L, h.cursor.state.lastSyncedSeq)
    }

    @Test
    fun `syncLatest 按会话取真正最新的 N 条_不受其他会话刷屏影响`() = runBlocking {
        val h = Harness()
        h.remote.conversations += listOf(conv("A", 3), conv("B", 500))
        for (i in 1..3) h.remote.all += msg("a$i", "A", seq = i.toLong())
        for (i in 4..503) h.remote.all += msg("b$i", "B", seq = i.toLong())

        h.engine.syncLatest()

        assertEquals(setOf("A", "B"), h.remote.latestCalls.map { it.first }.toSet())
        assertTrue(h.remote.latestCalls.all { it.second == SyncEngine.TAIL_LIMIT })
        // A 只有 3 条，必须全部拿到；B 只拿最新 120 条
        assertEquals(3 + 120, h.msgDao.rows.size)
        assertTrue(h.msgDao.rows.keys.containsAll(listOf("a1", "a2", "a3")))
        assertTrue(h.msgDao.rows.containsKey("b503"))
        assertEquals(0L, h.cursor.state.lastSyncedSeq) // 手动刷新不动增量游标
    }

    @Test
    fun `流式回复期间同步到其他会话消息_草稿保留`() = runBlocking {
        val h = Harness()
        h.applierHarness.session.value = SessionState(
            streamConvId = "A", streamId = "s1", streamText = "正在写", streamStartedAt = 1_000L,
        )
        h.remote.conversations += conv("B", 2)
        h.remote.all += listOf(msg("b1", "B", seq = 1, streamId = "b1"), msg("b2", "B", seq = 2, streamId = "b2"))

        h.engine.syncDelta()

        assertEquals("正在写", h.applierHarness.session.value.streamText)
        assertEquals(2, h.msgDao.rows.size)
    }

    @Test
    fun `流式回复期间同步到当前回合定稿_草稿清除`() = runBlocking {
        val h = Harness()
        h.applierHarness.session.value = SessionState(
            streamConvId = "A", streamId = "s1", streamText = "正在写", streamStartedAt = 1_000L,
        )
        h.remote.conversations += conv("A", 1)
        h.remote.all += msg("final", "A", seq = 1, streamId = "s1", createdAt = 1_200L)

        h.engine.syncDelta()

        assertEquals("", h.applierHarness.session.value.streamText)
    }

    @Test
    fun `旧版本游标一次性从零补历史`() = runBlocking {
        val h = Harness(AppSettings(syncPolicyVersion = 0, lastSyncedSeq = 5000))
        h.remote.conversations += conv("A", 3)
        h.remote.all += listOf(msg("m1", "A", seq = 1), msg("m2", "A", seq = 2), msg("m3", "A", seq = 3))

        h.engine.syncDelta()

        assertEquals(3, h.msgDao.rows.size)
        assertEquals(3L, h.cursor.state.lastSyncedSeq)
        assertEquals(SyncPolicy.CURRENT, h.cursor.state.syncPolicyVersion)
    }

    /* ───────── 0.1.22：runCatching 不再吞掉 CancellationException ───────── */

    @Test
    fun `syncLatest 遇到取消异常时向上传播且不再处理后续会话`() = runBlocking {
        val h = Harness()
        h.remote.conversations += listOf(conv("A", 1), conv("B", 1))
        h.remote.all += listOf(msg("a1", "A", seq = 1), msg("b1", "B", seq = 2))
        h.remote.latestFailure = { convId -> if (convId == "A") CancellationException("用户取消刷新") else null }

        val r = runCatching { h.engine.syncLatest() }

        assertTrue(r.exceptionOrNull() is CancellationException)
        // 取消后不能继续处理 B
        assertEquals(listOf("A"), h.remote.latestCalls.map { it.first })
        assertEquals(0, h.msgDao.rows.size)
    }

    @Test
    fun `syncAll 冷启动遇到取消异常时同样向上传播`() = runBlocking {
        val h = Harness()
        h.remote.conversations += listOf(conv("A", 1), conv("B", 1))
        h.remote.all += listOf(msg("a1", "A", seq = 1), msg("b1", "B", seq = 2))
        h.remote.latestFailure = { convId -> if (convId == "A") CancellationException("页面销毁") else null }

        val r = runCatching { h.engine.syncAll() }

        assertTrue(r.exceptionOrNull() is CancellationException)
        assertEquals(listOf("A"), h.remote.latestCalls.map { it.first })
    }

    @Test
    fun `单个会话普通异常仍按既有策略跳过并继续同步`() = runBlocking {
        val h = Harness()
        h.remote.conversations += listOf(conv("A", 1), conv("B", 1))
        h.remote.all += listOf(msg("a1", "A", seq = 1), msg("b1", "B", seq = 2))
        h.remote.latestFailure = { convId -> if (convId == "A") IOException("模拟网络中断") else null }

        h.engine.syncLatest()

        // 普通失败不扩散：B 仍然被同步到
        assertEquals(listOf("A", "B"), h.remote.latestCalls.map { it.first })
        assertEquals(1, h.msgDao.rows.size)
        assertTrue(h.msgDao.rows.containsKey("b1"))
    }
}
