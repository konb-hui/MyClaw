package com.myclaw.app.data

import kotlinx.serialization.json.Json
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** 常识与逻辑七维审查：后端报告 DTO 解析与作者确认闸的客户端判定。 */
class CommonsenseReviewTest {
    private val json = Json { ignoreUnknownKeys = true }

    @Test
    fun `七维覆盖状态与问题字段完整解析`() {
        val raw = """
        {"id":"r1","novel_id":"n1","chapter_id":"c1","scope":"commonsense","created_at":1,
         "items":[{"level":"high_risk","category":"常识·物件","dimension":"物件","location":"第1章开头",
           "quote":"他把手机揣进口袋","description":"手机已摔碎","impact":"物件矛盾",
           "suggestion":"补备用机","severity":"high_risk","status":"open"}],
         "summary":{"counts":{"high_risk":1},"mode":"commonsense-review","complete":false,
           "needs_manual":["空间"],
           "dimension_status":[
             {"dimension":"物件","status":"issues","note":"手机矛盾","item_count":1},
             {"dimension":"空间","status":"unknown","note":"需人工检查","item_count":0},
             {"dimension":"时间","status":"clear","note":"","item_count":0}]}}
        """.trimIndent()
        val r = json.decodeFromString<ConsistencyReportDto>(raw)
        assertEquals("commonsense", r.scope)
        assertEquals(false, r.summary.complete)
        assertEquals(listOf("空间"), r.summary.needsManual)
        assertEquals(3, r.summary.dimensionStatus.size)
        assertEquals("unknown", r.summary.dimensionStatus[1].status)
        val item = r.items.single()
        assertEquals("物件", item.dimension)
        assertEquals("他把手机揣进口袋", item.quote)
        assertEquals("物件矛盾", item.impact)
        assertEquals("high_risk", item.severity)
    }

    @Test
    fun `只有已确认条目可进入修订`() {
        fun item(status: String) = ConsistencyItemDto(description = "x", status = status)
        val items = listOf(item("open"), item("confirmed"), item("ignored"), item("confirmed"))
        val confirmed = items.mapIndexedNotNull { i, it -> if (it.status == "confirmed") i else null }
        assertEquals(listOf(1, 3), confirmed)
        assertFalse(confirmed.contains(0))
        assertTrue(items.none { it.status == "confirmed" && it.description.isBlank() })
    }
}
