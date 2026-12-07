package com.myclaw.app.ui.chat

import android.content.ActivityNotFoundException
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.provider.Settings
import android.speech.RecognizerIntent
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.gestures.rememberTransformableState
import androidx.compose.foundation.gestures.transformable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.Send
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.AttachFile
import androidx.compose.material.icons.filled.CheckCircle
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.ContentCopy
import androidx.compose.material.icons.filled.Dashboard
import androidx.compose.material.icons.filled.Download
import androidx.compose.material.icons.filled.Edit
import androidx.compose.material.icons.filled.InsertDriveFile
import androidx.compose.material.icons.filled.KeyboardArrowDown
import androidx.compose.material.icons.filled.Menu
import androidx.compose.material.icons.filled.Mic
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.material.icons.filled.Search
import androidx.compose.material.icons.filled.Stop
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.AssistChip
import androidx.compose.material3.Badge
import androidx.compose.material3.Button
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.DrawerValue
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilledIconButton
import androidx.compose.material3.FilterChip
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.ModalDrawerSheet
import androidx.compose.material3.ModalNavigationDrawer
import androidx.compose.material3.NavigationDrawerItem
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Scaffold
import androidx.compose.material3.SmallFloatingActionButton
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TextField
import androidx.compose.material3.TextFieldDefaults
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.material3.rememberDrawerState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.unit.IntSize
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.platform.LocalSoftwareKeyboardController
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.core.content.FileProvider
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import coil.compose.AsyncImage
import coil.request.ImageRequest
import com.myclaw.app.AppViewModel
import com.myclaw.app.DashBot
import com.myclaw.app.DownloadState
import com.myclaw.app.DownloadStatus
import com.myclaw.app.data.FileRefDto
import com.myclaw.app.data.SessionState
import com.myclaw.app.data.db.ConversationEntity
import com.myclaw.app.data.db.MessageEntity
import com.myclaw.app.ui.StatusChip
import com.myclaw.app.ui.formatClock
import com.myclaw.app.ui.formatDayTime
import com.myclaw.app.ui.parseMetadata
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeoutOrNull
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonPrimitive
import java.io.File

@OptIn(ExperimentalMaterial3Api::class, ExperimentalFoundationApi::class)
@Composable
fun ChatScreen(vm: AppViewModel) {
    val scope = rememberCoroutineScope()
    val listState = rememberLazyListState()
    val focusManager = LocalFocusManager.current
    val keyboard = LocalSoftwareKeyboardController.current

    val conversations by vm.conversations.collectAsStateWithLifecycle()
    val selected by vm.selectedConversation.collectAsStateWithLifecycle()
    val messages by vm.messages.collectAsStateWithLifecycle()
    val totalCount by vm.totalMessageCount.collectAsStateWithLifecycle()
    val searchAll by vm.searchAll.collectAsStateWithLifecycle()
    val session by vm.session.collectAsStateWithLifecycle()
    val title by vm.activeTitle.collectAsStateWithLifecycle()
    val attachments by vm.attachments.collectAsStateWithLifecycle()
    val uploading by vm.uploading.collectAsStateWithLifecycle()
    val refreshing by vm.refreshing.collectAsStateWithLifecycle()

    val drawerState = rememberDrawerState(DrawerValue.Closed)
    var searchOpen by rememberSaveable { mutableStateOf(false) }
    var searchText by rememberSaveable { mutableStateOf("") }
    var showDash by rememberSaveable { mutableStateOf(false) }
    var showNewConv by remember { mutableStateOf(false) }
    var renameTarget by remember { mutableStateOf<ConversationEntity?>(null) }
    var draft by rememberSaveable { mutableStateOf("") }

    val searching = searchText.isNotBlank()
    val canLoadOlder = !searching && messages.isNotEmpty() && totalCount > messages.size

    /*
     * 顶部加载更早：只扩窗，不手动改滚动位置。
     * LazyColumn 的 item 有稳定 key（uid），插入前置消息时它会按 key 锚住当前可见项；
     * 再手动 scrollToItem(+grew) 会二次位移，表现就是「往上翻一点突然跳很远」。
     */
    fun triggerLoadOlder() {
        if (!canLoadOlder) return
        vm.loadOlder()
    }

    LaunchedEffect(listState, canLoadOlder, searching) {
        if (!canLoadOlder) return@LaunchedEffect
        snapshotFlow { listState.firstVisibleItemIndex }
            .distinctUntilChanged()
            .collect { idx -> if (idx == 0) triggerLoadOlder() }
    }

    val pickLauncher = rememberLauncherForActivityResult(ActivityResultContracts.GetContent()) { uri ->
        if (uri != null) vm.attachFile(uri)
    }
    val speechLauncher = rememberLauncherForActivityResult(ActivityResultContracts.StartActivityForResult()) { res ->
        val text = res.data?.getStringArrayListExtra(RecognizerIntent.EXTRA_RESULTS)?.firstOrNull()
        if (!text.isNullOrBlank()) draft = (draft + " " + text).trim()
    }
    val startVoice = {
        val intent = Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH).apply {
            putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
            putExtra(RecognizerIntent.EXTRA_LANGUAGE, "zh-CN")
        }
        try {
            speechLauncher.launch(intent)
        } catch (_: ActivityNotFoundException) {
            vm.repo.toast("这台手机没有语音识别服务")
        }
    }

    LaunchedEffect(selected) { vm.selectConversation(selected) }

    /* 进会话（或退出搜索）时直接落到底部最新；之后的“贴底才自动跟随”交给下面的效果。 */
    var lastConv by remember { mutableStateOf("") }
    var lastSearching by remember { mutableStateOf(false) }
    LaunchedEffect(selected, searching) {
        if (searching) { lastSearching = true; return@LaunchedEffect }
        val entered = lastConv != selected
        val leftSearch = lastSearching
        lastConv = selected
        lastSearching = false
        if (entered || leftSearch) {
            withTimeoutOrNull(1500) {
                snapshotFlow { messages.lastOrNull()?.conversationId }.first { it == selected }
            }
            withTimeoutOrNull(800) {
                snapshotFlow { listState.layoutInfo.totalItemsCount }.first { it > 0 }
            }
            val last = listState.layoutInfo.totalItemsCount - 1
            if (last >= 0) listState.scrollToItem(last)
        }
    }

    val showJumpLatest by remember {
        derivedStateOf { listState.canScrollForward && !searching }
    }

    LaunchedEffect(messages.size, session.streamText.length, session.busy) {
        if (searching) return@LaunchedEffect
        if (messages.lastOrNull()?.conversationId != selected) return@LaunchedEffect
        if (messages.isNotEmpty() || session.streamText.isNotEmpty() || session.busy) {
            val last = listState.layoutInfo.totalItemsCount - 1
            if (last >= 0) {
                val visibleLast = listState.layoutInfo.visibleItemsInfo.lastOrNull()?.index ?: 0
                if (visibleLast >= last - 3) listState.animateScrollToItem(last)
            }
        }
    }

    ModalNavigationDrawer(
        drawerState = drawerState,
        drawerContent = {
            ModalDrawerSheet {
                SessionDrawer(
                    conversations = conversations,
                    selectedId = selected,
                    onPick = { id ->
                        vm.selectConversation(id)
                        scope.launch { drawerState.close() }
                    },
                    onNew = { showNewConv = true },
                    onRename = { renameTarget = it },
                )
            }
        },
    ) {
        Scaffold(
            containerColor = MaterialTheme.colorScheme.background,
            topBar = {
                TopAppBar(
                    colors = TopAppBarDefaults.topAppBarColors(
                        containerColor = MaterialTheme.colorScheme.background,
                    ),
                    navigationIcon = {
                        IconButton(onClick = { scope.launch { drawerState.open() } }) {
                            Icon(Icons.Filled.Menu, contentDescription = "会话列表")
                        }
                    },
                    title = {
                        Column {
                            Text(title, maxLines = 1, overflow = TextOverflow.Ellipsis)
                            SessionSubtitle(session)
                        }
                    },
                    actions = {
                        IconButton(onClick = { showDash = true; vm.refreshDashboard() }) {
                            Icon(Icons.Filled.Dashboard, contentDescription = "看板")
                        }
                        IconButton(onClick = {
                            searchOpen = !searchOpen
                            if (!searchOpen) {
                                searchText = ""
                                vm.setSearchQuery("")
                            }
                        }) {
                            Icon(Icons.Filled.Search, contentDescription = "搜索")
                        }
                        IconButton(onClick = { vm.refresh() }, enabled = !refreshing) {
                            if (refreshing) {
                                CircularProgressIndicator(
                                    modifier = Modifier.size(18.dp),
                                    strokeWidth = 2.dp,
                                )
                            } else {
                                Icon(Icons.Filled.Refresh, contentDescription = "刷新")
                            }
                        }
                    },
                )
            },
            bottomBar = {
                InputBar(
                    draft = draft,
                    onDraft = { draft = it },
                    attachments = attachments,
                    uploading = uploading,
                    busy = session.busy,
                    cancelling = session.cancelling,
                    onAttach = { pickLauncher.launch("*/*") },
                    onVoice = startVoice,
                    onRemoveAttachment = vm::removeAttachment,
                    onSend = {
                        if (draft.isNotBlank() || attachments.isNotEmpty()) {
                            vm.sendMessage(draft)
                            draft = ""
                        }
                        // 发完就收键盘、放掉焦点，效果和点空白处一致
                        focusManager.clearFocus()
                        keyboard?.hide()
                    },
                    onStop = vm::stop,
                )
            },
        ) { pad ->
            Column(
                modifier = Modifier
                    .padding(pad)
                    .fillMaxSize()
                    // 点输入框以外的对话区域就收起输入法；滚动手势是拖拽，不会误触发。
                    .pointerInput(Unit) {
                        detectTapGestures {
                            focusManager.clearFocus()
                            keyboard?.hide()
                        }
                    }
            ) {
                if (searchOpen) {
                    Column(Modifier.fillMaxWidth()) {
                        OutlinedTextField(
                            value = searchText,
                            onValueChange = {
                                searchText = it
                                vm.setSearchQuery(it)
                            },
                            placeholder = { Text(if (searchAll) "在所有会话里搜…" else "在当前会话里搜…") },
                            leadingIcon = { Icon(Icons.Filled.Search, null) },
                            trailingIcon = {
                                if (searchText.isNotEmpty()) {
                                    IconButton(onClick = {
                                        searchText = ""
                                        vm.setSearchQuery("")
                                    }) { Icon(Icons.Filled.Close, null) }
                                }
                            },
                            singleLine = true,
                            shape = RoundedCornerShape(14.dp),
                            modifier = Modifier
                                .fillMaxWidth()
                                .padding(horizontal = 12.dp, vertical = 4.dp),
                        )
                        Row(
                            modifier = Modifier
                                .fillMaxWidth()
                                .padding(horizontal = 12.dp),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(8.dp),
                        ) {
                            FilterChip(
                                selected = !searchAll,
                                onClick = { vm.setSearchAll(false) },
                                label = { Text("本会话") },
                            )
                            FilterChip(
                                selected = searchAll,
                                onClick = { vm.setSearchAll(true) },
                                label = { Text("全部会话") },
                            )
                            if (searching) {
                                Text(
                                    "${messages.size} 条结果",
                                    style = MaterialTheme.typography.labelSmall,
                                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                                )
                            }
                        }
                    }
                }

                if (!searching && canLoadOlder && messages.isNotEmpty()) {
                    // 放在列表外：列表首项必须是真实消息，加载更早时才能按 key 锚住当前阅读位置。
                    Text(
                        "↑ 上拉加载更早的 · 已显示 ${messages.size}/$totalCount",
                        style = MaterialTheme.typography.labelSmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                        modifier = Modifier
                            .fillMaxWidth()
                            .clickable { triggerLoadOlder() }
                            .padding(vertical = 4.dp),
                        textAlign = androidx.compose.ui.text.style.TextAlign.Center,
                    )
                }
                Box(
                    modifier = Modifier
                        .weight(1f)
                        .fillMaxWidth(),
                ) {
                LazyColumn(
                    state = listState,
                    modifier = Modifier.fillMaxSize(),
                    contentPadding = PaddingValues(horizontal = 12.dp, vertical = 10.dp),
                    verticalArrangement = Arrangement.spacedBy(10.dp),
                ) {
                    items(messages, key = { it.uid }) { msg ->
                        Column {
                            if (searching && searchAll && msg.conversationId != selected) {
                                val convTitle = conversations.firstOrNull { it.id == msg.conversationId }?.title
                                    ?: msg.conversationId
                                Text(
                                    "来自：$convTitle",
                                    style = MaterialTheme.typography.labelSmall,
                                    color = MaterialTheme.colorScheme.primary,
                                    modifier = Modifier
                                        .padding(start = 36.dp, bottom = 2.dp)
                                        .clickable {
                                            vm.openConversationFromSearch(msg.conversationId)
                                            searchText = ""
                                            searchOpen = false
                                        }
                                        .padding(vertical = 2.dp),
                                )
                            }
                            MessageBubble(vm, msg)
                        }
                    }
                    // 思考卡片要一直在，直到这一轮结束。以前只要开始出正文就把卡片藏了，
                    // 结果就是「只看到她半截回复、看不到思考」，退出重进 hello 又把 thought 带回来。
                    if (!searching && session.busy &&
                        (session.streamText.isBlank() || session.thought.isNotBlank() || session.tools.isNotEmpty())
                    ) {
                        item(key = "thinking") { ThinkingCard(session) }
                    }
                    if (!searching && session.streamText.isNotBlank()) {
                        item(key = "stream") { StreamingBubble(session) }
                    }
                    item(key = "tail") { Spacer(Modifier.height(4.dp)) }
                }
                    if (showJumpLatest) {
                        SmallFloatingActionButton(
                            onClick = {
                                scope.launch {
                                    val last = listState.layoutInfo.totalItemsCount - 1
                                    if (last >= 0) listState.animateScrollToItem(last)
                                }
                            },
                            modifier = Modifier
                                .align(Alignment.BottomEnd)
                                .padding(end = 16.dp, bottom = 12.dp),
                            containerColor = MaterialTheme.colorScheme.primaryContainer,
                            contentColor = MaterialTheme.colorScheme.onPrimaryContainer,
                        ) {
                            Icon(Icons.Filled.KeyboardArrowDown, contentDescription = "回到最新消息")
                        }
                    }
                }
            }
        }
    }

    if (showDash) {
        DashboardSheet(vm, onDismiss = { showDash = false })
    }

    if (showNewConv) {
        TextInputDialog(
            title = "新会话",
            hint = "会话名（只影响分组，她仍共享同一个脑子）",
            confirm = "创建",
            onDismiss = { showNewConv = false },
            onConfirm = { name ->
                vm.newConversation(name)
                showNewConv = false
            },
        )
    }

    renameTarget?.let { target ->
        TextInputDialog(
            title = "改会话名",
            hint = "新名字",
            initial = target.title,
            confirm = "保存",
            onDismiss = { renameTarget = null },
            onConfirm = { name ->
                vm.renameConversation(target.id, name)
                renameTarget = null
            },
        )
    }
}

@Composable
private fun SessionSubtitle(session: SessionState) {
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
        val (text, color) = when {
            session.busy -> "正在想…" to Color(0xFFFFB74D)
            session.ws.name == "ONLINE" -> "在线" to Color(0xFF81C784)
            session.ws.name == "CONNECTING" -> "重连中…" to Color(0xFF90CAF9)
            else -> "离线" to MaterialTheme.colorScheme.onSurfaceVariant
        }
        Box(Modifier.size(6.dp).background(color, CircleShape))
        Text(text, style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
    }
}

/* ───────────── 抽屉：会话列表 ───────────── */

@OptIn(ExperimentalMaterial3Api::class, ExperimentalFoundationApi::class)
@Composable
private fun SessionDrawer(
    conversations: List<ConversationEntity>,
    selectedId: String,
    onPick: (String) -> Unit,
    onNew: () -> Unit,
    onRename: (ConversationEntity) -> Unit,
) {
    Column(Modifier.fillMaxSize()) {
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .padding(16.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Text("会话", style = MaterialTheme.typography.titleLarge, modifier = Modifier.weight(1f))
            IconButton(onClick = onNew) {
                Icon(Icons.Filled.Add, contentDescription = "新会话")
            }
        }
        HorizontalDivider()
        LazyColumn(Modifier.fillMaxWidth().weight(1f)) {
            items(conversations, key = { it.id }) { conv ->
                NavigationDrawerItem(
                    label = {
                        Column {
                            Text(conv.title, maxLines = 1, overflow = TextOverflow.Ellipsis)
                            Text(
                                formatClock(conv.updatedAt),
                                style = MaterialTheme.typography.labelSmall,
                                color = MaterialTheme.colorScheme.onSurfaceVariant,
                            )
                        }
                    },
                    badge = {
                        if (conv.unread > 0) {
                            Badge { Text(conv.unread.coerceAtMost(99).toString()) }
                        }
                    },
                    selected = conv.id == selectedId,
                    onClick = { onPick(conv.id) },
                    modifier = Modifier
                        .padding(horizontal = 10.dp, vertical = 2.dp)
                        .combinedClickable(
                            onClick = { onPick(conv.id) },
                            onLongClick = { onRename(conv) },
                        ),
                )
            }
        }
        HorizontalDivider()
        Row(
            modifier = Modifier.fillMaxWidth().padding(14.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Text(
                "长按会话可改名",
                style = MaterialTheme.typography.labelSmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
        }
    }
}

/* ───────────── 消息气泡 ───────────── */

@Composable
private fun MessageBubble(vm: AppViewModel, msg: MessageEntity) {
    val isUser = msg.sender == "user"
    val meta = remember(msg.metadataJson) { parseMetadata(msg.metadataJson) }

    when {
        msg.messageType == "notice" -> {
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.Center) {
                Text(
                    msg.content,
                    style = MaterialTheme.typography.labelSmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    modifier = Modifier
                        .background(MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.6f), RoundedCornerShape(50))
                        .padding(horizontal = 10.dp, vertical = 4.dp),
                )
            }
        }
        isUser -> UserBubble(vm, msg, meta)
        else -> AgentBubble(vm, msg, meta)
    }
}

@Composable
private fun UserBubble(vm: AppViewModel, msg: MessageEntity, meta: kotlinx.serialization.json.JsonObject?) {
    Column(
        modifier = Modifier.fillMaxWidth(),
        horizontalAlignment = Alignment.End,
    ) {
        val bubbleColor = MaterialTheme.colorScheme.primaryContainer
        val textColor = MaterialTheme.colorScheme.onPrimaryContainer
        Column(
            modifier = Modifier
                .widthIn(max = 300.dp)
                .clip(RoundedCornerShape(16.dp, 16.dp, 4.dp, 16.dp))
                .background(bubbleColor)
                .then(
                    if (msg.pending && msg.clientMsgId != null) {
                        Modifier.clickable { vm.retry(msg.clientMsgId) }
                    } else Modifier
                )                .padding(horizontal = 12.dp, vertical = 8.dp)
                .alpha(if (msg.pending) 0.65f else 1f),
        ) {
            if (msg.messageType == "image") {
                val mediaId = meta?.get("media_id")?.jsonPrimitive?.contentOrNull
                if (mediaId != null) MediaImage(vm, mediaId)
            } else {
                // 长按气泡里的文字可以拖选一部分；右上角的复制按钮复制整条。
                SelectionContainer {
                    Text(msg.content, style = MaterialTheme.typography.bodyLarge, color = textColor)
                }
            }
            val files = meta?.get("files")?.jsonArray
            if (files != null && files.isNotEmpty()) {
                Spacer(Modifier.height(4.dp))
                files.forEach { f ->
                    val name = f.jsonObjectSafe()?.get("name")?.jsonPrimitive?.contentOrNull ?: "文件"
                    Text("📎 $name", style = MaterialTheme.typography.labelMedium, color = textColor.copy(alpha = 0.85f))
                }
            }
        }
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
            if (msg.pending) {
                Text(
                    if (msg.sendStatus == "failed") "发送失败 · 点气泡重试" else "发送中…",
                    style = MaterialTheme.typography.labelSmall,
                    color = if (msg.sendStatus == "failed") MaterialTheme.colorScheme.error
                    else MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
            Text(
                formatDayTime(msg.createdAt),
                style = MaterialTheme.typography.labelSmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant.copy(alpha = 0.7f),
            )
            if (msg.messageType != "image" && msg.content.isNotBlank()) {
                CopyButton(msg.content)
            }
        }
    }
}

@Composable
private fun AgentBubble(vm: AppViewModel, msg: MessageEntity, meta: kotlinx.serialization.json.JsonObject?) {
    Column(modifier = Modifier.fillMaxWidth(), horizontalAlignment = Alignment.Start) {
        when (msg.messageType) {
            "image" -> {
                val mediaId = meta?.get("media_id")?.jsonPrimitive?.contentOrNull
                AgentRow(showAvatar = true) {
                    if (mediaId != null) MediaImage(vm, mediaId)
                }
            }
            "file" -> {
                val mediaId = meta?.get("media_id")?.jsonPrimitive?.contentOrNull
                AgentRow(showAvatar = true) {
                    if (mediaId != null) {
                        FileCard(
                            vm = vm,
                            mediaId = mediaId,
                            name = meta["name"]?.jsonPrimitive?.contentOrNull ?: msg.content,
                            mime = meta["mime"]?.jsonPrimitive?.contentOrNull ?: "",
                        )
                    }
                }
            }
            else -> {
                // 微信式：把一条长回复按段落/句子拆成几口气泡，逐条排下来。
                val segments = remember(msg.content) { splitChatSegments(msg.content) }
                if (segments.isEmpty()) {
                    AgentTextRow("", showAvatar = true)
                } else {
                    Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                        segments.forEachIndexed { idx, seg ->
                            AgentTextRow(seg, showAvatar = idx == 0)
                        }
                    }
                }
            }
        }
        Spacer(Modifier.height(2.dp))
        Row(
            modifier = Modifier.padding(start = 36.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(4.dp),
        ) {
            Text(
                formatDayTime(msg.createdAt),
                style = MaterialTheme.typography.labelSmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant.copy(alpha = 0.7f),
            )
            if (msg.messageType == "text" && msg.content.isNotBlank()) {
                CopyButton(msg.content)
            }
        }
    }
}

/** 左侧一行：头像 + 内容。后续气泡用等宽空位对齐，不再重复画头像。 */
@Composable
private fun AgentRow(showAvatar: Boolean, content: @Composable () -> Unit) {
    Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        if (showAvatar) {
            Box(
                modifier = Modifier
                    .size(28.dp)
                    .background(MaterialTheme.colorScheme.primary.copy(alpha = 0.18f), CircleShape),
                contentAlignment = Alignment.Center,
            ) {
                Text("她", style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.primary)
            }
        } else {
            Spacer(Modifier.width(28.dp))
        }
        content()
    }
}

@Composable
private fun AgentTextRow(text: String, showAvatar: Boolean) {
    AgentRow(showAvatar) {
        Surface(
            color = MaterialTheme.colorScheme.surface,
            shape = RoundedCornerShape(4.dp, 16.dp, 16.dp, 16.dp),
            tonalElevation = 1.dp,
        ) {
            Column(Modifier.padding(horizontal = 12.dp, vertical = 8.dp)) {
                if (text.isBlank()) {
                    Text("…", style = MaterialTheme.typography.bodyLarge)
                } else {
                    SelectionContainer { MarkdownBubble(text) }
                }
            }
        }
    }
}

@Composable
private fun MarkdownBubble(content: String) {
    val md = remember(content) { com.myclaw.app.ui.parseMarkdown(content) }
    if (md.size == 1 && md[0] is com.myclaw.app.ui.MdBlock.Para) {
        com.myclaw.app.ui.MarkdownText(content, modifier = Modifier.widthIn(max = 300.dp))
    } else {
        com.myclaw.app.ui.MarkdownText(content, modifier = Modifier.widthIn(max = 320.dp))
    }
}

/** 一键复制整条消息；只想复制一部分时长按文本拖选，用系统菜单复制。 */
@Composable
private fun CopyButton(text: String) {
    val ctx = LocalContext.current
    val clipboard = LocalClipboardManager.current
    Box(
        modifier = Modifier
            .size(24.dp)
            .clip(CircleShape)
            .clickable {
                clipboard.setText(AnnotatedString(text))
                android.widget.Toast.makeText(ctx, "已复制整条消息", android.widget.Toast.LENGTH_SHORT).show()
            },
        contentAlignment = Alignment.Center,
    ) {
        Icon(
            Icons.Filled.ContentCopy,
            contentDescription = "复制整条消息",
            tint = MaterialTheme.colorScheme.onSurfaceVariant.copy(alpha = 0.55f),
            modifier = Modifier.size(14.dp),
        )
    }
}

@Composable
private fun MediaImage(vm: AppViewModel, mediaId: String) {
    var preview by remember { mutableStateOf(false) }
    val ctx = LocalContext.current
    val request = remember(mediaId) {
        ImageRequest.Builder(ctx)
            .data(vm.repo.mediaUrl(mediaId, 800))
            .addHeader("Authorization", "Bearer ${vm.repo.tokenForMedia().orEmpty()}")
            .crossfade(true)
            .build()
    }
    AsyncImage(
        model = request,
        contentDescription = "图片",
        contentScale = ContentScale.FillWidth,
        modifier = Modifier
            .widthIn(max = 260.dp)
            .clip(RoundedCornerShape(10.dp))
            .clickable { preview = true },
    )
    if (preview) {
        ImagePreviewDialog(vm, mediaId, onDismiss = { preview = false })
    }
}

@Composable
private fun ImagePreviewDialog(vm: AppViewModel, mediaId: String, onDismiss: () -> Unit) {
    val ctx = LocalContext.current
    val request = remember(mediaId) {
        ImageRequest.Builder(ctx)
            .data(vm.repo.mediaUrl(mediaId))
            .addHeader("Authorization", "Bearer ${vm.repo.tokenForMedia().orEmpty()}")
            .build()
    }
    var scale by remember { mutableFloatStateOf(1f) }
    var offset by remember { mutableStateOf(Offset.Zero) }
    var box by remember { mutableStateOf(IntSize.Zero) }
    val gesture = rememberTransformableState { zoom, pan, _ ->
        val next = (scale * zoom).coerceIn(1f, 8f)
        scale = next
        // 缩回原始大小时把位移一起归零，避免图片停在屏幕外
        offset = if (next <= 1f) Offset.Zero else clampPan(offset + pan, next, box)
    }
    androidx.compose.ui.window.Dialog(
        onDismissRequest = onDismiss,
        properties = androidx.compose.ui.window.DialogProperties(usePlatformDefaultWidth = false),
    ) {
        Box(
            modifier = Modifier
                .fillMaxSize()
                .background(Color.Black.copy(alpha = 0.94f))
                .onSizeChanged { box = it }
                .pointerInput(Unit) {
                    detectTapGestures(
                        onTap = { if (scale <= 1.01f) onDismiss() },
                        onDoubleTap = { tap ->
                            if (scale > 1.01f) {
                                scale = 1f
                                offset = Offset.Zero
                            } else {
                                // 以双击位置为中心放大，方便看细节
                                val target = 2.5f
                                val cx = tap.x - box.width / 2f
                                val cy = tap.y - box.height / 2f
                                scale = target
                                offset = clampPan(
                                    Offset(-cx * (target - 1f), -cy * (target - 1f)),
                                    target,
                                    box,
                                )
                            }
                        },
                    )
                }
                .transformable(gesture),
            contentAlignment = Alignment.Center,
        ) {
            AsyncImage(
                model = request,
                contentDescription = "查看大图",
                contentScale = ContentScale.Fit,
                modifier = Modifier
                    .fillMaxSize()
                    .graphicsLayer {
                        scaleX = scale
                        scaleY = scale
                        translationX = offset.x
                        translationY = offset.y
                    },
            )
            IconButton(
                onClick = onDismiss,
                modifier = Modifier
                    .align(Alignment.TopEnd)
                    .padding(12.dp),
            ) {
                Icon(Icons.Filled.Close, contentDescription = "关闭", tint = Color.White)
            }
            if (scale <= 1.01f) {
                Text(
                    "双指缩放 · 双击放大 · 点空白关闭",
                    style = MaterialTheme.typography.labelSmall,
                    color = Color.White.copy(alpha = 0.55f),
                    modifier = Modifier
                        .align(Alignment.BottomCenter)
                        .padding(bottom = 28.dp),
                )
            }
        }
    }
}

/** 把平移限制在放大后可移动的范围内，防止图片被拖出屏幕。 */
private fun clampPan(offset: Offset, scale: Float, box: IntSize): Offset {
    if (scale <= 1.01f || box.width == 0 || box.height == 0) return Offset.Zero
    val maxX = box.width * (scale - 1f) / 2f
    val maxY = box.height * (scale - 1f) / 2f
    return Offset(
        offset.x.coerceIn(-maxX, maxX),
        offset.y.coerceIn(-maxY, maxY),
    )
}

@Composable
private fun FileCard(vm: AppViewModel, mediaId: String, name: String, mime: String) {
    val ctx = LocalContext.current
    val downloads by vm.downloads.collectAsStateWithLifecycle()
    val cached = remember(mediaId, name) { vm.repo.cachedFile(mediaId, name) }
    val state = downloads[mediaId]
        ?: if (cached != null) DownloadState(DownloadStatus.DONE, 1f, cached) else DownloadState()
    // 只在「这次会话里点过下载」完成后自动弹出打开，已下载的老附件不打扰。
    var startedHere by remember(mediaId) { mutableStateOf(false) }

    LaunchedEffect(state.status) {
        if (startedHere && state.status == DownloadStatus.DONE) {
            startedHere = false
            state.file?.let { openFile(ctx, it, mime, name) }
        }
    }

    Surface(
        color = MaterialTheme.colorScheme.surface,
        shape = RoundedCornerShape(12.dp),
        tonalElevation = 1.dp,
        modifier = Modifier
            .widthIn(max = 280.dp)
            .clickable {
                when (state.status) {
                    DownloadStatus.RUNNING -> Unit
                    DownloadStatus.DONE -> {
                        val file = state.file ?: vm.repo.cachedFile(mediaId, name)
                        if (file != null) openFile(ctx, file, mime, name)
                        else vm.downloadAttachment(mediaId, name)
                    }
                    else -> {
                        startedHere = true
                        vm.downloadAttachment(mediaId, name)
                    }
                }
            },
    ) {
        Column {
            Row(Modifier.padding(12.dp), verticalAlignment = Alignment.CenterVertically) {
                Icon(Icons.Filled.InsertDriveFile, null, tint = MaterialTheme.colorScheme.primary)
                Spacer(Modifier.width(10.dp))
                Column(Modifier.weight(1f)) {
                    Text(name, maxLines = 1, overflow = TextOverflow.Ellipsis, style = MaterialTheme.typography.bodyMedium)
                    Text(
                        when (state.status) {
                            DownloadStatus.RUNNING ->
                                if (state.progress < 0f) "下载中 · ${fmtBytes(state.bytes)}"
                                else "下载中 ${(state.progress * 100).toInt()}% · ${fmtBytes(state.bytes)}"
                            DownloadStatus.DONE -> "已下载 · 点开"
                            DownloadStatus.FAILED -> "下载失败 · 点重试"
                            DownloadStatus.IDLE -> "点一下下载"
                        },
                        style = MaterialTheme.typography.labelSmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                }
                when (state.status) {
                    DownloadStatus.RUNNING -> CircularProgressIndicator(Modifier.size(16.dp), strokeWidth = 2.dp)
                    DownloadStatus.DONE -> Icon(
                        Icons.Filled.CheckCircle, null,
                        tint = Color(0xFF81C784), modifier = Modifier.size(20.dp),
                    )
                    DownloadStatus.FAILED -> Icon(Icons.Filled.Refresh, null, tint = MaterialTheme.colorScheme.error)
                    DownloadStatus.IDLE -> Icon(Icons.Filled.Download, null, tint = MaterialTheme.colorScheme.onSurfaceVariant)
                }
            }
            if (state.status == DownloadStatus.RUNNING) {
                val bar = Modifier
                    .fillMaxWidth()
                    .padding(horizontal = 12.dp)
                    .padding(bottom = 10.dp)
                if (state.progress < 0f) {
                    // 总长未知（代理/隧道拿掉 Content-Length）：走不确定进度，至少让用户看到在动。
                    LinearProgressIndicator(modifier = bar)
                } else {
                    LinearProgressIndicator(progress = { state.progress }, modifier = bar)
                }
            }
        }
    }
}

private fun fmtBytes(bytes: Long): String {
    if (bytes <= 0) return "0 B"
    if (bytes < 1024) return "$bytes B"
    val kb = bytes / 1024.0
    if (kb < 1024) return String.format("%.1f KB", kb)
    return String.format("%.1f MB", kb / 1024.0)
}

private fun mimeFor(name: String, mime: String): String {
    val lower = name.lowercase()
    return when {
        lower.endsWith(".apk") -> "application/vnd.android.package-archive"
        mime.isNotBlank() -> mime
        lower.endsWith(".pdf") -> "application/pdf"
        lower.endsWith(".zip") -> "application/zip"
        lower.endsWith(".txt") || lower.endsWith(".md") -> "text/plain"
        lower.endsWith(".jpg") || lower.endsWith(".jpeg") -> "image/jpeg"
        lower.endsWith(".png") -> "image/png"
        else -> "application/octet-stream"
    }
}

private fun openFile(ctx: android.content.Context, file: File, mime: String, name: String) {
    val resolved = mimeFor(name.ifBlank { file.name }, mime)
    if (resolved == "application/vnd.android.package-archive" && Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
        val pm: PackageManager = ctx.packageManager
        if (!pm.canRequestPackageInstalls()) {
            android.widget.Toast.makeText(ctx, "请先允许 MyClaw 安装未知应用，再点一次", android.widget.Toast.LENGTH_LONG).show()
            runCatching {
                ctx.startActivity(
                    Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:${ctx.packageName}"))
                        .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                )
            }
            return
        }
    }
    val uri = FileProvider.getUriForFile(ctx, "${ctx.packageName}.files", file)
    val intent = Intent(Intent.ACTION_VIEW).apply {
        setDataAndType(uri, resolved)
        addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK)
    }
    try {
        ctx.startActivity(intent)
    } catch (_: ActivityNotFoundException) {
        android.widget.Toast.makeText(ctx, "没有能打开这个文件的应用", android.widget.Toast.LENGTH_SHORT).show()
    }
}

/* ───────────── 流式 / 思考 ───────────── */

@Composable
private fun ThinkingCard(session: SessionState) {
    Card(
        colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface.copy(alpha = 0.7f)),
        modifier = Modifier.fillMaxWidth(),
    ) {
        Column(Modifier.padding(12.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                CircularProgressIndicator(Modifier.size(14.dp), strokeWidth = 2.dp)
                Text(
                    if (session.cancelling) "正在停下…" else "她正在想…",
                    style = MaterialTheme.typography.labelMedium,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
            if (session.thought.isNotBlank()) {
                Text(
                    session.thought.takeLast(600),
                    style = MaterialTheme.typography.bodyMedium,
                    color = MaterialTheme.colorScheme.onSurfaceVariant.copy(alpha = 0.8f),
                    maxLines = 4,
                    overflow = TextOverflow.Ellipsis,
                )
            }
            if (session.tools.isNotEmpty()) {
                Row(
                    modifier = Modifier.horizontalScroll(rememberScrollState()),
                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                ) {
                    session.tools.takeLast(4).forEach { tool ->
                        StatusChip(
                            text = tool.title + if (tool.status.isNotBlank()) " · ${tool.status}" else "",
                            color = MaterialTheme.colorScheme.secondary,
                        )
                    }
                }
            }
        }
    }
}

@Composable
private fun StreamingBubble(session: SessionState) {
    // 边流边分：已经说完的句子先成气泡，光标只挂在最后一句上。
    val segments = remember(session.streamText) { splitChatSegments(session.streamText, max = 40) }
    val shown = if (segments.isEmpty()) listOf("") else segments
    Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(4.dp)) {
        shown.forEachIndexed { idx, seg ->
            AgentRow(showAvatar = idx == 0) {
                Surface(
                    color = MaterialTheme.colorScheme.surface,
                    shape = RoundedCornerShape(4.dp, 16.dp, 16.dp, 16.dp),
                    tonalElevation = 1.dp,
                ) {
                    Column(Modifier.padding(horizontal = 12.dp, vertical = 8.dp).widthIn(max = 320.dp)) {
                        if (seg.isNotBlank()) com.myclaw.app.ui.MarkdownText(seg)
                        if (idx == shown.lastIndex) {
                            Text(
                                "▍",
                                color = MaterialTheme.colorScheme.primary,
                                fontWeight = FontWeight.Bold,
                            )
                        }
                    }
                }
            }
        }
    }
}

/* ───────────── 把一条长回复拆成几口气泡 ───────────── */

private val LIST_MARKER = Regex("^([-*+]|\\d+[.)])\\s+.*")

/**
 * 微信式分段：让小 claw 的话一句一句冒出来，而不是一大坨。
 *
 * - 空行 / 段落天然分段；
 * - 普通段落里按句号、问号、叹号、省略号断句；
 * - ``` 代码块、| 表格、> 引用、- 列表整块保留，不拆散；
 * - 英文 ?!.. 只有在后面是空白或中文时才断，避免把 URL 查询串切断；
 * - 最多 [max] 段，超出的并进最后一段，防止刷屏。
 */
private fun splitChatSegments(raw: String, max: Int = 16): List<String> {
    if (raw.isBlank()) return emptyList()
    val lines = raw.replace("\r\n", "\n").split('\n')
    val blocks = ArrayList<String>()
    val para = StringBuilder()

    fun flushPara() {
        val t = para.toString().trim()
        if (t.isNotEmpty()) blocks.add(t)
        para.setLength(0)
    }

    var i = 0
    while (i < lines.size) {
        val line = lines[i]
        val trimmed = line.trim()

        // 代码块：从 ``` 到下一个 ```，原样保留
        if (trimmed.startsWith("```")) {
            flushPara()
            val code = StringBuilder(line)
            i++
            while (i < lines.size) {
                code.append('\n').append(lines[i])
                val closing = lines[i].trim().startsWith("```")
                i++
                if (closing) break
            }
            blocks.add(code.toString().trim())
            continue
        }

        // 表格 / 引用 / 列表 / 标题：同类连续行归为一块
        val kind = when {
            trimmed.startsWith("|") -> "table"
            trimmed.startsWith(">") -> "quote"
            trimmed.startsWith("#") -> "heading"
            LIST_MARKER.matches(trimmed) -> "list"
            else -> ""
        }
        if (kind.isNotEmpty()) {
            flushPara()
            val block = StringBuilder(line)
            i++
            while (i < lines.size) {
                val next = lines[i].trim()
                val same = when (kind) {
                    "table" -> next.startsWith("|")
                    "quote" -> next.startsWith(">")
                    "list" -> LIST_MARKER.matches(next)
                    else -> false
                }
                if (!same) break
                block.append('\n').append(lines[i])
                i++
            }
            blocks.add(block.toString().trim())
            continue
        }

        if (trimmed.isEmpty()) {
            flushPara()
        } else {
            if (para.isNotEmpty()) para.append('\n')
            para.append(line)
        }
        i++
    }
    flushPara()

    // 普通段落再拆成句子；结构块（代码/表格/引用/列表/标题）保持完整
    val segments = ArrayList<String>()
    for (b in blocks) {
        val head = b.trimStart()
        val structural = head.startsWith("```") || head.startsWith("|") ||
            head.startsWith(">") || head.startsWith("#") || LIST_MARKER.matches(head.lineSequence().first().trim())
        if (structural) segments.add(b) else segments.addAll(splitSentences(b))
    }

    if (segments.size <= max) return segments
    return segments.take(max - 1) + segments.drop(max - 1).joinToString("")
}

private fun splitSentences(text: String): List<String> {
    val out = ArrayList<String>()
    val sb = StringBuilder()
    var inCode = false
    var i = 0
    while (i < text.length) {
        val c = text[i]
        if (c == '`') inCode = !inCode
        sb.append(c)
        i++
        if (inCode) continue
        val boundary = when (c) {
            '。', '！', '？' -> true
            '!', '?', '…' -> {
                val nxt = if (i < text.length) text[i] else '\u0000'
                nxt == '\u0000' || nxt.isWhitespace() || nxt.code > 0x2E80 ||
                    nxt in "\"”’」』）)】》"
            }
            else -> false
        }
        if (!boundary) continue
        // 收尾符号并进来（引号、括号、连续的 !?…）
        while (i < text.length && text[i] in "”’\"」』）)】》!?…") {
            sb.append(text[i])
            i++
        }
        val s = sb.toString().trim()
        if (s.isNotEmpty()) out.add(s)
        sb.setLength(0)
    }
    val tail = sb.toString().trim()
    if (tail.isNotEmpty()) out.add(tail)
    return out
}

/* ───────────── 输入栏 ───────────── */

@Composable
private fun InputBar(
    draft: String,
    onDraft: (String) -> Unit,
    attachments: List<FileRefDto>,
    uploading: Boolean,
    busy: Boolean,
    cancelling: Boolean,
    onAttach: () -> Unit,
    onVoice: () -> Unit,
    onRemoveAttachment: (String) -> Unit,
    onSend: () -> Unit,
    onStop: () -> Unit,
) {
    Surface(color = MaterialTheme.colorScheme.surface, tonalElevation = 3.dp) {
        Column(
            Modifier
                .navigationBarsPadding()
                .imePadding()
                .padding(horizontal = 8.dp, vertical = 6.dp)
        ) {
            if (attachments.isNotEmpty()) {
                Row(
                    modifier = Modifier.horizontalScroll(rememberScrollState()).padding(bottom = 4.dp),
                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                ) {
                    attachments.forEach { f ->
                        AssistChip(
                            onClick = { onRemoveAttachment(f.id) },
                            label = { Text(f.name, maxLines = 1) },
                            trailingIcon = { Icon(Icons.Filled.Close, null, modifier = Modifier.size(14.dp)) },
                        )
                    }
                }
            }
            if (uploading) {
                LinearProgressIndicator(Modifier.fillMaxWidth().padding(bottom = 4.dp))
            }
            Row(verticalAlignment = Alignment.CenterVertically) {
                IconButton(onClick = onAttach, enabled = !uploading) {
                    Icon(Icons.Filled.AttachFile, contentDescription = "附件", tint = MaterialTheme.colorScheme.onSurfaceVariant)
                }
                TextField(
                    value = draft,
                    onValueChange = onDraft,
                    modifier = Modifier.weight(1f),
                    placeholder = { Text("和她说点什么…") },
                    shape = RoundedCornerShape(22.dp),
                    colors = TextFieldDefaults.colors(
                        focusedContainerColor = MaterialTheme.colorScheme.surfaceVariant,
                        unfocusedContainerColor = MaterialTheme.colorScheme.surfaceVariant,
                        focusedIndicatorColor = Color.Transparent,
                        unfocusedIndicatorColor = Color.Transparent,
                    ),
                    maxLines = 5,
                    keyboardOptions = KeyboardOptions(imeAction = ImeAction.Default),
                )
                if (draft.isBlank()) {
                    IconButton(onClick = onVoice) {
                        Icon(Icons.Filled.Mic, contentDescription = "语音输入", tint = MaterialTheme.colorScheme.onSurfaceVariant)
                    }
                }
                Spacer(Modifier.width(4.dp))
                FilledIconButton(
                    onClick = { if (busy) onStop() else onSend() },
                    enabled = busy || draft.isNotBlank() || attachments.isNotEmpty(),
                ) {
                    if (busy) {
                        Icon(Icons.Filled.Stop, contentDescription = if (cancelling) "停止中" else "停下")
                    } else {
                        Icon(Icons.AutoMirrored.Filled.Send, contentDescription = "发送")
                    }
                }
            }
        }
    }
}

/* ───────────── 看板抽屉 ───────────── */

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun DashboardSheet(vm: AppViewModel, onDismiss: () -> Unit) {
    val dash by vm.dash.collectAsStateWithLifecycle()
    val shot by vm.dashShot.collectAsStateWithLifecycle()
    val loading by vm.dashLoading.collectAsStateWithLifecycle()
    val shotLoading by vm.shotLoading.collectAsStateWithLifecycle()
    val error by vm.dashError.collectAsStateWithLifecycle()
    var selectedBot by remember { mutableStateOf<String?>(null) }
    var sendText by remember { mutableStateOf("") }
    var showShot by remember { mutableStateOf(false) }

    ModalBottomSheet(onDismissRequest = onDismiss) {
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .verticalScroll(rememberScrollState())
                .padding(horizontal = 16.dp)
                .padding(bottom = 24.dp),
            verticalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text("看板", style = MaterialTheme.typography.titleLarge, modifier = Modifier.weight(1f))
                if (loading) CircularProgressIndicator(Modifier.size(18.dp), strokeWidth = 2.dp)
                IconButton(onClick = { vm.refreshDashboard(selectedBot) }, enabled = !loading) {
                    Icon(Icons.Filled.Refresh, null)
                }
            }
            error?.let {
                Text(it, color = MaterialTheme.colorScheme.error, style = MaterialTheme.typography.bodyMedium)
            }

            val bots = dash?.bots ?: emptyList()
            if (bots.isEmpty() && !loading) {
                Text(
                    "看板没有数据。确认 live-view 在跑（7077），或这台机器的 /api/dashboard 配置。",
                    style = MaterialTheme.typography.bodyMedium,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
            bots.forEach { bot ->
                DashboardBotCard(
                    bot = bot,
                    selected = (selectedBot ?: bots.firstOrNull()?.id) == bot.id,
                    onClick = {
                        selectedBot = bot.id
                        vm.refreshDashboard(bot.id)
                    },
                )
            }

            dash?.current?.let { detail ->
                Card(
                    colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
                    modifier = Modifier.fillMaxWidth(),
                ) {
                    Column(Modifier.padding(12.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                        Text("详情 · ${detail.src.ifBlank { "-" }}", style = MaterialTheme.typography.labelMedium)
                        if (detail.thought.isNotBlank()) {
                            Text(
                                detail.thought.take(800),
                                style = MaterialTheme.typography.bodyMedium,
                                color = MaterialTheme.colorScheme.onSurfaceVariant,
                            )
                        }
                        detail.tools.take(6).forEach {
                            Text("· $it", style = MaterialTheme.typography.bodySmall)
                        }
                        detail.events.take(8).forEach {
                            Text(it, style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                        }
                    }
                }
            }

            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                TextButton(onClick = { vm.refreshShot() }, enabled = !shotLoading) {
                    if (shotLoading) {
                        CircularProgressIndicator(Modifier.size(14.dp), strokeWidth = 2.dp)
                        Spacer(Modifier.width(6.dp))
                    }
                    Text(if (shotLoading) "截屏中…" else "截屏看看")
                }
                if (shot != null) {
                    TextButton(onClick = { showShot = true }) { Text("看大图") }
                }
            }
            shot?.let {
                AsyncImage(
                    model = it,
                    contentDescription = "模拟器截屏",
                    contentScale = ContentScale.FillWidth,
                    modifier = Modifier
                        .fillMaxWidth()
                        .clip(RoundedCornerShape(10.dp))
                        .clickable { showShot = true },
                )
            }

            HorizontalDivider()
            Text("给机器人投递一句话", style = MaterialTheme.typography.labelMedium)
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                OutlinedTextField(
                    value = sendText,
                    onValueChange = { sendText = it },
                    modifier = Modifier.weight(1f),
                    placeholder = { Text("比如：帮我看看微信…") },
                    maxLines = 3,
                )
                Button(
                    onClick = {
                        val bot = selectedBot ?: dash?.bots?.firstOrNull()?.id ?: return@Button
                        vm.dashboardSend(bot, sendText) { ok -> if (ok) sendText = "" }
                    },
                    enabled = sendText.isNotBlank(),
                ) { Text("投递") }
            }
            Text(
                "b / c 实例目前没有网页入口，只能在这里看状态；投递只对跑着的实例有效。",
                style = MaterialTheme.typography.labelSmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
        }
    }

    if (showShot && shot != null) {
        androidx.compose.ui.window.Dialog(onDismissRequest = { showShot = false }) {
            AsyncImage(
                model = shot,
                contentDescription = "截屏大图",
                contentScale = ContentScale.Fit,
                modifier = Modifier.fillMaxWidth().clickable { showShot = false },
            )
        }
    }
}

@Composable
private fun DashboardBotCard(bot: DashBot, selected: Boolean, onClick: () -> Unit) {
    val color = when {
        bot.broken -> MaterialTheme.colorScheme.error
        bot.inFlight -> Color(0xFFFFB74D)
        bot.alive == true -> Color(0xFF81C784)
        else -> MaterialTheme.colorScheme.onSurfaceVariant
    }
    Card(
        colors = CardDefaults.cardColors(
            containerColor = if (selected) MaterialTheme.colorScheme.surfaceVariant
            else MaterialTheme.colorScheme.surface
        ),
        modifier = Modifier.fillMaxWidth().clickable(onClick = onClick),
    ) {
        Row(Modifier.padding(12.dp), verticalAlignment = Alignment.CenterVertically) {
            Box(Modifier.size(8.dp).background(color, CircleShape))
            Spacer(Modifier.width(10.dp))
            Column(Modifier.weight(1f)) {
                Text("${bot.name.ifBlank { bot.id }} · ${bot.id}", style = MaterialTheme.typography.bodyMedium)
                Text(
                    when {
                        bot.inFlight -> "干活中 ${bot.turnSec}s · via ${bot.via}"
                        bot.alive == true -> "在线 · pid ${bot.pid ?: "?"}"
                        bot.alive == false -> "进程不在"
                        else -> bot.preset
                    },
                    style = MaterialTheme.typography.labelSmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
        }
    }
}

/* ───────────── 小工具 ───────────── */

@Composable
private fun TextInputDialog(
    title: String,
    hint: String,
    confirm: String,
    initial: String = "",
    onDismiss: () -> Unit,
    onConfirm: (String) -> Unit,
) {
    var text by remember { mutableStateOf(initial) }
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text(title) },
        text = {
            OutlinedTextField(
                value = text,
                onValueChange = { text = it },
                placeholder = { Text(hint) },
                singleLine = true,
            )
        },
        confirmButton = {
            TextButton(onClick = { onConfirm(text) }, enabled = text.isNotBlank()) { Text(confirm) }
        },
        dismissButton = { TextButton(onClick = onDismiss) { Text("取消") } },
    )
}

private fun kotlinx.serialization.json.JsonElement.jsonObjectSafe() =
    runCatching { this as kotlinx.serialization.json.JsonObject }.getOrNull()
