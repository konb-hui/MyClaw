package com.myclaw.app.ui.imagejobs

import android.content.ActivityNotFoundException
import android.content.Intent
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
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.filled.ArrowDropDown
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.ContentCopy
import androidx.compose.material.icons.filled.Delete
import androidx.compose.material.icons.filled.Download
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ExposedDropdownMenuBox
import androidx.compose.material3.ExposedDropdownMenuDefaults
import androidx.compose.material3.FilterChip
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MenuAnchorType
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.core.content.FileProvider
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import coil.compose.AsyncImage
import coil.request.ImageRequest
import com.myclaw.app.AppViewModel
import com.myclaw.app.data.ImageJobCreateRequest
import com.myclaw.app.data.ImageJobDto
import com.myclaw.app.ui.EmptyState
import com.myclaw.app.ui.StatusChip
import com.myclaw.app.ui.formatDayTime
import com.myclaw.app.ui.formatDuration
import com.myclaw.app.ui.statusColor
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

private fun imageStatusLabel(status: String): String = when (status) {
    "queued" -> "排队中"
    "running" -> "生成中"
    "done" -> "已完成"
    "cancelled" -> "已停止"
    "error" -> "失败"
    else -> status
}

@Composable
private fun imageStatusColor(status: String): androidx.compose.ui.graphics.Color = when (status) {
    "running" -> androidx.compose.ui.graphics.Color(0xFFFFB74D)
    "done" -> androidx.compose.ui.graphics.Color(0xFF81C784)
    "error" -> MaterialTheme.colorScheme.error
    "cancelled" -> MaterialTheme.colorScheme.onSurfaceVariant
    else -> androidx.compose.ui.graphics.Color(0xFF90CAF9)
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun ImageJobsScreen(vm: AppViewModel) {
    val jobs by vm.imageJobs.collectAsStateWithLifecycle()
    val running by vm.imageRunning.collectAsStateWithLifecycle()
    val refreshing by vm.imageRefreshing.collectAsStateWithLifecycle()
    val models by vm.imageModels.collectAsStateWithLifecycle()
    val lastModel by vm.lastImageModel.collectAsStateWithLifecycle()
    val submitting by vm.imageSubmitting.collectAsStateWithLifecycle()
    var selected by remember { mutableStateOf<ImageJobDto?>(null) }
    var pendingDelete by remember { mutableStateOf<ImageJobDto?>(null) }
    var showCreate by remember { mutableStateOf(false) }
    // 两个列表切换：0=我在 MyClaw 创建的，1=其他地方调用的。
    var tab by remember { mutableStateOf(0) }
    val regenerating by vm.imageRegenerating.collectAsStateWithLifecycle()
    val visibleJobs = jobs.filter { if (tab == 0) it.source == "myclaw" else it.source != "myclaw" }

    // 有任务在跑时每 2 秒自动刷一次进度；空闲时进页面刷一次即可。
    LaunchedEffect(Unit) {
        vm.refreshImageJobs()
        vm.loadImageModels()
        while (true) {
            delay(2000)
            vm.refreshImageJobs()
        }
    }

    Scaffold(
        containerColor = MaterialTheme.colorScheme.background,
        topBar = {
            TopAppBar(
                title = { Text(if (running > 0) "生图 · $running 进行中" else "生图") },
                colors = TopAppBarDefaults.topAppBarColors(containerColor = MaterialTheme.colorScheme.background),
                actions = {
                    IconButton(onClick = { showCreate = true }) {
                        Icon(Icons.Filled.Add, contentDescription = "新建生图")
                    }
                    IconButton(onClick = { vm.refreshImageJobs() }, enabled = !refreshing) {
                        if (refreshing) {
                            CircularProgressIndicator(modifier = Modifier.padding(2.dp), strokeWidth = 2.dp)
                        } else {
                            Icon(Icons.Filled.Refresh, contentDescription = "刷新")
                        }
                    }
                },
            )
        },
        floatingActionButton = {
            androidx.compose.material3.ExtendedFloatingActionButton(
                onClick = { showCreate = true },
                containerColor = MaterialTheme.colorScheme.primaryContainer,
            ) {
                Icon(Icons.Filled.Add, contentDescription = null)
                Spacer(Modifier.width(8.dp))
                Text("新建生图")
            }
        },
    ) { pad ->
        Column(Modifier.padding(pad).fillMaxSize()) {
            // 两个列表切换
            Row(
                modifier = Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 4.dp),
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                FilterChip(
                    selected = tab == 0,
                    onClick = { tab = 0 },
                    label = { Text("我的生图") },
                    leadingIcon = if (tab == 0) { { Text(jobs.count { it.source == "myclaw" }.toString()) } } else null,
                )
                FilterChip(
                    selected = tab == 1,
                    onClick = { tab = 1 },
                    label = { Text("其他来源") },
                    leadingIcon = if (tab == 1) { { Text(jobs.count { it.source != "myclaw" }.toString()) } } else null,
                )
            }
            if (visibleJobs.isEmpty()) {
                Column(Modifier.fillMaxSize(), horizontalAlignment = Alignment.CenterHorizontally) {
                    Spacer(Modifier.height(60.dp))
                    EmptyState(
                        title = if (tab == 0) "还没有我创建的生图" else "没有其他来源的生图",
                        subtitle = if (tab == 0) "点右下角「新建生图」自己填提示词出图。" else "聊天里用角色卡提交的生图会出现在这里。",
                    )
                }
            } else {
                LazyColumn(
                    modifier = Modifier.fillMaxSize(),
                    contentPadding = androidx.compose.foundation.layout.PaddingValues(12.dp),
                    verticalArrangement = Arrangement.spacedBy(10.dp),
                ) {
                    items(visibleJobs, key = { it.id }) { job ->
                        ImageJobCard(
                            vm = vm,
                            job = job,
                            onClick = { selected = job },
                            onStop = { vm.cancelImageJob(job.id) },
                            onDelete = { pendingDelete = job },
                        )
                    }
                }
            }
        }
    }

    if (showCreate) {
        CreateImageDialog(
            vm = vm,
            models = models,
            lastModel = lastModel,
            submitting = submitting,
            onDismiss = { showCreate = false },
            onCreated = { showCreate = false },
        )
    }

    selected?.let { job ->
        ImageJobDetailDialog(
            vm = vm,
            job = job,
            onDismiss = { selected = null },
            onStop = { vm.cancelImageJob(job.id) },
            onDelete = { pendingDelete = job },
        )
    }

    pendingDelete?.let { job ->
        AlertDialog(
            onDismissRequest = { pendingDelete = null },
            title = { Text("删除这条生图记录？") },
            text = { Text("记录和生成的结果图会一起删掉，删了找不回来。") },
            confirmButton = {
                TextButton(onClick = {
                    pendingDelete = null
                    if (selected?.id == job.id) selected = null
                    vm.deleteImageJob(job.id)
                }) {
                    Text("删除", color = MaterialTheme.colorScheme.error)
                }
            },
            dismissButton = { TextButton(onClick = { pendingDelete = null }) { Text("取消") } },
        )
    }
}

@Composable
private fun jobImageRequest(vm: AppViewModel, path: String): ImageRequest {
    val ctx = LocalContext.current
    return remember(vm, path) {
        ImageRequest.Builder(ctx)
            .data(vm.repo.imageJobImageUrl(path))
            .addHeader("Authorization", "Bearer ${vm.repo.tokenForMedia().orEmpty()}")
            .crossfade(true)
            .build()
    }
}

/** 一键复制整段提示词；想挑一部分就长按文本拖选。 */
@Composable
private fun CopyTextButton(text: String, toast: String, iconSize: Dp) {
    val ctx = LocalContext.current
    val clipboard = LocalClipboardManager.current
    Box(
        modifier = Modifier
            .size(28.dp)
            .clip(CircleShape)
            .clickable {
                clipboard.setText(AnnotatedString(text))
                android.widget.Toast.makeText(ctx, toast, android.widget.Toast.LENGTH_SHORT).show()
            },
        contentAlignment = Alignment.Center,
    ) {
        Icon(
            Icons.Filled.ContentCopy,
            contentDescription = toast,
            tint = MaterialTheme.colorScheme.onSurfaceVariant.copy(alpha = 0.6f),
            modifier = Modifier.size(iconSize),
        )
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun ImageJobCard(
    vm: AppViewModel,
    job: ImageJobDto,
    onClick: () -> Unit,
    onStop: () -> Unit,
    onDelete: () -> Unit,
) {
    val active = job.status == "queued" || job.status == "running"
    Card(
        onClick = onClick,
        colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
        modifier = Modifier.fillMaxWidth(),
    ) {
        Column(Modifier.padding(12.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text(job.model.ifBlank { "生图" }, style = MaterialTheme.typography.bodyLarge, modifier = Modifier.weight(1f))
                StatusChip(imageStatusLabel(job.status), imageStatusColor(job.status))
                if (!active) {
                    IconButton(onClick = onDelete, modifier = Modifier.size(32.dp)) {
                        Icon(
                            Icons.Filled.Delete,
                            contentDescription = "删除记录",
                            tint = MaterialTheme.colorScheme.onSurfaceVariant.copy(alpha = 0.7f),
                            modifier = Modifier.size(18.dp),
                        )
                    }
                }
            }
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                SelectionContainer(modifier = Modifier.weight(1f)) {
                    Text(
                        job.prompt.ifBlank { "（无提示词）" },
                        style = MaterialTheme.typography.bodyMedium,
                        maxLines = 2,
                        overflow = TextOverflow.Ellipsis,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                }
                if (job.prompt.isNotBlank()) {
                    CopyTextButton(job.prompt, "已复制提示词", 14.dp)
                }
            }
            if (job.images.isNotEmpty()) {
                AsyncImage(
                    model = jobImageRequest(vm, job.images.first()),
                    contentDescription = "生图结果",
                    contentScale = ContentScale.FillWidth,
                    modifier = Modifier.fillMaxWidth().height(180.dp),
                )
            }
            if (active && job.progress.total > 0) {
                val frac = (job.progress.step.toFloat() / job.progress.total).coerceIn(0f, 1f)
                LinearProgressIndicator(progress = { frac }, modifier = Modifier.fillMaxWidth())
                Text(
                    "第 ${job.progress.step} / ${job.progress.total} 步",
                    style = MaterialTheme.typography.labelSmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                Text(formatDayTime(job.createdAt), style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                job.params?.size?.takeIf { it.isNotBlank() }?.let {
                    Text(it, style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                }
                if (active) {
                    Spacer(Modifier.weight(1f))
                    TextButton(onClick = onStop) { Text("停止", color = MaterialTheme.colorScheme.error) }
                }
            }
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun CreateImageDialog(
    vm: AppViewModel,
    models: List<String>,
    lastModel: String,
    submitting: Boolean,
    onDismiss: () -> Unit,
    onCreated: () -> Unit,
) {
    val scope = rememberCoroutineScope()
    var prompt by remember { mutableStateOf("") }
    var negative by remember { mutableStateOf("") }
    // 默认选中上次用的模型；上次那个不在列表里就退回第一个。
    var model by remember { mutableStateOf(
        if (lastModel.isNotBlank() && (models.isEmpty() || lastModel in models)) lastModel
        else models.firstOrNull() ?: lastModel.ifBlank { "anima" }
    ) }
    var modelExpanded by remember { mutableStateOf(false) }
    var size by remember { mutableStateOf("832x1216") }
    var steps by remember { mutableStateOf("") }
    var cfg by remember { mutableStateOf("") }
    var seed by remember { mutableStateOf("") }

    LaunchedEffect(models, lastModel) {
        if (model.isBlank()) model = models.firstOrNull() ?: lastModel.ifBlank { "anima" }
    }

    AlertDialog(
        onDismissRequest = { if (!submitting) onDismiss() },
        title = { Text("新建生图") },
        text = {
            Column(
                modifier = Modifier
                    .heightIn(max = 460.dp)
                    .verticalScroll(rememberScrollState()),
                verticalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                OutlinedTextField(
                    value = prompt,
                    onValueChange = { prompt = it },
                    label = { Text("提示词") },
                    placeholder = { Text("masterpiece, best quality, 1girl, ...") },
                    modifier = Modifier.fillMaxWidth(),
                    minLines = 3,
                    enabled = !submitting,
                )
                OutlinedTextField(
                    value = negative,
                    onValueChange = { negative = it },
                    label = { Text("负面词（可选）") },
                    modifier = Modifier.fillMaxWidth(),
                    minLines = 2,
                    enabled = !submitting,
                )
                Text("模型（效果好的在前）", style = MaterialTheme.typography.labelMedium)
                ExposedDropdownMenuBox(
                    expanded = modelExpanded,
                    onExpandedChange = { if (!submitting) modelExpanded = it },
                ) {
                    OutlinedTextField(
                        value = model,
                        onValueChange = {},
                        readOnly = true,
                        label = { Text("模型") },
                        trailingIcon = { ExposedDropdownMenuDefaults.TrailingIcon(expanded = modelExpanded) },
                        modifier = Modifier.fillMaxWidth().menuAnchor(MenuAnchorType.PrimaryNotEditable),
                        enabled = !submitting,
                        colors = ExposedDropdownMenuDefaults.outlinedTextFieldColors(),
                    )
                    ExposedDropdownMenu(
                        expanded = modelExpanded,
                        onDismissRequest = { modelExpanded = false },
                    ) {
                        models.forEach { m ->
                            DropdownMenuItem(
                                text = { Text(m) },
                                onClick = { model = m; modelExpanded = false },
                                contentPadding = ExposedDropdownMenuDefaults.ItemContentPadding,
                            )
                        }
                    }
                }
                OutlinedTextField(
                    value = size,
                    onValueChange = { size = it },
                    label = { Text("尺寸 宽x高") },
                    modifier = Modifier.fillMaxWidth(),
                    enabled = !submitting,
                )
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    OutlinedTextField(
                        value = steps,
                        onValueChange = { steps = it },
                        label = { Text("步数") },
                        modifier = Modifier.weight(1f),
                        enabled = !submitting,
                    )
                    OutlinedTextField(
                        value = cfg,
                        onValueChange = { cfg = it },
                        label = { Text("CFG") },
                        modifier = Modifier.weight(1f),
                        enabled = !submitting,
                    )
                    OutlinedTextField(
                        value = seed,
                        onValueChange = { seed = it },
                        label = { Text("种子") },
                        modifier = Modifier.weight(1f),
                        enabled = !submitting,
                    )
                }
                Text(
                    "步数／CFG／种子留空走模型默认；0 种子表示随机。提交后到列表看进度、下载图。",
                    style = MaterialTheme.typography.labelSmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
        },
        confirmButton = {
            TextButton(
                onClick = {
                    if (prompt.isBlank()) { vm.repo.toast("提示词不能为空"); return@TextButton }
                    val chosenModel = model.trim().ifBlank { "anima" }
                    vm.saveLastImageModel(chosenModel)
                    scope.launch {
                        val req = ImageJobCreateRequest(
                            prompt = prompt.trim(),
                            negative = negative.trim(),
                            model = chosenModel,
                            size = size.trim(),
                            steps = steps.trim().toIntOrNull(),
                            cfg = cfg.trim().toDoubleOrNull(),
                            seed = seed.trim().toLongOrNull(),
                        )
                        val ok = vm.createImageJob(req)
                        if (ok != null) onCreated()
                    }
                },
                enabled = !submitting,
            ) {
                if (submitting) CircularProgressIndicator(modifier = Modifier.height(18.dp), strokeWidth = 2.dp)
                else Text("提交生图")
            }
        },
        dismissButton = { TextButton(onClick = onDismiss, enabled = !submitting) { Text("取消") } },
    )
}

@Composable
private fun ImageJobDetailDialog(vm: AppViewModel, job: ImageJobDto, onDismiss: () -> Unit, onStop: () -> Unit, onDelete: () -> Unit) {
    val ctx = LocalContext.current
    val scope = rememberCoroutineScope()
    val regenerating by vm.imageRegenerating.collectAsStateWithLifecycle()
    val active = job.status == "queued" || job.status == "running"
    val isMine = job.source == "myclaw"
    val elapsed = (job.finishedAt ?: System.currentTimeMillis()) - job.createdAt
    AlertDialog(
        onDismissRequest = onDismiss,
        title = {
            Column {
                Text("生图任务")
                Spacer(Modifier.height(4.dp))
                Row(verticalAlignment = Alignment.CenterVertically) {
                    StatusChip(imageStatusLabel(job.status), imageStatusColor(job.status))
                    Spacer(Modifier.width(8.dp))
                    Text(
                        "${formatDayTime(job.createdAt)} · ${formatDuration(elapsed)}",
                        style = MaterialTheme.typography.labelSmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                }
            }
        },
        text = {
            Column(
                modifier = Modifier
                    .heightIn(max = 420.dp)
                    .verticalScroll(rememberScrollState()),
                verticalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                Text("模型", style = MaterialTheme.typography.labelMedium)
                Text(job.model.ifBlank { "-" }, style = MaterialTheme.typography.bodyMedium)
                Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.fillMaxWidth()) {
                    Text("提示词", style = MaterialTheme.typography.labelMedium, modifier = Modifier.weight(1f))
                    if (job.prompt.isNotBlank()) CopyTextButton(job.prompt, "已复制提示词", 15.dp)
                }
                SelectionContainer {
                    Text(job.prompt.ifBlank { "-" }, style = MaterialTheme.typography.bodyMedium)
                }
                job.negative.takeIf { it.isNotBlank() }?.let {
                    Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.fillMaxWidth()) {
                        Text("负面词", style = MaterialTheme.typography.labelMedium, modifier = Modifier.weight(1f))
                        CopyTextButton(it, "已复制负面词", 15.dp)
                    }
                    SelectionContainer {
                        Text(it, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                    }
                }
                job.params?.let { p ->
                    HorizontalDivider()
                    Text("参数", style = MaterialTheme.typography.labelMedium)
                    Text(
                        listOfNotNull(
                            p.size.takeIf { it.isNotBlank() }?.let { "尺寸 $it" },
                            if (p.steps > 0) "${p.steps} 步" else null,
                            if (p.cfg > 0) "CFG $p.cfg" else null,
                            p.sampler.takeIf { it.isNotBlank() },
                            if (p.seed != 0L) "种子 $p.seed" else null,
                            p.lora.takeIf { it.isNotBlank() }?.let { "LoRA $it" },
                        ).joinToString(" · "),
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                }
                if (job.images.isNotEmpty()) {
                    Text("结果图", style = MaterialTheme.typography.labelMedium)
                    job.images.forEach { imgPath ->
                        AsyncImage(
                            model = jobImageRequest(vm, imgPath),
                            contentDescription = "生图结果",
                            contentScale = ContentScale.FillWidth,
                            modifier = Modifier.fillMaxWidth().heightIn(max = 360.dp),
                        )
                        TextButton(onClick = {
                            scope.launch {
                                val file = vm.downloadImage(imgPath, "${job.id}.png") ?: return@launch
                                val uri = FileProvider.getUriForFile(ctx, "${ctx.packageName}.files", file)
                                val intent = Intent(Intent.ACTION_VIEW).apply {
                                    setDataAndType(uri, "image/png")
                                    addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK)
                                }
                                try { ctx.startActivity(intent) }
                                catch (_: ActivityNotFoundException) { vm.repo.toast("没有能打开图片的应用") }
                            }
                        }) {
                            Icon(Icons.Filled.Download, contentDescription = null)
                            Spacer(Modifier.width(6.dp))
                            Text("查看 / 下载图片")
                        }
                    }
                }
                if (active && job.progress.total > 0) {
                    Text("进度", style = MaterialTheme.typography.labelMedium)
                    LinearProgressIndicator(
                        progress = { (job.progress.step.toFloat() / job.progress.total).coerceIn(0f, 1f) },
                        modifier = Modifier.fillMaxWidth(),
                    )
                    Text("第 ${job.progress.step} / ${job.progress.total} 步", style = MaterialTheme.typography.labelSmall)
                }
                job.error?.takeIf { it.isNotBlank() }?.let {
                    Text("错误", style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.error)
                    Text(it, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.error)
                }
            }
        },
        confirmButton = {
            Row {
                if (!active) {
                    TextButton(onClick = onDelete) { Text("删除记录", color = MaterialTheme.colorScheme.error) }
                }
                if (isMine && !active) {
                    TextButton(
                        onClick = { scope.launch { vm.regenerateImageJob(job.id) } },
                        enabled = regenerating == null,
                    ) {
                        if (regenerating == job.id) CircularProgressIndicator(modifier = Modifier.height(16.dp), strokeWidth = 2.dp)
                        else Text("重新生成")
                    }
                } else {
                    TextButton(onClick = onDismiss) { Text("关闭") }
                }
            }
        },
        dismissButton = {
            if (active) TextButton(onClick = onStop) { Text("停止生图", color = MaterialTheme.colorScheme.error) }
        },
    )
}
