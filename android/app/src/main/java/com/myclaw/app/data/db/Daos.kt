package com.myclaw.app.data.db

import androidx.room.Dao
import androidx.room.Insert
import androidx.room.OnConflictStrategy
import androidx.room.Query
import kotlinx.coroutines.flow.Flow

@Dao
interface ConversationDao {
    @Query("SELECT * FROM conversations ORDER BY updatedAt DESC")
    fun observeAll(): Flow<List<ConversationEntity>>

    @Query("SELECT * FROM conversations WHERE id = :id")
    suspend fun get(id: String): ConversationEntity?

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    suspend fun upsertAll(items: List<ConversationEntity>)

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    suspend fun upsert(item: ConversationEntity)

    @Query("UPDATE conversations SET updatedAt = MAX(updatedAt, :at), unread = unread + :delta, lastSeq = MAX(lastSeq, :seq) WHERE id = :id")
    suspend fun bump(id: String, at: Long, delta: Int, seq: Long)

    @Query("UPDATE conversations SET unread = 0 WHERE id = :id")
    suspend fun markRead(id: String)

    @Query("DELETE FROM conversations")
    suspend fun deleteAll()
}

@Dao
interface MessageDao {
    @Query("SELECT * FROM messages WHERE conversationId = :conversationId ORDER BY createdAt ASC, seq ASC")
    fun observe(conversationId: String): Flow<List<MessageEntity>>

    /** 聊天窗口：先取最近 limit 条，外层再按时间正序交给 UI。 */
    @Query(
        "SELECT * FROM (SELECT * FROM messages WHERE conversationId = :conversationId " +
            "ORDER BY createdAt DESC, seq DESC LIMIT :limit) ORDER BY createdAt ASC, seq ASC"
    )
    fun observeWindow(conversationId: String, limit: Int): Flow<List<MessageEntity>>

    @Query("SELECT COUNT(*) FROM messages WHERE conversationId = :conversationId")
    fun observeCount(conversationId: String): Flow<Int>

    /** 全部会话里搜历史消息 */
    @Query("SELECT * FROM messages WHERE content LIKE '%' || :q || '%' ORDER BY createdAt DESC LIMIT 200")
    fun searchAll(q: String): Flow<List<MessageEntity>>

    @Query("SELECT * FROM messages WHERE conversationId = :conversationId AND content LIKE '%' || :q || '%' ORDER BY createdAt DESC LIMIT 100")
    fun search(conversationId: String, q: String): Flow<List<MessageEntity>>

    /** 消息中心：她发的（含通知类），跨会话 */
    @Query("SELECT * FROM messages WHERE sender != 'user' ORDER BY createdAt DESC LIMIT 300")
    fun observeAgentMessages(): Flow<List<MessageEntity>>

    @Query("SELECT COUNT(*) FROM messages WHERE serverId = :serverId")
    suspend fun existsByServerId(serverId: String): Int

    @Insert(onConflict = OnConflictStrategy.IGNORE)
    suspend fun insertIgnore(message: MessageEntity): Long

    @Insert(onConflict = OnConflictStrategy.IGNORE)
    suspend fun insertAllIgnore(messages: List<MessageEntity>)

    @Query("DELETE FROM messages WHERE clientMsgId = :clientMsgId")
    suspend fun deleteByClientMsgId(clientMsgId: String)

    /** 批量同步时一次性清掉与本地 pending 行重复的 cmid，避免逐条查库。 */
    @Query("DELETE FROM messages WHERE clientMsgId IN (:clientMsgIds)")
    suspend fun deleteByClientMsgIds(clientMsgIds: List<String>)

    @Query("SELECT * FROM messages WHERE clientMsgId = :clientMsgId LIMIT 1")
    suspend fun findByClientMsgId(clientMsgId: String): MessageEntity?

    /** 断线/重启后待恢复的本地发送（服务端可能已接受，也可能根本没收到）。 */
    @Query("SELECT * FROM messages WHERE sender = 'user' AND sendStatus = 'pending' ORDER BY createdAt ASC LIMIT 50")
    suspend fun pendingOutgoing(): List<MessageEntity>

    @Query("UPDATE messages SET sendStatus = :status, pending = :pending WHERE clientMsgId = :clientMsgId")
    suspend fun setSendStatus(clientMsgId: String, status: String, pending: Boolean)

    @Query("UPDATE messages SET sendStatus = :status, pending = :pending WHERE serverId = :serverId")
    suspend fun setServerMessageStatus(serverId: String, status: String, pending: Boolean)

    @Query("SELECT MAX(seq) FROM messages")
    suspend fun maxSeq(): Long?

    @Query("UPDATE messages SET readAt = :at WHERE conversationId = :conversationId AND sender != 'user' AND readAt IS NULL")
    suspend fun markReadByConversation(conversationId: String, at: Long)

    @Query("UPDATE messages SET readAt = :at WHERE conversationId = :conversationId AND seq <= :upToSeq AND sender != 'user' AND readAt IS NULL")
    suspend fun markReadUpTo(conversationId: String, upToSeq: Long, at: Long)

    @Query("UPDATE messages SET readAt = :at WHERE serverId = :serverId")
    suspend fun markReadByServerId(serverId: String, at: Long)

    @Query("DELETE FROM messages")
    suspend fun deleteAll()
}

@Dao
interface TaskDao {
    @Query("SELECT * FROM tasks ORDER BY createdAt DESC LIMIT 100")
    fun observeAll(): Flow<List<TaskEntity>>

    @Query("SELECT * FROM tasks WHERE id = :id")
    suspend fun get(id: String): TaskEntity?

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    suspend fun upsert(task: TaskEntity)

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    suspend fun upsertAll(tasks: List<TaskEntity>)

    @Query("SELECT * FROM task_events WHERE taskId = :taskId ORDER BY seq ASC")
    fun observeEvents(taskId: String): Flow<List<TaskEventEntity>>

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    suspend fun upsertEvents(events: List<TaskEventEntity>)

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    suspend fun upsertEvent(event: TaskEventEntity)

    @Query("SELECT COALESCE(MAX(seq), 0) FROM task_events WHERE taskId = :taskId")
    suspend fun maxEventSeq(taskId: String): Long

    @Query("DELETE FROM tasks")
    suspend fun deleteAll()

    @Query("DELETE FROM task_events")
    suspend fun deleteAllEvents()
}
