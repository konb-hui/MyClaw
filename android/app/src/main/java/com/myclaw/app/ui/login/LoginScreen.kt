package com.myclaw.app.ui.login

import androidx.compose.foundation.background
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
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Visibility
import androidx.compose.material.icons.filled.VisibilityOff
import androidx.compose.material3.Button
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.myclaw.app.AppViewModel

@Composable
fun LoginScreen(vm: AppViewModel, modifier: Modifier = Modifier) {
    val ui by vm.loginUi.collectAsStateWithLifecycle()
    var server by rememberSaveable { mutableStateOf(vm.defaultServer) }
    var passphrase by rememberSaveable { mutableStateOf(vm.savedPassphrase) }
    var deviceName by rememberSaveable { mutableStateOf(vm.deviceHint) }
    var showPass by remember { mutableStateOf(false) }

    val submit = { if (!ui.loading) vm.login(server, passphrase, deviceName) }

    // 登录页背景是写死的深色；如果还吃主题默认色，浅色系统下输入文字会是近黑色，
    // 打进输入框等于打在黑底上。文字/光标/边框一律用高对比写死。
    val fieldColors = OutlinedTextFieldDefaults.colors(
        focusedTextColor = Color(0xFFF5F6FA),
        unfocusedTextColor = Color(0xFFE3E6EC),
        cursorColor = MaterialTheme.colorScheme.primary,
        focusedBorderColor = MaterialTheme.colorScheme.primary,
        unfocusedBorderColor = Color(0xFF3C4350),
        focusedLabelColor = MaterialTheme.colorScheme.primary,
        unfocusedLabelColor = Color(0xFFA6ADBB),
        focusedPlaceholderColor = Color(0xFF7A8290),
        unfocusedPlaceholderColor = Color(0xFF7A8290),
        focusedTrailingIconColor = Color(0xFFA6ADBB),
        unfocusedTrailingIconColor = Color(0xFFA6ADBB),
    )

    Box(
        modifier = modifier
            .fillMaxSize()
            .background(
                Brush.verticalGradient(
                    listOf(Color(0xFF171B23), Color(0xFF241C16), Color(0xFF171B23))
                )
            ),
        contentAlignment = Alignment.Center,
    ) {
        Column(
            modifier = Modifier
                .verticalScroll(rememberScrollState())
                .padding(horizontal = 24.dp, vertical = 32.dp)
                .widthIn(max = 460.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
        ) {
            Box(
                modifier = Modifier
                    .size(76.dp)
                    .background(Color(0xFFFF8A65), CircleShape),
                contentAlignment = Alignment.Center,
            ) {
                Text("爪", fontSize = 34.sp, fontWeight = FontWeight.Bold, color = Color(0xFF2A1208))
            }
            Spacer(Modifier.height(16.dp))
            Text("MyClaw", style = MaterialTheme.typography.headlineMedium, color = Color(0xFFF2EFEA))
            Spacer(Modifier.height(4.dp))
            Text(
                "阿尔茜娅的手机端",
                style = MaterialTheme.typography.bodyMedium,
                color = Color(0xFFB7BCC8),
            )
            Spacer(Modifier.height(28.dp))

            Card(
                colors = CardDefaults.cardColors(containerColor = Color(0xFF1D222C)),
                modifier = Modifier.fillMaxWidth(),
            ) {
                Column(
                    modifier = Modifier.padding(20.dp),
                    verticalArrangement = Arrangement.spacedBy(14.dp),
                ) {
                    OutlinedTextField(
                        value = server,
                        onValueChange = { server = it },
                        label = { Text("服务器地址") },
                        placeholder = { Text("https://你的域名 或 http://你的电脑IP:7317") },
                        singleLine = true,
                        colors = fieldColors,
                        modifier = Modifier.fillMaxWidth(),
                        keyboardOptions = KeyboardOptions(imeAction = ImeAction.Next),
                    )
                    OutlinedTextField(
                        value = passphrase,
                        onValueChange = { passphrase = it },
                        label = { Text("口令") },
                        placeholder = { Text("网页版 ?k= 后面那串") },
                        singleLine = true,
                        visualTransformation = if (showPass) VisualTransformation.None else PasswordVisualTransformation(),
                        trailingIcon = {
                            IconButton(onClick = { showPass = !showPass }) {
                                Icon(
                                    if (showPass) Icons.Filled.VisibilityOff else Icons.Filled.Visibility,
                                    contentDescription = "显示口令",
                                )
                            }
                        },
                        colors = fieldColors,
                        modifier = Modifier.fillMaxWidth(),
                        keyboardOptions = KeyboardOptions(imeAction = ImeAction.Next),
                    )
                    OutlinedTextField(
                        value = deviceName,
                        onValueChange = { deviceName = it },
                        label = { Text("设备名称") },
                        singleLine = true,
                        colors = fieldColors,
                        modifier = Modifier.fillMaxWidth(),
                        keyboardOptions = KeyboardOptions(imeAction = ImeAction.Done),
                        keyboardActions = KeyboardActions(onDone = { submit() }),
                    )

                    if (ui.error != null) {
                        Text(
                            ui.error ?: "",
                            color = MaterialTheme.colorScheme.error,
                            style = MaterialTheme.typography.bodyMedium,
                        )
                    }

                    Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                        OutlinedButton(
                            onClick = { vm.testConnection(server) },
                            enabled = !ui.loading,
                            modifier = Modifier.weight(1f),
                        ) {
                            Text("测试连接")
                        }
                        Button(
                            onClick = submit,
                            enabled = !ui.loading,
                            modifier = Modifier.weight(1f),
                        ) {
                            if (ui.loading) {
                                CircularProgressIndicator(
                                    modifier = Modifier.size(18.dp),
                                    strokeWidth = 2.dp,
                                    color = MaterialTheme.colorScheme.onPrimary,
                                )
                            } else {
                                Text("登录")
                            }
                        }
                    }
                }
            }

            Spacer(Modifier.height(18.dp))
            Text(
                "口令只用于换取本机凭证，不会存进 App；凭证加密保存在系统 Keystore。",
                style = MaterialTheme.typography.labelSmall,
                color = Color(0xFF8A8F9C),
                textAlign = TextAlign.Center,
            )
        }
    }
}
