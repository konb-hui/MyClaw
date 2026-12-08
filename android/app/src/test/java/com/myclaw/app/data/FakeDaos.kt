package com.myclaw.app.data

import com.myclaw.app.data.db.ConversationDao
import com.myclaw.app.data.db.ConversationEntity
import com.myclaw.app.data.db.MessageDao
import com.myclaw.app.data.db.MessageEntity
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.flowOf
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import java.io.IOException

/** 测试用消息构造器：字段默认值保持和线上协议一致。 */
fun msg(
    id: String,
    conv: String,
    seq: Long = id.hashCode().toLong() and 0xffff,
    sender: String = "agent",
    type: String = "text",
    content: String = "内容-$id",
    streamId: String? = null,
    createdAt: Long = 0,
    clientMsgId: String? = null,
    status: String = "accepted",
    metadata: JsonObject? = null,
): MessageDto = MessageDto(
    seq = seq,
    id = id,
    conversationId = conv,
    sender = sender,
    messageType = type,
    content = content,
    metadata = metadata ?: streamId?.let { buildJsonObject { put("stream_id", it) } },
    clientMsgId = clientMsgId,
    status = status,
    createdAt = createdAt,
)

/**
 * 内存版 MessageDao：接口和 Room 完全一致，用来在 JVM 单测里跑真实的消息处理路径。
 * 具备 Room 的关键语义：serverId 唯一冲突忽略、批量插入要么全成要么全失败（模拟事务回滚）。
 */
class FakeMessageDao : MessageDao {

    val rows = LinkedHashMap<String, MessageEntity>()
    var failWrites = false
    private var inserted = 0L

    private fun keyOf(m: MessageEntity): String = m.serverId ?: m.uid

    override fun observe(conversationId: String): Flow<List<MessageEntity>> = flowOf(snapshot(conversationId))
    override fun observeWindow(conversationId: String, limit: Int): Flow<List<MessageEntity>> = flowOf(snapshot(conversationId))
    override fun searchAll(q: String): Flow<List<MessageEntity>> = flowOf(rows.values.filter { it.content.contains(q) })
    override fun search(conversationId: String, q: String): Flow<List<MessageEntity>> =
        flowOf(snapshot(conversationId).filter { it.content.contains(q) })

    override fun observeAgentMessages(): Flow<List<MessageEntity>> =
        flowOf(rows.values.filter { it.sender != "user" }.toList())

    private fun snapshot(conversationId: String): List<MessageEntity> =
        rows.values.filter { it.conversationId == conversationId }.sortedWith(compareBy({ it.createdAt }, { it.seq }))

    override suspend fun existsByServerId(serverId: String): Int = if (rows.containsKey(serverId)) 1 else 0

    override suspend fun insertIgnore(message: MessageEntity): Long {
        if (failWrites) throw IOException("模拟 Room 写入失败")
        val key = keyOf(message)
        if (rows.containsKey(key)) return -1L
        rows[key] = message
        return ++inserted
    }

    override suspend fun insertAllIgnore(messages: List<MessageEntity>) {
        if (failWrites) throw IOException("模拟事务写入失败")
        // 先检查冲突再统一写入，模拟单事务：失败时一条都不落。
        for (m in messages) if (!rows.containsKey(keyOf(m))) rows[keyOf(m)] = m
    }

    override suspend fun deleteByClientMsgId(clientMsgId: String) {
        rows.entries.removeAll { it.value.clientMsgId == clientMsgId }
    }

    override suspend fun deleteByClientMsgIds(clientMsgIds: List<String>) {
        val set = clientMsgIds.toSet()
        rows.entries.removeAll { it.value.clientMsgId in set }
    }

    override suspend fun findByClientMsgId(clientMsgId: String): MessageEntity? =
        rows.values.firstOrNull { it.clientMsgId == clientMsgId }

    override suspend fun pendingOutgoing(): List<MessageEntity> =
        rows.values.filter { it.sender == "user" && it.sendStatus == "pending" }

    override suspend fun setSendStatus(clientMsgId: String, status: String, pending: Boolean) {
        rows.entries.filter { it.value.clientMsgId == clientMsgId }
            .forEach { it.setValue(it.value.copy(sendStatus = status, pending = pending)) }
    }

    override suspend fun setServerMessageStatus(serverId: String, status: String, pending: Boolean) {
        rows[serverId]?.let { rows[serverId] = it.copy(sendStatus = status, pending = pending) }
    }

    override suspend fun maxSeq(): Long? = rows.values.maxOfOrNull { it.seq }

    override suspend fun markReadByConversation(conversationId: String, at: Long) {
        rows.entries.filter { it.value.conversationId == conversationId && it.value.sender != "user" }
            .forEach { it.setValue(it.value.copy(readAt = at)) }
    }

    override suspend fun markReadUpTo(conversationId: String, upToSeq: Long, at: Long) {
        rows.entries.filter {
            it.value.conversationId == conversationId && it.value.seq <= upToSeq &&
                it.value.sender != "user" && it.value.readAt == null
        }.forEach { it.setValue(it.value.copy(readAt = at)) }
    }

    override suspend fun markReadByServerId(serverId: String, at: Long) {
        rows[serverId]?.let { rows[serverId] = it.copy(readAt = at) }
    }

    override suspend fun deleteAll() = rows.clear()
}

class FakeConversationDao : ConversationDao {

    val rows = LinkedHashMap<String, ConversationEntity>()
    var failWrites = false

    override fun observeAll(): Flow<List<ConversationEntity>> = flowOf(rows.values.toList())

    override suspend fun get(id: String): ConversationEntity? = rows[id]

    override suspend fun upsertAll(items: List<ConversationEntity>) {
        if (failWrites) throw IOException("模拟 Room 会话写入失败")
        items.forEach { rows[it.id] = it }
    }

    override suspend fun upsert(item: ConversationEntity) {
        if (failWrites) throw IOException("模拟 Room 会话写入失败")
        rows[item.id] = item
    }

    override suspend fun bump(id: String, at: Long, delta: Int, seq: Long) {
        val prev = rows[id] ?: return
        rows[id] = prev.copy(
            updatedAt = maxOf(prev.updatedAt, at),
            unread = prev.unread + delta,
            lastSeq = maxOf(prev.lastSeq, seq),
        )
    }

    override suspend fun markRead(id: String) {
        rows[id]?.let { rows[id] = it.copy(unread = 0) }
    }

    override suspend fun deleteAll() = rows.clear()
}

/** 可控制的内存游标：模拟 DataStore 正常/写失败。 */
class FakeSyncCursor(
    var state: AppSettings = AppSettings(syncPolicyVersion = SyncPolicy.CURRENT),
) : SyncCursorStore {

    var failWrites = false
    var writes = 0

    override suspend fun settings(): AppSettings = state

    override suspend fun setLastSyncedSeq(seq: Long) {
        if (failWrites) throw IOException("模拟 DataStore 写入中断")
        writes++
        state = state.copy(lastSyncedSeq = seq)
    }

    override suspend fun resetSyncCursorForBackfill() {
        state = state.copy(lastSyncedSeq = 0, syncPolicyVersion = SyncPolicy.CURRENT)
    }
}

/** 可控的远端：按全局 seq 返回增量页，latestMessages 按会话取最近 N 条。 */
class FakeSyncRemote(
    var conversations: MutableList<ConversationDto> = mutableListOf(),
    val all: MutableList<MessageDto> = mutableListOf(),
) : SyncRemote {

    val latestCalls = mutableListOf<Pair<String, Int>>()
    var syncCalls = 0
    var failSyncAtCall: Int? = null

    override suspend fun conversations(): ConversationListResponse =
        ConversationListResponse(conversations.toList(), latestSeq())

    override suspend fun sync(afterSeq: Long, limit: Int): MessagesPage {
        syncCalls++
        if (failSyncAtCall == syncCalls) throw IOException("模拟网络中断")
        val page = all.filter { it.seq > afterSeq }.sortedBy { it.seq }.take(limit)
        val last = page.lastOrNull()?.seq ?: afterSeq
        return MessagesPage(page, latestSeq(), hasMore = all.any { it.seq > last })
    }

    override suspend fun latestMessages(conversationId: String, limit: Int): MessagesPage {
        latestCalls += conversationId to limit
        val page = all.filter { it.conversationId == conversationId }
            .sortedByDescending { it.seq }.take(limit).sortedBy { it.seq }
        return MessagesPage(page, latestSeq(), hasMore = false)
    }

    private fun latestSeq(): Long = all.maxOfOrNull { it.seq } ?: 0L
}

/** 测试用：把 Applier 需要的依赖一次性装好。 */
class ApplierHarness(
    val msgDao: FakeMessageDao = FakeMessageDao(),
    val convDao: FakeConversationDao = FakeConversationDao(),
    foreground: Boolean = false,
    active: String? = null,
) {
    val session = kotlinx.coroutines.flow.MutableStateFlow(SessionState())
    val notified = mutableListOf<String>()
    val readSeqs = mutableListOf<Long>()
    var missingConversation = 0
    var clockValue = 1_000L

    val applier = ServerMessageApplier(
        msgDao = msgDao,
        convDao = convDao,
        session = session,
        activeConversation = { active },
        isForeground = { foreground },
        onMissingConversation = { missingConversation++ },
        onViewingAgentMessage = { readSeqs += it.seq },
        onRealtimeAgentMessage = { notified += it.id },
        clock = { clockValue },
    )
}
