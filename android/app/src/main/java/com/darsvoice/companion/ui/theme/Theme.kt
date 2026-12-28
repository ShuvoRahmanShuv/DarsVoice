package com.darsvoice.companion.ui.theme

import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Typography
import androidx.compose.material3.darkColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.sp

object DvColors {
    val Obsidian = Color(0xFF060A08)
    val Surface = Color(0xFF0E1512)
    val Elevated = Color(0xFF15201B)
    val Border = Color(0xFF23342C)
    val Gold = Color(0xFFDFB868)
    val GoldSoft = Color(0xFF2A2416)
    val GoldInk = Color(0xFF141006)
    val Emerald = Color(0xFF1EC283)
    val EmeraldSoft = Color(0xFF0E291F)
    val EmeraldInk = Color(0xFF041710)
    val Ivory = Color(0xFFF5F2EA)
    val Muted = Color(0xFF9FB0A7)
    val Danger = Color(0xFFF18181)
    val DangerBg = Color(0xFF2D1515)
}

private val DarkScheme = darkColorScheme(
    primary = DvColors.Gold,
    onPrimary = DvColors.GoldInk,
    secondary = DvColors.Emerald,
    onSecondary = DvColors.EmeraldInk,
    background = DvColors.Obsidian,
    onBackground = DvColors.Ivory,
    surface = DvColors.Surface,
    onSurface = DvColors.Ivory,
    surfaceVariant = DvColors.Elevated,
    onSurfaceVariant = DvColors.Muted,
    error = DvColors.Danger,
)

private val DvTypography = Typography(
    headlineSmall = TextStyle(fontFamily = FontFamily.Serif, fontWeight = FontWeight.SemiBold, fontSize = 26.sp, color = DvColors.Ivory),
    titleMedium = TextStyle(fontFamily = FontFamily.SansSerif, fontWeight = FontWeight.SemiBold, fontSize = 16.sp, color = DvColors.Ivory),
    bodyMedium = TextStyle(fontFamily = FontFamily.SansSerif, fontSize = 14.sp, lineHeight = 20.sp, color = DvColors.Ivory),
    bodySmall = TextStyle(fontFamily = FontFamily.SansSerif, fontSize = 12.sp, lineHeight = 16.sp, color = DvColors.Muted),
    labelLarge = TextStyle(fontFamily = FontFamily.SansSerif, fontWeight = FontWeight.SemiBold, fontSize = 14.sp),
)

@Composable
fun DarsVoiceTheme(content: @Composable () -> Unit) {
    MaterialTheme(
        colorScheme = DarkScheme,
        typography = DvTypography,
        content = content,
    )
}
