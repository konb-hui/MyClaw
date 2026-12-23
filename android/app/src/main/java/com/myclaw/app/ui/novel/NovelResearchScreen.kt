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
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.Checkbox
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
import com.myclaw.app.data.FeedbackDto
import com.myclaw.app.data.LearningLogDto
import com.myclaw.app.data.LearningOverviewDto
import com.myclaw.app.data.ResearchCreateRequest
import com.myclaw.app.data.ResearchSourceDto
import com.myclaw.app.data.SkillTestResultDto
import com.myclaw.app.data.TechniqueCreateRequest
import com.myclaw.app.data.TechniqueDto
import com.myclaw.app.ui.EmptyState
import com.myclaw.app.ui.formatDayTime

private val licenseOptions = listOf(
    "public_domain" to "公版",
    "open_license" to "开放授权",
    "user_provided" to "我有权使用",
    "fair_use" to "合法评论/教程",
    "unknown" to "未确认",
)

private fun licenseLabel(id: String) = licenseOptions.firstOrNull { it.first == id }?.second ?: id
private fun categoryLabel(id: String) = when (id) {
    "preference" -> "长期偏好"
    "work_specific" -> "作品专属"
    "chapter_temp" -> "章节临时"
    "general" -> "通用经验"
    else -> id
}
private fun statusLabel(id: String) = when (id) {
    "candidate" -> "候选待批"
    "approved" -> "已批准"
    "applied" -> "已应用"
    "rejected" -> "已回滚"
    else -> id
}
private fun feedbackLabel(id: String) = when (id) {
    "annotation" -> "批注"
    "accepted" -> "接受修改"
    "rejected" -> "拒绝修改"
    "manual_edit" -> "手动改写"
    "rating" -> "评价"
    "ai_failure" -> "AI 失败"
    "skill_result" -> "Skill 结果"
    else -> id
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun NovelResearchScreen(vm: NovelViewModel, onBack: () -> Unit) {
    val novels by vm.novels.collectAsStateWithLifecycle()
    val research by vm.research.collectAsStateWithLifecycle()
    val techniques by vm.techniques.collectAsStateWithLifecycle()
    val feedback by vm.feedback.collectAsStateWithLifecycle()
    val learning by vm.learning.collectAsStateWithLifecycle()
    val overview by vm.learningOverview.collectAsStateWithLifecycle()
    val skillTests by vm.skillTests.collectAsStateWithLifecycle()
    val busy by vm.busy.collectAsStateWithLifecycle()
    var novelId by remember { mutableStateOf<String?>(null) }
    var sub by remember { mutableStateOf(0) }
    var showAddResearch by remember { mutableStateOf(false) }
    var showAddTech by remember { mutableStateOf(false) }
    var showAddFeedback by remember { mutableStateOf(false) }
    var confirmDelete by remember { mutableStateOf<Pair<String, String>?>(null) } // type + id

    LaunchedEffect(Unit) {
        if (novels.isEmpty()) vm.loadShelf()
    }
    LaunchedEffect(novels) {
        if (novelId == null && novels.isNotEmpty()) novelId = novels.first().id
    }
    LaunchedEffect(novelId) {
        novelId?.let { vm.loadPhase3(it) }
    }

    Scaffold(
        containerColor = MaterialTheme.colorScheme.background,
        topBar = {
            Column {
                TopAppBar(
                    title = { Text("研究与学习") },
                    navigationIcon = { IconButton(onClick = onBack) { Icon(Icons.AutoMirrored.Filled.ArrowBack, "返回") } },
                )
                if (novels.isNotEmpty()) {
                    Row(Modifier.fillMaxWidth().padding(horizontal = 10.dp, vertical = 4.dp), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                        novels.take(4).forEach { n ->
                            FilterChip(selected = novelId == n.id, onClick = { novelId = n.id }, label = { Text(n.title, maxLines = 1) })
                        }
                    }
                    Row(Modifier.fillMaxWidth().padding(horizontal = 10.dp, vertical = 4.dp), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                        listOf("研究中心", "技法卡", "成长记录").forEachIndexed { i, label ->
                            FilterChip(selected = sub == i, onClick = { sub = i }, label = { Text(label) })
                        }
                    }
                }
            }
        },
    ) { pad ->
        if (novelId == null) {
            EmptyState("先有一部小说", "回书架建一部，再来研究与学习", Modifier.padding(pad))
        } else {
            val nid = novelId!!
            LazyColumn(
                modifier = Modifier.padding(pad),
                contentPadding = androidx.compose.foundation.layout.PaddingValues(12.dp, 8.dp, 12.dp, 40.dp),
                verticalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                when (sub) {
                    0 -> {
                        item {
                            SectionTitle("研究资料（${research.size}）", action = {
                                TextButton(onClick = { showAddResearch = true }) { Text("记资料") }
                            })
                            Text("只收公版、开放授权、汝有权使用的资料与合法教程；单次摘录不超过 3000 字，结果存技法卡，不复制原文。", style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                        }
                        items(research, key = { it.id }) { s -> ResearchCard(s, busy, vm, nid, onDelete = { confirmDelete = "research" to s.id }) }
                    }
                    1 -> {
                        item {
                            SectionTitle("技法卡库（${techniques.size}）", action = {
                                TextButton(onClick = { showAddTech = true }) { Text("加技法") }
                            })
                        }
                        if (techniques.isEmpty()) item { EmptyState("还没有技法卡", "在研究中心提炼，或自己记一条") }
                        items(techniques, key = { it.id }) { t -> TechniqueCard(t, onDelete = { confirmDelete = "technique" to t.id }) }
                    }
                    2 -> {
                        item { GrowthOverview(overview, busy, vm, nid, onAddFeedback = { showAddFeedback = true }) }
                        item { SectionTitle("经验与 Skill 改进（${learning.size}）") }
                        if (learning.isEmpty()) item { EmptyState("还没有归纳记录", "点上面的「从反馈提取经验」") }
                        items(learning, key = { it.id }) { l -> LearningCard(l, busy, vm, nid) }
                        skillTests?.let { t ->
                            item {
                                NovelCard {
                                    Text("Skill 自测：${t.skill} · ${if (t.passed) "全过" else "有未过项"}", style = MaterialTheme.typography.titleSmall)
                                    t.checks.forEach { c -> Text("${if (c.ok) "✓" else "✗"} ${c.name}：${c.detail ?: ""}", style = MaterialTheme.typography.labelSmall) }
                                }
                            }
                        }
                        item { SectionTitle("用户反馈（${feedback.size}）", action = { TextButton(onClick = { showAddFeedback = true }) { Text("记一条") } }) }
                        items(feedback.take(30), key = { it.id }) { f -> FeedbackCard(f) }
                    }
                }
            }
        }
    }

    if (showAddResearch) {
        AddResearchDialog(busy, onClose = { showAddResearch = false }, onSave = { body ->
            novelId?.let { vm.addResearch(it, body) { showAddResearch = false } }
        })
    }
    if (showAddTech) {
        var title by remember { mutableStateOf("") }
        var category by remember { mutableStateOf("节奏") }
        var content by remember { mutableStateOf("") }
        var applicable by remember { mutableStateOf("") }
        AlertDialog(
            onDismissRequest = { showAddTech = false },
            title = { Text("记一张技法卡") },
            text = {
                Column {
                    OutlinedTextField(value = title, onValueChange = { title = it }, label = { Text("技法名") }, singleLine = true, modifier = Modifier.fillMaxWidth())
                    OutlinedTextField(value = category, onValueChange = { category = it }, label = { Text("分类") }, singleLine = true, modifier = Modifier.fillMaxWidth())
                    OutlinedTextField(value = content, onValueChange = { content = it }, label = { Text("可迁移的做法") }, modifier = Modifier.fillMaxWidth(), maxLines = 5)
                    OutlinedTextField(value = applicable, onValueChange = { applicable = it }, label = { Text("适用场景") }, singleLine = true, modifier = Modifier.fillMaxWidth())
                }
            },
            confirmButton = {
                TextButton(enabled = title.isNotBlank() && content.isNotBlank(), onClick = {
                    novelId?.let { vm.addTechnique(it, TechniqueCreateRequest(title.trim(), category.trim(), content.trim(), applicable.trim().ifBlank { null })) { showAddTech = false } }
                }) { Text("保存") }
            },
            dismissButton = { TextButton(onClick = { showAddTech = false }) { Text("取消") } },
        )
    }
    if (showAddFeedback) {
        var kind by remember { mutableStateOf("rating") }
        var content by remember { mutableStateOf("") }
        AlertDialog(
            onDismissRequest = { showAddFeedback = false },
            title = { Text("记一条用户反馈") },
            text = {
                Column {
                    Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                        listOf("rating" to "评价", "accepted" to "接受", "rejected" to "拒绝", "manual_edit" to "手改").forEach { (k, l) ->
                            FilterChip(selected = kind == k, onClick = { kind = k }, label = { Text(l) })
                        }
                    }
                    Spacer(Modifier.height(8.dp))
                    OutlinedTextField(value = content, onValueChange = { content = it }, label = { Text("说了什么 / 改了什么") }, modifier = Modifier.fillMaxWidth(), maxLines = 5)
                }
            },
            confirmButton = {
                TextButton(enabled = content.isNotBlank(), onClick = {
                    novelId?.let { vm.addFeedback(it, kind, content.trim()) }
                    content = ""
                    showAddFeedback = false
                }) { Text("记下") }
            },
            dismissButton = { TextButton(onClick = { showAddFeedback = false }) { Text("取消") } },
        )
    }
    confirmDelete?.let { (type, id) ->
        var approved by remember { mutableStateOf(false) }
        AlertDialog(
            onDismissRequest = { confirmDelete = null },
            title = { Text("删除重要资料？") },
            text = {
                Column {
                    Text("研究资料和技法卡属于重要资料，需要汝明确批准才会删。")
                    Spacer(Modifier.height(6.dp))
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Checkbox(checked = approved, onCheckedChange = { approved = it })
                        Text("我批准删除这一条", style = MaterialTheme.typography.bodySmall)
                    }
                }
            },
            confirmButton = {
                TextButton(enabled = approved, onClick = {
                    novelId?.let { nid ->
                        if (type == "research") vm.deleteResearch(nid, id, true) else vm.deleteTechnique(nid, id, true)
                    }
                    confirmDelete = null
                }) { Text("确认删除", color = MaterialTheme.colorScheme.error) }
            },
            dismissButton = { TextButton(onClick = { confirmDelete = null }) { Text("取消") } },
        )
    }
}

@Composable
private fun ResearchCard(s: ResearchSourceDto, busy: Boolean, vm: NovelViewModel, novelId: String, onDelete: () -> Unit) {
    NovelCard {
        Text(s.name, style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.SemiBold)
        Text("${s.author ?: "作者未填"} · ${licenseLabel(s.licenseStatus)}", style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.primary)
        s.sourceUrl?.let { Text(it, style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant, maxLines = 1, overflow = TextOverflow.Ellipsis) }
        s.rightsNote?.let { Text("授权说明：$it", style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant) }
        val needsLegalConfirm = s.licenseStatus == "unknown" && !s.legalConfirmed
        if (needsLegalConfirm) {
            Text("授权状态未确认：默认禁止 AI 分析内容，需要你明确确认合法使用后才能提炼。", style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.error)
        }
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text("记录于 ${formatDayTime(s.createdAt)}", style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
            Spacer(Modifier.weight(1f))
            TextButton(enabled = !busy, onClick = {
                if (needsLegalConfirm) vm.analyzeResearch(novelId, s.id, legalConfirmed = true)
                else vm.analyzeResearch(novelId, s.id)
            }) { Text(if (needsLegalConfirm) "确认合法使用并提炼" else "提炼技法") }
            IconButton(onClick = onDelete) { Text("删", color = MaterialTheme.colorScheme.error) }
        }
    }
}

@Composable
private fun TechniqueCard(t: TechniqueDto, onDelete: () -> Unit) {
    NovelCard {
        Row {
            Column(Modifier.weight(1f)) {
                Text("${t.title} · ${t.category ?: "技法"}", style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.SemiBold)
                Text(t.content, style = MaterialTheme.typography.bodySmall)
                t.applicable?.let { Text("适用：$it", style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.primary) }
                Text(if (t.sourceId != null) "来源可追溯" else "手动记录", style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
            TextButton(onClick = onDelete) { Text("删", color = MaterialTheme.colorScheme.error) }
        }
    }
}

@Composable
private fun GrowthOverview(
    o: LearningOverviewDto,
    busy: Boolean,
    vm: NovelViewModel,
    novelId: String,
    onAddFeedback: () -> Unit,
) {
    NovelCard {
        Text("写作成长记录", style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.SemiBold)
        Text("反馈 ${o.feedbackTotal} 条 · 研究 ${o.researchTotal} 份 · 技法卡 ${o.techniquesTotal} 张 · 待批准 ${o.pendingApprovals} 条", style = MaterialTheme.typography.bodySmall)
        Spacer(Modifier.height(6.dp))
        Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            Button(enabled = !busy, onClick = { vm.extractLearning(novelId) }) { Text("从反馈提取经验") }
            Button(enabled = !busy, onClick = { vm.skillDraft(novelId) }) { Text("Skill 改进草稿") }
        }
        Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            TextButton(onClick = { vm.runSkillTests("chapter-writer") }) { Text("跑 Skill 自测") }
            TextButton(onClick = onAddFeedback) { Text("记反馈") }
        }
        Text("归纳只进候选；应用经验、覆盖核心 Skill、删重要资料都要汝点头，所有变更可回滚。", style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
    }
}

@Composable
private fun LearningCard(l: LearningLogDto, busy: Boolean, vm: NovelViewModel, novelId: String) {
    val isDraft = l.audit?.toString()?.contains("skill_improvement_draft") ?: false
    NovelCard {
        Text("${categoryLabel(l.category)} · ${statusLabel(l.status)}${if (isDraft) " · Skill 改进草稿" else ""}", style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.primary, fontWeight = FontWeight.SemiBold)
        Text(l.content, style = MaterialTheme.typography.bodySmall)
        Text(formatDayTime(l.createdAt), style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
        Row(horizontalArrangement = Arrangement.End, modifier = Modifier.fillMaxWidth()) {
            if (l.status == "candidate") {
                if (isDraft) {
                    TextButton(enabled = !busy, onClick = { vm.applySkillImprovement(novelId, l.id, approved = false) }) { Text("申请应用") }
                }
                TextButton(enabled = !busy, onClick = { vm.setLearningStatus(novelId, l.id, "approved") }) { Text("批准") }
                TextButton(enabled = !busy, onClick = { vm.rollbackLearning(novelId, l.id) }) { Text("放弃") }
            } else if (l.status == "approved") {
                TextButton(enabled = !busy, onClick = { vm.setLearningStatus(novelId, l.id, "applied", approved = true) }) { Text("确认应用") }
                TextButton(enabled = !busy, onClick = { vm.rollbackLearning(novelId, l.id) }) { Text("回滚") }
            } else if (l.status == "applied") {
                TextButton(enabled = !busy, onClick = { vm.rollbackLearning(novelId, l.id) }) { Text("回滚") }
            }
        }
    }
}

@Composable
private fun FeedbackCard(f: FeedbackDto) {
    NovelCard {
        Text("${feedbackLabel(f.kind)} · ${formatDayTime(f.createdAt)}", style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.primary)
        Text(f.content, style = MaterialTheme.typography.bodySmall, maxLines = 4, overflow = TextOverflow.Ellipsis)
    }
}

@Composable
private fun AddResearchDialog(busy: Boolean, onClose: () -> Unit, onSave: (ResearchCreateRequest) -> Unit) {
    var name by remember { mutableStateOf("") }
    var author by remember { mutableStateOf("") }
    var url by remember { mutableStateOf("") }
    var license by remember { mutableStateOf("public_domain") }
    var rights by remember { mutableStateOf("") }
    var task by remember { mutableStateOf("") }
    var excerpt by remember { mutableStateOf("") }
    var err by remember { mutableStateOf<String?>(null) }
    AlertDialog(
        onDismissRequest = onClose,
        title = { Text("记一份研究资料") },
        text = {
            Column(Modifier.heightIn(max = 460.dp)) {
                OutlinedTextField(value = name, onValueChange = { name = it }, label = { Text("资料名称") }, singleLine = true, modifier = Modifier.fillMaxWidth())
                OutlinedTextField(value = author, onValueChange = { author = it }, label = { Text("作者 / 来源") }, singleLine = true, modifier = Modifier.fillMaxWidth())
                OutlinedTextField(value = url, onValueChange = { url = it }, label = { Text("来源 URL（可空）") }, singleLine = true, modifier = Modifier.fillMaxWidth())
                Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    licenseOptions.forEach { (id, label) ->
                        FilterChip(selected = license == id, onClick = { license = id }, label = { Text(label) })
                    }
                }
                OutlinedTextField(value = rights, onValueChange = { rights = it }, label = { Text("版权与授权说明") }, singleLine = true, modifier = Modifier.fillMaxWidth())
                OutlinedTextField(value = task, onValueChange = { task = it }, label = { Text("研究任务") }, singleLine = true, modifier = Modifier.fillMaxWidth())
                OutlinedTextField(value = excerpt, onValueChange = { excerpt = it }, label = { Text("合法摘录（≤3000 字，可空）") }, modifier = Modifier.fillMaxWidth(), maxLines = 4)
                err?.let { Text(it, color = MaterialTheme.colorScheme.error, style = MaterialTheme.typography.labelSmall) }
            }
        },
        confirmButton = {
            TextButton(enabled = name.isNotBlank() && !busy, onClick = {
                if (excerpt.length > 3000) err = "单次摘录不能超过 3000 字"
                else onSave(ResearchCreateRequest(name.trim(), author.trim().ifBlank { null }, url.trim().ifBlank { null }, license, rights.trim().ifBlank { null }, task.trim().ifBlank { null }, excerpt.trim().ifBlank { null }))
            }) { Text("保存") }
        },
        dismissButton = { TextButton(onClick = onClose) { Text("取消") } },
    )
}
