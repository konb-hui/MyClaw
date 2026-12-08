package com.myclaw.app.data

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

/**
 * 与 Node 端共用 docs/fixtures/segment-cases.json：
 * 同一份输入必须得到同样的分段结果，避免流式阶段和定稿阶段显示两套切法。
 */
class SegmentCasesTest {

    @Test
    fun `前后端分段样例结果一致`() {
        val file = listOf(
            File("../../docs/fixtures/segment-cases.json"),
            File("../docs/fixtures/segment-cases.json"),
            File("docs/fixtures/segment-cases.json"),
        ).firstOrNull { it.exists() }
        assertTrue("找不到 segment-cases.json（当前目录 ${File(".").absolutePath}）", file != null)

        val cases = Json.parseToJsonElement(file!!.readText()).jsonObject["cases"]!!.jsonArray
        assertTrue("样例不能为空", cases.isNotEmpty())
        for (element in cases) {
            val c = element.jsonObject
            val name = c["name"]?.jsonPrimitive?.contentOrNull ?: "(未命名)"
            val input = c["input"]!!.jsonPrimitive.content
            val expected = c["expected"]!!.jsonArray.map { it.jsonPrimitive.content }
            assertEquals(name, expected, StreamSegments.split(input))
        }
    }
}
