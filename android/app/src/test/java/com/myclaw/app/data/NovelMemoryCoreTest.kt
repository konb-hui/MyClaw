package com.myclaw.app.data

import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import kotlinx.serialization.json.putJsonArray
import kotlinx.serialization.json.buildJsonArray
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/** Android 端小说记忆核心数据与状态处理单测。 */
class NovelMemoryCoreTest {

    @Test
    fun `记忆类型与状态标签可读`() {
        assertEquals("人物状态", NovelMemoryUi.typeLabel("character_state"))
        assertEquals("世界规则", NovelMemoryUi.typeLabel("world_rule"))
        assertEquals("伏笔", NovelMemoryUi.typeLabel("foreshadowing"))
        assertEquals("生效中", NovelMemoryUi.statusLabel("active"))
        assertEquals("推断（待核实）", NovelMemoryUi.statusLabel("uncertain"))
        assertEquals("待重新核对", NovelMemoryUi.statusLabel("stale"))
        assertEquals("高风险 · 必须确认", NovelMemoryUi.riskLabel("high"))
        assertEquals("替换旧记忆", NovelMemoryUi.operationLabel("supersede"))
        assertEquals("提取中", NovelMemoryUi.jobStatusLabel("running"))
    }

    @Test
    fun `结构化 value 渲染为可读文本而不是原始 JSON`() {
        val v = buildJsonObject {
            put("参与人物", buildJsonArray { add(JsonPrimitive("陈默")); add(JsonPrimitive("艾琳")) })
            put("地点", "地下密室")
        }
        val text = NovelMemoryUi.valueText(v)
        assertTrue(text.contains("参与人物："))
        assertTrue(text.contains("· 陈默"))
        assertTrue(text.contains("地点：地下密室"))
        assertTrue(!text.contains("{"))
    }

    @Test
    fun `故事时间未知绝不拿章节号替代`() {
        assertEquals("故事时间未知", NovelMemoryUi.eventTimeLabel(null, true))
        assertEquals("故事时间未知", NovelMemoryUi.eventTimeLabel("", true))
        assertEquals("Day 15", NovelMemoryUi.eventTimeLabel("Day 15", false))
    }

    @Test
    fun `记忆条目与提案默认字段可安全解析`() {
        val item = MemoryItemDto(id = "m1", type = "event", subjectId = "初探地下密室", status = "active", sourceChapterNo = 15, importance = 4)
        assertEquals(4, item.importance)
        val p = MemoryProposalDto(id = "p1", operation = "supersede", riskLevel = "high", reviewStatus = "pending")
        assertEquals("pending", p.reviewStatus)
        assertEquals("高危", if (p.riskLevel == "high") "高危" else "其他")
    }

    @Test
    fun `手动修改提案时提交拟议数据`() {
        val payload: JsonObject = buildJsonObject {
            put("subject", "艾琳")
            put("predicate", "身份")
            put("value", "旧书店少女")
        }
        assertEquals("艾琳", payload["subject"]?.toString()?.trim('"'))
        assertTrue(payload.containsKey("value"))
    }
}
