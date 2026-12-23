package com.myclaw.app.data

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** 小说核心数据处理单测：选区锚点定位 + 写作结果状态判定。 */
class NovelCoreTest {

    @Test
    fun `选中句子中间半句也能定位并保存准确起止位置`() {
        val content = "第一章正文：陈默推开门，看见了一道裂缝。\n\n第二段：他愣住了。"
        val a = NovelSelection.locate(content, "看见了一道裂缝", preferredParagraph = 0)
        assertNotNull(a)
        a!!
        assertEquals("看见了一道裂缝", content.substring(a.start, a.end))
        assertEquals(0, a.paragraphIndex)
        assertEquals(content.indexOf("看见了一道裂缝"), a.start)
        assertTrue(a.anchorBefore!!.endsWith("陈默推开门，"))
        assertTrue(a.anchorAfter!!.startsWith("。"))
    }

    @Test
    fun `空行分段不占段落序号`() {
        val content = "第一段\n\n\n\n第二段：关键的一句在这里。\n\n第三段"
        val paras = NovelSelection.splitParagraphs(content)
        assertEquals(3, paras.size)
        assertEquals("第二段：关键的一句在这里。", paras[1].text)
        val a = NovelSelection.locate(content, "关键的一句", preferredParagraph = 1)
        assertNotNull(a)
        assertEquals(1, a!!.paragraphIndex)
        assertEquals("关键的一句", content.substring(a.start, a.end))
    }

    @Test
    fun `重复文本在同一段里无法唯一定位时返回空`() {
        val content = "好好说话。\n她又说好。"
        assertNull(NovelSelection.locate(content, "好", preferredParagraph = 0))
        val ok = NovelSelection.locate(content, "她又说好", preferredParagraph = 1)
        assertNotNull(ok)
        assertEquals(1, ok!!.paragraphIndex)
        assertEquals("她又说好", content.substring(ok.start, ok.end))
    }

    @Test
    fun `重复文本在不同段落可借段落序号确定唯一位置`() {
        val content = "第一段：门开了。\n\n第二段：门开了。"
        val a = NovelSelection.locate(content, "门开了", preferredParagraph = 1)
        assertNotNull(a)
        assertEquals(1, a!!.paragraphIndex)
        assertTrue(a.start > content.indexOf("\n"))
        assertNull(NovelSelection.locate(content, "门开了", preferredParagraph = null))
    }

    @Test
    fun `选区跨段或找不到时拒绝保存`() {
        val content = "第一段内容。\n\n第二段内容。"
        assertNull(NovelSelection.locate(content, "内容。\n\n第二段", preferredParagraph = 0))
        assertNull(NovelSelection.locate(content, "不存在的句子", preferredParagraph = 0))
        assertNull(NovelSelection.locate(content, "  ", preferredParagraph = 0))
    }

    @Test
    fun `已有旧版本时本轮重写失败仍必须显示失败`() {
        val failed = RevisionTaskDto(
            id = "t1", novelId = "n1", chapterId = "c1", mode = "write",
            status = "failed", error = "模拟 AI 故障",
        )
        assertEquals(WriteOutcome.FAILED, NovelWriteStatus.judge(failed))
        val msg = NovelWriteStatus.message(failed, versionCount = 1)
        assertTrue("应显示失败而不是成功：$msg", msg.startsWith("写作失败"))
        assertTrue(msg.contains("模拟 AI 故障"))
    }

    @Test
    fun `写作任务状态判定只看 task 状态`() {
        var task = RevisionTaskDto(id = "t2", novelId = "n1", chapterId = "c1", mode = "write", status = "running")
        assertEquals(WriteOutcome.RUNNING, NovelWriteStatus.judge(task))
        task = task.copy(status = "done")
        assertEquals(WriteOutcome.DONE, NovelWriteStatus.judge(task))
        assertEquals("这一章写好了", NovelWriteStatus.message(task, versionCount = 1))
        val cancelled = task.copy(status = "cancelled", error = "已取消")
        assertEquals(WriteOutcome.FAILED, NovelWriteStatus.judge(cancelled))
        assertTrue(NovelWriteStatus.message(cancelled, versionCount = 3).startsWith("写作失败"))
    }

    @Test
    fun `连贯性任务按状态判断进行中并区分修订类型`() {
        val queued = ConsistencyJobDto(id = "j1", kind = "check", status = "queued", progress = 0)
        val running = queued.copy(status = "running", stage = "AI 审查设定与大纲（第一段）", progress = 42)
        val done = queued.copy(status = "done", progress = 100)
        val failed = queued.copy(status = "failed", error = "超时")
        assertTrue(queued.isActive)
        assertTrue(running.isActive)
        assertTrue(!done.isActive)
        assertTrue(!failed.isActive)
        assertEquals("fix", done.copy(kind = "fix").kind)
    }

    @Test
    fun `检查项默认待处理，忽略与已处理可区分`() {
        val open = ConsistencyItemDto(level = "error", description = "矛盾")
        assertEquals("open", open.status ?: "open")
        val ignored = open.copy(status = "ignored")
        val resolved = open.copy(status = "resolved", newVersionId = "v2")
        assertEquals("ignored", ignored.status)
        assertEquals("v2", resolved.newVersionId)
        assertNull(resolved.lastError)
        assertEquals(1, listOf(open, ignored, resolved).count { (it.status ?: "open") == "open" })
    }
}
