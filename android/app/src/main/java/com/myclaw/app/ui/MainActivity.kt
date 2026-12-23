package com.myclaw.app.ui

import android.Manifest
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.List
import androidx.compose.material.icons.filled.Chat
import androidx.compose.material.icons.filled.Image
import androidx.compose.material.icons.filled.MenuBook
import androidx.compose.material.icons.filled.Notifications
import androidx.compose.material.icons.filled.Settings
import androidx.compose.material3.Badge
import androidx.compose.material3.BadgedBox
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.NavigationBar
import androidx.compose.material3.NavigationBarItem
import androidx.compose.material3.Scaffold
import androidx.compose.material3.SnackbarHost
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import androidx.core.content.ContextCompat
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewmodel.compose.viewModel
import androidx.navigation.NavGraph.Companion.findStartDestination
import androidx.navigation.compose.NavHost
import androidx.navigation.compose.composable
import androidx.navigation.compose.currentBackStackEntryAsState
import androidx.navigation.compose.rememberNavController
import com.myclaw.app.AppViewModel
import com.myclaw.app.MyClawApp
import com.myclaw.app.NovelViewModel
import com.myclaw.app.RealtimeService
import com.myclaw.app.ui.chat.ChatScreen
import com.myclaw.app.ui.imagejobs.ImageJobsScreen
import com.myclaw.app.ui.login.LoginScreen
import com.myclaw.app.ui.messages.MessagesScreen
import com.myclaw.app.ui.novel.NovelDetailScreen
import com.myclaw.app.ui.novel.NovelReaderScreen
import com.myclaw.app.ui.novel.NovelGrowthScreen
import com.myclaw.app.ui.novel.NovelMemoryScreen
import com.myclaw.app.ui.novel.NovelResearchScreen
import com.myclaw.app.ui.novel.NovelShelfScreen
import com.myclaw.app.ui.novel.NovelSkillLibraryScreen
import com.myclaw.app.ui.settings.SettingsScreen
import com.myclaw.app.ui.tasks.TasksScreen
import com.myclaw.app.ui.theme.MyClawTheme
import kotlinx.coroutines.flow.MutableStateFlow

class MainActivity : ComponentActivity() {
    /** 通知点击带过来的会话 / 页签，交给 Compose 处理完即清空。 */
    val pendingConversation = MutableStateFlow<String?>(null)
    val pendingTab = MutableStateFlow<String?>(null)

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        handleDeepLink(intent)
        setContent {
            val vm: AppViewModel = viewModel()
            val novelVm: NovelViewModel = viewModel()
            val settings by vm.settings.collectAsStateWithLifecycle()
            MyClawTheme(theme = settings.theme) {
                Root(vm, novelVm)
            }
        }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        handleDeepLink(intent)
    }

    override fun onResume() {
        super.onResume()
        // 从后台/通知回来：先补齐离线期间积压的消息与任务，再保证实时连接是通的
        (application as? MyClawApp)?.container?.repo?.catchUp()
    }

    private fun handleDeepLink(intent: Intent?) {
        val uri = intent?.data ?: return
        if (uri.scheme != "myclaw") return
        when (uri.host) {
            "conversation" -> uri.pathSegments.firstOrNull()?.takeIf { it.isNotBlank() }?.let {
                pendingConversation.value = it
            }
            "tasks" -> pendingTab.value = "tasks"
        }
    }
}

@Composable
private fun Root(vm: AppViewModel, novelVm: NovelViewModel) {
    val loggedIn by vm.loggedIn.collectAsStateWithLifecycle()
    val session by vm.session.collectAsStateWithLifecycle()
    val snackbar = remember { SnackbarHostState() }

    LaunchedEffect(Unit) {
        vm.repo.toasts.collect { snackbar.showSnackbar(it) }
    }
    LaunchedEffect(Unit) {
        novelVm.toast.collect { snackbar.showSnackbar(it) }
    }
    LaunchedEffect(session.lastError) {
        val err = session.lastError
        if (err != null) {
            snackbar.showSnackbar(err)
            vm.clearError()
        }
    }

    val ctx = LocalContext.current
    // 点通知进来：切到对应会话（未登录时先忽略，登录后默认会话即可）。
    LaunchedEffect(Unit) {
        val activity = ctx as? MainActivity ?: return@LaunchedEffect
        activity.pendingConversation.collect { id ->
            if (id != null) {
                if (loggedIn) vm.selectConversation(id)
                activity.pendingConversation.value = null
            }
        }
    }
    val permissionLauncher = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { }
    LaunchedEffect(Unit) {
        if (Build.VERSION.SDK_INT >= 33 &&
            ContextCompat.checkSelfPermission(ctx, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED
        ) {
            permissionLauncher.launch(Manifest.permission.POST_NOTIFICATIONS)
        }
    }
    // 登录后开前台服务保活，退出登录就停掉，避免空跑一条常驻通知
    LaunchedEffect(loggedIn) {
        if (loggedIn) RealtimeService.start(ctx) else RealtimeService.stop(ctx)
    }

    Box(Modifier.fillMaxSize()) {
        if (loggedIn) MainTabs(vm, novelVm) else LoginScreen(vm)
        SnackbarHost(
            hostState = snackbar,
            modifier = Modifier
                .align(Alignment.BottomCenter)
                .padding(bottom = if (loggedIn) 84.dp else 16.dp),
        )
    }
}

private data class Tab(val route: String, val label: String)

private val tabs = listOf(
    Tab("chat", "聊天"),
    Tab("tasks", "任务"),
    Tab("imagejobs", "生图"),
    Tab("novels", "小说"),
    Tab("messages", "消息"),
    Tab("settings", "设置"),
)

@Composable
private fun MainTabs(vm: AppViewModel, novelVm: NovelViewModel) {
    val nav = rememberNavController()
    val backStack by nav.currentBackStackEntryAsState()
    val route = backStack?.destination?.route ?: "chat"

    val conversations by vm.conversations.collectAsStateWithLifecycle()
    val selected by vm.selectedConversation.collectAsStateWithLifecycle()
    val unread by vm.unreadTotal.collectAsStateWithLifecycle()

    LaunchedEffect(conversations) {
        if (conversations.isNotEmpty() && conversations.none { it.id == selected }) {
            vm.selectConversation(conversations.first().id)
        }
    }

    // 任务通知点进来时直接切到「任务」页。
    val ctx = LocalContext.current
    LaunchedEffect(Unit) {
        val activity = ctx as? MainActivity ?: return@LaunchedEffect
        activity.pendingTab.collect { tab ->
            if (tab != null) {
                nav.navigate(tab) {
                    popUpTo(nav.graph.findStartDestination().id) { saveState = true }
                    launchSingleTop = true
                    restoreState = true
                }
                activity.pendingTab.value = null
            }
        }
    }

    Scaffold(
        containerColor = MaterialTheme.colorScheme.background,
        bottomBar = {
            NavigationBar(containerColor = MaterialTheme.colorScheme.surface) {
                tabs.forEach { tab ->
                    NavigationBarItem(
                        selected = route == tab.route || (tab.route == "novels" && route.startsWith("novel")),
                        onClick = {
                            nav.navigate(tab.route) {
                                popUpTo(nav.graph.findStartDestination().id) { saveState = true }
                                launchSingleTop = true
                                restoreState = true
                            }
                        },
                        icon = {
                            val icon = when (tab.route) {
                                "chat" -> Icons.Filled.Chat
                                "tasks" -> Icons.AutoMirrored.Filled.List
                                "imagejobs" -> Icons.Filled.Image
                                "novels" -> Icons.Filled.MenuBook
                                "messages" -> Icons.Filled.Notifications
                                else -> Icons.Filled.Settings
                            }
                            if (tab.route == "messages" && unread > 0) {
                                BadgedBox(badge = { Badge { Text(unread.coerceAtMost(99).toString()) } }) {
                                    Icon(icon, contentDescription = tab.label)
                                }
                            } else {
                                Icon(icon, contentDescription = tab.label)
                            }
                        },
                        label = { Text(tab.label) },
                    )
                }
            }
        },
    ) { pad ->
        NavHost(
            navController = nav,
            startDestination = "chat",
            modifier = Modifier.padding(pad),
        ) {
            composable("chat") { ChatScreen(vm) }
            composable("tasks") { TasksScreen(vm) }
            composable("imagejobs") { ImageJobsScreen(vm) }
            composable("novels") {
                NovelShelfScreen(
                    novelVm,
                    onOpen = { nav.navigate("novel/$it") },
                    onSkills = { nav.navigate("novel-skills") },
                    onResearch = { nav.navigate("novel-research") },
                    onGrowth = { nav.navigate("novel-growth") },
                    onMemory = { nav.navigate("novel-memory") },
                )
            }
            composable("novel-skills") { NovelSkillLibraryScreen(novelVm, onBack = { nav.popBackStack() }) }
            composable("novel-research") { NovelResearchScreen(novelVm, onBack = { nav.popBackStack() }) }
            composable("novel-growth") { NovelGrowthScreen(novelVm, onBack = { nav.popBackStack() }) }
            composable("novel-memory") { NovelMemoryScreen(novelVm, onBack = { nav.popBackStack() }) }
            composable("novel/{novelId}") { entry ->
                val novelId = entry.arguments?.getString("novelId") ?: return@composable
                NovelDetailScreen(
                    novelVm, novelId,
                    onBack = { nav.popBackStack() },
                    onRead = { cid -> nav.navigate("novel/$novelId/reader/$cid") },
                )
            }
            composable("novel/{novelId}/reader/{chapterId}") { entry ->
                val novelId = entry.arguments?.getString("novelId") ?: return@composable
                val chapterId = entry.arguments?.getString("chapterId") ?: return@composable
                NovelReaderScreen(
                    novelVm, novelId, chapterId,
                    onBack = { nav.popBackStack() },
                    onSwitchChapter = { cid -> nav.navigate("novel/$novelId/reader/$cid") { launchSingleTop = true } },
                )
            }
            composable("messages") {
                MessagesScreen(vm) { convId ->
                    vm.selectConversation(convId)
                    nav.navigate("chat") {
                        popUpTo(nav.graph.findStartDestination().id) { saveState = true }
                        launchSingleTop = true
                        restoreState = true
                    }
                }
            }
            composable("settings") { SettingsScreen(vm) }
        }
    }
}
