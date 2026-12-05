package com.myclaw.app.ui.theme

import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Typography
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.sp

private val DarkColors = darkColorScheme(
    primary = Color(0xFFFF8A65),
    onPrimary = Color(0xFF2A1208),
    primaryContainer = Color(0xFF4A2317),
    onPrimaryContainer = Color(0xFFFFD9CC),
    secondary = Color(0xFF9EC6FF),
    onSecondary = Color(0xFF0A2038),
    tertiary = Color(0xFFD0BCFF),
    background = Color(0xFF12151B),
    onBackground = Color(0xFFE7E9EE),
    surface = Color(0xFF1B1F27),
    onSurface = Color(0xFFE7E9EE),
    surfaceVariant = Color(0xFF272C38),
    onSurfaceVariant = Color(0xFFB7BCC8),
    outline = Color(0xFF4A4F5C),
    error = Color(0xFFFFB4AB),
)

private val LightColors = lightColorScheme(
    primary = Color(0xFFC74E2E),
    onPrimary = Color.White,
    primaryContainer = Color(0xFFFFDBCF),
    onPrimaryContainer = Color(0xFF3B0C00),
    secondary = Color(0xFF3B608F),
    onSecondary = Color.White,
    tertiary = Color(0xFF6B4EA8),
    background = Color(0xFFFAF7F3),
    onBackground = Color(0xFF1B1B1F),
    surface = Color(0xFFFFFFFF),
    onSurface = Color(0xFF1B1B1F),
    surfaceVariant = Color(0xFFF0EAE3),
    onSurfaceVariant = Color(0xFF4E4742),
    outline = Color(0xFFB3A9A1),
    error = Color(0xFFBA1A1A),
)

private val AppTypography = Typography(
    bodyLarge = TextStyle(
        fontFamily = FontFamily.SansSerif,
        fontWeight = FontWeight.Normal,
        fontSize = 16.sp,
        lineHeight = 24.sp,
    ),
    bodyMedium = TextStyle(
        fontFamily = FontFamily.SansSerif,
        fontWeight = FontWeight.Normal,
        fontSize = 14.sp,
        lineHeight = 21.sp,
    ),
    titleMedium = TextStyle(
        fontFamily = FontFamily.SansSerif,
        fontWeight = FontWeight.SemiBold,
        fontSize = 16.sp,
    ),
)

@Composable
fun MyClawTheme(
    // 这套 UI 是按深色设计的；不再跟随系统。系统浅色时 Material 的 onSurface 会变成
    // 近黑色，落在我们写死的深色卡片上就成了「黑字黑底」，输入内容看不见。
    darkTheme: Boolean = true,
    content: @Composable () -> Unit,
) {
    MaterialTheme(
        colorScheme = if (darkTheme) DarkColors else LightColors,
        typography = AppTypography,
        content = content,
    )
}
