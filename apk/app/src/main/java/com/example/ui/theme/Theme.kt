package com.example.ui.theme

import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.graphics.Color

private val ChatOcongDarkColorScheme =
  darkColorScheme(
    primary = OcongAccent,
    onPrimary = Color.White,
    primaryContainer = OcongAccentContainerDark,
    onPrimaryContainer = Color(0xFFE0E7FF),
    secondary = OcongSendBlue,
    onSecondary = Color.White,
    secondaryContainer = OcongDarkBgInput,
    onSecondaryContainer = OcongDarkTextPrimary,
    background = OcongDarkBgMain,
    onBackground = OcongDarkTextPrimary,
    surface = OcongDarkBgMain,
    onSurface = OcongDarkTextPrimary,
    surfaceVariant = OcongDarkBgInput,
    onSurfaceVariant = OcongDarkTextSecondary,
    surfaceContainerLow = OcongDarkBgSidebar,
    surfaceContainer = OcongDarkBgElevated,
    surfaceContainerHigh = OcongDarkBgInput,
    outline = OcongDarkBorder,
    outlineVariant = OcongDarkBorderSubtle,
    error = OcongDarkDanger,
    onError = Color.White,
    errorContainer = OcongDarkDangerBg,
    onErrorContainer = Color(0xFFFCA5A5),
  )

private val ChatOcongLightColorScheme =
  lightColorScheme(
    primary = OcongAccent,
    onPrimary = Color.White,
    primaryContainer = OcongAccentContainerLight,
    onPrimaryContainer = Color(0xFF1E1B4B),
    secondary = OcongSendBlue,
    onSecondary = Color.White,
    secondaryContainer = OcongLightBgInput,
    onSecondaryContainer = OcongLightTextPrimary,
    background = OcongLightBgMain,
    onBackground = OcongLightTextPrimary,
    surface = OcongLightBgMain,
    onSurface = OcongLightTextPrimary,
    surfaceVariant = OcongLightBgInput,
    onSurfaceVariant = OcongLightTextSecondary,
    surfaceContainerLow = OcongLightBgSidebar,
    surfaceContainer = OcongLightBgElevated,
    surfaceContainerHigh = OcongLightBgInput,
    outline = OcongLightBorder,
    outlineVariant = OcongLightBorderSubtle,
    error = OcongLightDanger,
    onError = Color.White,
    errorContainer = OcongLightDangerBg,
    onErrorContainer = OcongLightDanger,
  )

@Composable
fun ChatOcongTheme(
  darkTheme: Boolean = true,
  aiLanguageMode: String? = null,
  aiLanguageCode: String? = null,
  content: @Composable () -> Unit,
) {
  val inheritedLang = LocalOcongLanguagePref.current
  val effectiveMode = aiLanguageMode ?: inheritedLang.mode
  val effectiveCode = aiLanguageCode ?: inheritedLang.code
  val colorScheme = if (darkTheme) ChatOcongDarkColorScheme else ChatOcongLightColorScheme
  val extendedColors = if (darkTheme) DarkOcongExtendedColors else LightOcongExtendedColors

  ProvideOcongAppLocale(
    aiLanguageMode = effectiveMode,
    aiLanguageCode = effectiveCode,
  ) {
    CompositionLocalProvider(LocalOcongColors provides extendedColors) {
      MaterialTheme(
        colorScheme = colorScheme,
        typography = Typography,
        content = content,
      )
    }
  }
}
