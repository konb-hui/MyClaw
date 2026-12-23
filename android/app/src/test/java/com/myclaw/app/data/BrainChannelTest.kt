package com.myclaw.app.data

import kotlinx.serialization.json.Json
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/** 大脑双通道：解析后端返回的对话/小说通道字段。 */
class BrainChannelTest {

    private val json = Json { ignoreUnknownKeys = true }

    @Test
    fun `解析对话 CLI 加小说独立 API 的状态`() {
        val raw = """
            {
              "active": {"type":"cli","cli_id":"runtime","model":"deepseek"},
              "runtime": {"cli_id":"runtime","cli_name":"CodeBuddy","model":"deepseek"},
              "clis": [], "providers": [{"id":"p1","name":"某API","has_key":true,"model":"m1"}],
              "apply": {"needs_restart":false,"pending":false,"hint":"ok","can_apply":true},
              "novel_active": {"type":"api","provider_id":"p1","api_model":"m2"},
              "novel_runtime": {"kind":"api","provider_id":"p1","provider_name":"某API","model":"m2","error":null}
            }
        """.trimIndent()
        val st = json.decodeFromString<BrainState>(raw)
        assertEquals("cli", st.active.type)
        assertEquals("api", st.novelActive.type)
        assertEquals("p1", st.novelActive.providerId)
        assertEquals("m2", st.novelActive.apiModel)
        assertEquals("api", st.novelRuntime.kind)
        assertEquals("某API", st.novelRuntime.providerName)
        assertEquals("m2", st.novelRuntime.model)
        assertNull(st.novelRuntime.error)
    }

    @Test
    fun `老后端不返回小说字段时默认跟随对话且无错误`() {
        val raw = """{"active":{"type":"cli"},"runtime":{"model":"x"},"apply":{"hint":"ok"}}"""
        val st = json.decodeFromString<BrainState>(raw)
        assertEquals("inherit", st.novelActive.type)
        assertEquals("", st.novelRuntime.kind)
        assertNull(st.novelRuntime.error)
    }

    @Test
    fun `小说通道缺 Key 时能解析出错误提示`() {
        val raw = """
            {
              "active": {"type":"cli"},
              "novel_active": {"type":"api","provider_id":"p1","api_model":"m1"},
              "novel_runtime": {"kind":"error","provider_id":"p1","model":"m1","error":"小说通道的 API 还没有填 Key"}
            }
        """.trimIndent()
        val st = json.decodeFromString<BrainState>(raw)
        assertEquals("error", st.novelRuntime.kind)
        assertEquals("小说通道的 API 还没有填 Key", st.novelRuntime.error)
    }
}
