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

/** 设置页展示用：一套主题的预览色。 */
data class ThemeOption(
    val id: String,
    val label: String,
    val primary: Color,
    val background: Color,
    val surface: Color,
)

val themeOptions = listOf(
    ThemeOption("ember", "炭火", Color(0xFFFF8A65), Color(0xFF12151B), Color(0xFF1B1F27)),
    ThemeOption("ocean", "深海", Color(0xFF5CC8FF), Color(0xFF0B1218), Color(0xFF121C24)),
    ThemeOption("violet", "暮紫", Color(0xFFCBA6FF), Color(0xFF14101A), Color(0xFF1D1726)),
    ThemeOption("forest", "松林", Color(0xFF8FD694), Color(0xFF0F1512), Color(0xFF171F1A)),
    ThemeOption("light", "白昼", Color(0xFFC74E2E), Color(0xFFFAF7F3), Color(0xFFFFFFFF)),
)

private val EmberColors = darkColorScheme(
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

private val OceanColors = darkColorScheme(
    primary = Color(0xFF5CC8FF),
    onPrimary = Color(0xFF00202E),
    primaryContainer = Color(0xFF0B3A52),
    onPrimaryContainer = Color(0xFFCDEBFF),
    secondary = Color(0xFF7FD9C0),
    onSecondary = Color(0xFF002019),
    tertiary = Color(0xFFA9C1FF),
    background = Color(0xFF0B1218),
    onBackground = Color(0xFFE3EDF4),
    surface = Color(0xFF121C24),
    onSurface = Color(0xFFE3EDF4),
    surfaceVariant = Color(0xFF1C2A35),
    onSurfaceVariant = Color(0xFFA8BAC7),
    outline = Color(0xFF3D5261),
    error = Color(0xFFFFB4AB),
)

private val VioletColors = darkColorScheme(
    primary = Color(0xFFCBA6FF),
    onPrimary = Color(0xFF2A0E4A),
    primaryContainer = Color(0xFF43246B),
    onPrimaryContainer = Color(0xFFEEDBFF),
    secondary = Color(0xFFFFB0D0),
    onSecondary = Color(0xFF3A0C22),
    tertiary = Color(0xFF9ED5FF),
    background = Color(0xFF14101A),
    onBackground = Color(0xFFEDE6F5),
    surface = Color(0xFF1D1726),
    onSurface = Color(0xFFEDE6F5),
    surfaceVariant = Color(0xFF2A2236),
    onSurfaceVariant = Color(0xFFBEB2CC),
    outline = Color(0xFF544763),
    error = Color(0xFFFFB4AB),
)

private val ForestColors = darkColorScheme(
    primary = Color(0xFF8FD694),
    onPrimary = Color(0xFF05280B),
    primaryContainer = Color(0xFF1E4625),
    onPrimaryContainer = Color(0xFFD5F5D8),
    secondary = Color(0xFFE0C36E),
    onSecondary = Color(0xFF2B2100),
    tertiary = Color(0xFF8FD0D6),
    background = Color(0xFF0F1512),
    onBackground = Color(0xFFE5EFE7),
    surface = Color(0xFF171F1A),
    onSurface = Color(0xFFE5EFE7),
    surfaceVariant = Color(0xFF22302A),
    onSurfaceVariant = Color(0xFFA9BDAF),
    outline = Color(0xFF41564A),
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

/**
 * 主题由设置里选，不再跟随系统。
 * 浅色主题的卡片颜色是跟着 colorScheme 走的，所以不会再出现「黑字黑底」那种写死问题。
 */
@Composable
fun MyClawTheme(theme: String = "ember", content: @Composable () -> Unit) {
    val colors = when (theme) {
        "ocean" -> OceanColors
        "violet" -> VioletColors
        "forest" -> ForestColors
        "light" -> LightColors
        else -> EmberColors
    }
    MaterialTheme(colorScheme = colors, typography = AppTypography, content = content)
}
