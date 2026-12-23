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
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilterChip
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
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
import com.myclaw.app.data.MemoryCharacterDto
import com.myclaw.app.data.MemoryEventDto
import com.myclaw.app.data.MemoryForeshadowDto
import com.myclaw.app.data.MemoryItemDto
import com.myclaw.app.data.MemoryJobDto
import com.myclaw.app.data.MemoryProposalDto
import com.myclaw.app.data.NovelMemoryUi
import com.myclaw.app.ui.EmptyState
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put

private val memoryTabs = listOf("总览", "人物", "时间线", "伏笔", "审核", "搜索")

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun NovelMemoryScreen(vm: NovelViewModel, onBack: () -> Unit) {
    var tab by remember { mutableStateOf(0) }
    var novelId by remember { mutableStateOf<String?>(null) }
    val novels by vm.novels.collectAsStateWithLifecycle()
    val overview by vm.memoryOverview.collectAsStateWithLifecycle()
    val characters by vm.memoryCharacters.collectAsStateWithLifecycle()
    val events by vm.memoryEvents.collectAsStateWithLifecycle()
    val foreshadowing by vm.memoryForeshadowing.collectAsStateWithLifecycle()
    val proposals by vm.memoryProposals.collectAsStateWithLifecycle()
    val conflicts by vm.memoryConflicts.collectAsStateWithLifecycle()
    val jobs by vm.memoryJobs.collectAsStateWithLifecycle()
    val loading by vm.memoryLoading.collectAsStateWithLifecycle()
    val busy by vm.busy.collectAsStateWithLifecycle()
    val searchResult by vm.memorySearch.collectAsStateWithLifecycle()
    var searchQuery by remember { mutableStateOf("") }
    var editing by remember { mutableStateOf<MemoryProposalDto?>(null) }

    LaunchedEffect(Unit) { vm.loadShelf() }
    LaunchedEffect(novels) {
        val id = novelId ?: novels.firstOrNull()?.id
        if (!id.isNullOrBlank() && id != novelId) {
            novelId = id
            vm.loadMemory(id)
        }
    }
    fun selectNovel(id: String) {
        novelId = id
        vm.clearMemorySearch()
        vm.loadMemory(id)
    }

    Scaffold(
        containerColor = MaterialTheme.colorScheme.background,
        topBar = {
            Column {
                TopAppBar(
                    title = { Text("长篇记忆") },
                    navigationIcon = { IconButton(onClick = onBack) { Icon(Icons.AutoMirrored.Filled.ArrowBack, "返回") } },
                )
                if (novels.size > 1) {
                    LazyRow(
                        modifier = Modifier.fillMaxWidth().padding(horizontal = 10.dp),
                        horizontalArrangement = Arrangement.spacedBy(6.dp),
                    ) {
                        items(novels, key = { it.id }) { n ->
                            FilterChip(
                                selected = n.id == novelId,
                                onClick = { selectNovel(n.id) },
                                label = { Text(n.title, maxLines = 1, overflow = TextOverflow.Ellipsis) },
                            )
                        }
                    }
                }
                LazyRow(
                    modifier = Modifier.fillMaxWidth().padding(horizontal = 10.dp),
                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                ) {
                    items(memoryTabs.size) { i ->
                        FilterChip(
                            selected = tab == i,
                            onClick = { tab = i },
                            label = { Text(memoryTabs[i], maxLines = 1) },
                        )
                    }
                }
            }
        },
    ) { pad ->
        Box(Modifier.fillMaxSize().padding(pad)) {
            val id = novelId
            if (id.isNullOrBlank()) {
                EmptyState("还没有小说", "先在书架新建一部小说，写完章节会自动提取记忆")
            } else when (tab) {
                0 -> MemoryOverviewTab(vm, id, overview, jobs, loading, busy, onRefresh = { vm.loadMemory(id) })
                1 -> MemoryCharactersTab(characters)
                2 -> MemoryEventsTab(events)
                3 -> MemoryForeshadowsTab(foreshadowing)
                4 -> MemoryReviewTab(vm, id, proposals, conflicts, busy, onEdit = { editing = it })
                else -> MemorySearchTab(vm, id, searchQuery, { searchQuery = it }, searchResult, loading)
            }
        }
    }

    editing?.let { p ->
        MemoryProposalEditDialog(
            proposal = p,
            busy = busy,
            onDismiss = { editing = null },
            onSave = { data ->
                novelId?.let { vm.modifyMemoryProposal(it, p.id, data) }
                editing = null
            },
        )
    }
}

@Composable
private fun MemoryOverviewTab(
    vm: NovelViewModel,
    novelId: String,
    overview: com.myclaw.app.data.MemoryOverviewDto,
    jobs: List<MemoryJobDto>,
    loading: Boolean,
    busy: Boolean,
    onRefresh: () -> Unit,
) {
    LazyColumn(
        modifier = Modifier.fillMaxSize(),
        contentPadding = androidx.compose.foundation.layout.PaddingValues(12.dp, 10.dp, 12.dp, 40.dp),
        verticalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        item {
            SectionTitle("记忆总览", action = {
                Row {
                    TextButton(onClick = onRefresh) { Text("刷新") }
                    TextButton(enabled = !busy, onClick = { vm.rebuildMemory(novelId) }) { Text("重建记忆") }
                }
            })
        }
        if (loading) item { Row(verticalAlignment = Alignment.CenterVertically) { CircularProgressIndicator(Modifier.height(18.dp)); Spacer(Modifier.height(4.dp)); Text(" 加载中…", style = MaterialTheme.typography.bodySmall) } }
        item { MemoryStatGrid(overview) }
        item {
            NovelCard {
                Text("记忆系统独立于模型，全部保存在本机；每条正式记忆都带章节来源与原文证据。修改旧章节时旧记忆只会标记为待核对，不会悄悄污染后续创作。", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
        }
        item { SectionTitle("提取任务（最近 ${jobs.size} 条）") }
        if (jobs.isEmpty()) item { EmptyState("还没有记忆任务", "保存或改写章节后会自动建立提取任务") }
        items(jobs.take(12), key = { it.id }) { job ->
            NovelCard {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Column(Modifier.weight(1f)) {
                        Text("${NovelMemoryUi.jobTypeLabel(job.jobType)} · ${NovelMemoryUi.jobStatusLabel(job.status)}", style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.SemiBold)
                        job.errorMessage?.takeIf { it.isNotBlank() }?.let {
                            Text(it, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.error, maxLines = 3, overflow = TextOverflow.Ellipsis)
                        }
                        if (job.retryCount > 0) Text("已重试 ${job.retryCount} 次", style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                    }
                    if (job.status == "failed" || job.status == "cancelled") {
                        TextButton(enabled = !busy, onClick = { vm.retryMemoryJob(novelId, job.id) }) { Text("重试") }
                    }
                }
            }
        }
    }
}

@Composable
private fun MemoryStatGrid(o: com.myclaw.app.data.MemoryOverviewDto) {
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            MemoryStatCard("记忆总量", "${o.total}", Modifier.weight(1f))
            MemoryStatCard("生效中", "${o.active}", Modifier.weight(1f))
            MemoryStatCard("人物", "${o.characters}", Modifier.weight(1f))
        }
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            MemoryStatCard("剧情事件", "${o.events}", Modifier.weight(1f))
            MemoryStatCard("世界设定", "${o.worldRules}", Modifier.weight(1f))
            MemoryStatCard("未回收伏笔", "${o.openForeshadowing}", Modifier.weight(1f))
        }
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            MemoryStatCard("待审核", "${o.pendingProposals}", Modifier.weight(1f))
            MemoryStatCard("待核对", "${o.staleItems}", Modifier.weight(1f))
            MemoryStatCard("记忆冲突", "${o.openConflicts}", Modifier.weight(1f))
        }
    }
}

@Composable
private fun MemoryStatCard(label: String, value: String, modifier: Modifier = Modifier) {
    NovelCard(modifier) {
        Text(value, style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.Bold, color = MaterialTheme.colorScheme.primary)
        Text(label, style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
    }
}

@Composable
private fun MemoryCharactersTab(characters: List<MemoryCharacterDto>) {
    var expanded by remember { mutableStateOf<String?>(null) }
    LazyColumn(
        modifier = Modifier.fillMaxSize(),
        contentPadding = androidx.compose.foundation.layout.PaddingValues(12.dp, 10.dp, 12.dp, 40.dp),
        verticalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        if (characters.isEmpty()) item { EmptyState("还没有人物记忆", "章节提取后会自动整理人物资料、当前状态、关系与历史变化") }
        items(characters, key = { it.name }) { c ->
            val open = expanded == c.name
            NovelCard(Modifier.clickable { expanded = if (open) null else c.name }) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Column(Modifier.weight(1f)) {
                        Text(c.name + (c.role?.let { " · $it" } ?: ""), style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.SemiBold)
                        val stateText = c.currentState.joinToString("；") { "${it.predicate ?: ""}：${NovelMemoryUi.valueText(it.value)}" }
                        if (stateText.isNotBlank()) Text("当前：$stateText", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant, maxLines = 2, overflow = TextOverflow.Ellipsis)
                        if (c.sourceChapters.isNotEmpty()) Text("来源章节：第 ${c.sourceChapters.joinToString("、")} 章", style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.primary)
                    }
                    Text(if (open) "收起" else "展开", style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.primary)
                }
                if (open) {
                    val profileText = NovelMemoryUi.valueText(c.profile).trim()
                    if (profileText.isNotBlank()) {
                        Spacer(Modifier.height(6.dp))
                        Text("基本资料（企划）", style = MaterialTheme.typography.labelLarge, fontWeight = FontWeight.SemiBold)
                        Text(profileText, style = MaterialTheme.typography.bodySmall)
                    }
                    if (c.basic.isNotEmpty()) {
                        Spacer(Modifier.height(6.dp))
                        Text("人物资料", style = MaterialTheme.typography.labelLarge, fontWeight = FontWeight.SemiBold)
                        c.basic.forEach { b ->
                            Text("· ${b.predicate ?: ""}：${NovelMemoryUi.valueText(b.value)}（第${b.chapterNo ?: "?"}章${if (b.status == "active") "" else " · ${NovelMemoryUi.statusLabel(b.status ?: "")}"}）", style = MaterialTheme.typography.bodySmall)
                        }
                    }
                    if (c.currentState.isNotEmpty()) {
                        Spacer(Modifier.height(6.dp))
                        Text("当前状态", style = MaterialTheme.typography.labelLarge, fontWeight = FontWeight.SemiBold)
                        c.currentState.forEach { s ->
                            Text("· ${s.predicate ?: ""}：${NovelMemoryUi.valueText(s.value)}（第${s.chapterNo ?: "?"}章${s.storyTime?.let { " · $it" } ?: ""}）", style = MaterialTheme.typography.bodySmall)
                        }
                    }
                    if (c.relations.isNotEmpty()) {
                        Spacer(Modifier.height(6.dp))
                        Text("人物关系", style = MaterialTheme.typography.labelLarge, fontWeight = FontWeight.SemiBold)
                        c.relations.forEach { r -> Text("· ${r.source} → ${r.relation} → ${r.target}（${NovelMemoryUi.statusLabel(r.status)}）", style = MaterialTheme.typography.bodySmall) }
                    }
                    if (c.knowledge.isNotEmpty()) {
                        Spacer(Modifier.height(6.dp))
                        Text("人物认知（谁知道什么）", style = MaterialTheme.typography.labelLarge, fontWeight = FontWeight.SemiBold)
                        c.knowledge.forEach { k -> Text("· ${NovelMemoryUi.valueText(k.value)}（第${k.chapterNo ?: "?"}章）", style = MaterialTheme.typography.bodySmall) }
                    }
                    if (c.history.isNotEmpty()) {
                        Spacer(Modifier.height(6.dp))
                        Text("历史变化", style = MaterialTheme.typography.labelLarge, fontWeight = FontWeight.SemiBold)
                        c.history.forEach { h ->
                            Text("· 第${h.chapterNo ?: "?"}章 ${h.predicate ?: ""}：${NovelMemoryUi.valueText(h.value)}【${NovelMemoryUi.statusLabel(h.status)}】", style = MaterialTheme.typography.bodySmall)
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun MemoryEventsTab(events: List<MemoryEventDto>) {
    LazyColumn(
        modifier = Modifier.fillMaxSize(),
        contentPadding = androidx.compose.foundation.layout.PaddingValues(12.dp, 10.dp, 12.dp, 40.dp),
        verticalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        item { SectionTitle("事件时间线（${events.size}）") }
        if (events.isEmpty()) item { EmptyState("还没有事件记忆", "写章后自动提取；故事时间判断不出的会明确标为未知") }
        items(events, key = { it.id }) { e ->
            NovelCard {
                Text(e.title ?: "未命名事件", style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.SemiBold)
                Text(NovelMemoryUi.eventTimeLabel(e.storyTime, e.storyTimeUnknown), style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.primary)
                val src = e.chapterNo?.let { "来源：第 $it 章" } ?: "来源章节未知"
                Text(src, style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                if (e.participants.isNotEmpty()) Text("参与人物：${e.participants.joinToString("、")}", style = MaterialTheme.typography.bodySmall)
                e.location?.let { Text("地点：$it", style = MaterialTheme.typography.bodySmall) }
                e.result?.let { Text("结果：$it", style = MaterialTheme.typography.bodySmall) }
                e.detail?.takeIf { it.isNotBlank() }?.let { Text(it, style = MaterialTheme.typography.bodySmall) }
                e.evidenceText?.takeIf { it.isNotBlank() }?.let {
                    Spacer(Modifier.height(4.dp))
                    Text("原文证据：$it", style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant, maxLines = 3, overflow = TextOverflow.Ellipsis)
                }
            }
        }
    }
}

@Composable
private fun MemoryForeshadowsTab(list: List<MemoryForeshadowDto>) {
    LazyColumn(
        modifier = Modifier.fillMaxSize(),
        contentPadding = androidx.compose.foundation.layout.PaddingValues(12.dp, 10.dp, 12.dp, 40.dp),
        verticalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        item { SectionTitle("伏笔管理（${list.size}）") }
        if (list.isEmpty()) item { EmptyState("还没有伏笔记忆", "章节提取时会记录新埋设、推进与回收的伏笔") }
        items(list, key = { it.id }) { f ->
            NovelCard {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Text(f.title ?: "未命名伏笔", style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.SemiBold, modifier = Modifier.weight(1f))
                    Text(f.statusLabel ?: f.status, style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.primary)
                }
                Text(
                    "首次出现：${f.firstChapterNo?.let { "第 $it 章" } ?: "未知"} · 关联章节：${if (f.relatedChapters.isEmpty()) "无" else f.relatedChapters.joinToString("、") { "第${it}章" }}",
                    style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
                if (f.needsPayoff) Text("尚未回收，写后续章节时需要留意", style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.error)
                f.detail?.takeIf { it.isNotBlank() }?.let { Text(it, style = MaterialTheme.typography.bodySmall) }
                f.evidenceText?.takeIf { it.isNotBlank() }?.let {
                    Text("原文证据：$it", style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant, maxLines = 3, overflow = TextOverflow.Ellipsis)
                }
            }
        }
    }
}

@Composable
private fun MemoryReviewTab(
    vm: NovelViewModel,
    novelId: String,
    proposals: List<MemoryProposalDto>,
    conflicts: List<com.myclaw.app.data.MemoryConflictDto>,
    busy: Boolean,
    onEdit: (MemoryProposalDto) -> Unit,
) {
    val pending = proposals.filter { it.reviewStatus == "pending" }
    val reviewed = proposals.filter { it.reviewStatus != "pending" }.take(10)
    val openConflicts = conflicts.filter { it.status == "open" }
    LazyColumn(
        modifier = Modifier.fillMaxSize(),
        contentPadding = androidx.compose.foundation.layout.PaddingValues(12.dp, 10.dp, 12.dp, 40.dp),
        verticalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        item { SectionTitle("待审核的记忆变更（${pending.size}）", action = {
            TextButton(enabled = !busy, onClick = { vm.rebuildMemory(novelId) }) { Text("重建记忆") }
        }) }
        if (pending.isEmpty()) item { EmptyState("没有待审核的变更", "中风险与高风险记忆、证据不足的推断都会停在这里等你确认") }
        items(pending, key = { it.id }) { p ->
            MemoryProposalCard(p, busy, vm, novelId, onEdit)
        }
        item { SectionTitle("记忆冲突（待处理 ${openConflicts.size}）") }
        if (openConflicts.isEmpty()) item { EmptyState("没有未解决的冲突", "新章节与旧设定不一致时会生成冲突记录，旧记忆不会被自动废弃") }
        items(openConflicts, key = { it.id }) { c ->
            NovelCard {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Text("冲突 · ${NovelMemoryUi.riskLabel(c.severity)}", style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.SemiBold, modifier = Modifier.weight(1f))
                }
                c.description?.let { Text(it, style = MaterialTheme.typography.bodySmall) }
                c.memory?.let { Text("原有记忆：${it.subjectId ?: ""}·${it.predicate ?: ""}：${NovelMemoryUi.valueText(it.value)}（第${it.sourceChapterNo ?: "?"}章）", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant) }
                c.conflictingMemory?.let { Text("新记忆：${it.subjectId ?: ""}·${it.predicate ?: ""}：${NovelMemoryUi.valueText(it.value)}（第${it.sourceChapterNo ?: "?"}章）", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant) }
            }
        }
        if (reviewed.isNotEmpty()) item { SectionTitle("最近已处理") }
        items(reviewed, key = { it.id }) { p ->
            NovelCard {
                Text("${NovelMemoryUi.operationLabel(p.operation)} · ${NovelMemoryUi.reviewStatusLabel(p.reviewStatus)} · ${NovelMemoryUi.riskLabel(p.riskLevel)}", style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
                val data = p.proposedData
                Text("${data.str("subject")}${data.str("predicate").let { if (it.isBlank()) "" else "·$it" }}：${NovelMemoryUi.valueText(data["value"])}", style = MaterialTheme.typography.bodySmall)
            }
        }
    }
}

@Composable
private fun MemoryProposalCard(
    p: MemoryProposalDto,
    busy: Boolean,
    vm: NovelViewModel,
    novelId: String,
    onEdit: (MemoryProposalDto) -> Unit,
) {
    val data = p.proposedData
    NovelCard {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text(NovelMemoryUi.operationLabel(p.operation), style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.SemiBold, modifier = Modifier.weight(1f))
            Text(NovelMemoryUi.riskLabel(p.riskLevel), style = MaterialTheme.typography.labelMedium, color = when (p.riskLevel) {
                "high" -> MaterialTheme.colorScheme.error
                "medium" -> MaterialTheme.colorScheme.primary
                else -> MaterialTheme.colorScheme.onSurfaceVariant
            })
        }
        p.sourceChapterNo?.let { Text("来源：第 $it 章 · ${NovelMemoryUi.typeLabel(data.str("type"))}", style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant) }
        p.conflictReason?.takeIf { it.isNotBlank() }?.let {
            Spacer(Modifier.height(4.dp))
            Text("理由/冲突说明：$it", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.error)
        }
        p.existing?.let { e ->
            Spacer(Modifier.height(4.dp))
            Text("原有记忆：${e.subjectId ?: ""}·${e.predicate ?: ""}：${NovelMemoryUi.valueText(e.value)}", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
            e.evidenceText?.takeIf { it.isNotBlank() }?.let { Text("证据：$it", style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant, maxLines = 2, overflow = TextOverflow.Ellipsis) }
        }
        Spacer(Modifier.height(4.dp))
        val subject = data.str("subject")
        val predicate = data.str("predicate")
        val value = NovelMemoryUi.valueText(data["value"])
        Text("${if (p.operation == "invalidate") "拟失效" else "拟变更"}：${subject.ifBlank { p.candidate?.subjectId ?: "" }}${if (predicate.isBlank()) "" else "·$predicate"}：${value.ifBlank { NovelMemoryUi.valueText(p.candidate?.value) }}", style = MaterialTheme.typography.bodySmall)
        val evidence = data.str("evidence_text").ifBlank { p.candidate?.evidenceText ?: "" }
        if (evidence.isNotBlank()) Text("原文证据：$evidence", style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant, maxLines = 3, overflow = TextOverflow.Ellipsis)
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.End) {
            TextButton(enabled = !busy, onClick = { onEdit(p) }) { Text("修改") }
            TextButton(enabled = !busy, onClick = { vm.rejectMemoryProposal(novelId, p.id) }) { Text("拒绝") }
            Button(enabled = !busy, onClick = { vm.acceptMemoryProposal(novelId, p.id) }) { Text("接受") }
        }
    }
}

@Composable
private fun MemoryProposalEditDialog(
    proposal: MemoryProposalDto,
    busy: Boolean,
    onDismiss: () -> Unit,
    onSave: (JsonObject) -> Unit,
) {
    val data = proposal.proposedData
    var subject by remember { mutableStateOf(data.str("subject").ifBlank { proposal.candidate?.subjectId ?: "" }) }
    var predicate by remember { mutableStateOf(data.str("predicate").ifBlank { proposal.candidate?.predicate ?: "" }) }
    var value by remember { mutableStateOf(NovelMemoryUi.valueText(data["value"]).ifBlank { NovelMemoryUi.valueText(proposal.candidate?.value) }) }
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text("手动修改后接受") },
        text = {
            Column(Modifier.heightIn(max = 420.dp)) {
                OutlinedTextField(value = subject, onValueChange = { subject = it }, label = { Text("主体") }, modifier = Modifier.fillMaxWidth())
                Spacer(Modifier.height(6.dp))
                OutlinedTextField(value = predicate, onValueChange = { predicate = it }, label = { Text("谓词 / 属性") }, modifier = Modifier.fillMaxWidth())
                Spacer(Modifier.height(6.dp))
                OutlinedTextField(value = value, onValueChange = { value = it }, label = { Text("内容") }, modifier = Modifier.fillMaxWidth(), minLines = 3)
                Spacer(Modifier.height(6.dp))
                Text("保存后会按修改后的内容接受这条提案并更新记忆。", style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
        },
        confirmButton = {
            TextButton(enabled = !busy && subject.isNotBlank(), onClick = {
                onSave(buildJsonObject {
                    put("subject", subject.trim())
                    put("predicate", predicate.trim())
                    put("value", value.trim())
                })
            }) { Text("保存并接受") }
        },
        dismissButton = { TextButton(onClick = onDismiss) { Text("取消") } },
    )
}

@Composable
private fun MemorySearchTab(
    vm: NovelViewModel,
    novelId: String,
    query: String,
    onQuery: (String) -> Unit,
    result: com.myclaw.app.data.MemorySearchResponse?,
    loading: Boolean,
) {
    LazyColumn(
        modifier = Modifier.fillMaxSize(),
        contentPadding = androidx.compose.foundation.layout.PaddingValues(12.dp, 10.dp, 12.dp, 40.dp),
        verticalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        item {
            SectionTitle("记忆搜索")
            Row(verticalAlignment = Alignment.CenterVertically) {
                OutlinedTextField(value = query, onValueChange = onQuery, label = { Text("自然语言搜索") }, modifier = Modifier.weight(1f), singleLine = true)
                Spacer(Modifier.height(4.dp))
                TextButton(enabled = !loading && query.isNotBlank(), onClick = { vm.searchMemory(novelId, query) }) { Text("搜索") }
            }
        }
        item {
            LazyRow(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                items(listOf("还有哪些伏笔没有回收？", "主角第一次出现在哪里？", "哪些人物知道真相？")) { q ->
                    FilterChip(selected = false, onClick = { onQuery(q); vm.searchMemory(novelId, q) }, label = { Text(q, maxLines = 1) })
                }
            }
        }
        if (result == null) {
            item { EmptyState("输入一句话查记忆", "例如：艾琳第一次出现在哪里？主角什么时候知道皇帝遇刺的真相？还有哪些伏笔没有回收？") }
        } else {
            item { Text(result.note ?: "搜索结果", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant) }
            if (result.items.isEmpty()) item { EmptyState("没有找到相关记忆", "换个说法，或先把相关章节保存并提取记忆") }
            items(result.items, key = { it.id }) { it -> MemoryItemCard(it) }
        }
    }
}

@Composable
private fun MemoryItemCard(it: MemoryItemDto) {
    NovelCard {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text("${it.subjectId ?: ""}${it.predicate?.let { p -> "·$p" } ?: ""}", style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.SemiBold, modifier = Modifier.weight(1f))
            Text("${NovelMemoryUi.typeLabel(it.type)} · ${NovelMemoryUi.statusLabel(it.status)}", style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.primary)
        }
        val valText = NovelMemoryUi.valueText(it.value)
        if (valText.isNotBlank()) Text(valText, style = MaterialTheme.typography.bodySmall)
        Text("来源：${it.sourceChapterNo?.let { n -> "第 $n 章" } ?: "未知"} · 置信度 ${(it.confidence * 100).toInt()}%", style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
        it.evidenceText?.takeIf { e -> e.isNotBlank() }?.let { e ->
            Text("原文证据：$e", style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant, maxLines = 3, overflow = TextOverflow.Ellipsis)
        }
    }
}

private fun JsonObject.str(key: String): String {
    val e = this[key] ?: return ""
    return when (e) {
        is JsonPrimitive -> e.content
        else -> NovelMemoryUi.valueText(e)
    }
}
