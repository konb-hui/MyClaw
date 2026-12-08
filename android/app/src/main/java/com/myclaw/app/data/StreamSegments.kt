package com.myclaw.app.data

/**
 * 流式回复分段，和后端 backend/segments.mjs 保持同一套规则。
 *
 * 从 ChatScreen 抽出来，便于和 Node 侧共用 docs/fixtures/segment-cases.json 做一致性测试。
 * 规则：空行跳过，每行一条；围栏代码块/表格/引用/缩进块整块保留；超长行硬切；最多 40 段。
 */
object StreamSegments {

    const val MAX_SEGMENTS = 40
    const val MAX_SEGMENT_CHARS = 8000

    private val FENCE_RE = Regex("^(?:`{3,}|~{3,})")
    private val INDENT_RE = Regex("^(?: {4}|\\t)")

    fun split(raw: String, max: Int = MAX_SEGMENTS): List<String> {
        val text = raw.replace("\r\n", "\n").replace('\r', '\n')
        if (text.isBlank()) return emptyList()
        val lines = text.split('\n')
        val out = ArrayList<String>()
        var i = 0
        while (i < lines.size) {
            val line = lines[i]
            val t = line.trim()
            if (t.isEmpty()) { i++; continue }

            if (FENCE_RE.containsMatchIn(t)) {
                val marker = FENCE_RE.find(t)!!.value
                val ch = marker[0]
                val len = marker.length
                val block = ArrayList<String>()
                block.add(line)
                i++
                while (i < lines.size) {
                    val cur = lines[i]
                    block.add(cur)
                    i++
                    if (isClosingFence(cur, ch, len)) break
                }
                out.add(block.joinToString("\n").trimEnd('\n'))
                continue
            }

            if (t.startsWith("|")) {
                val block = ArrayList<String>()
                block.add(line)
                i++
                while (i < lines.size && lines[i].trim().startsWith("|")) { block.add(lines[i]); i++ }
                out.add(block.joinToString("\n").trimEnd('\n'))
                continue
            }

            if (t.startsWith(">")) {
                val block = ArrayList<String>()
                block.add(line)
                i++
                while (i < lines.size && lines[i].trim().startsWith(">")) { block.add(lines[i]); i++ }
                out.add(block.joinToString("\n").trimEnd('\n'))
                continue
            }

            if (INDENT_RE.containsMatchIn(line) &&
                ((i == 0 || lines[i - 1].trim().isEmpty()) || indentRunLength(lines, i) >= 2)
            ) {
                val block = ArrayList<String>()
                block.add(line)
                i++
                while (i < lines.size) {
                    if (INDENT_RE.containsMatchIn(lines[i])) { block.add(lines[i]); i++; continue }
                    if (lines[i].trim().isEmpty()) {
                        var j = i
                        while (j < lines.size && lines[j].trim().isEmpty()) j++
                        if (j < lines.size && INDENT_RE.containsMatchIn(lines[j])) {
                            for (k in i until j) block.add(lines[k])
                            i = j
                            continue
                        }
                    }
                    break
                }
                out.add(block.joinToString("\n").trimEnd('\n'))
                continue
            }

            if (t.length > MAX_SEGMENT_CHARS) {
                var p = 0
                while (p < t.length) {
                    out.add(t.substring(p, minOf(p + MAX_SEGMENT_CHARS, t.length)))
                    p += MAX_SEGMENT_CHARS
                }
            } else {
                out.add(t)
            }
            i++
        }
        if (out.size <= max) return out
        return out.take(max - 1) + out.drop(max - 1).joinToString("\n")
    }

    private fun indentRunLength(lines: List<String>, start: Int): Int {
        var n = 0
        var i = start
        while (i < lines.size && INDENT_RE.containsMatchIn(lines[i])) { n++; i++ }
        return n
    }

    private fun isClosingFence(line: String, ch: Char, len: Int): Boolean {
        val t = line.trim()
        if (t.length < len || t.isEmpty() || t[0] != ch) return false
        return t.all { it == ch }
    }
}
