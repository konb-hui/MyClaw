package com.myclaw.app.data

/**
 * 选区锚点：目标版本正文中的准确起止位置、原文片段与前后文锚点。
 * 纯 Kotlin 实现，和 backend/novel.mjs 的 splitParagraphs / locate 保持同一套口径：
 * 段落按非空行切分（空行不占段落序号），选区片段不要求等于整段。
 */
data class SelectionAnchor(
    val start: Int,
    val end: Int,
    val paragraphIndex: Int,
    val quote: String,
    val anchorBefore: String?,
    val anchorAfter: String?,
)

object NovelSelection {
    data class Paragraph(val index: Int, val start: Int, val end: Int, val text: String)

    private const val ANCHOR_LEN = 24

    fun splitParagraphs(content: String): List<Paragraph> {
        val out = ArrayList<Paragraph>()
        var i = 0
        val n = content.length
        while (i < n) {
            var j = i
            while (j < n && content[j] != '\n') j++
            val raw = content.substring(i, j)
            val trimmed = raw.trim()
            if (trimmed.isNotEmpty()) {
                val lead = raw.indexOf(trimmed)
                val start = i + lead
                out.add(Paragraph(out.size, start, start + trimmed.length, trimmed))
            }
            i = j + 1
        }
        return out
    }

    /** 找出 quote 在正文中的全部出现位置（允许重叠，重复文本都会被数出来）。 */
    fun findAllOccurrences(content: String, quote: String): List<IntRange> {
        if (quote.isEmpty()) return emptyList()
        val out = ArrayList<IntRange>()
        var i = 0
        while (i <= content.length - quote.length) {
            val idx = content.indexOf(quote, i)
            if (idx < 0) break
            out.add(idx until (idx + quote.length))
            i = idx + 1
        }
        return out
    }

    /**
     * 定位用户选中的原文片段（可以是半句话）。
     * - 先按 [preferredParagraph] 限定到长按的那一段（空行不计段）；
     * - 在段内找不到、或同一段里出现多次无法唯一确定时返回 null，界面应拒绝保存，
     *   不能退回到「选中文字必须等于整段」。
     */
    fun locate(content: String, quoteRaw: String, preferredParagraph: Int? = null): SelectionAnchor? {
        val quote = quoteRaw.trim()
        if (quote.isEmpty()) return null
        val paras = splitParagraphs(content)
        var cands = findAllOccurrences(content, quote)
        if (cands.isEmpty()) return null
        if (preferredParagraph != null) {
            val para = paras.getOrNull(preferredParagraph) ?: return null
            cands = cands.filter { it.first >= para.start && it.last < para.end }
            if (cands.isEmpty()) return null
        }
        if (cands.size != 1) return null
        val r = cands[0]
        val start = r.first
        val end = r.last + 1
        val pIdx = paras.indexOfFirst { start >= it.start && start < it.end }
        val before = if (start > 0) content.substring(maxOf(0, start - ANCHOR_LEN), start) else null
        val after = if (end < content.length) content.substring(end, minOf(content.length, end + ANCHOR_LEN)) else null
        return SelectionAnchor(start, end, pIdx, quote, before, after)
    }
}
