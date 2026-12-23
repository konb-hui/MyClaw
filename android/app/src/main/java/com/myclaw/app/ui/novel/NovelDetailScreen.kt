package com.myclaw.app.ui.novel

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.AutoAwesome
import androidx.compose.material.icons.filled.Delete
import androidx.compose.material.icons.filled.Edit
import androidx.compose.material.icons.filled.PlayArrow
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilterChip
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Tab
import androidx.compose.material3.TabRow
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.myclaw.app.NovelViewModel
import com.myclaw.app.data.AnnotationCreateRequest
import com.myclaw.app.data.AnnotationDto
import com.myclaw.app.data.ChapterCreateRequest
import com.myclaw.app.data.CharacterSaveRequest
import com.myclaw.app.data.OutlineDto
import com.myclaw.app.data.OutlineSaveRequest
import com.myclaw.app.data.RelationSaveRequest
import com.myclaw.app.data.RevisionResult
import com.myclaw.app.data.RevisionTaskDto
import com.myclaw.app.ui.EmptyState
import com.myclaw.app.ui.formatDayTime
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.encodeToString

private val tabs = listOf("企划", "人物", "大纲", "章节", "批注", "工具")
private val prettyJson = Json { prettyPrint = true; ignoreUnknownKeys = true }

/** 把企划/人物档案里的 JsonElement 转成适合阅读的纯文本，避免直接显示花括号、引号和转义换行。 */
private fun readableText(e: JsonElement): String = when (e) {
    is JsonNull -> ""
    is JsonPrimitive -> e.content.replace("\\n", "\n")
    is JsonObject -> e.entries.joinToString("\n") { (k, v) ->
        val text = readableText(v).trim()
        if (text.contains("\n")) "$k：\n$text" else "$k：$text"
    }
    is JsonArray -> e.joinToString("\n") { item ->
        val text = readableText(item).trim().replace("\n", "\n  ")
        "· $text"
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun NovelDetailScreen(
    vm: NovelViewModel,
    novelId: String,
    onBack: () -> Unit,
    onRead: (String) -> Unit,
) {
    val novel by vm.novel.collectAsStateWithLifecycle()
    val bible by vm.bible.collectAsStateWithLifecycle()
    val bibles by vm.bibles.collectAsStateWithLifecycle()
    val chars by vm.characters.collectAsStateWithLifecycle()
    val relations by vm.relations.collectAsStateWithLifecycle()
    val outlines by vm.outlines.collectAsStateWithLifecycle()
    val chapters by vm.chapters.collectAsStateWithLifecycle()
    val chapter by vm.chapter.collectAsStateWithLifecycle()
    val annotations by vm.annotations.collectAsStateWithLifecycle()
    val revisionTasks by vm.revisionTasks.collectAsStateWithLifecycle()
    val loading by vm.detailLoading.collectAsStateWithLifecycle()
    val busy by vm.busy.collectAsStateWithLifecycle()
    var tab by remember { mutableStateOf(0) }
    var showBibleEdit by remember { mutableStateOf(false) }
    var showOrganize by remember { mutableStateOf(false) }
    var showChar by remember { mutableStateOf(false) }
    var showRelation by remember { mutableStateOf(false) }
    var showOutline by remember { mutableStateOf(false) }
    var showChapter by remember { mutableStateOf(false) }
    var resultDialog by remember { mutableStateOf<RevisionResult?>(null) }
    var lastApplyId by remember { mutableStateOf<String?>(null) }

    LaunchedEffect(novelId) {
        vm.openNovel(novelId)
        vm.loadAnnotationList(novelId)
    }

    Scaffold(
        containerColor = MaterialTheme.colorScheme.background,
        topBar = {
            Column {
                TopAppBar(
                    title = {
                        Column {
                            Text(novel?.title ?: "小说", maxLines = 1, overflow = TextOverflow.Ellipsis)
                            novel?.let {
                                val total = chapters.size.takeIf { n -> n > 0 } ?: it.chapterCount
                                val done = if (chapters.isNotEmpty()) chapters.count { c -> c.status == "review" || c.status == "approved" } else it.doneCount
                                Text(
                                    "${novelStatusLabel(it.status)} · $done/$total 章",
                                    style = MaterialTheme.typography.labelSmall,
                                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                                )
                            }
                        }
                    },
                    navigationIcon = { IconButton(onClick = onBack) { Icon(Icons.AutoMirrored.Filled.ArrowBack, "返回") } },
                )
                TabRow(selectedTabIndex = tab) {
                    tabs.forEachIndexed { i, name ->
                        Tab(selected = tab == i, onClick = { tab = i }, text = { Text(name) })
                    }
                }
            }
        },
    ) { pad ->
        Box(Modifier.fillMaxSize().padding(pad)) {
        if (loading && novel == null) {
            CircularProgressIndicator(Modifier.align(Alignment.Center))
        } else if (tab == 5) {
            NovelToolsTab(vm, novelId, chapter?.id)
        } else {
            LazyColumn(
                modifier = Modifier.fillMaxSize(),
                contentPadding = androidx.compose.foundation.layout.PaddingValues(12.dp, 10.dp, 12.dp, 40.dp),
                verticalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                when (tab) {
                    0 -> {
                        val content = bible?.content ?: JsonObject(emptyMap())
                        item {
                            SectionTitle("创作讨论 → 企划", action = {
                                TextButton(onClick = { showOrganize = true }) {
                                    Icon(Icons.Filled.AutoAwesome, null, modifier = Modifier.height(16.dp))
                                    Text(" AI 整理")
                                }
                            })
                            NovelCard {
                                Text("把和 AI 聊过的题材、人物、世界观、主线贴进来，AI 会整理成 14 项结构化企划；已确认的重要设定不会被直接覆盖。", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                            }
                        }
                        item {
                            SectionTitle("当前企划" + (bible?.let { " · v${it.versionNo}" } ?: ""), action = {
                                TextButton(onClick = { showBibleEdit = true }) { Text("编辑") }
                            })
                        }
                        if (content.isEmpty()) {
                            item {
                                NovelCard {
                                    Text("还没有企划，先编辑或让 AI 整理一段讨论。", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                                }
                            }
                        }
                        items(content.entries.toList(), key = { "bible-${it.key}" }) { entry ->
                            val text = readableText(entry.value).trim()
                            NovelCard {
                                Text(entry.key, style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.SemiBold, color = MaterialTheme.colorScheme.primary)
                                if (text.isNotEmpty()) {
                                    Spacer(Modifier.height(4.dp))
                                    Text(text, style = MaterialTheme.typography.bodySmall, lineHeight = 20.sp)
                                }
                            }
                        }
                        if (bibles.size > 1) {
                            item { SectionTitle("企划历史版本") }
                            items(bibles, key = { it.id }) { b ->
                                NovelCard(modifier = Modifier.clickable {
                                    vm.saveBible(novelId, b.content, "沿用 v${b.versionNo}")
                                }) {
                                    Text("v${b.versionNo} · ${b.source} · ${formatDayTime(b.createdAt)}", style = MaterialTheme.typography.bodySmall)
                                    b.changeNote?.let { Text(it, style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant) }
                                    Text("点击以此版本为基础新建一版", style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.primary)
                                }
                            }
                        }
                    }
                    1 -> {
                        item {
                            SectionTitle("人物档案", action = {
                                TextButton(onClick = { showChar = true }) { Icon(Icons.Filled.Add, null); Text("加人物") }
                            })
                        }
                        if (chars.isEmpty()) item { EmptyState("还没有人物", "把主角、配角记下来，AI 写作时会参考") }
                        items(chars, key = { it.id }) { c ->
                            NovelCard {
                                Row {
                                    Column(Modifier.weight(1f)) {
                                        Text(c.name, style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.SemiBold)
                                        c.role?.let { Text(it, style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.primary) }
                                        if (c.profile.isNotEmpty()) {
                                            Spacer(Modifier.height(6.dp))
                                            c.profile.forEach { (k, v) ->
                                                val text = readableText(v).trim()
                                                if (text.isNotEmpty()) {
                                                    Row(Modifier.fillMaxWidth()) {
                                                        Text(k, style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.primary, fontWeight = FontWeight.Medium, modifier = Modifier.width(60.dp))
                                                        Text(text, style = MaterialTheme.typography.bodySmall, modifier = Modifier.weight(1f), lineHeight = 19.sp)
                                                    }
                                                    Spacer(Modifier.height(3.dp))
                                                }
                                            }
                                        }
                                    }
                                    IconButton(onClick = { vm.deleteCharacter(novelId, c.id) }) {
                                        Icon(Icons.Filled.Delete, "删除", tint = MaterialTheme.colorScheme.error)
                                    }
                                }
                            }
                        }
                        item {
                            SectionTitle("人物关系", action = {
                                TextButton(enabled = chars.size >= 2, onClick = { showRelation = true }) { Icon(Icons.Filled.Add, null); Text("加关系") }
                            })
                        }
                        items(relations, key = { it.id }) { r ->
                            val a = chars.firstOrNull { it.id == r.fromId }?.name ?: "?"
                            val b = chars.firstOrNull { it.id == r.toId }?.name ?: "?"
                            NovelCard {
                                Text("$a  ↔  $b：${r.relation}", style = MaterialTheme.typography.bodySmall)
                                r.note?.let { Text(it, style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant) }
                            }
                        }
                    }
                    2 -> {
                        item {
                            SectionTitle("分卷与章节大纲", action = {
                                TextButton(onClick = { showOutline = true }) { Icon(Icons.Filled.Add, null); Text("加大纲") }
                            })
                        }
                        if (outlines.isEmpty()) item { EmptyState("还没有大纲", "先分卷，再列每章要发生什么") }
                        val volumes = outlines.filter { it.kind == "volume" }.sortedBy { it.sortOrder }
                        val loose = outlines.filter { it.kind != "volume" && it.parentId == null }.sortedBy { it.sortOrder }
                        items(loose, key = { it.id }) { o -> OutlineCard(o, false) }
                        volumes.forEach { vol ->
                            item(key = "vol-${vol.id}") { OutlineCard(vol, true) }
                            val kids = outlines.filter { it.parentId == vol.id }.sortedBy { it.sortOrder }
                            items(kids, key = { it.id }) { o -> OutlineCard(o, false) }
                        }
                    }
                    3 -> {
                        item {
                            SectionTitle("章节列表", action = {
                                TextButton(onClick = { showChapter = true }) { Icon(Icons.Filled.Add, null); Text("新建章节") }
                            })
                        }
                        if (chapters.isEmpty()) item { EmptyState("还没有章节", "建一章后就能让 AI 按大纲来写") }
                        items(chapters, key = { it.id }) { c ->
                            NovelCard {
                                Row(verticalAlignment = Alignment.CenterVertically) {
                                    Column(Modifier.weight(1f)) {
                                        Text("第 ${c.chapterNo} 章 · ${c.title ?: "无题"}", style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.SemiBold)
                                        Spacer(Modifier.height(2.dp))
                                        Text("${chapterStatusLabel(c.status)} · ${c.wordCount} 字", style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                                    }
                                    TextButton(onClick = { vm.writeChapter(novelId, c.id) }, enabled = c.status != "writing") {
                                        Icon(Icons.Filled.PlayArrow, null, modifier = Modifier.height(16.dp))
                                        Text(if (c.status == "writing") "写作中" else "AI 写")
                                    }
                                    Button(onClick = { onRead(c.id) }) { Text("阅读") }
                                }
                            }
                        }
                    }
                    4 -> {
                        item { SectionTitle("全书批注（${annotations.size}）") }
                        if (annotations.isEmpty()) item { EmptyState("还没有批注", "在阅读器里选中段落就能添加意见") }
                        items(annotations, key = { it.id }) { a ->
                            AnnotationCard(
                                a = a,
                                busy = busy,
                                onApply = { lastApplyId = a.id; vm.applyAnnotation(novelId, a.id) { resultDialog = it } },
                                onAccept = { vm.patchAnnotation(novelId, a.id, "accepted") },
                                onReject = { vm.patchAnnotation(novelId, a.id, "rejected") },
                                onDelete = { vm.deleteAnnotation(novelId, a.id) },
                                task = revisionTasks[a.id],
                            )
                        }
                    }
                }
            }
        }
        }
    }

    if (showBibleEdit) {
        var text by remember { mutableStateOf(prettyJson.encodeToString(bible?.content ?: JsonObject(emptyMap()))) }
        var err by remember { mutableStateOf<String?>(null) }
        AlertDialog(
            onDismissRequest = { showBibleEdit = false },
            title = { Text("编辑企划（JSON）") },
            text = {
                Column {
                    Text("建议字段：基本信息、核心创意、世界观、人物档案、主线剧情、分卷大纲、章节大纲、时间线、伏笔、叙事视角、写作风格要求、用户明确禁止的写作方向。", style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                    Spacer(Modifier.height(6.dp))
                    OutlinedTextField(value = text, onValueChange = { text = it }, modifier = Modifier.fillMaxWidth().height(300.dp), maxLines = 20)
                    err?.let { Text(it, color = MaterialTheme.colorScheme.error, style = MaterialTheme.typography.labelSmall) }
                }
            },
            confirmButton = {
                TextButton(onClick = {
                    runCatching {
                        val obj = Json.parseToJsonElement(text).jsonObject
                        vm.saveBible(novelId, obj, "手动编辑")
                        showBibleEdit = false
                    }.onFailure { err = "格式不对：${it.message}" }
                }) { Text("保存新版本") }
            },
            dismissButton = { TextButton(onClick = { showBibleEdit = false }) { Text("取消") } },
        )
    }
    if (showOrganize) {
        var discussion by remember { mutableStateOf("") }
        AlertDialog(
            onDismissRequest = { showOrganize = false },
            title = { Text("让 AI 整理讨论") },
            text = {
                OutlinedTextField(value = discussion, onValueChange = { discussion = it }, label = { Text("粘贴与 AI 讨论的题材、人物、世界观、主线…") }, modifier = Modifier.fillMaxWidth().height(240.dp), maxLines = 15)
            },
            confirmButton = {
                TextButton(enabled = discussion.isNotBlank() && !busy, onClick = {
                    vm.organizeBible(novelId, discussion.trim())
                    showOrganize = false
                }) { Text("整理") }
            },
            dismissButton = { TextButton(onClick = { showOrganize = false }) { Text("取消") } },
        )
    }
    if (showChar) CharacterDialog(novelId, vm, onClose = { showChar = false })
    if (showRelation) RelationDialog(novelId, chars, vm, onClose = { showRelation = false })
    if (showOutline) OutlineDialog(novelId, vm, onClose = { showOutline = false })
    if (showChapter) ChapterDialog(novelId, outlines, vm, onClose = { showChapter = false }, onOpenReader = onRead)
    resultDialog?.let { r ->
        RevisionResultDialog(
            r,
            onClose = { resultDialog = null },
            onBranch = if (r.conflict && lastApplyId != null) {
                {
                    val aid = lastApplyId!!
                    resultDialog = null
                    vm.applyAnnotation(novelId, aid, branchFromStale = true) { resultDialog = it }
                }
            } else null,
        )
    }
}

@Composable
private fun OutlineCard(o: OutlineDto, isVolume: Boolean) {
    NovelCard(modifier = Modifier.padding(start = if (isVolume) 0.dp else 14.dp)) {
        Text(
            (if (isVolume) "【卷】" else "· ") + o.title,
            style = if (isVolume) MaterialTheme.typography.titleMedium else MaterialTheme.typography.titleSmall,
            fontWeight = if (isVolume) FontWeight.Bold else FontWeight.SemiBold,
            color = if (isVolume) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.onSurface,
        )
        o.content?.takeIf { it.isNotBlank() }?.let {
            Spacer(Modifier.height(3.dp))
            Text(it, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant, lineHeight = 19.sp)
        }
    }
}

private fun annotationErrorText(el: JsonElement?): String? {
    val obj = el as? JsonObject ?: return null
    val pick = obj["error"] ?: obj["message"]
    return (pick as? JsonPrimitive)?.contentOrNull?.takeIf { it.isNotBlank() }
}

@Composable
internal fun AnnotationCard(
    a: AnnotationDto,
    busy: Boolean,
    onApply: () -> Unit,
    onAccept: () -> Unit,
    onReject: () -> Unit,
    onDelete: () -> Unit,
    task: RevisionTaskDto? = null,
) {
    NovelCard {
        Text("「${a.quote.take(120)}」", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
        Spacer(Modifier.height(4.dp))
        Text(a.opinion, style = MaterialTheme.typography.bodyMedium)
        Spacer(Modifier.height(6.dp))
        Row(verticalAlignment = Alignment.CenterVertically) {
            NovelStatusChip(a.status)
            Spacer(Modifier.width(6.dp))
            Text("${a.mode} · ${formatDayTime(a.createdAt)}", style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
            Spacer(Modifier.weight(1f))
            if (a.status == "open" || a.status == "failed" || a.status == "conflict") {
                TextButton(enabled = !busy, onClick = onApply) { Text(if (a.status == "open") "交给 AI" else "再让 AI 试") }
            }
            if (a.status == "applied" || a.status == "accepted") {
                TextButton(onClick = onAccept) { Text("接受") }
                TextButton(onClick = onReject) { Text("拒绝") }
            }
            IconButton(onClick = onDelete) { Icon(Icons.Filled.Delete, "删除批注", tint = MaterialTheme.colorScheme.error) }
        }
        when (a.status) {
            "applying" -> {
                val p = (task?.progress ?: 10).coerceIn(0, 100)
                Spacer(Modifier.height(6.dp))
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Text(
                        if (task?.status == "queued") "AI 修改排队中" else "AI 正在按批注改稿",
                        style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.primary, modifier = Modifier.weight(1f),
                    )
                    Text("$p%", style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.primary)
                }
                Spacer(Modifier.height(4.dp))
                LinearProgressIndicator(progress = { p / 100f }, modifier = Modifier.fillMaxWidth())
                Spacer(Modifier.height(4.dp))
                Text("已提交给模型，返回后会校验并生成新版本；完成前旧正文不动。", style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
            "applied" -> Text(
                "AI 已按批注改好并生成新版本，可在「版本」里对比或回退旧版。",
                style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.primary,
                modifier = Modifier.padding(top = 4.dp),
            )
            "failed", "conflict" -> {
                val err = annotationErrorText(a.aiResult)
                if (err != null) {
                    Text("原因：$err", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.error, modifier = Modifier.padding(top = 4.dp))
                }
            }
        }
    }
}

@Composable
internal fun RevisionResultDialog(r: RevisionResult, onClose: () -> Unit, onBranch: (() -> Unit)? = null) {
    AlertDialog(
        onDismissRequest = onClose,
        title = { Text(if (r.ok) "修改完成" else "修改没成功") },
        text = {
            Column {
                r.error?.let { Text(it, color = MaterialTheme.colorScheme.error, style = MaterialTheme.typography.bodySmall) }
                r.plan?.let { Text(it, style = MaterialTheme.typography.bodySmall, maxLines = 12, overflow = TextOverflow.Ellipsis) }
                r.version?.let { v -> Text("新版本 v${v.versionNo} · ${sourceLabel(v.source)} · ${v.wordCount} 字", style = MaterialTheme.typography.labelLarge) }
                r.diff?.let { DiffBlock(it.added, it.removed) }
                r.meta?.let { Text("AI 说明：${it.toString().take(400)}", style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant) }
                if (r.ok) Text("可以在阅读器的「版本」里恢复旧版，或继续提新批注。", style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                if (r.conflict) Text("默认不会静默覆盖当前版本；你可以基于旧版本明确创建新分支。", style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
        },
        confirmButton = {
            Row {
                if (r.conflict && onBranch != null) {
                    TextButton(onClick = onBranch) { Text("基于旧版本创建新分支") }
                }
                TextButton(onClick = onClose) { Text("知道了") }
            }
        },
    )
}

@Composable
private fun CharacterDialog(novelId: String, vm: NovelViewModel, onClose: () -> Unit) {
    var name by remember { mutableStateOf("") }
    var role by remember { mutableStateOf("") }
    var profile by remember { mutableStateOf("{}") }
    var err by remember { mutableStateOf<String?>(null) }
    AlertDialog(
        onDismissRequest = onClose,
        title = { Text("添加人物") },
        text = {
            Column {
                OutlinedTextField(value = name, onValueChange = { name = it }, label = { Text("姓名") }, singleLine = true, modifier = Modifier.fillMaxWidth())
                Spacer(Modifier.height(6.dp))
                OutlinedTextField(value = role, onValueChange = { role = it }, label = { Text("定位（主角 / 配角 / 反派）") }, singleLine = true, modifier = Modifier.fillMaxWidth())
                Spacer(Modifier.height(6.dp))
                OutlinedTextField(value = profile, onValueChange = { profile = it }, label = { Text("档案 JSON，如 {\"性格\":\"冷静\"}") }, modifier = Modifier.fillMaxWidth(), maxLines = 6)

                err?.let { Text(it, color = MaterialTheme.colorScheme.error, style = MaterialTheme.typography.labelSmall) }
            }
        },
        confirmButton = {
            TextButton(onClick = {
                runCatching {
                    val obj = Json.parseToJsonElement(profile).jsonObject
                    vm.saveCharacter(novelId, CharacterSaveRequest(name = name.trim(), role = role.trim().ifBlank { null }, profile = obj))
                    onClose()
                }.onFailure { err = "档案 JSON 格式不对" }
            }) { Text("保存") }
        },
        dismissButton = { TextButton(onClick = onClose) { Text("取消") } },
    )
}

@Composable
private fun RelationDialog(novelId: String, chars: List<com.myclaw.app.data.CharacterDto>, vm: NovelViewModel, onClose: () -> Unit) {
    var from by remember { mutableStateOf(chars.firstOrNull()?.id ?: "") }
    var to by remember { mutableStateOf(chars.getOrNull(1)?.id ?: "") }
    var relation by remember { mutableStateOf("") }
    AlertDialog(
        onDismissRequest = onClose,
        title = { Text("添加人物关系") },
        text = {
            Column {
                Text("从：${chars.firstOrNull { it.id == from }?.name ?: "请选择"}", style = MaterialTheme.typography.bodySmall)
                FilterChip(selected = true, onClick = {
                    val idx = chars.indexOfFirst { it.id == from }
                    from = chars[(idx + 1) % chars.size].id
                }, label = { Text("点此切换") })
                Spacer(Modifier.height(6.dp))
                Text("到：${chars.firstOrNull { it.id == to }?.name ?: "请选择"}", style = MaterialTheme.typography.bodySmall)
                FilterChip(selected = true, onClick = {
                    val idx = chars.indexOfFirst { it.id == to }
                    to = chars[(idx + 1) % chars.size].id
                }, label = { Text("点此切换") })
                Spacer(Modifier.height(6.dp))
                OutlinedTextField(value = relation, onValueChange = { relation = it }, label = { Text("关系（师徒 / 宿敌…）") }, singleLine = true, modifier = Modifier.fillMaxWidth())
            }
        },
        confirmButton = {
            TextButton(enabled = relation.isNotBlank() && from != to, onClick = {
                vm.saveRelation(novelId, RelationSaveRequest(fromId = from, toId = to, relation = relation.trim()))
                onClose()
            }) { Text("保存") }
        },
        dismissButton = { TextButton(onClick = onClose) { Text("取消") } },
    )
}

@Composable
private fun OutlineDialog(novelId: String, vm: NovelViewModel, onClose: () -> Unit) {
    var kind by remember { mutableStateOf("volume") }
    var title by remember { mutableStateOf("") }
    var content by remember { mutableStateOf("") }
    AlertDialog(
        onDismissRequest = onClose,
        title = { Text("添加大纲") },
        text = {
            Column {
                Row {
                    FilterChip(selected = kind == "volume", onClick = { kind = "volume" }, label = { Text("分卷") })
                    Spacer(Modifier.padding(horizontal = 4.dp))
                    FilterChip(selected = kind == "chapter", onClick = { kind = "chapter" }, label = { Text("章节") })
                }
                Spacer(Modifier.height(6.dp))
                OutlinedTextField(value = title, onValueChange = { title = it }, label = { Text("标题") }, singleLine = true, modifier = Modifier.fillMaxWidth())
                Spacer(Modifier.height(6.dp))
                OutlinedTextField(value = content, onValueChange = { content = it }, label = { Text("内容 / 要点") }, modifier = Modifier.fillMaxWidth(), maxLines = 6)
            }
        },
        confirmButton = {
            TextButton(enabled = title.isNotBlank(), onClick = {
                vm.saveOutline(novelId, OutlineSaveRequest(kind = kind, title = title.trim(), content = content.trim().ifBlank { null }))
                onClose()
            }) { Text("保存") }
        },
        dismissButton = { TextButton(onClick = onClose) { Text("取消") } },
    )
}

@Composable
private fun ChapterDialog(
    novelId: String,
    outlines: List<com.myclaw.app.data.OutlineDto>,
    vm: NovelViewModel,
    onClose: () -> Unit,
    onOpenReader: (String) -> Unit,
) {
    var title by remember { mutableStateOf("") }
    var outline by remember { mutableStateOf("") }
    AlertDialog(
        onDismissRequest = onClose,
        title = { Text("新建章节") },
        text = {
            Column {
                if (outlines.any { it.kind == "chapter" }) {
                    Text("可点选已有章节大纲：", style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                        outlines.filter { it.kind == "chapter" }.take(3).forEach { o ->
                            FilterChip(selected = title == o.title, onClick = { title = o.title; outline = o.content ?: "" }, label = { Text(o.title, maxLines = 1) })
                        }
                    }
                    Spacer(Modifier.height(6.dp))
                }
                OutlinedTextField(value = title, onValueChange = { title = it }, label = { Text("章节名") }, singleLine = true, modifier = Modifier.fillMaxWidth())
                Spacer(Modifier.height(6.dp))
                OutlinedTextField(value = outline, onValueChange = { outline = it }, label = { Text("本章大纲（可留空）") }, modifier = Modifier.fillMaxWidth(), maxLines = 5)
            }
        },
        confirmButton = {
            TextButton(onClick = {
                vm.createChapter(
                    novelId,
                    ChapterCreateRequest(title = title.trim().ifBlank { null }, outline = outline.trim().ifBlank { null }),
                    onDone = { cid -> onClose(); onOpenReader(cid) },
                )
            }) { Text("创建并打开") }
        },
        dismissButton = { TextButton(onClick = onClose) { Text("取消") } },
    )
}
