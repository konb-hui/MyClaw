package com.myclaw.app.ui.novel

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.automirrored.filled.NavigateBefore
import androidx.compose.material.icons.automirrored.filled.NavigateNext
import androidx.compose.material.icons.filled.Bookmark
import androidx.compose.material.icons.filled.BookmarkBorder
import androidx.compose.material.icons.filled.Comment
import androidx.compose.material.icons.filled.History
import androidx.compose.material.icons.filled.MenuBook
import androidx.compose.material.icons.filled.Search
import androidx.compose.material.icons.filled.Settings
import androidx.compose.material.icons.filled.Tune
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilterChip
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Slider
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.snapshotFlow
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.myclaw.app.NovelViewModel
import com.myclaw.app.data.AnnotationCreateRequest
import com.myclaw.app.data.AnnotationDto
import com.myclaw.app.data.NovelRepository
import com.myclaw.app.data.NovelSelection
import com.myclaw.app.data.RevisionResult
import com.myclaw.app.data.VersionDto
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.launch

private enum class ReaderPanel { NONE, TOC, VERSIONS, ANNOTATIONS, SETTINGS }

private val readerBackgrounds: Map<String, Pair<Color?, Color?>> = mapOf(
    "paper" to Pair(Color(0xFFFAF7F0), Color(0xFF2A2620)),
    "sepia" to Pair(Color(0xFFF1E4CC), Color(0xFF3B2E1E)),
    "dark" to Pair(Color(0xFF14171C), Color(0xFFDDE1E8)),
    "theme" to Pair(null, null),
)

@OptIn(ExperimentalMaterial3Api::class, androidx.compose.foundation.ExperimentalFoundationApi::class)
@Composable
fun NovelReaderScreen(
    vm: NovelViewModel,
    novelId: String,
    chapterId: String,
    onBack: () -> Unit,
    onSwitchChapter: (String) -> Unit,
) {
    val chapter by vm.chapter.collectAsStateWithLifecycle()
    val chapters by vm.chapters.collectAsStateWithLifecycle()
    val versions by vm.versions.collectAsStateWithLifecycle()
    val annotations by vm.annotations.collectAsStateWithLifecycle()
    val busy by vm.busy.collectAsStateWithLifecycle()

    var prefs by remember { mutableStateOf(vm.readerPrefs()) }
    var panel by remember { mutableStateOf(ReaderPanel.NONE) }
    var editMode by remember { mutableStateOf(false) }
    var editText by remember { mutableStateOf("") }
    var previewVersion by remember { mutableStateOf<VersionDto?>(null) }
    var search by remember { mutableStateOf("") }
    var searchOpen by remember { mutableStateOf(false) }
    var annoQuote by remember { mutableStateOf<String?>(null) }
    var annoParagraph by remember { mutableStateOf<Int?>(null) }
    var annoError by remember { mutableStateOf<String?>(null) }
    var annoOpinion by remember { mutableStateOf("") }
    var annoMode by remember { mutableStateOf("local") }
    var result by remember { mutableStateOf<RevisionResult?>(null) }
    var lastApplyId by remember { mutableStateOf<String?>(null) }

    val listState = rememberLazyListState()
    val scope = rememberCoroutineScope()
    val current = versions.firstOrNull { it.id == chapter?.currentVersionId } ?: versions.firstOrNull()
    val shownVersion = previewVersion ?: current
    val content = shownVersion?.content.orEmpty()
    val paragraphs = remember(content) { content.split(Regex("\\n+")).map { it.trim() }.filter { it.isNotEmpty() } }
    val bgPair = readerBackgrounds[prefs.background]
    val bg = bgPair?.first ?: MaterialTheme.colorScheme.background
    val fg = bgPair?.second ?: MaterialTheme.colorScheme.onBackground
    val bookmarks = vm.bookmarks(novelId, chapterId)

    LaunchedEffect(novelId, chapterId) {
        vm.loadChapter(novelId, chapterId)
        val (cid, pos) = vm.readingProgress(novelId)
        if (cid == chapterId && pos > 0) {
            listState.scrollToItem(pos / 400)
        }
    }
    LaunchedEffect(content) {
        if (!editMode) editText = content
    }
    LaunchedEffect(Unit) {
        snapshotFlow { listState.firstVisibleItemIndex * 400 }
            .distinctUntilChanged()
            .collect { vm.saveReadingProgress(novelId, chapterId, it) }
    }

    val idx = chapters.indexOfFirst { it.id == chapterId }
    val prev = chapters.getOrNull(idx - 1)
    val next = chapters.getOrNull(idx + 1)
    val progress by remember { derivedStateOf { if (paragraphs.isEmpty()) 0 else ((listState.firstVisibleItemIndex + 1) * 100 / paragraphs.size).coerceIn(0, 100) } }

    Scaffold(
        containerColor = bg,
        topBar = {
            if (editMode) {
                TopAppBar(
                    title = { Text("编辑正文 · 会存为新版本") },
                    navigationIcon = { IconButton(onClick = { editMode = false }) { Icon(Icons.AutoMirrored.Filled.ArrowBack, "退出编辑") } },
                    actions = {
                        TextButton(enabled = !busy && editText != content, onClick = {
                            vm.saveChapterContent(novelId, chapterId, editText) { editMode = false }
                        }) { Text("保存") }
                    },
                )
            } else {
                TopAppBar(
                    title = {
                        Column {
                            Text(chapter?.title ?: "第 ${chapter?.chapterNo ?: ""} 章", maxLines = 1)
                            Text(
                                "v${shownVersion?.versionNo ?: 0} · ${shownVersion?.wordCount ?: 0} 字 · $progress%",
                                style = MaterialTheme.typography.labelSmall,
                                color = MaterialTheme.colorScheme.onSurfaceVariant,
                            )
                        }
                    },
                    navigationIcon = { IconButton(onClick = onBack) { Icon(Icons.AutoMirrored.Filled.ArrowBack, "返回") } },
                    actions = {
                        IconButton(onClick = { searchOpen = !searchOpen }) { Icon(Icons.Filled.Search, "正文搜索") }
                        IconButton(onClick = {
                            val at = listState.firstVisibleItemIndex * 400
                            vm.toggleBookmark(novelId, chapterId, at)
                        }) {
                            Icon(if (listState.firstVisibleItemIndex in bookmarks) Icons.Filled.Bookmark else Icons.Filled.BookmarkBorder, "书签")
                        }
                        IconButton(onClick = { panel = ReaderPanel.TOC }) { Icon(Icons.Filled.MenuBook, "目录") }
                        IconButton(onClick = { panel = ReaderPanel.ANNOTATIONS }) { Icon(Icons.Filled.Comment, "批注 ${annotations.size}") }
                        IconButton(onClick = { panel = ReaderPanel.VERSIONS }) { Icon(Icons.Filled.History, "版本") }
                        IconButton(onClick = { panel = ReaderPanel.SETTINGS }) { Icon(Icons.Filled.Settings, "阅读设置") }
                    },
                )
            }
        },
        bottomBar = {
            Row(
                Modifier.fillMaxWidth().background(MaterialTheme.colorScheme.surface)
                    .padding(horizontal = 6.dp, vertical = 4.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                TextButton(enabled = prev != null, onClick = { prev?.let { onSwitchChapter(it.id) } }) {
                    Icon(Icons.AutoMirrored.Filled.NavigateBefore, null); Text("上一章")
                }
                Spacer(Modifier.weight(1f))
                Text("${idx + 1} / ${chapters.size}", style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                Spacer(Modifier.weight(1f))
                TextButton(enabled = next != null, onClick = { next?.let { onSwitchChapter(it.id) } }) {
                    Text("下一章"); Icon(Icons.AutoMirrored.Filled.NavigateNext, null)
                }
            }
        },
    ) { pad ->
        Box(Modifier.fillMaxSize().padding(pad)) {
            if (editMode) {
                OutlinedTextField(
                    value = editText,
                    onValueChange = { editText = it },
                    modifier = Modifier.fillMaxSize().padding(12.dp),
                    textStyle = androidx.compose.ui.text.TextStyle(
                        fontSize = prefs.fontSize.sp,
                        lineHeight = (prefs.fontSize * prefs.lineHeight).sp,
                        color = fg,
                        fontFamily = FontFamily.Serif,
                    ),
                )
            } else if (content.isBlank()) {
                Column(Modifier.align(Alignment.Center).padding(24.dp), horizontalAlignment = Alignment.CenterHorizontally) {
                    Text("这一章还没有正文", color = fg, style = MaterialTheme.typography.titleMedium)
                    Spacer(Modifier.height(8.dp))
                    Text("长按段落可以加批注；也可以让 AI 按大纲来写。", color = fg.copy(alpha = 0.7f), style = MaterialTheme.typography.bodySmall)
                    Spacer(Modifier.height(12.dp))
                    Button(onClick = { vm.writeChapter(novelId, chapterId) }) { Text("让 AI 写这一章") }
                    Spacer(Modifier.height(6.dp))
                    TextButton(onClick = { editMode = true; editText = "" }) { Text("自己写正文") }
                }
            } else {
                LazyColumn(
                    state = listState,
                    modifier = Modifier.fillMaxSize(),
                    contentPadding = androidx.compose.foundation.layout.PaddingValues(20.dp, 16.dp, 20.dp, 60.dp),
                    verticalArrangement = Arrangement.spacedBy((prefs.fontSize * 0.55f).dp),
                ) {
                    if (previewVersion != null) {
                        item {
                            Row(
                                Modifier.fillMaxWidth().background(Color(0xFFFFB74D).copy(alpha = 0.2f)).padding(8.dp),
                                verticalAlignment = Alignment.CenterVertically,
                            ) {
                                Text("正在预览旧版 v${previewVersion?.versionNo}", style = MaterialTheme.typography.labelSmall, color = fg)
                                Spacer(Modifier.weight(1f))
                                TextButton(onClick = {
                                    previewVersion?.let { vm.restoreVersion(novelId, chapterId, it.id) { previewVersion = null } }
                                }) { Text("恢复这一版") }
                                TextButton(onClick = { previewVersion = null }) { Text("回到当前") }
                            }
                        }
                    }
                    if (searchOpen) {
                        item {
                            OutlinedTextField(
                                value = search,
                                onValueChange = { search = it },
                                placeholder = { Text("在正文中查找") },
                                singleLine = true,
                                modifier = Modifier.fillMaxWidth().padding(bottom = 8.dp),
                            )
                        }
                    }
                    itemsIndexed(paragraphs, key = { i, _ -> "$content:$i" }) { i, p ->
                        val noteCount = annotations.count { it.quote.isNotBlank() && p.contains(it.quote) }
                        SelectionContainer {
                            Text(
                                text = highlight(p, search),
                                color = fg,
                                fontSize = prefs.fontSize.sp,
                                lineHeight = (prefs.fontSize * prefs.lineHeight).sp,
                                fontFamily = FontFamily.Serif,
                                textAlign = TextAlign.Justify,
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .combinedClickable(
                                        onClick = {},
                                        onLongClick = {
                                            annoQuote = p
                                            annoParagraph = i
                                            annoError = null
                                            annoOpinion = ""
                                            annoMode = "local"
                                        },
                                    )
                                    .padding(vertical = 2.dp),
                            )
                        }
                        if (noteCount > 0) {
                            Text(
                                "$noteCount 条批注 · 长按这段文字可继续提意见",
                                style = MaterialTheme.typography.labelSmall,
                                color = MaterialTheme.colorScheme.primary,
                                modifier = Modifier.padding(top = 2.dp),
                            )
                        }
                    }
                }
            }

            if (panel != ReaderPanel.NONE) {
                Box(
                    Modifier.fillMaxSize().background(Color.Black.copy(alpha = 0.45f))
                        .clickable { panel = ReaderPanel.NONE },
                ) {
                    Column(
                        Modifier.align(Alignment.BottomCenter).fillMaxWidth()
                            .background(MaterialTheme.colorScheme.surface)
                            .padding(16.dp)
                            .clickable(enabled = false) {},
                    ) {
                        when (panel) {
                            ReaderPanel.TOC -> TocPanel(chapters, chapterId, bookmarks, onSelect = {
                                panel = ReaderPanel.NONE; onSwitchChapter(it)
                            }, onJumpBookmark = { pos ->
                                panel = ReaderPanel.NONE
                                scope.launch { listState.scrollToItem(pos / 400) }
                            }, onClose = { panel = ReaderPanel.NONE })
                            ReaderPanel.VERSIONS -> VersionsPanel(versions, current, onPreview = {
                                previewVersion = it
                                panel = ReaderPanel.NONE
                            })
                            ReaderPanel.ANNOTATIONS -> AnnotationsPanel(
                                annotations, busy,
                                onApply = { lastApplyId = it; vm.applyAnnotation(novelId, it) { result = it }; panel = ReaderPanel.NONE },
                                onAccept = { vm.patchAnnotation(novelId, it, "accepted") },
                                onReject = { vm.patchAnnotation(novelId, it, "rejected") },
                                onDelete = { vm.deleteAnnotation(novelId, it) },
                            )
                            ReaderPanel.SETTINGS -> ReaderSettingsPanel(prefs, onPrefs = {
                                prefs = it
                                vm.saveReaderPrefs(it)
                            }, onEdit = { panel = ReaderPanel.NONE; editMode = true })
                            ReaderPanel.NONE -> Unit
                        }
                    }
                }
            }
        }
    }

    annoQuote?.let { q ->
        AlertDialog(
            onDismissRequest = { annoQuote = null },
            title = { Text("给选中的文字提意见") },
            text = {
                Column {
                    Text("可以只留其中半句 / 一句，不必等于整段；选区必须在正文里能唯一定位。", style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                    Spacer(Modifier.height(6.dp))
                    OutlinedTextField(
                        value = q,
                        onValueChange = { annoQuote = it; annoError = null },
                        label = { Text("选中的原文片段") },
                        modifier = Modifier.fillMaxWidth(),
                        maxLines = 5,
                    )
                    Spacer(Modifier.height(8.dp))
                    OutlinedTextField(value = annoOpinion, onValueChange = { annoOpinion = it }, label = { Text("你的意见 / 修改要求") }, modifier = Modifier.fillMaxWidth(), maxLines = 5)
                    Spacer(Modifier.height(8.dp))
                    Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                        listOf("local" to "局部重写", "polish" to "整章润色", "restructure" to "剧情重构", "custom" to "自定义").forEach { (m, l) ->
                            FilterChip(selected = annoMode == m, onClick = { annoMode = m }, label = { Text(l) })
                        }
                    }
                    annoError?.let { Text(it, color = MaterialTheme.colorScheme.error, style = MaterialTheme.typography.labelSmall) }
                    Text("保存选区起止位置、原文片段与前后文锚点；修改后生成新版本并展示差异。", style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                }
            },
            confirmButton = {
                TextButton(enabled = annoOpinion.isNotBlank() && !q.isNullOrBlank(), onClick = {
                    val anchor = NovelSelection.locate(content, q.orEmpty(), annoParagraph)
                    if (anchor == null) {
                        annoError = "选区在正文里无法唯一定位（可能重复出现或跨段），请多带几个字或只选同一段里的句子。"
                    } else {
                        vm.createAnnotation(
                            novelId,
                            AnnotationCreateRequest(
                                chapterId = chapterId,
                                targetVersionId = shownVersion?.id,
                                quote = anchor.quote,
                                opinion = annoOpinion.trim(),
                                mode = annoMode,
                                anchorBefore = anchor.anchorBefore,
                                anchorAfter = anchor.anchorAfter,
                                paragraphIndex = anchor.paragraphIndex,
                                selectionStart = anchor.start,
                                selectionEnd = anchor.end,
                            ),
                        ) { annoQuote = null; annoError = null }
                    }
                }) { Text("保存批注") }
            },
            dismissButton = { TextButton(onClick = { annoQuote = null }) { Text("取消") } },
        )
    }
    result?.let { r ->
        RevisionResultDialog(
            r,
            onClose = { result = null },
            onBranch = if (r.conflict && lastApplyId != null) {
                {
                    val aid = lastApplyId!!
                    result = null
                    vm.applyAnnotation(novelId, aid, branchFromStale = true) { result = it }
                }
            } else null,
        )
    }
}

private fun highlight(text: String, query: String): AnnotatedString {
    if (query.isBlank()) return AnnotatedString(text)
    return buildAnnotatedString {
        var from = 0
        var idx = text.indexOf(query, from, ignoreCase = true)
        while (idx >= 0) {
            append(text.substring(from, idx))
            withStyle(SpanStyle(background = Color(0xFFFFD54F).copy(alpha = 0.5f))) {
                append(text.substring(idx, idx + query.length))
            }
            from = idx + query.length
            idx = text.indexOf(query, from, ignoreCase = true)
        }
        append(text.substring(from))
    }
}

@Composable
private fun TocPanel(
    chapters: List<com.myclaw.app.data.ChapterDto>,
    currentId: String,
    bookmarks: Set<Int>,
    onSelect: (String) -> Unit,
    onJumpBookmark: (Int) -> Unit,
    onClose: () -> Unit,
) {
    Column(Modifier.heightIn(max = 420.dp)) {
        Text("目录", style = MaterialTheme.typography.titleMedium)
        Spacer(Modifier.height(8.dp))
        LazyColumn(Modifier.weight(1f)) {
            items(chapters.size) { i ->
                val c = chapters[i]
                Row(
                    Modifier.fillMaxWidth().clickable { onSelect(c.id) }.padding(vertical = 8.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Text("第 ${c.chapterNo} 章 ${c.title ?: ""}", color = if (c.id == currentId) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.onSurface, modifier = Modifier.weight(1f))
                    Text(chapterStatusLabel(c.status), style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                }
                HorizontalDivider()
            }
        }
        if (bookmarks.isNotEmpty()) {
            Spacer(Modifier.height(8.dp))
            Text("本章书签", style = MaterialTheme.typography.labelLarge)
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                bookmarks.sorted().forEach { b ->
                    FilterChip(selected = false, onClick = { onJumpBookmark(b * 400) }, label = { Text("位置 ${b + 1}") })
                }
            }
        }
        Spacer(Modifier.height(8.dp))
        TextButton(onClick = onClose) { Text("关闭") }
    }
}

@Composable
private fun VersionsPanel(
    versions: List<VersionDto>,
    current: VersionDto?,
    onPreview: (VersionDto) -> Unit,
) {
    Column(Modifier.heightIn(max = 420.dp)) {
        Text("版本历史（不会覆盖原稿）", style = MaterialTheme.typography.titleMedium)
        Spacer(Modifier.height(8.dp))
        LazyColumn(Modifier.weight(1f)) {
            items(versions, key = { it.id }) { v ->
                Row(
                    Modifier.fillMaxWidth().clickable { onPreview(v) }.padding(vertical = 8.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Column(Modifier.weight(1f)) {
                        Text("v${v.versionNo} · ${sourceLabel(v.source)}${if (v.id == current?.id) "（当前）" else ""}", style = MaterialTheme.typography.bodySmall, fontWeight = androidx.compose.ui.text.font.FontWeight.SemiBold)
                        v.reason?.let { Text(it, style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant, maxLines = 2) }
                        Text("${v.wordCount} 字 · ${com.myclaw.app.ui.formatDayTime(v.createdAt)}", style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                    }
                    val (add, rem) = remember(v.content) { computeDiff(current?.content.orEmpty(), v.content) }
                    Text("+${add.size}/-${rem.size}", style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.primary)
                }
                HorizontalDivider()
            }
        }
    }
}

@Composable
private fun AnnotationsPanel(
    annotations: List<AnnotationDto>,
    busy: Boolean,
    onApply: (String) -> Unit,
    onAccept: (String) -> Unit,
    onReject: (String) -> Unit,
    onDelete: (String) -> Unit,
) {
    Column(Modifier.heightIn(max = 420.dp)) {
        Text("本章批注", style = MaterialTheme.typography.titleMedium)
        Spacer(Modifier.height(8.dp))
        if (annotations.isEmpty()) {
            Text("还没有批注。读的时候长按某一段，就能给这段文字提意见。", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
        } else {
            LazyColumn(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                items(annotations, key = { it.id }) { a ->
                    AnnotationCard(
                        a, busy,
                        onApply = { onApply(a.id) },
                        onAccept = { onAccept(a.id) },
                        onReject = { onReject(a.id) },
                        onDelete = { onDelete(a.id) },
                    )
                }
            }
        }
    }
}

@Composable
private fun ReaderSettingsPanel(prefs: NovelRepository.ReaderPrefs, onPrefs: (NovelRepository.ReaderPrefs) -> Unit, onEdit: () -> Unit) {
    Column {
        Text("阅读设置", style = MaterialTheme.typography.titleMedium)
        Spacer(Modifier.height(8.dp))
        Text("字号 ${prefs.fontSize.toInt()}sp", style = MaterialTheme.typography.bodySmall)
        Slider(value = prefs.fontSize, onValueChange = { onPrefs(prefs.copy(fontSize = it)) }, valueRange = 14f..28f, steps = 13)
        Text("行距 ${"%.1f".format(prefs.lineHeight)}", style = MaterialTheme.typography.bodySmall)
        Slider(value = prefs.lineHeight, onValueChange = { onPrefs(prefs.copy(lineHeight = it)) }, valueRange = 1.3f..2.4f, steps = 10)
        Spacer(Modifier.height(6.dp))
        Text("背景", style = MaterialTheme.typography.bodySmall)
        Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            listOf("paper" to "纸白", "sepia" to "护眼", "dark" to "夜读", "theme" to "跟随主题").forEach { (id, label) ->
                FilterChip(selected = prefs.background == id, onClick = { onPrefs(prefs.copy(background = id)) }, label = { Text(label) })
            }
        }
        Spacer(Modifier.height(8.dp))
        TextButton(onClick = onEdit) { Icon(Icons.Filled.Tune, null); Text("进入手动编辑（生成新版本）") }
    }
}
