package com.myclaw.app.data

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * 0.1.16 回归：冷启动预加载最近消息后，不能把 localMaxSeq 当成 lastSyncedSeq。
 * 这两个值一旦混用，早期历史会被永久跳过。
 */
class SyncPolicyTest {

    @Test
    fun `冷启动预加载后本地最大序号不能当同步游标`() {
        // 服务端已有 500 条，预加载最近 120 条后本地 maxSeq=500，但连续游标仍是 0。
        assertEquals(0L, SyncPolicy.cursorForSync(lastSyncedSeq = 0L, localMaxSeq = 500L))
    }

    @Test
    fun `已有部分本地消息时仍然只认连续同步游标`() {
        assertEquals(200L, SyncPolicy.cursorForSync(lastSyncedSeq = 200L, localMaxSeq = 500L))
        assertEquals(0L, SyncPolicy.cursorForSync(lastSyncedSeq = -1L, localMaxSeq = 500L))
    }

    @Test
    fun `旧版本客户端需要一次性从零补齐历史`() {
        assertTrue(SyncPolicy.needsHistoryReset(storedVersion = 0))
        assertFalse(SyncPolicy.needsHistoryReset(storedVersion = SyncPolicy.CURRENT))
        assertFalse(SyncPolicy.needsHistoryReset(storedVersion = SyncPolicy.CURRENT + 1))
    }

    @Test
    fun `游标只推进到服务端确认的页尾`() {
        assertEquals(205L, SyncPolicy.advanceCursor(current = 200L, pageLastSeq = 205L))
        assertEquals(200L, SyncPolicy.advanceCursor(current = 200L, pageLastSeq = null))
        assertEquals(200L, SyncPolicy.advanceCursor(current = 200L, pageLastSeq = 199L))
    }

    @Test
    fun `中途失败时保留上一页游标`() {
        // 第 1 页成功（尾 seq=200），第 2 页抛错：游标应停在 200，重试从 200 继续。
        var cursor = 0L
        cursor = SyncPolicy.advanceCursor(cursor, 200L)
        assertEquals(200L, cursor)
        // 重试成功后继续推进，不跳页。
        cursor = SyncPolicy.advanceCursor(cursor, 400L)
        assertEquals(400L, cursor)
    }
}
