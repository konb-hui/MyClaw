package com.myclaw.app.ui.novel

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material3.Button
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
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
import androidx.compose.ui.draw.clip
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.myclaw.app.NovelViewModel
import com.myclaw.app.data.CompareRequest
import com.myclaw.app.data.GrowthOverviewDto
import com.myclaw.app.ui.EmptyState
import com.myclaw.app.ui.formatDayTime

private val tabs = listOf("成长总览", "质量评估", "Skill 自测", "模型对比", "后台整理")

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun NovelGrowthScreen(
    vm: NovelViewModel,
    onBack: () -> Unit,
) {
    var tab by remember { mutableStateOf(0) }
    var novelId by remember { mutableStateOf<String?>(null) }
    val novels by vm.novels.collectAsStateWithLifecycle()
    val busy by vm.busy.collectAsStateWithLifecycle()
    val growth by vm.growth.collectAsStateWithLifecycle()
    val snapshots by vm.growthSnapshots.collectAsStateWithLifecycle()
    val reports by vm.qualityReports.collectAsStateWithLifecycle()
    val skillSuite by vm.skillTestSuite.collectAsStateWithLifecycle()
    val skillAll by vm.skillTestAll.collectAsStateWithLifecycle()
    val skillHistory by vm.skillTestHistory.collectAsStateWithLifecycle()
    val comparisons by vm.comparisons.collectAsStateWithLifecycle()
    val dreams by vm.dreamingLogs.collectAsStateWithLifecycle()
    val chapters by vm.chapters.collectAsStateWithLifecycle()

    LaunchedEffect(Unit) { vm.loadShelf() }
    LaunchedEffect(novels) {
        val id = novelId ?: novels.firstOrNull()?.id
        if (!id.isNullOrBlank() && id != novelId) {
            novelId = id
            vm.openNovel(id)
            vm.loadPhase4(id)
        }
    }
    fun selectNovel(id: String) {
        novelId = id
        vm.openNovel(id)
        vm.loadPhase4(id)
    }

    Scaffold(
        containerColor = MaterialTheme.colorScheme.background,
        topBar = {
            Column {
                TopAppBar(
                    title = { Text("持续成长") },
                    navigationIcon = {
                        IconButton(onClick = onBack) { Icon(Icons.AutoMirrored.Filled.ArrowBack, "返回") }
                    },
                )
                if (novels.size > 1) {
                    Row(
                        Modifier.fillMaxWidth().padding(horizontal = 10.dp),
                        horizontalArrangement = Arrangement.spacedBy(6.dp),
                    ) {
                        novels.take(6).forEach { n ->
                            FilterChip(
                                selected = n.id == novelId,
                                onClick = { selectNovel(n.id) },
                                label = { Text(n.title, maxLines = 1, overflow = TextOverflow.Ellipsis) },
                            )
                        }
                    }
                }
                Row(
                    Modifier.fillMaxWidth().padding(horizontal = 10.dp),
                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                ) {
                    tabs.forEachIndexed { i, label ->
                        FilterChip(
                            selected = tab == i,
                            onClick = { tab = i },
                            label = { Text(label, maxLines = 1) },
                        )
                    }
                }
                Spacer(Modifier.height(4.dp))
            }
        },
    ) { pad ->
        LazyColumn(
            modifier = Modifier.fillMaxSize().padding(pad).padding(horizontal = 14.dp),
            verticalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            val activeNovelId = novelId.orEmpty()
            item { Spacer(Modifier.height(4.dp)) }
            if (novelId == null) {
                item { EmptyState("还没有小说", "先去书架建一部吧") }
            }
            when (tab) {
                0 -> item {
                    GrowthOverviewTab(growth, snapshots, busy, onSnapshot = { vm.saveGrowthSnapshot(activeNovelId) })
                }
                1 -> item {
                    QualityTab(
                        chapters.map { it.id to (it.title ?: "第 ${it.chapterNo} 章") },
                        reports, busy,
                        onEvaluate = { vm.evaluateQuality(activeNovelId, it) },
                    )
                }
                2 -> item {
                    SkillTestTab(skillAll, skillSuite, skillHistory, busy,
                        onRunAll = { vm.runAllSkillTests() },
                        onRunOne = { vm.runSkillTestSuite(it) },
                    )
                }
                3 -> item {
                    CompareTab(
                        chapters.map { it.id to (it.title ?: "第 ${it.chapterNo} 章") },
                        comparisons, busy,
                        onCompare = { vm.compareModels(activeNovelId, it) },
                        onSelect = { cid, itemId -> vm.selectComparison(activeNovelId, cid, itemId, true) },
                    )
                }
                4 -> item {
                    DreamingTab(dreams, busy, onRun = { vm.runDreaming(activeNovelId) })
                }
            }
            item { Spacer(Modifier.height(24.dp)) }
        }
    }
}

@Composable
private fun CardBox(content: @Composable ColumnScope.() -> Unit) {
    Card(
        modifier = Modifier.fillMaxWidth(),
        shape = RoundedCornerShape(12.dp),
        colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.45f)),
    ) { Column(Modifier.fillMaxWidth().padding(14.dp)) { content() } }
}

@Composable
private fun SectionTitle(text: String) {
    Text(text, style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.SemiBold)
    Spacer(Modifier.height(6.dp))
}

@Composable
private fun GrowthOverviewTab(
    g: GrowthOverviewDto,
    snapshots: List<com.myclaw.app.data.GrowthSnapshotDto>,
    busy: Boolean,
    onSnapshot: () -> Unit,
) {
    CardBox {
        SectionTitle("长期成长记录")
        val cells = listOf(
            "章节" to "${g.chapters}", "总字数" to "${g.totalChars}",
            "版本" to "${g.versions}", "批注" to "${g.annotations}",
            "反馈" to "${g.feedbackTotal}", "技法卡" to "${g.techniques}",
            "质量均分" to (g.qualityAvg?.toString() ?: "—"),
            "Skill 均分" to (g.skillTestAvg?.toString() ?: "—"),
            "整理次数" to "${g.dreamingCount}", "模型对比" to "${g.comparisonCount}",
        )
        for (row in cells.chunked(2)) {
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                for ((k, v) in row) {
                    Column(Modifier.weight(1f)) {
                        Text(k, style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
                        Text(v, style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.Bold)
                    }
                }
            }
            Spacer(Modifier.height(8.dp))
        }
        if (g.qualityTrend.isNotEmpty()) {
            Text("质量趋势：${g.qualityTrend.joinToString(" → ") { it.toString().trim('{', '}').take(40) }}",
                style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant,
                maxLines = 2, overflow = TextOverflow.Ellipsis)
            Spacer(Modifier.height(8.dp))
        }
        Button(onClick = onSnapshot, enabled = !busy) { Text("记一次成长快照") }
    }
    CardBox {
        SectionTitle("历史快照（${snapshots.size}）")
        if (snapshots.isEmpty()) EmptyState("还没有快照", "点上面记一次")
        else snapshots.take(12).forEach { s ->
            Text("${formatDayTime(s.createdAt)} · ${s.stats.chapters} 章 / ${s.stats.totalChars} 字 / 质量 ${s.stats.qualityAvg ?: "—"}",
                style = MaterialTheme.typography.bodySmall)
            Spacer(Modifier.height(4.dp))
        }
    }
}

@Composable
private fun QualityTab(
    chapters: List<Pair<String, String>>,
    reports: List<com.myclaw.app.data.QualityReportDto>,
    busy: Boolean,
    onEvaluate: (String) -> Unit,
) {
    var selected by remember { mutableStateOf<String?>(null) }
    val cid = selected ?: chapters.firstOrNull()?.first.orEmpty()
    CardBox {
        SectionTitle("写作质量评估")
        Text("只出评估报告，不改动正文。", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
        Spacer(Modifier.height(8.dp))
        if (chapters.isEmpty()) Text("还没有章节")
        else {
            chapters.forEach { (id, title) ->
                Row(
                    Modifier.fillMaxWidth().clip(RoundedCornerShape(8.dp))
                        .clickable { selected = id }.padding(vertical = 6.dp, horizontal = 8.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Text(if (id == cid) "● $title" else "○ $title", maxLines = 1, overflow = TextOverflow.Ellipsis)
                }
            }
            Spacer(Modifier.height(8.dp))
            Button(onClick = { onEvaluate(cid) }, enabled = !busy && cid.isNotBlank()) { Text("评估这一章") }
        }
    }
    CardBox {
        SectionTitle("评估报告（${reports.size}）")
        if (reports.isEmpty()) EmptyState("还没有评估记录", "选一章点评估")
        else reports.take(15).forEach { r ->
            Text("${formatDayTime(r.createdAt)} · 综合 ${r.overall} 分 · ${r.mode}", fontWeight = FontWeight.SemiBold)
            if (r.dimensions.isNotEmpty()) {
                Text(r.dimensions.entries.joinToString(" / ") { "${it.key} ${it.value}" },
                    style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
            r.issues.forEach { Text("问题：$it", style = MaterialTheme.typography.bodySmall) }
            r.suggestions.forEach { Text("建议：$it", style = MaterialTheme.typography.bodySmall) }
            Spacer(Modifier.height(10.dp))
        }
    }
}

@Composable
private fun SkillTestTab(
    all: com.myclaw.app.data.SkillTestAllResultDto?,
    suite: com.myclaw.app.data.SkillTestRunDto?,
    history: List<com.myclaw.app.data.SkillTestRunDto>,
    busy: Boolean,
    onRunAll: () -> Unit,
    onRunOne: (String) -> Unit,
) {
    var skill by remember { mutableStateOf("chapter-writer") }
    CardBox {
        SectionTitle("Skill 自动测试")
        Text("检查安装、执行步骤、权限与验收依据，可对比改进前后。",
            style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
        Spacer(Modifier.height(8.dp))
        Button(onClick = onRunAll, enabled = !busy) { Text("跑全部已装 Skill") }
        Spacer(Modifier.height(8.dp))
        OutlinedTextField(value = skill, onValueChange = { skill = it }, label = { Text("单个 Skill 名") }, singleLine = true, modifier = Modifier.fillMaxWidth())
        Spacer(Modifier.height(6.dp))
        TextButton(onClick = { onRunOne(skill.trim()) }, enabled = !busy && skill.isNotBlank()) { Text("测试这一个") }
        if (all != null) {
            Text("全量：${all.passed}/${all.total} 通过，均分 ${all.avgScore}", fontWeight = FontWeight.SemiBold)
            all.results.forEach { r ->
                Text("${r.skillName} · ${if (r.passed) "通过" else "未过"} · ${r.score} 分", style = MaterialTheme.typography.bodySmall)
            }
        }
    }
    CardBox {
        SectionTitle("最近检查")
        val list = suite?.let { listOf(it) + history.filter { h -> h.id != it.id } } ?: history
        if (list.isEmpty()) EmptyState("还没跑过测试", "点上面跑一次")
        else list.take(10).forEach { r ->
            Text("${formatDayTime(r.createdAt)} · ${r.skillName} · ${if (r.passed) "通过" else "未过"} · ${r.score} 分", fontWeight = FontWeight.SemiBold)
            r.checks.filter { !it.ok }.forEach { c -> Text("✗ ${c.name}：${c.detail ?: ""}", style = MaterialTheme.typography.bodySmall) }
            Spacer(Modifier.height(6.dp))
        }
    }
}

@Composable
private fun CompareTab(
    chapters: List<Pair<String, String>>,
    comparisons: List<com.myclaw.app.data.ComparisonDto>,
    busy: Boolean,
    onCompare: (CompareRequest) -> Unit,
    onSelect: (String, String) -> Unit,
) {
    var models by remember { mutableStateOf("") }
    var prompt by remember { mutableStateOf("") }
    var chapterId by remember { mutableStateOf<String?>(null) }
    val cid = chapterId ?: chapters.firstOrNull()?.first
    CardBox {
        SectionTitle("多模型写作对比")
        Text("复用当前创作通道，只切换模型名；不另开后台，采用结果需你点确认。",
            style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
        Spacer(Modifier.height(8.dp))
        if (chapters.isNotEmpty()) {
            Text("关联章节：${chapters.first { it.first == cid }.second}", style = MaterialTheme.typography.bodySmall)
            chapters.take(6).forEach { (id, title) ->
                TextButton(onClick = { chapterId = id }) { Text(if (id == cid) "● $title" else "○ $title") }
            }
        }
        OutlinedTextField(value = models, onValueChange = { models = it },
            label = { Text("候选模型名，逗号分隔（最多 4 个）") }, singleLine = true, modifier = Modifier.fillMaxWidth())
        Spacer(Modifier.height(6.dp))
        OutlinedTextField(value = prompt, onValueChange = { prompt = it },
            label = { Text("试写要求（留空则按章节大纲）") }, minLines = 2, modifier = Modifier.fillMaxWidth())
        Spacer(Modifier.height(6.dp))
        Button(
            onClick = {
                onCompare(CompareRequest(
                    chapterId = cid,
                    models = models.split(",", "，").map { it.trim() }.filter { it.isNotEmpty() },
                    prompt = prompt.trim().ifBlank { null },
                ))
            },
            enabled = !busy && models.isNotBlank(),
        ) { Text("开始对比") }
    }
    CardBox {
        SectionTitle("对比记录（${comparisons.size}）")
        if (comparisons.isEmpty()) EmptyState("还没有对比记录", "填模型名开始对比")
        else comparisons.take(8).forEach { c ->
            Text("${formatDayTime(c.createdAt)} · ${c.prompt.take(60)}", fontWeight = FontWeight.SemiBold)
            c.items.forEach { i ->
                Spacer(Modifier.height(6.dp))
                Text("${i.model} · ${if (i.ok) "成功" else "失败"}", style = MaterialTheme.typography.labelLarge)
                if (i.ok) {
                    Text(i.content.orEmpty().take(400), style = MaterialTheme.typography.bodySmall, maxLines = 6)
                    TextButton(onClick = { onSelect(c.id, i.id) }, enabled = !busy) { Text("采用为新版本") }
                } else {
                    Text(i.error.orEmpty(), style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.error)
                }
            }
            Spacer(Modifier.height(10.dp))
        }
    }
}

@Composable
private fun DreamingTab(
    logs: List<com.myclaw.app.data.DreamingLogDto>,
    busy: Boolean,
    onRun: () -> Unit,
) {
    CardBox {
        SectionTitle("Dreaming 式后台整理")
        Text("只读汇总反馈、质量、技法与伏笔，给出候选建议；不自动改正文或应用经验。",
            style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
        Spacer(Modifier.height(8.dp))
        Button(onClick = onRun, enabled = !busy) { Text("跑一轮整理") }
    }
    CardBox {
        SectionTitle("整理记录（${logs.size}）")
        if (logs.isEmpty()) EmptyState("还没整理过", "点上面跑一轮")
        else logs.take(10).forEach { l ->
            Text("${formatDayTime(l.createdAt)} · ${l.mode}", fontWeight = FontWeight.SemiBold)
            l.summary?.let { Text(it, style = MaterialTheme.typography.bodySmall) }
            l.suggestions.forEach { s ->
                Text("· [${s.kind}] ${s.content}", style = MaterialTheme.typography.bodySmall)
                s.reason?.let { Text("  依据：$it", style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant) }
            }
            Spacer(Modifier.height(10.dp))
        }
    }
}
