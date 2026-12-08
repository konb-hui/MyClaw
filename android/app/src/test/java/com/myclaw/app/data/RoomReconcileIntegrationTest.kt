package com.myclaw.app.data

import android.app.Application
import androidx.room.Room
import androidx.test.core.app.ApplicationProvider
import com.myclaw.app.data.db.AppDatabase
import com.myclaw.app.data.db.MessageEntity
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.runBlocking
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * 真正的 Room / SQLite In-Memory 集成测试（不是 Fake DAO）：
 * 验证 @Transaction 批量 reconcile、serverId 唯一索引 + INSERT IGNORE、失败回滚。
 *
 * 只覆盖这一小块真实行为；同步流程/错误注入仍由 Fake DAO 测试负责。
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], application = Application::class)
class RoomReconcileIntegrationTest {

    private lateinit var db: AppDatabase

    @Before
    fun setUp() {
        db = Room.inMemoryDatabaseBuilder(
            ApplicationProvider.getApplicationContext(),
            AppDatabase::class.java,
        ).allowMainThreadQueries().build()
    }

    @After
    fun tearDown() {
        db.close()
    }

    private fun entity(
        uid: String,
        serverId: String?,
        clientMsgId: String? = null,
        seq: Long = 1L,
        pending: Boolean = false,
        sender: String = "agent",
    ) = MessageEntity(
        uid = uid,
        serverId = serverId,
        seq = seq,
        conversationId = "A",
        agentId = "fairy-a",
        sender = sender,
        messageType = "text",
        content = "内容-$uid",
        metadataJson = null,
        clientMsgId = clientMsgId,
        createdAt = 1_000L,
        readAt = null,
        sendStatus = if (pending) "pending" else "accepted",
        pending = pending,
    )

    private suspend fun rows() = db.messages().observeWindow("A", 100).first()

    @Test
    fun `事务内 pending 被服务端正式消息替换`() = runBlocking {
        val dao = db.messages()
        dao.insertIgnore(entity("l:c1", serverId = null, clientMsgId = "c1", seq = 0, pending = true, sender = "user"))

        dao.reconcilePage(
            clientMsgIds = listOf("c1"),
            messages = listOf(entity("s:u1", serverId = "u1", clientMsgId = "c1", seq = 1)),
        )

        val list = rows()
        assertEquals(1, list.size)
        assertEquals("u1", list[0].serverId)
        assertFalse(list[0].pending)
        assertEquals("accepted", list[0].sendStatus)
    }

    @Test
    fun `serverId 唯一索引与 INSERT IGNORE 的真实表现`() = runBlocking {
        val dao = db.messages()
        dao.insertIgnore(entity("s:m1", serverId = "m1", seq = 1))

        // 同一 serverId、不同 uid：唯一索引冲突被 IGNORE，返回 -1
        val ignored = dao.insertIgnore(entity("s:m1-dup", serverId = "m1", seq = 2))
        assertEquals(-1L, ignored)
        assertEquals(1, rows().size)

        // 同一页里重复下发同一条：批量 IGNORE 后只留一条
        dao.reconcilePage(
            clientMsgIds = emptyList(),
            messages = listOf(
                entity("s:m2", serverId = "m2", seq = 2),
                entity("s:m2-dup", serverId = "m2", seq = 2),
            ),
        )
        assertEquals(2, rows().size)
        assertEquals(setOf("m1", "m2"), rows().mapNotNull { it.serverId }.toSet())
    }

    @Test
    fun `批量 reconcile 中途失败时整批回滚_pending 仍存在`() = runBlocking {
        val dao = db.messages()
        dao.insertIgnore(entity("l:c1", serverId = null, clientMsgId = "c1", seq = 0, pending = true, sender = "user"))
        // 用 SQLite 触发器模拟「插入第二条时失败」，验证 @Transaction 真的回滚到事务开始前。
        db.openHelper.writableDatabase.execSQL(
            "CREATE TRIGGER abort_boom BEFORE INSERT ON messages " +
                "WHEN NEW.serverId = 'boom' BEGIN SELECT RAISE(ABORT, 'boom'); END",
        )

        val failed = runCatching {
            dao.reconcilePage(
                clientMsgIds = listOf("c1"),
                messages = listOf(
                    entity("s:ok", serverId = "ok", clientMsgId = "c1", seq = 1),
                    entity("s:boom", serverId = "boom", seq = 2),
                ),
            )
        }

        assertTrue(failed.isFailure)
        val list = rows()
        // 没有「pending 被删掉、正式消息只进了一半」的中间态
        assertEquals(1, list.size)
        assertEquals("l:c1", list[0].uid)
        assertEquals("pending", list[0].sendStatus)
    }

    @Test
    fun `重复同步同一页不会产生重复消息`() = runBlocking {
        val dao = db.messages()
        val page = listOf(
            entity("s:a1", serverId = "a1", seq = 1),
            entity("s:a2", serverId = "a2", seq = 2),
        )

        dao.reconcilePage(emptyList(), page)
        dao.reconcilePage(emptyList(), page)
        dao.reconcilePage(emptyList(), page)

        assertEquals(2, rows().size)
        assertEquals(setOf("a1", "a2"), rows().mapNotNull { it.serverId }.toSet())
    }
}
