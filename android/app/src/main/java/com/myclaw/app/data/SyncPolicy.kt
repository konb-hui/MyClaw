package com.myclaw.app.data

/**
 * 同步游标的纯策略（0.1.16）。
 *
 * - lastSyncedSeq：从 seq=0 开始、连续分页确认完成的最后一条服务端序号。
 * - localMaxSeq：本地 Room 里当前最大的 seq，只用于展示/去重，**绝不能**拿来推进游标。
 *
 * 0.1.15 之前冷启动会先预加载每个会话最近 120 条，随后把 localMaxSeq 当成游标，
 * 导致更早的历史被永久跳过。这里把判断抽出来，便于 JVM 单测锁住这个约束。
 */
object SyncPolicy {
    /** 1 = 修掉「预加载尾巴被当成游标」的版本。 */
    const val CURRENT = 1

    fun needsHistoryReset(storedVersion: Int): Boolean = storedVersion < CURRENT

    fun cursorForSync(lastSyncedSeq: Long, localMaxSeq: Long): Long {
        @Suppress("UNUSED_VARIABLE")
        val intentionallyUnused = localMaxSeq
        return lastSyncedSeq.coerceAtLeast(0L)
    }

    /** 一页成功落库后，游标才能推进到该页最后一条 seq；空页或回退不推进。 */
    fun advanceCursor(current: Long, pageLastSeq: Long?): Long =
        if (pageLastSeq != null && pageLastSeq > current) pageLastSeq else current
}
