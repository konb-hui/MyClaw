package com.myclaw.app.ui.novel

import androidx.compose.foundation.background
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
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.AutoAwesome
import androidx.compose.material.icons.filled.Archive
import androidx.compose.material.icons.filled.Delete
import androidx.compose.material.icons.filled.Edit
import androidx.compose.material.icons.filled.Psychology
import androidx.compose.material.icons.filled.School
import androidx.compose.material.icons.filled.Search
import androidx.compose.material.icons.filled.TrendingUp
import androidx.compose.material.icons.filled.Unarchive
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Checkbox
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilterChip
import androidx.compose.material3.FloatingActionButton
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
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.myclaw.app.NovelViewModel
import com.myclaw.app.data.NovelDto
import com.myclaw.app.data.NovelPatchRequest
import com.myclaw.app.ui.EmptyState
import com.myclaw.app.ui.formatDayTime

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun NovelShelfScreen(
    vm: NovelViewModel,
    onOpen: (String) -> Unit,
    onSkills: () -> Unit,
    onResearch: () -> Unit,
    onGrowth: () -> Unit,
    onMemory: () -> Unit,
) {
    val novels by vm.novels.collectAsStateWithLifecycle()
    val loading by vm.shelfLoading.collectAsStateWithLifecycle()
    val busy by vm.busy.collectAsStateWithLifecycle()
    var showSearch by remember { mutableStateOf(false) }
    var query by remember { mutableStateOf("") }
    var showCreate by remember { mutableStateOf(false) }
    var editing by remember { mutableStateOf<NovelDto?>(null) }
    var deleting by remember { mutableStateOf<NovelDto?>(null) }
    var alsoPermanent by remember { mutableStateOf(false) }

    LaunchedEffect(Unit) { vm.loadShelf() }

    Scaffold(
        containerColor = MaterialTheme.colorScheme.background,
        topBar = {
            Column {
                TopAppBar(
                    title = { Text("小说工作室") },
                    actions = {
                        IconButton(onClick = onMemory) { Icon(Icons.Filled.Psychology, "长篇记忆") }
                        IconButton(onClick = onGrowth) { Icon(Icons.Filled.TrendingUp, "持续成长") }
                        IconButton(onClick = onResearch) { Icon(Icons.Filled.School, "研究与学习") }
                        IconButton(onClick = onSkills) { Icon(Icons.Filled.AutoAwesome, "Skill 库") }
                        IconButton(onClick = { showSearch = !showSearch }) { Icon(Icons.Filled.Search, "搜索") }
                        IconButton(onClick = {
                            vm.showArchived = !vm.showArchived
                            vm.loadShelf()
                        }) {
                            Icon(if (vm.showArchived) Icons.Filled.Unarchive else Icons.Filled.Archive, "归档切换")
                        }
                    },
                )
                Row(Modifier.fillMaxWidth().padding(horizontal = 12.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    FilterChip(
                        selected = vm.sort == "updated",
                        onClick = { vm.sort = "updated"; vm.loadShelf() },
                        label = { Text("最近修改") },
                    )
                    FilterChip(
                        selected = vm.sort == "created",
                        onClick = { vm.sort = "created"; vm.loadShelf() },
                        label = { Text("新建优先") },
                    )
                    FilterChip(
                        selected = vm.sort == "title",
                        onClick = { vm.sort = "title"; vm.loadShelf() },
                        label = { Text("按书名") },
                    )
                    if (vm.showArchived) {
                        FilterChip(selected = true, onClick = {}, label = { Text("只看归档") })
                    }
                }
                if (showSearch) {
                    OutlinedTextField(
                        value = query,
                        onValueChange = {
                            query = it
                            vm.search = it
                            vm.loadShelf()
                        },
                        placeholder = { Text("搜书名或简介") },
                        singleLine = true,
                        modifier = Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 6.dp),
                    )
                }
            }
        },
        floatingActionButton = {
            FloatingActionButton(onClick = { showCreate = true }) { Icon(Icons.Filled.Add, "新建小说") }
        },
    ) { pad ->
        Box(Modifier.fillMaxSize().padding(pad)) {
            if (loading && novels.isEmpty()) {
                CircularProgressIndicator(Modifier.align(Alignment.Center))
            } else if (novels.isEmpty()) {
                EmptyState(
                    if (vm.showArchived) "还没有归档的作品" else "书架还空着",
                    if (vm.showArchived) "归档的小说会出现在这里" else "点右下角加号，开一部新书吧",
                    Modifier.align(Alignment.Center),
                )
            } else {
                LazyColumn(
                    modifier = Modifier.fillMaxSize(),
                    contentPadding = androidx.compose.foundation.layout.PaddingValues(12.dp, 8.dp, 12.dp, 88.dp),
                    verticalArrangement = Arrangement.spacedBy(10.dp),
                ) {
                    items(novels, key = { it.id }) { n ->
                        NovelShelfItem(
                            novel = n,
                            onClick = { onOpen(n.id) },
                            onEdit = { editing = n },
                            onArchive = { vm.archiveNovel(n.id) {} },
                            onUnarchive = { vm.unarchiveNovel(n.id) },
                            onDelete = { deleting = n; alsoPermanent = false },
                        )
                    }
                }
            }
        }
    }

    if (showCreate) {
        NovelFormDialog(
            title = "新建小说",
            initial = null,
            busy = busy,
            onCancel = { showCreate = false },
            onSave = { t, g, s ->
                vm.createNovel(t, g, s, onDone = { id -> showCreate = false; onOpen(id) })
            },
        )
    }
    editing?.let { n ->
        NovelFormDialog(
            title = "编辑小说资料",
            initial = n,
            busy = busy,
            onCancel = { editing = null },
            onSave = { t, g, s ->
                vm.patchNovel(n.id, NovelPatchRequest(title = t, genre = g, summary = s)) { editing = null }
            },
        )
    }
    deleting?.let { n ->
        AlertDialog(
            onDismissRequest = { deleting = null },
            title = { Text("删除《${n.title}》？") },
            text = {
                Column {
                    Text("默认只是收进归档，正文、版本和批注都还在。")
                    Spacer(Modifier.height(8.dp))
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Checkbox(checked = alsoPermanent, onCheckedChange = { alsoPermanent = it })
                        Text("同时永久删除正文、版本、批注和研究资料（不可恢复）", style = MaterialTheme.typography.bodySmall)
                    }
                }
            },
            confirmButton = {
                TextButton(onClick = {
                    if (alsoPermanent) vm.deleteNovelPermanently(n.id) { deleting = null }
                    else vm.archiveNovel(n.id) { deleting = null }
                }) { Text(if (alsoPermanent) "永久删除" else "收进归档", color = MaterialTheme.colorScheme.error) }
            },
            dismissButton = { TextButton(onClick = { deleting = null }) { Text("取消") } },
        )
    }
}

@Composable
private fun NovelShelfItem(
    novel: NovelDto,
    onClick: () -> Unit,
    onEdit: () -> Unit,
    onArchive: () -> Unit,
    onUnarchive: () -> Unit,
    onDelete: () -> Unit,
) {
    NovelCard(modifier = Modifier.clickable(onClick = onClick)) {
        Row(verticalAlignment = Alignment.Top) {
            Box(
                Modifier.size(56.dp, 76.dp).clip(RoundedCornerShape(6.dp))
                    .background(MaterialTheme.colorScheme.primaryContainer),
                contentAlignment = Alignment.Center,
            ) {
                Text(
                    novel.title.take(1).ifBlank { "书" },
                    style = MaterialTheme.typography.headlineMedium,
                    color = MaterialTheme.colorScheme.onPrimaryContainer,
                    fontWeight = FontWeight.Bold,
                )
            }
            Spacer(Modifier.width(12.dp))
            Column(Modifier.weight(1f)) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Text(
                        novel.title,
                        style = MaterialTheme.typography.titleMedium,
                        fontWeight = FontWeight.SemiBold,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                        modifier = Modifier.weight(1f),
                    )
                    NovelStatusChip(novel.status)
                }
                Spacer(Modifier.height(4.dp))
                Text(
                    listOfNotNull(novel.genre?.takeIf { it.isNotBlank() }, novel.summary?.takeIf { it.isNotBlank() })
                        .joinToString(" · ")
                        .ifBlank { "还没有简介" },
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    maxLines = 2,
                    overflow = TextOverflow.Ellipsis,
                )
                Spacer(Modifier.height(6.dp))
                Text(
                    "已完成 ${novel.doneCount} / ${novel.chapterCount} 章 · ${formatDayTime(novel.updatedAt)}",
                    style = MaterialTheme.typography.labelSmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant.copy(alpha = 0.85f),
                )
            }
        }
        Spacer(Modifier.height(4.dp))
        Row(horizontalArrangement = Arrangement.End, modifier = Modifier.fillMaxWidth()) {
            if (novel.archivedAt != null) {
                IconButton(onClick = onUnarchive, modifier = Modifier.size(32.dp)) {
                    Icon(Icons.Filled.Unarchive, "恢复", modifier = Modifier.size(18.dp))
                }
            } else {
                IconButton(onClick = onEdit, modifier = Modifier.size(32.dp)) {
                    Icon(Icons.Filled.Edit, "编辑", modifier = Modifier.size(18.dp))
                }
                IconButton(onClick = onArchive, modifier = Modifier.size(32.dp)) {
                    Icon(Icons.Filled.Archive, "归档", modifier = Modifier.size(18.dp))
                }
            }
            IconButton(onClick = onDelete, modifier = Modifier.size(32.dp)) {
                Icon(Icons.Filled.Delete, "删除", tint = MaterialTheme.colorScheme.error, modifier = Modifier.size(18.dp))
            }
        }
    }
}

@Composable
private fun NovelFormDialog(
    title: String,
    initial: NovelDto?,
    busy: Boolean,
    onCancel: () -> Unit,
    onSave: (String, String?, String?) -> Unit,
) {
    var t by remember { mutableStateOf(initial?.title ?: "") }
    var g by remember { mutableStateOf(initial?.genre ?: "") }
    var s by remember { mutableStateOf(initial?.summary ?: "") }
    AlertDialog(
        onDismissRequest = onCancel,
        title = { Text(title) },
        text = {
            Column {
                OutlinedTextField(value = t, onValueChange = { t = it }, label = { Text("书名") }, singleLine = true, modifier = Modifier.fillMaxWidth())
                Spacer(Modifier.height(8.dp))
                OutlinedTextField(value = g, onValueChange = { g = it }, label = { Text("类型（如 奇幻 / 悬疑）") }, singleLine = true, modifier = Modifier.fillMaxWidth())
                Spacer(Modifier.height(8.dp))
                OutlinedTextField(value = s, onValueChange = { s = it }, label = { Text("简介") }, maxLines = 4, modifier = Modifier.fillMaxWidth())
            }
        },
        confirmButton = {
            TextButton(enabled = t.isNotBlank() && !busy, onClick = { onSave(t.trim(), g.trim(), s.trim()) }) { Text("保存") }
        },
        dismissButton = { TextButton(onClick = onCancel) { Text("取消") } },
    )
}
