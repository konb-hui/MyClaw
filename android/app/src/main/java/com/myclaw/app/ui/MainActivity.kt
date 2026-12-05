package com.myclaw.app.ui

import android.Manifest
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
import com.myclaw.app.ui.chat.ChatScreen
import com.myclaw.app.ui.login.LoginScreen
import com.myclaw.app.ui.messages.MessagesScreen
import com.myclaw.app.ui.settings.SettingsScreen
import com.myclaw.app.ui.tasks.TasksScreen
import com.myclaw.app.ui.theme.MyClawTheme

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        setContent {
            MyClawTheme {
                Root()
            }
        }
    }
}

@Composable
private fun Root(vm: AppViewModel = viewModel()) {
    val loggedIn by vm.loggedIn.collectAsStateWithLifecycle()
    val session by vm.session.collectAsStateWithLifecycle()
    val snackbar = remember { SnackbarHostState() }
    val scope = rememberCoroutineScope()

    LaunchedEffect(Unit) {
        vm.repo.toasts.collect { snackbar.showSnackbar(it) }
    }
    LaunchedEffect(session.lastError) {
        val err = session.lastError
        if (err != null) {
            snackbar.showSnackbar(err)
            vm.clearError()
        }
    }

    val ctx = LocalContext.current
    val permissionLauncher = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { }
    LaunchedEffect(Unit) {
        if (Build.VERSION.SDK_INT >= 33 &&
            ContextCompat.checkSelfPermission(ctx, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED
        ) {
            permissionLauncher.launch(Manifest.permission.POST_NOTIFICATIONS)
        }
    }

    Box(Modifier.fillMaxSize()) {
        if (loggedIn) MainTabs(vm) else LoginScreen(vm)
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
    Tab("messages", "消息"),
    Tab("settings", "设置"),
)

@Composable
private fun MainTabs(vm: AppViewModel) {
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

    Scaffold(
        containerColor = MaterialTheme.colorScheme.background,
        bottomBar = {
            NavigationBar(containerColor = MaterialTheme.colorScheme.surface) {
                tabs.forEach { tab ->
                    NavigationBarItem(
                        selected = route == tab.route,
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
