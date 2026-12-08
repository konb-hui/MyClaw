package com.myclaw.app.data

import com.myclaw.app.data.db.ConversationDao
import com.myclaw.app.data.db.ConversationEntity
import com.myclaw.app.data.db.MessageDao
import com.myclaw.app.data.db.MessageEntity
import kotlinx.coroutines.flow.MutableStateFlow

/**
 * 服务端消息落库 + 会话摘要更新 + 流式草稿收尾。
 *
 * 从 ChatRepository 抽出来只为了能真实覆盖两条路径（整页同步 / 单条实时），
 * 判定规则仍然只有 [StreamDraft] 一份，避免一个路径修了、另一个路径继续误清草稿。
 */
class ServerMessageApplier(
    private val msgDao: MessageDao,
    private val convDao: ConversationDao,
    private val session: MutableStateFlow<SessionState>,
    private val activeConversation: () -> String?,
    private val isForeground: () -> Boolean,
    private val onMissingConversation: () -> Unit,
    /** 当前正看着这个会话：标记已读，回执失败也不影响落库。 */
    private val onViewingAgentMessage: suspend (MessageDto) -> Unit,
    /** 后台提醒；只在 realtime=true 时调用。 */
    private val onRealtimeAgentMessage: suspend (MessageDto) -> Unit,
    private val clock: () -> Long = { System.currentTimeMillis() },
) {

    /**
     * 增量同步的整页快路径：批量去重 + 批量插入 + 一次会话摘要更新。
     * 历史页不走逐条的已读回执（否则一万条历史会发上千个 HTTP 请求）。
     */
    suspend fun applyPage(msgs: List<MessageDto>) {
        val cmids = msgs.mapNotNull { it.clientMsgId?.takeIf { id -> id.isNotBlank() } }
        // 删除 pending 与插入正式消息在 DAO 的同一个 @Transaction 里完成：
        // 插入失败时 pending 不会丢，也不会出现「只删不插」的中间状态。
        msgDao.reconcilePage(cmids, msgs.map { it.toEntity(clock()) })

        msgs.groupBy { it.conversationId }.forEach { (convId, list) ->
            val maxSeq = list.maxOf { it.seq }
            val maxAt = list.maxOf { it.createdAt }
            convDao.bump(convId, maxAt, 0, maxSeq)
            if (convDao.get(convId) == null) {
                convDao.upsert(ConversationEntity(convId, "fairy-a", "新会话", maxAt, 0, maxSeq))
                onMissingConversation()
            }
        }
        val next = StreamDraft.clearForPage(session.value, msgs)
        if (next != session.value) session.value = next
    }

    suspend fun applyMessage(dto: MessageDto, realtime: Boolean) {
        if (msgDao.existsByServerId(dto.id) > 0) {
            // 同一条消息的状态推进（pending → accepted/failed）要更新，不能直接丢掉。
            if (dto.sender == "user") {
                msgDao.setServerMessageStatus(dto.id, dto.status, dto.status != "accepted")
            }
            return
        }
        if (dto.clientMsgId != null) msgDao.deleteByClientMsgId(dto.clientMsgId)

        val added = msgDao.insertIgnore(dto.toEntity(clock()))
        if (added == -1L) return

        var conv = convDao.get(dto.conversationId)
        if (conv == null) {
            conv = ConversationEntity(dto.conversationId, "fairy-a", "新会话", dto.createdAt, 0, 0)
            convDao.upsert(conv)
            onMissingConversation()
        }

        val viewing = isForeground() && activeConversation() == dto.conversationId
        val isAgent = dto.sender != "user"
        val delta = if (realtime && isAgent && !viewing) 1 else 0
        convDao.bump(dto.conversationId, dto.createdAt, delta, dto.seq)

        if (viewing && isAgent) onViewingAgentMessage(dto)
        val next = StreamDraft.clearForMessage(session.value, dto)
        if (next != session.value) session.value = next
        if (realtime && isAgent) onRealtimeAgentMessage(dto)
    }

    private fun MessageDto.toEntity(now: Long): MessageEntity = MessageEntity(
        uid = "s:$id",
        serverId = id,
        seq = seq,
        conversationId = conversationId,
        agentId = agentId,
        sender = sender,
        messageType = messageType,
        content = content,
        metadataJson = metadata?.toString(),
        clientMsgId = clientMsgId,
        createdAt = if (createdAt > 0) createdAt else now,
        readAt = readAt,
        sendStatus = status,
        pending = status != "accepted",
    )
}
