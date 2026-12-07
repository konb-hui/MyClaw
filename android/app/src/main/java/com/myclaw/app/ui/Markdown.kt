package com.myclaw.app.ui

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.ClickableText
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.ContentCopy
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.delay

sealed interface MdBlock {
    data class Para(val text: String) : MdBlock
    data class Header(val level: Int, val text: String) : MdBlock
    data class Bullet(val text: String, val level: Int = 0) : MdBlock
    data class Numbered(val num: Int, val text: String, val level: Int = 0) : MdBlock
    data class Code(val lang: String, val code: String) : MdBlock
    data class Quote(val text: String) : MdBlock
    data class Table(val headers: List<String>, val rows: List<List<String>>) : MdBlock
    object Divider : MdBlock
}

private val TABLE_SEPARATOR =
    Regex("^\\s*\\|?\\s*:?-{3,}:?\\s*(\\|\\s*:?-{3,}:?\\s*)+\\|?\\s*$")

private fun splitTableRow(line: String): List<String> =
    line.trim().removePrefix("|").removeSuffix("|").split("|").map { it.trim() }

fun parseMarkdown(src: String): List<MdBlock> {
    val lines = src.replace("\r\n", "\n").split("\n")
    val blocks = mutableListOf<MdBlock>()
    val para = StringBuilder()

    fun flush() {
        if (para.isNotBlank()) {
            blocks += MdBlock.Para(para.toString().trim())
            para.clear()
        }
    }

    var i = 0
    while (i < lines.size) {
        val raw = lines[i]
        val trimmed = raw.trimEnd()

        // ``` / ~~~ 围栏代码块
        val fence = when {
            trimmed.trimStart().startsWith("```") -> "```"
            trimmed.trimStart().startsWith("~~~") -> "~~~"
            else -> null
        }
        if (fence != null) {
            flush()
            val lang = trimmed.trimStart().removePrefix(fence).trim()
            val code = StringBuilder()
            i++
            while (i < lines.size && !lines[i].trimStart().startsWith(fence)) {
                code.append(lines[i]).append('\n')
                i++
            }
            blocks += MdBlock.Code(lang, code.toString().trimEnd('\n'))
            i++
            continue
        }

        if (trimmed.isBlank()) {
            flush()
            i++
            continue
        }

        // 表格：当前行含 |，下一行是 |---| 分隔行
        if (trimmed.contains("|") && i + 1 < lines.size && TABLE_SEPARATOR.matches(lines[i + 1].trim())) {
            flush()
            val headers = splitTableRow(trimmed)
            val rows = mutableListOf<List<String>>()
            i += 2
            while (i < lines.size) {
                val row = lines[i].trim()
                if (row.isBlank() || !row.contains("|")) break
                val cells = splitTableRow(row)
                rows += List(headers.size) { idx -> cells.getOrElse(idx) { "" } }
                i++
            }
            blocks += MdBlock.Table(headers, rows)
            continue
        }

        // 分隔线
        if (trimmed.matches(Regex("^(-{3,}|\\*{3,}|_{3,})$"))) {
            flush()
            blocks += MdBlock.Divider
            i++
            continue
        }

        val h = Regex("^(#{1,6})\\s+(.*?)\\s*#*\\s*$").find(trimmed)
        if (h != null) {
            flush()
            blocks += MdBlock.Header(h.groupValues[1].length, h.groupValues[2])
            i++
            continue
        }

        // 无序列表，保留缩进层级
        val bullet = Regex("^(\\s*)[-*•]\\s+(.*)$").find(raw)
        if (bullet != null) {
            flush()
            val level = (bullet.groupValues[1].replace("\t", "  ").length / 2).coerceIn(0, 3)
            var text = bullet.groupValues[2]
            val checkbox = Regex("^\\[([ xX])\\]\\s*").find(text)
            if (checkbox != null) {
                val done = checkbox.groupValues[1].equals("x", true)
                text = (if (done) "☑ " else "☐ ") + text.substring(checkbox.range.last + 1)
            }
            blocks += MdBlock.Bullet(text, level)
            i++
            continue
        }

        // 有序列表，保留缩进层级
        val num = Regex("^(\\s*)(\\d+)[.)]\\s+(.*)$").find(raw)
        if (num != null) {
            flush()
            val level = (num.groupValues[1].replace("\t", "  ").length / 2).coerceIn(0, 3)
            blocks += MdBlock.Numbered(num.groupValues[2].toIntOrNull() ?: 1, num.groupValues[3], level)
            i++
            continue
        }

        // 多行引用合并成一个块
        if (trimmed.trimStart().startsWith(">")) {
            flush()
            val quote = StringBuilder()
            while (i < lines.size && lines[i].trimStart().startsWith(">")) {
                val line = lines[i].trimStart().removePrefix(">").removePrefix(" ").trimEnd()
                if (quote.isNotEmpty()) quote.append('\n')
                quote.append(line)
                i++
            }
            blocks += MdBlock.Quote(quote.toString().trim())
            continue
        }

        para.append(trimmed).append('\n')
        i++
    }
    flush()
    return blocks
}

private fun inlineAnnotated(text: String, codeBg: Color, linkColor: Color): AnnotatedString =
    buildAnnotatedString {
        var i = 0
        val buf = StringBuilder()

        fun flushBuf() {
            if (buf.isNotEmpty()) {
                append(buf.toString())
                buf.clear()
            }
        }

        while (i < text.length) {
            when {
                text.startsWith("~~", i) -> {
                    val end = text.indexOf("~~", i + 2)
                    if (end > i + 2) {
                        flushBuf()
                        pushStyle(SpanStyle(textDecoration = TextDecoration.LineThrough))
                        append(text.substring(i + 2, end))
                        pop()
                        i = end + 2
                    } else {
                        buf.append("~~")
                        i += 2
                    }
                }
                text.startsWith("**", i) || text.startsWith("__", i) -> {
                    val marker = text.substring(i, i + 2)
                    val end = text.indexOf(marker, i + 2)
                    if (end > i + 2) {
                        flushBuf()
                        pushStyle(SpanStyle(fontWeight = FontWeight.Bold))
                        append(text.substring(i + 2, end))
                        pop()
                        i = end + 2
                    } else {
                        buf.append(marker)
                        i += 2
                    }
                }
                text[i] == '`' -> {
                    val end = text.indexOf('`', i + 1)
                    if (end > i + 1) {
                        flushBuf()
                        pushStyle(
                            SpanStyle(
                                fontFamily = FontFamily.Monospace,
                                background = codeBg,
                                fontSize = 14.sp,
                            )
                        )
                        append(text.substring(i + 1, end))
                        pop()
                        i = end + 1
                    } else {
                        buf.append('`')
                        i++
                    }
                }
                text[i] == '[' -> {
                    val close = text.indexOf(']', i + 1)
                    if (close > i + 1 && close + 1 < text.length && text[close + 1] == '(') {
                        val end = text.indexOf(')', close + 2)
                        if (end > close + 2) {
                            flushBuf()
                            val label = text.substring(i + 1, close)
                            val url = text.substring(close + 2, end).trim()
                            pushStringAnnotation("URL", url)
                            pushStyle(
                                SpanStyle(
                                    color = linkColor,
                                    textDecoration = TextDecoration.Underline,
                                )
                            )
                            append(label)
                            pop()
                            pop()
                            i = end + 1
                            continue
                        }
                    }
                    buf.append('[')
                    i++
                }
                (text[i] == '*' && !text.startsWith("**", i)) ||
                    (text[i] == '_' && !text.startsWith("__", i)) -> {
                    val marker = text[i]
                    val end = text.indexOf(marker, i + 1)
                    if (end > i + 1) {
                        flushBuf()
                        pushStyle(SpanStyle(fontStyle = FontStyle.Italic))
                        append(text.substring(i + 1, end))
                        pop()
                        i = end + 1
                    } else {
                        buf.append(marker)
                        i++
                    }
                }
                else -> {
                    buf.append(text[i])
                    i++
                }
            }
        }
        flushBuf()
    }

@Composable
private fun InlineMarkdown(
    text: AnnotatedString,
    style: TextStyle,
    color: Color,
    modifier: Modifier = Modifier,
) {
    val uriHandler = LocalUriHandler.current
    ClickableText(
        text = text,
        style = style.copy(color = color),
        modifier = modifier,
        onClick = { offset ->
            text.getStringAnnotations("URL", offset, offset)
                .firstOrNull()
                ?.let { runCatching { uriHandler.openUri(it.item) } }
        },
    )
}

@Composable
fun MarkdownText(
    text: String,
    modifier: Modifier = Modifier,
    color: Color = MaterialTheme.colorScheme.onSurface,
    style: TextStyle = MaterialTheme.typography.bodyLarge,
) {
    val blocks = remember(text) { parseMarkdown(text) }
    val codeBg = MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.85f)
    val linkColor = MaterialTheme.colorScheme.primary

    Column(modifier = modifier, verticalArrangement = Arrangement.spacedBy(6.dp)) {
        blocks.forEach { b ->
            when (b) {
                is MdBlock.Para -> InlineMarkdown(
                    text = inlineAnnotated(b.text, codeBg, linkColor),
                    style = style,
                    color = color,
                )
                is MdBlock.Header -> InlineMarkdown(
                    text = inlineAnnotated(b.text, codeBg, linkColor),
                    style = when (b.level) {
                        1 -> MaterialTheme.typography.titleLarge
                        2 -> MaterialTheme.typography.titleMedium
                        else -> MaterialTheme.typography.titleSmall
                    },
                    color = color,
                )
                is MdBlock.Bullet -> Row(
                    modifier = Modifier.padding(start = (b.level * 14).dp),
                    verticalAlignment = Alignment.Top,
                ) {
                    Text("•", color = color.copy(alpha = 0.7f), style = style)
                    Spacer(Modifier.width(6.dp))
                    InlineMarkdown(
                        text = inlineAnnotated(b.text, codeBg, linkColor),
                        style = style,
                        color = color,
                        modifier = Modifier.weight(1f),
                    )
                }
                is MdBlock.Numbered -> Row(
                    modifier = Modifier.padding(start = (b.level * 14).dp),
                    verticalAlignment = Alignment.Top,
                ) {
                    Text("${b.num}.", color = color.copy(alpha = 0.7f), style = style)
                    Spacer(Modifier.width(6.dp))
                    InlineMarkdown(
                        text = inlineAnnotated(b.text, codeBg, linkColor),
                        style = style,
                        color = color,
                        modifier = Modifier.weight(1f),
                    )
                }
                is MdBlock.Quote -> Surface(
                    color = MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.5f),
                    shape = RoundedCornerShape(8.dp),
                ) {
                    InlineMarkdown(
                        text = inlineAnnotated(b.text, codeBg, linkColor),
                        style = style.copy(fontStyle = FontStyle.Italic),
                        color = color.copy(alpha = 0.85f),
                        modifier = Modifier.padding(horizontal = 10.dp, vertical = 6.dp),
                    )
                }
                is MdBlock.Code -> CodeBlock(b.lang, b.code)
                is MdBlock.Table -> MarkdownTable(b)
                MdBlock.Divider -> HorizontalDivider(
                    modifier = Modifier.padding(vertical = 2.dp),
                    color = MaterialTheme.colorScheme.outlineVariant,
                )
            }
        }
    }
}

@Composable
private fun MarkdownTable(table: MdBlock.Table) {
    Surface(
        color = MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.35f),
        shape = RoundedCornerShape(8.dp),
        border = BorderStroke(0.5.dp, MaterialTheme.colorScheme.outlineVariant),
    ) {
        Row(Modifier.horizontalScroll(rememberScrollState())) {
            Column {
                Row(Modifier.background(MaterialTheme.colorScheme.surfaceVariant)) {
                    table.headers.forEach { header ->
                        Text(
                            header,
                            modifier = Modifier.width(120.dp).padding(8.dp),
                            style = MaterialTheme.typography.labelLarge.copy(fontWeight = FontWeight.SemiBold),
                        )
                    }
                }
                HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)
                table.rows.forEach { row ->
                    Row {
                        row.forEach { cell ->
                            Text(
                                cell,
                                modifier = Modifier.width(120.dp).padding(8.dp),
                                style = MaterialTheme.typography.bodySmall,
                            )
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun CodeBlock(lang: String, code: String) {
    val clipboard = LocalClipboardManager.current
    var copied by remember { mutableStateOf(false) }

    Surface(
        color = MaterialTheme.colorScheme.surfaceVariant,
        shape = RoundedCornerShape(10.dp),
    ) {
        Column {
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(start = 12.dp, top = 4.dp, end = 4.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Text(
                    lang.ifBlank { "代码" },
                    style = MaterialTheme.typography.labelSmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    modifier = Modifier.weight(1f),
                )
                TextButton(
                    onClick = {
                        clipboard.setText(AnnotatedString(code))
                        copied = true
                    },
                    contentPadding = PaddingValues(horizontal = 8.dp, vertical = 2.dp),
                ) {
                    Icon(
                        Icons.Filled.ContentCopy,
                        contentDescription = null,
                        modifier = Modifier.size(14.dp),
                    )
                    Spacer(Modifier.width(4.dp))
                    Text(if (copied) "已复制" else "复制", style = MaterialTheme.typography.labelSmall)
                }
            }
            Text(
                code,
                fontFamily = FontFamily.Monospace,
                fontSize = 13.sp,
                color = MaterialTheme.colorScheme.onSurface,
                modifier = Modifier
                    .horizontalScroll(rememberScrollState())
                    .padding(horizontal = 12.dp, vertical = 8.dp),
            )
        }
    }
    LaunchedEffect(copied) {
        if (copied) {
            delay(1500)
            copied = false
        }
    }
}
