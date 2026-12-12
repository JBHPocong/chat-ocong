package com.example.ui.theme

import androidx.compose.runtime.Immutable
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.graphics.Color

// Chat Ocong Dark Palette (aligned with style.css :root)
val OcongDarkBgMain = Color(0xFF212121)
val OcongDarkBgSidebar = Color(0xFF171717)
val OcongDarkBgInput = Color(0xFF2F2F2F)
val OcongDarkBgElevated = Color(0xFF2A2A2A)
val OcongDarkBgCode = Color(0xFF161618)
val OcongDarkBgCodeHeader = Color(0xFF1E1E22)
val OcongDarkBgHover = Color(0xFF2B2B2B)
val OcongDarkTextPrimary = Color(0xFFFFFFFF)
val OcongDarkTextSecondary = Color(0xFFB4B4B4)
val OcongDarkTextMuted = Color(0xFF8A8A93)
val OcongDarkBorder = Color(0xFF3A3A3A)
val OcongDarkBorderSubtle = Color(0x14FFFFFF)
val OcongDarkDanger = Color(0xFFEF4444)
val OcongDarkDangerBg = Color(0x24EF4444)
val OcongDarkSuccess = Color(0xFF22C55E)
val OcongDarkSuccessBg = Color(0x2422C55E)
val OcongDarkWarning = Color(0xFFF59E0B)
val OcongDarkWarningBg = Color(0x24F59E0B)

// Chat Ocong Light Palette (aligned with style.css body[data-theme="light"])
val OcongLightBgMain = Color(0xFFFFFFFF)
val OcongLightBgSidebar = Color(0xFFF7F7F8)
val OcongLightBgInput = Color(0xFFF0F0F2)
val OcongLightBgElevated = Color(0xFFFFFFFF)
val OcongLightBgCode = Color(0xFFF6F8FA)
val OcongLightBgCodeHeader = Color(0xFFEBEDF0)
val OcongLightBgHover = Color(0xFFECECEE)
val OcongLightTextPrimary = Color(0xFF171717)
val OcongLightTextSecondary = Color(0xFF5C5C66)
val OcongLightTextMuted = Color(0xFF767680)
val OcongLightBorder = Color(0xFFDEDEE4)
val OcongLightBorderSubtle = Color(0x12000000)
val OcongLightDanger = Color(0xFFDC2626)
val OcongLightDangerBg = Color(0x1ADC2626)
val OcongLightSuccess = Color(0xFF16A34A)
val OcongLightSuccessBg = Color(0x1A16A34A)
val OcongLightWarning = Color(0xFFD97706)
val OcongLightWarningBg = Color(0x1AD97706)

// Brand Accents
val OcongAccent = Color(0xFF6366F1)
val OcongAccentHover = Color(0xFF4F46E5)
val OcongAccentContainerDark = Color(0xFF2D2F5E)
val OcongAccentContainerLight = Color(0xFFE0E7FF)
val OcongSendBlue = Color(0xFF2563EB)
val OcongProGold = Color(0xFFFBBF24)

@Immutable
data class OcongExtendedColors(
  val bgMain: Color,
  val bgSidebar: Color,
  val bgInput: Color,
  val bgElevated: Color,
  val bgCode: Color,
  val bgCodeHeader: Color,
  val bgHover: Color,
  val textPrimary: Color,
  val textSecondary: Color,
  val textMuted: Color,
  val border: Color,
  val borderSubtle: Color,
  val accent: Color,
  val sendBlue: Color,
  val danger: Color,
  val dangerBg: Color,
  val success: Color,
  val successBg: Color,
  val warning: Color,
  val warningBg: Color,
  val proGold: Color,
  val emeraldActiveBg: Color,
  val emeraldActiveBorder: Color,
  val emeraldActiveText: Color,
  val indigoActiveBg: Color,
  val indigoActiveBorder: Color,
  val indigoActiveText: Color,
  val ideBgCanvas: Color,
  val ideBgPanel: Color,
  val ideBgHeader: Color,
  val ideBorder: Color,
) {
  val emerald: Color get() = success
  val emeraldBg: Color get() = successBg
}

val DarkOcongExtendedColors =
  OcongExtendedColors(
    bgMain = OcongDarkBgMain,
    bgSidebar = OcongDarkBgSidebar,
    bgInput = OcongDarkBgInput,
    bgElevated = OcongDarkBgElevated,
    bgCode = OcongDarkBgCode,
    bgCodeHeader = OcongDarkBgCodeHeader,
    bgHover = OcongDarkBgHover,
    textPrimary = OcongDarkTextPrimary,
    textSecondary = OcongDarkTextSecondary,
    textMuted = OcongDarkTextMuted,
    border = OcongDarkBorder,
    borderSubtle = OcongDarkBorderSubtle,
    accent = OcongAccent,
    sendBlue = OcongSendBlue,
    danger = OcongDarkDanger,
    dangerBg = OcongDarkDangerBg,
    success = OcongDarkSuccess,
    successBg = OcongDarkSuccessBg,
    warning = OcongDarkWarning,
    warningBg = OcongDarkWarningBg,
    proGold = OcongProGold,
    emeraldActiveBg = Color(0x2E10B981),
    emeraldActiveBorder = Color(0x7A10B981),
    emeraldActiveText = Color(0xFF6EE7B7),
    indigoActiveBg = Color(0x336366F1),
    indigoActiveBorder = Color(0x806366F1),
    indigoActiveText = Color(0xFFA5B4FC),
    ideBgCanvas = Color(0xFF0D1117),
    ideBgPanel = Color(0xFF111827),
    ideBgHeader = Color(0xFF161B22),
    ideBorder = Color(0xFF263042),
  )

val LightOcongExtendedColors =
  OcongExtendedColors(
    bgMain = OcongLightBgMain,
    bgSidebar = OcongLightBgSidebar,
    bgInput = OcongLightBgInput,
    bgElevated = OcongLightBgElevated,
    bgCode = OcongLightBgCode,
    bgCodeHeader = OcongLightBgCodeHeader,
    bgHover = OcongLightBgHover,
    textPrimary = OcongLightTextPrimary,
    textSecondary = OcongLightTextSecondary,
    textMuted = OcongLightTextMuted,
    border = OcongLightBorder,
    borderSubtle = OcongLightBorderSubtle,
    accent = OcongAccent,
    sendBlue = OcongSendBlue,
    danger = OcongLightDanger,
    dangerBg = OcongLightDangerBg,
    success = OcongLightSuccess,
    successBg = OcongLightSuccessBg,
    warning = OcongLightWarning,
    warningBg = OcongLightWarningBg,
    proGold = OcongProGold,
    emeraldActiveBg = Color(0x1F10B981),
    emeraldActiveBorder = Color(0x66059669),
    emeraldActiveText = Color(0xFF047857),
    indigoActiveBg = Color(0x1F6366F1),
    indigoActiveBorder = Color(0x664F46E5),
    indigoActiveText = Color(0xFF4338CA),
    ideBgCanvas = Color(0xFFFFFFFF),
    ideBgPanel = Color(0xFFF3F4F6),
    ideBgHeader = Color(0xFFE5E7EB),
    ideBorder = Color(0xFFD1D5DB),
  )

val LocalOcongColors = staticCompositionLocalOf { DarkOcongExtendedColors }
