package com.myclaw.app.data

import com.myclaw.app.data.db.ConversationDao
import com.myclaw.app.data.db.ConversationEntity
import com.myclaw.app.data.db.MessageDao
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock

/** 同步流程只依赖这几个远端能力，测试时可换成可控 Fake。 */
interface SyncRemote {
    suspend fun conversations(): ConversationListResponse
    suspend fun sync(afterSeq: Long, limit: Int = 200): MessagesPage

    /** 按会话取「真正最新的 N 条」，不再用 lastSeq-120 的全局 seq 窗口估算。 */
    suspend fun latestMessages(conversationId: String, limit: Int): MessagesPage
}

/** 同步游标存储：生产是 DataStore，测试可换成内存实现并模拟写入失败。 */
interface SyncCursorStore {
    suspend fun settings(): AppSettings
    suspend fun setLastSyncedSeq(seq: Long)
    suspend fun resetSyncCursorForBackfill()
}

/**
 * 同步策略（0.1.21 从 ChatRepository 抽出，行为不变）：
 * - 增量游标只认「从 0 开始连续分页确认完成」的值，本地 MAX(seq) 不代表游标；
 * - 冷启动先拉每个会话最新的尾巴让界面立刻有内容，再从 0 补齐历史；
 * - 整页写库成功后才推进游标，失败时下次重拉同一段。
 */
class SyncEngine(
    private val remote: SyncRemote,
    private val cursor: SyncCursorStore,
    private val msgDao: MessageDao,
    private val convDao: ConversationDao,
    private val applyPage: suspend (List<MessageDto>) -> Unit,
    private val onCatchUp: suspend (List<MessageDto>, Long) -> Unit = { _, _ -> },
    private val onLatestSeq: (Long) -> Unit = {},
    private val mutex: Mutex = Mutex(),
) {

    companion object {
        const val TAIL_LIMIT = 120
    }

    suspend fun syncAll() {
        val page = remote.conversations()
        convDao.upsertAll(page.conversations.map { it.toEntity() })
        // 冷启动/清库后：先把每个会话的尾巴拉下来，界面立刻能看到最新几条，
        // 再从 0 全量补齐历史（批量去重，不会重复）。
        val coldStart = cursor.settings().lastSyncedSeq <= 0 && (msgDao.maxSeq() ?: 0L) == 0L
        if (coldStart) {
            page.conversations.forEach { conv ->
                if (conv.lastSeq > 0) {
                    // 单个会话失败不能拖垮整轮同步；但协程取消必须继续向上传播，
                    // 否则用户取消刷新后还会继续处理后面的会话。
                    try {
                        applyPage(remote.latestMessages(conv.id, TAIL_LIMIT).messages)
                    } catch (e: CancellationException) {
                        throw e
                    } catch (_: Exception) {
                        // 网络/落库失败：保留现状，等下一次同步重试
                    }
                }
            }
        }
        syncDeltaLocked()
        onLatestSeq(page.latestSeq)
    }

    /**
     * 手动刷新专用：只拉每个会话真正最新的 N 条，不推进全量同步游标。
     * 历史补齐留给冷启动/升级后的 syncAll()，避免点一次刷新等半天。
     */
    suspend fun syncLatest() {
        val page = remote.conversations()
        convDao.upsertAll(page.conversations.map { it.toEntity() })
        page.conversations.forEach { conv ->
            if (conv.lastSeq > 0) {
                // 同上：普通异常按既有策略吞掉，CancellationException 必须重新抛出。
                try {
                    applyPage(remote.latestMessages(conv.id, TAIL_LIMIT).messages)
                } catch (e: CancellationException) {
                    throw e
                } catch (_: Exception) {
                    // 单个会话失败：继续处理下一个
                }
            }
        }
        onLatestSeq(page.latestSeq)
    }

    suspend fun syncDelta() {
        mutex.withLock { syncDeltaLockedInner() }
    }

    private suspend fun syncDeltaLocked() {
        mutex.withLock { syncDeltaLockedInner() }
    }

    private suspend fun syncDeltaLockedInner() {
        ensureSyncPolicy()
        // 游标单独存 DataStore，且只认「从 0 开始连续分页确认完成」的值。
        var after = SyncPolicy.cursorForSync(
            lastSyncedSeq = cursor.settings().lastSyncedSeq,
            localMaxSeq = msgDao.maxSeq() ?: 0L,
        )
        var guard = 0
        while (guard++ < 2000) {
            val p = remote.sync(after)
            if (p.messages.isNotEmpty()) {
                // 整页批量写库（单事务）；写库抛错时游标不前进，下次会重拉这一段。
                applyPage(p.messages)
                // 进程被冻结/杀掉期间收不到 WS 帧，这里按游标补一次提醒
                onCatchUp(p.messages, after)
                val last = SyncPolicy.advanceCursor(after, p.messages.last().seq)
                if (last != after) {
                    cursor.setLastSyncedSeq(last)
                    after = last
                }
            }
            if (!p.hasMore) break
            // 服务端说还有却给了空页：防御性退出，避免原地打转。
            if (p.messages.isEmpty()) break
        }
        onLatestSeq(after)
    }

    /**
     * 0.1.15 及以前把「预加载后的本地最大 seq」当成同步游标，历史缺口无法自愈。
     * 0.1.16 首次运行做一次从 0 开始的全量补扫；消息按 serverId 去重，重复拉取不会重复插入。
     */
    private suspend fun ensureSyncPolicy() {
        val s = cursor.settings()
        if (SyncPolicy.needsHistoryReset(s.syncPolicyVersion)) {
            cursor.resetSyncCursorForBackfill()
        }
    }

    private fun ConversationDto.toEntity() = ConversationEntity(
        id = id,
        agentId = agentId,
        title = title,
        updatedAt = if (updatedAt > 0) updatedAt else createdAt,
        unread = unread,
        lastSeq = lastSeq,
    )
}
