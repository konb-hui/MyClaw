package com.myclaw.app.ui.novel

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.filled.Delete
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilterChip
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Scaffold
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
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.myclaw.app.NovelViewModel
import com.myclaw.app.data.ConsistencyItemDto
import com.myclaw.app.data.ConsistencyJobDto
import com.myclaw.app.data.ConsistencyReportDto
import kotlinx.coroutines.delay
import com.myclaw.app.data.ForeshadowDto
import com.myclaw.app.data.NovelSkillDto
import com.myclaw.app.data.RecommendedSkillDto
import com.myclaw.app.data.TimelineEventDto
import com.myclaw.app.ui.EmptyState
import com.myclaw.app.ui.formatDayTime

/* ───────────── 全局 Skill 库 ───────────── */

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun NovelSkillLibraryScreen(vm: NovelViewModel, onBack: () -> Unit) {
    val recommended by vm.recommendedSkills.collectAsStateWithLifecycle()
    val installed by vm.installedSkills.collectAsStateWithLifecycle()
    val busy by vm.busy.collectAsStateWithLifecycle()
    var confirmExec by remember { mutableStateOf<RecommendedSkillDto?>(null) }
    var detail by remember { mutableStateOf<RecommendedSkillDto?>(null) }

    LaunchedEffect(Unit) { vm.loadSkills() }

    Scaffold(
        containerColor = MaterialTheme.colorScheme.background,
        topBar = {
            TopAppBar(
                title = { Text("小说 Skill 库") },
                navigationIcon = { IconButton(onClick = onBack) { Icon(Icons.AutoMirrored.Filled.ArrowBack, "返回") } },
            )
        },
    ) { pad ->
        LazyColumn(
            modifier = Modifier.padding(pad),
            contentPadding = androidx.compose.foundation.layout.PaddingValues(12.dp, 8.dp, 12.dp, 32.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            item { SectionTitle("推荐 Skill（${recommended.size}）") }
            items(recommended, key = { it.name }) { s ->
                NovelCard {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Column(Modifier.weight(1f).clickable { detail = s }) {
                            Text("${s.name} · v${s.version}", style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.SemiBold)
                            s.description?.let {
                                Text(it, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant, maxLines = 2, overflow = TextOverflow.Ellipsis)
                            }
                            Text("${s.permission} · ${s.source} · 点名字看步骤与规则", style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.primary)
                        }
                        if (s.installed) {
                            TextButton(onClick = { s.installedId?.let { vm.skillAction(it, if (s.enabled) "disable" else "enable") } }) {
                                Text(if (s.enabled) "停用" else "启用")
                            }
                            s.installedId?.let { id ->
                                TextButton(onClick = { vm.skillAction(id, "upgrade") }) { Text("升级") }
                            }
                        } else {
                            TextButton(enabled = !busy, onClick = {
                                if (s.permission == "executable") confirmExec = s else vm.installSkill(s.name)
                            }) { Text("安装") }
                        }
                    }
                }
            }
            item { SectionTitle("已安装（${installed.size}）") }
            if (installed.isEmpty()) item { EmptyState("还没有安装 Skill", "安装后现有 Agent 会自动发现它们") }
            items(installed, key = { it.id }) { s -> InstalledSkillCard(s, busy, vm) }
        }
    }

    detail?.let { s ->
        AlertDialog(
            onDismissRequest = { detail = null },
            title = { Text("${s.name} · v${s.version}") },
            text = {
                Column(Modifier.heightIn(max = 420.dp)) {
                    s.description?.let { Text(it, style = MaterialTheme.typography.bodySmall) }
                    Spacer(Modifier.height(6.dp))
                    Text("适用场景：${s.scenario ?: "—"}", style = MaterialTheme.typography.labelSmall)
                    Text("输入：${s.inputFormat ?: "—"}", style = MaterialTheme.typography.labelSmall)
                    Text("输出：${s.outputFormat ?: "—"}", style = MaterialTheme.typography.labelSmall)
                    Text("权限：${s.permission} · 来源：${s.source}", style = MaterialTheme.typography.labelSmall)
                    Spacer(Modifier.height(6.dp))
                    Text("执行步骤", style = MaterialTheme.typography.titleSmall)
                    s.steps.forEach { Text("· $it", style = MaterialTheme.typography.bodySmall) }
                    Spacer(Modifier.height(6.dp))
                    Text("检查规则", style = MaterialTheme.typography.titleSmall)
                    s.rules.forEach { Text("· $it", style = MaterialTheme.typography.bodySmall) }
                }
            },
            confirmButton = { TextButton(onClick = { detail = null }) { Text("关闭") } },
        )
    }
    confirmExec?.let { s ->
        AlertDialog(
            onDismissRequest = { confirmExec = null },
            title = { Text("批准可执行 Skill？") },
            text = { Text("${s.name} 带可执行代码或命令。妾身不会静默安装或运行它，只有汝明确点头才会放行。") },
            confirmButton = { TextButton(onClick = { vm.installSkill(s.name, approved = true); confirmExec = null }) { Text("我批准安装") } },
            dismissButton = { TextButton(onClick = { confirmExec = null }) { Text("不装") } },
        )
    }
}

@Composable
private fun InstalledSkillCard(s: NovelSkillDto, busy: Boolean, vm: NovelViewModel) {
    NovelCard {
        Text("${s.name} · v${s.version}", style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.SemiBold)
        s.description?.let { Text(it, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant) }
        Text("来源 ${s.source ?: "—"} · 权限 ${s.permission}${if (s.approved) "（已批准）" else ""} · ${if (s.enabled) "启用中" else "已停用"}", style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
        s.sourcePath?.let { Text(it, style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant.copy(alpha = 0.75f), maxLines = 1, overflow = TextOverflow.Ellipsis) }
        Row(horizontalArrangement = Arrangement.End, modifier = Modifier.fillMaxWidth()) {
            TextButton(enabled = !busy, onClick = { vm.skillAction(s.id, if (s.enabled) "disable" else "enable") }) {
                Text(if (s.enabled) "停用" else "启用")
            }
            TextButton(enabled = !busy, onClick = { vm.skillAction(s.id, "upgrade") }) { Text("升级") }
            TextButton(enabled = !busy, onClick = { vm.skillAction(s.id, "uninstall") }) { Text("卸载", color = MaterialTheme.colorScheme.error) }
        }
    }
}

/* ───────────── 小说内工具页：检查 / 伏笔 / 时间线 / 摘要 ───────────── */

@Composable
fun NovelToolsTab(vm: NovelViewModel, novelId: String, chapterId: String?) {
    val reports by vm.reports.collectAsStateWithLifecycle()
    val checkJob by vm.checkJob.collectAsStateWithLifecycle()
    val foreshadows by vm.foreshadows.collectAsStateWithLifecycle()
    val timeline by vm.timeline.collectAsStateWithLifecycle()
    val chapters by vm.chapters.collectAsStateWithLifecycle()
    val busy by vm.busy.collectAsStateWithLifecycle()
    var sub by remember { mutableStateOf(0) }
    var showForeshadow by remember { mutableStateOf(false) }
    var showTimeline by remember { mutableStateOf(false) }
    var fTitle by remember { mutableStateOf("") }
    var tTitle by remember { mutableStateOf("") }
    var tTime by remember { mutableStateOf("") }

    LaunchedEffect(novelId) { vm.loadPhase2(novelId) }

    Column {
        Row(Modifier.fillMaxWidth().padding(horizontal = 10.dp, vertical = 6.dp), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            listOf("连贯性", "常识审查", "伏笔", "时间线", "摘要").forEachIndexed { i, label ->
                FilterChip(selected = sub == i, onClick = { sub = i }, label = { Text(label) })
            }
        }
        LazyColumn(
            modifier = Modifier.weight(1f),
            contentPadding = androidx.compose.foundation.layout.PaddingValues(12.dp, 6.dp, 12.dp, 32.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            when (sub) {
                0 -> {
                    item {
                        Column {
                            Row(verticalAlignment = Alignment.CenterVertically) {
                                Text("检查先出报告；可逐条点「AI 处理」或整份修订：涉及正文会生成新版本，涉及设定/大纲会直接改文档。", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.weight(1f))
                                Button(enabled = !busy, onClick = { vm.runConsistencyCheck(novelId, chapterId) }) {
                                    Text(if (checkJob?.isActive == true && checkJob?.kind == "check") "检查中…" else "检查")
                                }
                            }
                            checkJob?.let { job ->
                                val visible = job.isActive || job.status == "failed" || (job.kind == "fix" && (job.status == "done" || job.isActive))
                                if (visible) {
                                    Spacer(Modifier.height(6.dp))
                                    JobProgressCard(job)
                                }
                            }
                        }
                    }
                    val normal = reports.filter { it.scope != "commonsense" }
                    if (normal.isEmpty()) item { EmptyState("还没有检查报告", "点「检查」让 AI 对照企划、人物、大纲与伏笔审一遍") }
                    items(normal, key = { it.id }) { r -> ReportCard(r, vm, novelId, busy) }
                }
                1 -> {
                    item {
                        Column {
                            Text("常识与逻辑七维专项审查：物件、现实生活、人物行为、时间、空间、因果、人物认知。只出报告；逐项确认后才能进入修订，未确认绝不改正式正文。", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                            Spacer(Modifier.height(6.dp))
                            var selectedChapter by remember(novelId) { mutableStateOf(chapterId) }
                            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                                chapters.filter { it.currentVersionId != null }.takeLast(6).forEach { c ->
                                    FilterChip(
                                        selected = selectedChapter == c.id,
                                        onClick = { selectedChapter = c.id },
                                        label = { Text("第${c.chapterNo}章") },
                                    )
                                }
                            }
                            Spacer(Modifier.height(6.dp))
                            Button(enabled = !busy && selectedChapter != null, onClick = { vm.runCommonsenseReview(novelId, selectedChapter) }) {
                                Text(if (busy) "审查中…" else "开始七维审查")
                            }
                        }
                    }
                    val csReports = reports.filter { it.scope == "commonsense" }
                    if (csReports.isEmpty()) item { EmptyState("还没有七维审查报告", "选一章，点「开始七维审查」") }
                    items(csReports, key = { it.id }) { r -> CommonsenseReportCard(r, vm, novelId, busy) }
                }
                2 -> {
                    item {
                        SectionTitle("伏笔（${foreshadows.size}）", action = {
                            TextButton(onClick = { showForeshadow = true }) { Text("记一条") }
                        })
                    }
                    if (foreshadows.isEmpty()) item { EmptyState("还没有伏笔", "AI 写作时会自动提取候选，也可以自己记") }
                    items(foreshadows, key = { it.id }) { f -> ForeshadowCard(f, vm, novelId) }
                }
                3 -> {
                    item {
                        SectionTitle("时间线（${timeline.size}）", action = {
                            TextButton(onClick = { showTimeline = true }) { Text("加事件") }
                        })
                    }
                    if (timeline.isEmpty()) item { EmptyState("还没有时间线", "写章后自动提取事件，也可以手动补") }
                    items(timeline, key = { it.id }) { e -> TimelineCard(e) }
                }
                4 -> {
                    item { SectionTitle("自动摘要", action = null) }
                    item { Text("生成结构化摘要，并同步新伏笔与时间线候选；只更新版本摘要，不动正文。", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant) }
                    items(chapters, key = { it.id }) { c ->
                        NovelCard {
                            Row(verticalAlignment = Alignment.CenterVertically) {
                                Column(Modifier.weight(1f)) {
                                    Text("第 ${c.chapterNo} 章 ${c.title ?: ""}", style = MaterialTheme.typography.titleSmall)
                                    Text("${c.wordCount} 字 · ${chapterStatusLabel(c.status)}", style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                                }
                                TextButton(enabled = !busy && c.currentVersionId != null, onClick = { vm.summarizeChapter(novelId, c.id) }) { Text("生成摘要") }
                            }
                        }
                    }
                }
            }
        }
    }

    if (showForeshadow) {
        AlertDialog(
            onDismissRequest = { showForeshadow = false },
            title = { Text("记一条伏笔") },
            text = {
                Column {
                    OutlinedTextField(value = fTitle, onValueChange = { fTitle = it }, label = { Text("伏笔内容") }, modifier = Modifier.fillMaxWidth())
                    Spacer(Modifier.height(6.dp))
                    Text("之后可以在卡片上标成已回收或放弃。", style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                }
            },
            confirmButton = {
                TextButton(enabled = fTitle.isNotBlank(), onClick = {
                    vm.addForeshadow(novelId, fTitle.trim(), null)
                    fTitle = ""
                    showForeshadow = false
                }) { Text("保存") }
            },
            dismissButton = { TextButton(onClick = { showForeshadow = false }) { Text("取消") } },
        )
    }
    if (showTimeline) {
        AlertDialog(
            onDismissRequest = { showTimeline = false },
            title = { Text("加时间线事件") },
            text = {
                Column {
                    OutlinedTextField(value = tTitle, onValueChange = { tTitle = it }, label = { Text("发生了什么") }, modifier = Modifier.fillMaxWidth())
                    Spacer(Modifier.height(6.dp))
                    OutlinedTextField(value = tTime, onValueChange = { tTime = it }, label = { Text("时间标记（如 第三天夜里，可空）") }, modifier = Modifier.fillMaxWidth())
                }
            },
            confirmButton = {
                TextButton(enabled = tTitle.isNotBlank(), onClick = {
                    vm.addTimeline(novelId, tTitle.trim(), tTime.trim().ifBlank { null }, null)
                    tTitle = ""; tTime = ""
                    showTimeline = false
                }) { Text("保存") }
            },
            dismissButton = { TextButton(onClick = { showTimeline = false }) { Text("取消") } },
        )
    }
}

@Composable
private fun JobProgressCard(job: ConsistencyJobDto) {
    var now by remember(job.id) { mutableStateOf(System.currentTimeMillis()) }
    val startAt = remember(job.id) { System.currentTimeMillis() }
    LaunchedEffect(job.id, job.status) {
        while (job.isActive) {
            delay(500)
            now = System.currentTimeMillis()
        }
        now = System.currentTimeMillis()
    }
    val elapsed = ((now - startAt) / 1000L).coerceAtLeast(0L)
    NovelCard {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text(
                when {
                    job.kind == "fix" && job.status == "done" -> "AI 修订结果"
                    job.kind == "fix" -> "AI 修订进行中"
                    job.status == "failed" -> "检查失败"
                    else -> "连贯性检查进行中"
                },
                style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.SemiBold, modifier = Modifier.weight(1f),
            )
            Text("${job.progress.coerceIn(0, 100)}%", style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.primary)
        }
        Spacer(Modifier.height(6.dp))
        LinearProgressIndicator(
            progress = { if (job.isActive) (job.progress.coerceIn(4, 95)) / 100f else job.progress.coerceIn(0, 100) / 100f },
            modifier = Modifier.fillMaxWidth(),
        )
        Spacer(Modifier.height(6.dp))
        job.stage?.let { Text(it, style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.primary) }
        job.message?.let { Text(it, style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant) }
        when {
            job.isActive -> Text("已进行 ${elapsed} 秒，完成后会自动刷新报告", style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
            job.status == "failed" -> Text(job.error ?: "任务失败，可再点一次重试", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.error)
            job.status == "done" && job.kind == "fix" -> {
                val okChapters = job.result?.get("chapters")?.let { el ->
                    (el as? kotlinx.serialization.json.JsonArray)?.count { item ->
                        (item as? kotlinx.serialization.json.JsonObject)?.get("ok")?.toString() == "true"
                    }
                } ?: 0
                val skipped = job.result?.get("skipped")?.let { el ->
                    (el as? kotlinx.serialization.json.JsonArray)?.size
                } ?: 0
                val text = job.message ?: if (okChapters > 0) "已修订 $okChapters 章并生成新版本，旧版仍可在章节历史里回退" else "没有生成新版本"
                Text(text, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                if (okChapters == 0 && skipped > 0) Text("有 $skipped 条需手动处理：它们指向还没有正文的章节，已标成「需手动处理」，可补正文或忽略", style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
        }
    }
}

@Composable
private fun ReportCard(r: ConsistencyReportDto, vm: NovelViewModel, novelId: String, busy: Boolean) {
    val openCount = r.items.count { (it.status ?: "open") == "open" }
    val resolvedCount = r.items.count { it.status == "resolved" }
    val manualCount = r.items.count { it.status == "manual" }
    val ignoredCount = r.items.count { it.status == "ignored" }
    var pendingDelete by remember(r.id) { mutableStateOf<Int?>(null) }
    NovelCard {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Column(Modifier.weight(1f)) {
                Text("检查报告 · ${formatDayTime(r.createdAt)}", style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.SemiBold)
                val c = r.summary.counts
                Text("确定错误 ${c.error} · 高风险 ${c.highRisk} · 待确认 ${c.needsConfirm} · 建议 ${c.suggestion}", style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.primary)
                if (r.items.isNotEmpty()) {
                    val parts = buildList {
                        add("待处理 $openCount")
                        if (resolvedCount > 0) add("已处理 $resolvedCount")
                        if (manualCount > 0) add("需手动 $manualCount")
                        if (ignoredCount > 0) add("已忽略 $ignoredCount")
                    }
                    Text(parts.joinToString(" · "), style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                }
            }
            if (openCount > 0) {
                TextButton(enabled = !busy, onClick = { vm.fixConsistency(novelId, r.id, emptyList(), r.chapterId) }) { Text("AI 修订待处理") }
            }
        }
        r.summary.aiError?.let { Text("AI 审查未跑，只给了本地规则结果：$it", style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.error) }
        Spacer(Modifier.height(6.dp))
        if (r.items.isEmpty()) {
            Text("这次没发现明显矛盾。", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
        } else {
            r.items.forEachIndexed { idx, it ->
                ItemRow(
                    it = it,
                    busy = busy,
                    onFix = { vm.fixConsistency(novelId, r.id, listOf(idx), r.chapterId) },
                    onIgnore = { vm.markConsistencyItem(novelId, r.id, idx, "ignored") },
                    onReopen = { vm.markConsistencyItem(novelId, r.id, idx, "open") },
                    onResolve = { vm.markConsistencyItem(novelId, r.id, idx, "resolved") },
                    onDelete = { pendingDelete = idx },
                )
            }
        }
        pendingDelete?.let { idx ->
            AlertDialog(
                onDismissRequest = { pendingDelete = null },
                title = { Text("删除这条检查项？") },
                text = { Text("删除后这条不会再出现在报告里，正文和历史版本不受影响。") },
                confirmButton = {
                    TextButton(onClick = {
                        pendingDelete = null
                        vm.deleteConsistencyItem(novelId, r.id, idx)
                    }) { Text("删除", color = MaterialTheme.colorScheme.error) }
                },
                dismissButton = { TextButton(onClick = { pendingDelete = null }) { Text("取消") } },
            )
        }
    }
}

@Composable
private fun ItemRow(it: ConsistencyItemDto, busy: Boolean, onFix: () -> Unit, onIgnore: () -> Unit, onReopen: () -> Unit, onResolve: () -> Unit, onDelete: () -> Unit) {
    val status = it.status ?: "open"
    val label = when (it.level) {
        "error" -> "确定错误"
        "high_risk" -> "高风险疑点"
        "needs_confirm" -> "需你确认"
        else -> "普通建议"
    }
    Column(Modifier.padding(vertical = 4.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text(
                "$label · ${it.category ?: "连贯性"}${it.location?.let { " · $it" } ?: ""}",
                style = MaterialTheme.typography.labelSmall, fontWeight = FontWeight.SemiBold,
                color = if (status == "open") MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.onSurfaceVariant,
                modifier = Modifier.weight(1f),
            )
            when (status) {
                "resolved" -> Text("已处理", style = MaterialTheme.typography.labelSmall, fontWeight = FontWeight.SemiBold, color = MaterialTheme.colorScheme.primary)
                "manual" -> Text("需手动处理", style = MaterialTheme.typography.labelSmall, fontWeight = FontWeight.SemiBold, color = MaterialTheme.colorScheme.tertiary)
                "ignored" -> Text("已忽略", style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                else -> Text("待处理", style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.error)
            }
            IconButton(enabled = !busy, onClick = onDelete, modifier = Modifier.padding(start = 4.dp)) {
                Icon(Icons.Filled.Delete, "删除这条检查项", tint = MaterialTheme.colorScheme.error)
            }
        }
        Text(it.description, style = MaterialTheme.typography.bodySmall, color = if (status == "ignored" || status == "resolved") MaterialTheme.colorScheme.onSurfaceVariant else MaterialTheme.colorScheme.onSurface)
        it.suggestion?.takeIf { it.isNotBlank() }?.let {
            Text("建议：$it", style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
        when (status) {
            "resolved" -> {
                val docChanges = it.docChanges.orEmpty()
                if (docChanges.isNotEmpty()) {
                    Text("已处理 · 已修改 ${docChanges.size} 处设定/大纲", style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.primary)
                    docChanges.take(4).forEach { c ->
                        val label = c.label ?: c.target ?: "文档"
                        val newText = (c.new ?: "").replace("\n", " ").take(80)
                        Text("· $label：$newText", style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                    }
                } else {
                    val suffix = buildString {
                        it.handledChapterNo?.let { no -> append("第 $no 章 ") }
                        it.newVersionNo?.let { v -> append("v$v ") }
                    }.trim()
                    Text(if (suffix.isNotEmpty()) "已处理 · $suffix 已生成新版本，旧版可在章节历史回退" else "已处理 · 已生成新版本，旧版可在章节历史回退", style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.primary)
                }
            }
            "manual" -> Text("需手动处理：${it.manualReason ?: it.lastError ?: "这条没有可直接修订的正文"}", style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.tertiary)
            "open" -> it.lastError?.takeIf { it.isNotBlank() }?.let {
                Text("上次处理失败：$it", style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.error)
            }
        }
        when (status) {
            "open" -> Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.End) {
                TextButton(enabled = !busy, onClick = onIgnore) { Text("忽略") }
                TextButton(enabled = !busy, onClick = onFix) { Text("AI 处理") }
            }
            "manual" -> Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.End) {
                TextButton(enabled = !busy, onClick = onIgnore) { Text("忽略") }
                TextButton(enabled = !busy, onClick = onFix) { Text("AI 处理") }
                TextButton(enabled = !busy, onClick = onResolve) { Text("标为已处理") }
            }
            "ignored" -> Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.End) {
                TextButton(enabled = !busy, onClick = onReopen) { Text("恢复待处理") }
            }
        }
    }
}

@Composable
private fun ForeshadowCard(f: ForeshadowDto, vm: NovelViewModel, novelId: String) {
    NovelCard {
        Text(f.title, style = MaterialTheme.typography.titleSmall)
        f.detail?.let { Text(it, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant) }
        Row(verticalAlignment = Alignment.CenterVertically) {
            NovelStatusChip(f.status)
            Spacer(Modifier.weight(1f))
            if (f.status == "open") {
                TextButton(onClick = { vm.setForeshadowStatus(novelId, f.id, "resolved") }) { Text("已回收") }
                TextButton(onClick = { vm.setForeshadowStatus(novelId, f.id, "abandoned") }) { Text("放弃") }
            } else {
                TextButton(onClick = { vm.setForeshadowStatus(novelId, f.id, "open") }) { Text("重新打开") }
            }
        }
    }
}

@Composable
private fun TimelineCard(e: TimelineEventDto) {
    NovelCard {
        Text(listOfNotNull(e.eventTime, e.title).joinToString(" · "), style = MaterialTheme.typography.titleSmall)
        e.detail?.let { Text(it, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant) }
        e.chapterNo?.let { Text("第 $it 章", style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.primary) }
    }
}

/* ───────────── 常识与逻辑七维专项审查 ───────────── */

@Composable
private fun CommonsenseReportCard(r: ConsistencyReportDto, vm: NovelViewModel, novelId: String, busy: Boolean) {
    val confirmedIndices = r.items.mapIndexedNotNull { i, it -> if (it.status == "confirmed") i else null }
    NovelCard {
        Text("七维审查报告 · ${formatDayTime(r.createdAt)}", style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.SemiBold)
        if (r.summary.complete == false) {
            Text(
                "审查不完整：${r.summary.needsManual.joinToString("、")} 无法判断，请人工检查这几维，不要当作已审完。",
                style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.error,
            )
        }
        Spacer(Modifier.height(4.dp))
        r.summary.dimensionStatus.forEach { d ->
            val label = when (d.status) {
                "issues" -> "发现问题 ${d.itemCount} 条"
                "clear" -> "未发现问题"
                else -> "无法判断，需人工检查"
            }
            Text(
                "${d.dimension}：$label${d.note?.takeIf { it.isNotBlank() }?.let { "（$it）" } ?: ""}",
                style = MaterialTheme.typography.labelSmall,
                color = if (d.status == "unknown") MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.onSurfaceVariant,
            )
        }
        Spacer(Modifier.height(6.dp))
        if (r.items.isEmpty()) {
            Text("本章未发现七维问题。", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
        } else {
            r.items.forEachIndexed { idx, it ->
                Column(Modifier.padding(vertical = 4.dp)) {
                    Text(
                        "${it.dimension ?: it.category ?: "常识"} · ${it.location ?: ""} · ${it.severity ?: it.level}",
                        style = MaterialTheme.typography.labelSmall, fontWeight = FontWeight.SemiBold,
                        color = MaterialTheme.colorScheme.primary,
                    )
                    it.quote?.takeIf { q -> q.isNotBlank() }?.let {
                        Text("原文：「$it」", style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                    }
                    Text(it.description, style = MaterialTheme.typography.bodySmall)
                    it.impact?.takeIf { i -> i.isNotBlank() }?.let {
                        Text("影响：$it", style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                    }
                    it.suggestion?.takeIf { s -> s.isNotBlank() }?.let {
                        Text("建议：$it", style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                    }
                    when (it.status ?: "open") {
                        "confirmed" -> Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.End) {
                            Text("已确认", style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.primary)
                            TextButton(enabled = !busy, onClick = { vm.markConsistencyItem(novelId, r.id, idx, "open") }) { Text("撤销确认") }
                        }
                        "ignored" -> Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.End) {
                            Text("已忽略", style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                            TextButton(enabled = !busy, onClick = { vm.markConsistencyItem(novelId, r.id, idx, "open") }) { Text("恢复") }
                        }
                        "resolved" -> Text("已处理", style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.primary)
                        else -> Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.End) {
                            TextButton(enabled = !busy, onClick = { vm.markConsistencyItem(novelId, r.id, idx, "ignored") }) { Text("忽略") }
                            TextButton(enabled = !busy, onClick = { vm.markConsistencyItem(novelId, r.id, idx, "confirmed") }) { Text("确认属实") }
                        }
                    }
                }
            }
        }
        if (confirmedIndices.isNotEmpty()) {
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.End) {
                Button(enabled = !busy, onClick = { vm.fixConsistency(novelId, r.id, confirmedIndices, r.chapterId) }) {
                    Text("修订已确认的 ${confirmedIndices.size} 条")
                }
            }
            Text("只有已确认条目会进入修订；未确认条目不会改动正式正文。", style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
    }
}
