package com.myclaw.app.ui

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
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.ContentCopy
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
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.delay

sealed interface MdBlock {
    data class Para(val text: String) : MdBlock
    data class Header(val level: Int, val text: String) : MdBlock
    data class Bullet(val text: String) : MdBlock
    data class Numbered(val num: Int, val text: String) : MdBlock
    data class Code(val lang: String, val code: String) : MdBlock
    data class Quote(val text: String) : MdBlock
}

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
        val trimmed = lines[i].trimEnd()
        if (trimmed.startsWith("```")) {
            flush()
            val lang = trimmed.removePrefix("```").trim()
            val code = StringBuilder()
            i++
            while (i < lines.size && !lines[i].trimEnd().startsWith("```")) {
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
        val h = Regex("^(#{1,6})\\s+(.*)$").find(trimmed)
        if (h != null) {
            flush()
            blocks += MdBlock.Header(h.groupValues[1].length, h.groupValues[2])
            i++
            continue
        }
        val bullet = Regex("^[-*•]\\s+(.*)$").find(trimmed)
        if (bullet != null) {
            flush()
            blocks += MdBlock.Bullet(bullet.groupValues[1])
            i++
            continue
        }
        val num = Regex("^(\\d+)[.)]\\s+(.*)$").find(trimmed)
        if (num != null) {
            flush()
            blocks += MdBlock.Numbered(num.groupValues[1].toIntOrNull() ?: 1, num.groupValues[2])
            i++
            continue
        }
        if (trimmed.startsWith("> ")) {
            flush()
            blocks += MdBlock.Quote(trimmed.removePrefix("> ").trim())
            i++
            continue
        }
        para.append(trimmed).append('\n')
        i++
    }
    flush()
    return blocks
}

private fun inlineAnnotated(text: String, codeBg: Color): AnnotatedString = buildAnnotatedString {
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
            text.startsWith("**", i) -> {
                val end = text.indexOf("**", i + 2)
                if (end > i + 2) {
                    flushBuf()
                    pushStyle(SpanStyle(fontWeight = FontWeight.Bold))
                    append(text.substring(i + 2, end))
                    pop()
                    i = end + 2
                } else {
                    buf.append("**")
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
            text[i] == '*' && !text.startsWith("**", i) -> {
                val end = text.indexOf('*', i + 1)
                if (end > i + 1) {
                    flushBuf()
                    pushStyle(SpanStyle(fontStyle = FontStyle.Italic))
                    append(text.substring(i + 1, end))
                    pop()
                    i = end + 1
                } else {
                    buf.append('*')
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
fun MarkdownText(
    text: String,
    modifier: Modifier = Modifier,
    color: Color = MaterialTheme.colorScheme.onSurface,
    style: TextStyle = MaterialTheme.typography.bodyLarge,
) {
    val blocks = remember(text) { parseMarkdown(text) }
    val codeBg = MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.85f)

    Column(modifier = modifier, verticalArrangement = Arrangement.spacedBy(6.dp)) {
        blocks.forEach { b ->
            when (b) {
                is MdBlock.Para -> Text(
                    inlineAnnotated(b.text, codeBg),
                    style = style,
                    color = color,
                )
                is MdBlock.Header -> Text(
                    inlineAnnotated(b.text, codeBg),
                    style = when (b.level) {
                        1 -> MaterialTheme.typography.titleLarge
                        2 -> MaterialTheme.typography.titleMedium
                        else -> MaterialTheme.typography.titleSmall
                    },
                    color = color,
                )
                is MdBlock.Bullet -> Row {
                    Text("•", color = color.copy(alpha = 0.7f), style = style)
                    Spacer(Modifier.width(6.dp))
                    Text(inlineAnnotated(b.text, codeBg), style = style, color = color)
                }
                is MdBlock.Numbered -> Row {
                    Text("${b.num}.", color = color.copy(alpha = 0.7f), style = style)
                    Spacer(Modifier.width(6.dp))
                    Text(inlineAnnotated(b.text, codeBg), style = style, color = color)
                }
                is MdBlock.Quote -> Surface(
                    color = MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.5f),
                    shape = RoundedCornerShape(8.dp),
                ) {
                    Text(
                        inlineAnnotated(b.text, codeBg),
                        style = style.copy(fontStyle = FontStyle.Italic),
                        color = color.copy(alpha = 0.85f),
                        modifier = Modifier.padding(horizontal = 10.dp, vertical = 6.dp),
                    )
                }
                is MdBlock.Code -> CodeBlock(b.lang, b.code)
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
