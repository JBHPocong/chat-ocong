package com.example.ui.workspace

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.ContentCopy
import androidx.compose.material3.Button
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Slider
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.luminance
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.example.R
import com.example.core.workspace.WorkspaceFileEntry
import com.example.core.workspace.offsetToLineColumn
import com.example.ui.adaptive.OcongAdaptiveDialog
import com.example.ui.theme.JetBrainsMonoFamily
import com.example.ui.theme.LocalOcongColors
import com.example.ui.theme.OcongPlaceholderText
import java.util.Locale
import kotlin.math.abs
import kotlin.math.roundToInt

data class CssColorToken(
  val rawText: String,
  val startOffset: Int,
  val endOffset: Int,
  val line: Int,
  val column: Int,
  val colorArgb: Int,
  val propertyName: String? = null,
  val isCssVarReference: Boolean = false,
  val varName: String? = null,
)

enum class CssColorFormat(val label: String) {
  HEX("HEX"),
  RGB("RGB(A)"),
  HSL("HSL(A)"),
}

private val CSS_NAMED_COLORS: Map<String, Int> =
  mapOf(
    "aliceblue" to 0xFFF0F8FF.toInt(),
    "antiquewhite" to 0xFFFAEBD7.toInt(),
    "aqua" to 0xFF00FFFF.toInt(),
    "aquamarine" to 0xFF7FFFD4.toInt(),
    "azure" to 0xFFF0FFFF.toInt(),
    "beige" to 0xFFF5F5DC.toInt(),
    "bisque" to 0xFFFFE4C4.toInt(),
    "black" to 0xFF000000.toInt(),
    "blanchedalmond" to 0xFFFFEBCD.toInt(),
    "blue" to 0xFF0000FF.toInt(),
    "blueviolet" to 0xFF8A2BE2.toInt(),
    "brown" to 0xFFA52A2A.toInt(),
    "burlywood" to 0xFFDEB887.toInt(),
    "cadetblue" to 0xFF5F9EA0.toInt(),
    "chartreuse" to 0xFF7FFF00.toInt(),
    "chocolate" to 0xFFD2691E.toInt(),
    "coral" to 0xFFFF7F50.toInt(),
    "cornflowerblue" to 0xFF6495ED.toInt(),
    "cornsilk" to 0xFFFFF8DC.toInt(),
    "crimson" to 0xFFDC143C.toInt(),
    "cyan" to 0xFF00FFFF.toInt(),
    "darkblue" to 0xFF00008B.toInt(),
    "darkcyan" to 0xFF008B8B.toInt(),
    "darkgoldenrod" to 0xFFB8860B.toInt(),
    "darkgray" to 0xFFA9A9A9.toInt(),
    "darkgreen" to 0xFF006400.toInt(),
    "darkgrey" to 0xFFA9A9A9.toInt(),
    "darkkhaki" to 0xFFBDB76B.toInt(),
    "darkmagenta" to 0xFF8B008B.toInt(),
    "darkolivegreen" to 0xFF556B2F.toInt(),
    "darkorange" to 0xFFFF8C00.toInt(),
    "darkorchid" to 0xFF9932CC.toInt(),
    "darkred" to 0xFF8B0000.toInt(),
    "darksalmon" to 0xFFE9967A.toInt(),
    "darkseagreen" to 0xFF8FBC8F.toInt(),
    "darkslateblue" to 0xFF483D8B.toInt(),
    "darkslategray" to 0xFF2F4F4F.toInt(),
    "darkturquoise" to 0xFF00CED1.toInt(),
    "darkviolet" to 0xFF9400D3.toInt(),
    "deeppink" to 0xFFFF1493.toInt(),
    "deepskyblue" to 0xFF00BFFF.toInt(),
    "dimgray" to 0xFF696969.toInt(),
    "dodgerblue" to 0xFF1E90FF.toInt(),
    "firebrick" to 0xFFB22222.toInt(),
    "floralwhite" to 0xFFFFFAF0.toInt(),
    "forestgreen" to 0xFF228B22.toInt(),
    "fuchsia" to 0xFFFF00FF.toInt(),
    "gainsboro" to 0xFFDCDCDC.toInt(),
    "ghostwhite" to 0xFFF8F8FF.toInt(),
    "gold" to 0xFFFFD700.toInt(),
    "goldenrod" to 0xFFDAA520.toInt(),
    "gray" to 0xFF808080.toInt(),
    "green" to 0xFF008000.toInt(),
    "greenyellow" to 0xFFADFF2F.toInt(),
    "grey" to 0xFF808080.toInt(),
    "honeydew" to 0xFFF0FFF0.toInt(),
    "hotpink" to 0xFFFF69B4.toInt(),
    "indianred" to 0xFFCD5C5C.toInt(),
    "indigo" to 0xFF4B0082.toInt(),
    "ivory" to 0xFFFFFFF0.toInt(),
    "khaki" to 0xFFF0E68C.toInt(),
    "lavender" to 0xFFE6E6FA.toInt(),
    "lavenderblush" to 0xFFFFF0F5.toInt(),
    "lawngreen" to 0xFF7CFC00.toInt(),
    "lemonchiffon" to 0xFFFFFACD.toInt(),
    "lightblue" to 0xFFADD8E6.toInt(),
    "lightcoral" to 0xFFF08080.toInt(),
    "lightcyan" to 0xFFE0FFFF.toInt(),
    "lightgray" to 0xFFD3D3D3.toInt(),
    "lightgreen" to 0xFF90EE90.toInt(),
    "lightgrey" to 0xFFD3D3D3.toInt(),
    "lightpink" to 0xFFFFB6C1.toInt(),
    "lightsalmon" to 0xFFFFA07A.toInt(),
    "lightseagreen" to 0xFF20B2AA.toInt(),
    "lightskyblue" to 0xFF87CEFA.toInt(),
    "lightslategray" to 0xFF778899.toInt(),
    "lightsteelblue" to 0xFFB0C4DE.toInt(),
    "lightyellow" to 0xFFFFFFE0.toInt(),
    "lime" to 0xFF00FF00.toInt(),
    "limegreen" to 0xFF32CD32.toInt(),
    "linen" to 0xFFFAF0E6.toInt(),
    "magenta" to 0xFFFF00FF.toInt(),
    "maroon" to 0xFF800000.toInt(),
    "mediumaquamarine" to 0xFF66CDAA.toInt(),
    "mediumblue" to 0xFF0000CD.toInt(),
    "mediumorchid" to 0xFFBA55D3.toInt(),
    "mediumpurple" to 0xFF9370DB.toInt(),
    "mediumseagreen" to 0xFF3CB371.toInt(),
    "mediumslateblue" to 0xFF7B68EE.toInt(),
    "mediumspringgreen" to 0xFF00FA9A.toInt(),
    "mediumturquoise" to 0xFF48D1CC.toInt(),
    "mediumvioletred" to 0xFFC71585.toInt(),
    "midnightblue" to 0xFF191970.toInt(),
    "mintcream" to 0xFFF5FFFA.toInt(),
    "mistyrose" to 0xFFFFE4E1.toInt(),
    "moccasin" to 0xFFFFE4B5.toInt(),
    "navajowhite" to 0xFFFFDEAD.toInt(),
    "navy" to 0xFF000080.toInt(),
    "oldlace" to 0xFFFDF5E6.toInt(),
    "olive" to 0xFF808000.toInt(),
    "olivedrab" to 0xFF6B8E23.toInt(),
    "orange" to 0xFFFFA500.toInt(),
    "orangered" to 0xFFFF4500.toInt(),
    "orchid" to 0xFFDA70D6.toInt(),
    "palegoldenrod" to 0xFFEEE8AA.toInt(),
    "palegreen" to 0xFF98FB98.toInt(),
    "paleturquoise" to 0xFFAFEEEE.toInt(),
    "palevioletred" to 0xFFDB7093.toInt(),
    "papayawhip" to 0xFFFFEFD5.toInt(),
    "peachpuff" to 0xFFFFDAB9.toInt(),
    "peru" to 0xFFCD853F.toInt(),
    "pink" to 0xFFFFC0CB.toInt(),
    "plum" to 0xFFDDA0DD.toInt(),
    "powderblue" to 0xFFB0E0E6.toInt(),
    "purple" to 0xFF800080.toInt(),
    "rebeccapurple" to 0xFF663399.toInt(),
    "red" to 0xFFFF0000.toInt(),
    "rosybrown" to 0xFFBC8F8F.toInt(),
    "royalblue" to 0xFF4169E1.toInt(),
    "saddlebrown" to 0xFF8B4513.toInt(),
    "salmon" to 0xFFFA8072.toInt(),
    "sandybrown" to 0xFFF4A460.toInt(),
    "seagreen" to 0xFF2E8B57.toInt(),
    "seashell" to 0xFFFFF5EE.toInt(),
    "sienna" to 0xFFA0522D.toInt(),
    "silver" to 0xFFC0C0C0.toInt(),
    "skyblue" to 0xFF87CEEB.toInt(),
    "slateblue" to 0xFF6A5ACD.toInt(),
    "slategray" to 0xFF708090.toInt(),
    "snow" to 0xFFFFFAFA.toInt(),
    "springgreen" to 0xFF00FF7F.toInt(),
    "steelblue" to 0xFF4682B4.toInt(),
    "tan" to 0xFFD2B48C.toInt(),
    "teal" to 0xFF008080.toInt(),
    "thistle" to 0xFFD8BFD8.toInt(),
    "tomato" to 0xFFFF6347.toInt(),
    "transparent" to 0x00000000,
    "turquoise" to 0xFF40E0D0.toInt(),
    "violet" to 0xFFEE82EE.toInt(),
    "wheat" to 0xFFF5DEB3.toInt(),
    "white" to 0xFFFFFFFF.toInt(),
    "whitesmoke" to 0xFFF5F5F5.toInt(),
    "yellow" to 0xFFFFFF00.toInt(),
    "yellowgreen" to 0xFF9ACD32.toInt(),
  )

private val COLOR_PRESET_SWATCHES: List<Int> =
  listOf(
    0xFF6366F1.toInt(), 0xFF3B82F6.toInt(), 0xFF06B6D4.toInt(), 0xFF10B981.toInt(),
    0xFF22C55E.toInt(), 0xFFF59E0B.toInt(), 0xFFEF4444.toInt(), 0xFFEC4899.toInt(),
    0xFF8B5CF6.toInt(), 0xFF111827.toInt(), 0xFF6B7280.toInt(), 0xFFFFFFFF.toInt(),
  )

fun parseHexColor(raw: String): Int? {
  val hex = raw.trim().removePrefix("#")
  return when (hex.length) {
    3 -> {
      val r = hex[0].digitToIntOrNull(16) ?: return null
      val g = hex[1].digitToIntOrNull(16) ?: return null
      val b = hex[2].digitToIntOrNull(16) ?: return null
      (0xFF shl 24) or ((r * 17) shl 16) or ((g * 17) shl 8) or (b * 17)
    }
    4 -> {
      val r = hex[0].digitToIntOrNull(16) ?: return null
      val g = hex[1].digitToIntOrNull(16) ?: return null
      val b = hex[2].digitToIntOrNull(16) ?: return null
      val a = hex[3].digitToIntOrNull(16) ?: return null
      ((a * 17) shl 24) or ((r * 17) shl 16) or ((g * 17) shl 8) or (b * 17)
    }
    6 -> {
      val rgb = hex.toLongOrNull(16)?.toInt() ?: return null
      (0xFF shl 24) or (rgb and 0x00FFFFFF)
    }
    8 -> {
      val rgba = hex.toLongOrNull(16) ?: return null
      val r = ((rgba shr 24) and 0xFF).toInt()
      val g = ((rgba shr 16) and 0xFF).toInt()
      val b = ((rgba shr 8) and 0xFF).toInt()
      val a = (rgba and 0xFF).toInt()
      (a shl 24) or (r shl 16) or (g shl 8) or b
    }
    else -> null
  }
}

fun parseRgbFunctionColor(raw: String): Int? {
  val inner = raw.trim().removePrefix("rgba(").removePrefix("rgb(").removeSuffix(")").trim()
  val alphaSplit = inner.split('/')
  val channelsPart: List<String>
  val alphaPart: String?
  if (alphaSplit.size == 2) {
    channelsPart = alphaSplit[0].trim().split(Regex("""[\s,]+""")).filter { it.isNotBlank() }
    alphaPart = alphaSplit[1].trim()
  } else {
    val commaParts = inner.split(',').map { it.trim() }.filter { it.isNotBlank() }
    if (commaParts.size >= 3) {
      channelsPart = commaParts.take(3)
      alphaPart = commaParts.getOrNull(3)
    } else {
      val wsParts = inner.split(Regex("""\s+""")).filter { it.isNotBlank() }
      channelsPart = wsParts.take(3)
      alphaPart = wsParts.getOrNull(3)
    }
  }
  if (channelsPart.size < 3) return null

  fun parseChannel(token: String): Int? {
    return if (token.endsWith("%")) {
      val pct = token.removeSuffix("%").toFloatOrNull() ?: return null
      ((pct / 100f) * 255f).roundToInt().coerceIn(0, 255)
    } else {
      token.toFloatOrNull()?.roundToInt()?.coerceIn(0, 255)
    }
  }

  val r = parseChannel(channelsPart[0]) ?: return null
  val g = parseChannel(channelsPart[1]) ?: return null
  val b = parseChannel(channelsPart[2]) ?: return null
  val a =
    if (alphaPart == null) 255
    else if (alphaPart.endsWith("%")) {
      val pct = alphaPart.removeSuffix("%").toFloatOrNull() ?: return null
      ((pct / 100f) * 255f).roundToInt().coerceIn(0, 255)
    } else {
      val f = alphaPart.toFloatOrNull() ?: return null
      if (f <= 1f) (f * 255f).roundToInt().coerceIn(0, 255) else f.roundToInt().coerceIn(0, 255)
    }
  return (a shl 24) or (r shl 16) or (g shl 8) or b
}

fun parseHslFunctionColor(raw: String): Int? {
  val inner = raw.trim().removePrefix("hsla(").removePrefix("hsl(").removeSuffix(")").trim()
  val alphaSplit = inner.split('/')
  val parts: List<String>
  val alphaStr: String?
  if (alphaSplit.size == 2) {
    parts = alphaSplit[0].trim().split(Regex("""[\s,]+""")).filter { it.isNotBlank() }
    alphaStr = alphaSplit[1].trim()
  } else {
    val commas = inner.split(',').map { it.trim() }.filter { it.isNotBlank() }
    if (commas.size >= 3) {
      parts = commas.take(3)
      alphaStr = commas.getOrNull(3)
    } else {
      val ws = inner.split(Regex("""\s+""")).filter { it.isNotBlank() }
      parts = ws.take(3)
      alphaStr = ws.getOrNull(3)
    }
  }
  if (parts.size < 3) return null
  val hRaw = parts[0].removeSuffix("deg").toFloatOrNull() ?: return null
  val sRaw = parts[1].removeSuffix("%").toFloatOrNull() ?: return null
  val lRaw = parts[2].removeSuffix("%").toFloatOrNull() ?: return null
  val alpha =
    if (alphaStr == null) 1f
    else if (alphaStr.endsWith("%")) {
      (alphaStr.removeSuffix("%").toFloatOrNull() ?: return null) / 100f
    } else {
      alphaStr.toFloatOrNull() ?: return null
    }
  return hslToArgb(
    hue = ((hRaw % 360f) + 360f) % 360f,
    satPercent = sRaw.coerceIn(0f, 100f),
    lightPercent = lRaw.coerceIn(0f, 100f),
    alphaFloat = alpha.coerceIn(0f, 1f),
  )
}

fun hslToArgb(hue: Float, satPercent: Float, lightPercent: Float, alphaFloat: Float = 1f): Int {
  val h = ((hue % 360f) + 360f) % 360f
  val s = (satPercent / 100f).coerceIn(0f, 1f)
  val l = (lightPercent / 100f).coerceIn(0f, 1f)
  val c = (1f - abs(2f * l - 1f)) * s
  val x = c * (1f - abs((h / 60f) % 2f - 1f))
  val m = l - c / 2f
  val (r1, g1, b1) =
    when {
      h < 60f -> Triple(c, x, 0f)
      h < 120f -> Triple(x, c, 0f)
      h < 180f -> Triple(0f, c, x)
      h < 240f -> Triple(0f, x, c)
      h < 300f -> Triple(x, 0f, c)
      else -> Triple(c, 0f, x)
    }
  val r = ((r1 + m) * 255f).roundToInt().coerceIn(0, 255)
  val g = ((g1 + m) * 255f).roundToInt().coerceIn(0, 255)
  val b = ((b1 + m) * 255f).roundToInt().coerceIn(0, 255)
  val a = (alphaFloat.coerceIn(0f, 1f) * 255f).roundToInt().coerceIn(0, 255)
  return (a shl 24) or (r shl 16) or (g shl 8) or b
}

fun argbToHsl(argb: Int): Triple<Float, Float, Float> {
  val r = ((argb ushr 16) and 0xFF) / 255f
  val g = ((argb ushr 8) and 0xFF) / 255f
  val b = (argb and 0xFF) / 255f
  val max = maxOf(r, g, b)
  val min = minOf(r, g, b)
  val d = max - min
  val l = (max + min) / 2f
  val s =
    if (d == 0f) 0f
    else d / (1f - abs(2f * l - 1f))
  val h =
    when {
      d == 0f -> 0f
      max == r -> 60f * (((g - b) / d) % 6f)
      max == g -> 60f * (((b - r) / d) + 2f)
      else -> 60f * (((r - g) / d) + 4f)
    }
  return Triple(((h % 360f) + 360f) % 360f, (s * 100f).coerceIn(0f, 100f), (l * 100f).coerceIn(0f, 100f))
}

fun formatColorAsHex(argb: Int, includeAlpha: Boolean = ((argb ushr 24) and 0xFF) < 255): String {
  val a = (argb ushr 24) and 0xFF
  val r = (argb ushr 16) and 0xFF
  val g = (argb ushr 8) and 0xFF
  val b = argb and 0xFF
  return if (includeAlpha || a < 255) {
    String.format(Locale.US, "#%02X%02X%02X%02X", r, g, b, a)
  } else {
    String.format(Locale.US, "#%02X%02X%02X", r, g, b)
  }
}

fun formatColorAsRgb(argb: Int): String {
  val a = ((argb ushr 24) and 0xFF) / 255f
  val r = (argb ushr 16) and 0xFF
  val g = (argb ushr 8) and 0xFF
  val b = argb and 0xFF
  return if (((argb ushr 24) and 0xFF) < 255) {
    String.format(Locale.US, "rgba(%d, %d, %d, %.2f)", r, g, b, a)
  } else {
    "rgb($r, $g, $b)"
  }
}

fun formatColorAsHsl(argb: Int): String {
  val (h, s, l) = argbToHsl(argb)
  val aByte = (argb ushr 24) and 0xFF
  return if (aByte < 255) {
    String.format(Locale.US, "hsla(%d, %d%%, %d%%, %.2f)", h.roundToInt(), s.roundToInt(), l.roundToInt(), aByte / 255f)
  } else {
    "hsl(${h.roundToInt()}, ${s.roundToInt()}%, ${l.roundToInt()}%)"
  }
}

fun parseCssColorValue(rawValue: String): Int? {
  val trimmed = rawValue.trim()
  return when {
    trimmed.startsWith("#") -> parseHexColor(trimmed)
    trimmed.startsWith("rgb(", true) || trimmed.startsWith("rgba(", true) -> parseRgbFunctionColor(trimmed)
    trimmed.startsWith("hsl(", true) || trimmed.startsWith("hsla(", true) -> parseHslFunctionColor(trimmed)
    else -> CSS_NAMED_COLORS[trimmed.lowercase()]
  }
}

fun parseCssColorTokens(
  content: String,
  language: String,
  allFiles: List<WorkspaceFileEntry> = emptyList(),
): List<CssColorToken> {
  val normLang = language.trim().lowercase()
  if (normLang !in setOf("css", "scss", "sass", "html", "htm", "vue", "svelte")) return emptyList()

  // Build --var lookup across current file + css files in workspace
  val cssVarDefs = linkedMapOf<String, Int>()
  val varDefRe = Regex("""(--[a-zA-Z0-9_-]+)\s*:\s*([^;\n}]+)""")
  val sourceTexts = buildList {
    add(content)
    allFiles.filter {
      it.language.lowercase() in setOf("css", "scss", "sass", "html", "htm") && it.content != content
    }.take(12).forEach { add(it.content) }
  }
  for (src in sourceTexts) {
    varDefRe.findAll(src).forEach { m ->
      val varKey = m.groupValues[1].trim()
      if (!cssVarDefs.containsKey(varKey)) {
        parseCssColorValue(m.groupValues[2].trim())?.let { argb ->
          cssVarDefs[varKey] = argb
        }
      }
    }
  }

  val lineOffsets = ArrayList<Int>(64).apply { add(0) }
  for (idx in content.indices) {
    if (content[idx] == '\n') lineOffsets.add(idx + 1)
  }
  val lineStartArr = lineOffsets.toIntArray()

  val tokens = mutableListOf<CssColorToken>()
  val occupiedRanges = mutableListOf<IntRange>()

  fun findPropertyBefore(startOffset: Int): String? {
    val lookbackStart = (startOffset - 80).coerceAtLeast(0)
    val slice = content.substring(lookbackStart, startOffset)
    val colonIdx = slice.lastIndexOf(':')
    if (colonIdx < 0) return null
    val prop = slice.substring(0, colonIdx).substringAfterLast(';').substringAfterLast('{').substringAfterLast('"').trim()
    return prop.takeIf { it.isNotEmpty() && it.length <= 40 }
  }

  fun addToken(raw: String, range: IntRange, argb: Int, isVar: Boolean = false, varName: String? = null) {
    if (occupiedRanges.any { it.first <= range.last && range.first <= it.last }) return
    occupiedRanges += range
    val (ln, col) = offsetToLineColumn(lineStartArr, range.first)
    tokens +=
      CssColorToken(
        rawText = raw,
        startOffset = range.first,
        endOffset = range.last + 1,
        line = ln,
        column = col,
        colorArgb = argb,
        propertyName = findPropertyBefore(range.first),
        isCssVarReference = isVar,
        varName = varName,
      )
  }

  // 1. Hex colors (#rgb, #rgba, #rrggbb, #rrggbbaa)
  Regex("""#(?:[0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{4}|[0-9a-fA-F]{3})\b""").findAll(content).forEach { m ->
    parseHexColor(m.value)?.let { argb -> addToken(m.value, m.range, argb) }
  }

  // 2. rgb() / rgba()
  Regex("""rgba?\(\s*[^)]+\s*\)""", RegexOption.IGNORE_CASE).findAll(content).forEach { m ->
    parseRgbFunctionColor(m.value)?.let { argb -> addToken(m.value, m.range, argb) }
  }

  // 3. hsl() / hsla()
  Regex("""hsla?\(\s*[^)]+\s*\)""", RegexOption.IGNORE_CASE).findAll(content).forEach { m ->
    parseHslFunctionColor(m.value)?.let { argb -> addToken(m.value, m.range, argb) }
  }

  // 4. CSS var(--token) when resolvable
  Regex("""var\(\s*(--[a-zA-Z0-9_-]+)\s*\)""").findAll(content).forEach { m ->
    val varName = m.groupValues[1]
    cssVarDefs[varName]?.let { argb ->
      addToken(m.value, m.range, argb, isVar = true, varName = varName)
    }
  }

  // 5. Named colors in CSS property values (after `:` up to `;`/`}`/`"`/`\n`)
  Regex("""(?<=[:\s,])([a-zA-Z]{3,20})(?=[\s;,}"'\r\n])""").findAll(content).forEach { m ->
    val word = m.groupValues[1].lowercase()
    val argb = CSS_NAMED_COLORS[word] ?: return@forEach
    val range = m.groups[1]?.range ?: m.range
    // Confirm it appears after ':' on the same declaration
    val prevSlice = content.substring((range.first - 60).coerceAtLeast(0), range.first)
    val lastColon = prevSlice.lastIndexOf(':')
    val lastSemi = prevSlice.lastIndexOf(';')
    val lastBrace = prevSlice.lastIndexOf('{')
    if (lastColon > lastSemi && lastColon > lastBrace) {
      addToken(m.groupValues[1], range, argb)
    }
  }

  return tokens.sortedBy { it.startOffset }
}

@Composable
fun CssColorPickerDialog(
  initialToken: CssColorToken?,
  initialArgb: Int = initialToken?.colorArgb ?: 0xFF6366F1.toInt(),
  onApplyColor: (formattedColor: String, targetToken: CssColorToken?) -> Unit,
  onDismiss: () -> Unit,
) {
  val ocongColors = LocalOcongColors.current
  val clipboardManager = LocalClipboardManager.current

  var format by remember(initialToken) {
    val raw = initialToken?.rawText.orEmpty().lowercase()
    mutableStateOf(
      when {
        raw.startsWith("rgb") -> CssColorFormat.RGB
        raw.startsWith("hsl") -> CssColorFormat.HSL
        else -> CssColorFormat.HEX
      },
    )
  }

  var rVal by remember(initialArgb) { mutableFloatStateOf(((initialArgb ushr 16) and 0xFF).toFloat()) }
  var gVal by remember(initialArgb) { mutableFloatStateOf(((initialArgb ushr 8) and 0xFF).toFloat()) }
  var bVal by remember(initialArgb) { mutableFloatStateOf((initialArgb and 0xFF).toFloat()) }
  var aVal by remember(initialArgb) { mutableFloatStateOf(((initialArgb ushr 24) and 0xFF) / 255f) }

  val currentArgb =
    ((aVal.coerceIn(0f, 1f) * 255f).roundToInt() shl 24) or
      (rVal.roundToInt().coerceIn(0, 255) shl 16) or
      (gVal.roundToInt().coerceIn(0, 255) shl 8) or
      bVal.roundToInt().coerceIn(0, 255)

  var hexDraft by remember(initialArgb) { mutableStateOf(formatColorAsHex(initialArgb)) }
  var hexInvalid by remember(initialArgb) { mutableStateOf(false) }

  fun syncRgbFromArgb(argb: Int) {
    rVal = ((argb ushr 16) and 0xFF).toFloat()
    gVal = ((argb ushr 8) and 0xFF).toFloat()
    bVal = (argb and 0xFF).toFloat()
    aVal = ((argb ushr 24) and 0xFF) / 255f
    hexDraft = formatColorAsHex(argb)
    hexInvalid = false
  }

  val formattedOutput =
    when (format) {
      CssColorFormat.HEX -> formatColorAsHex(currentArgb, includeAlpha = aVal < 0.995f)
      CssColorFormat.RGB -> formatColorAsRgb(currentArgb)
      CssColorFormat.HSL -> formatColorAsHsl(currentArgb)
    }

  val (hue, sat, light) = argbToHsl(currentArgb)
  val previewColor = Color(currentArgb)
  val contrastText = if (previewColor.luminance() > 0.5f) Color(0xFF111827) else Color.White

  OcongAdaptiveDialog(
    onDismissRequest = onDismiss,
    title = if (initialToken != null) "Edit Warna CSS (Baris ${initialToken.line})" else "Pemilih Warna CSS",
    subtitle =
      if (initialToken?.isCssVarReference == true) {
        "Mereferensikan ${initialToken.varName}; menerapkan nilai warna langsung ke ekspresi."
      } else {
        "Atur warna via HEX, RGB(A), atau HSL(A)."
      },
    modifier = Modifier.testTag("css_color_picker_dialog"),
    actions = {
      OutlinedButton(
        onClick = { clipboardManager.setText(AnnotatedString(formattedOutput)) },
        modifier = Modifier.heightIn(min = 46.dp).testTag("css_color_copy_button"),
      ) {
        Icon(Icons.Filled.ContentCopy, contentDescription = null, modifier = Modifier.size(16.dp))
        Spacer(Modifier.width(4.dp))
        Text("Salin")
      }
      TextButton(onClick = onDismiss, modifier = Modifier.heightIn(min = 46.dp)) {
        Text("Batal")
      }
      Button(
        onClick = { onApplyColor(formattedOutput, initialToken) },
        modifier = Modifier.heightIn(min = 46.dp).testTag("css_color_apply_button"),
      ) {
        Text(if (initialToken != null) "Terapkan" else "Sisipkan")
      }
    },
  ) {
    Column(
      modifier = Modifier.fillMaxWidth().verticalScroll(rememberScrollState()),
      verticalArrangement = Arrangement.spacedBy(10.dp),
    ) {
      // Live Preview Box
      Surface(
        shape = RoundedCornerShape(12.dp),
        color = previewColor,
        border = BorderStroke(1.dp, ocongColors.border),
        modifier = Modifier.fillMaxWidth().height(64.dp),
      ) {
        Row(
          modifier = Modifier.fillMaxWidth().padding(horizontal = 14.dp),
          verticalAlignment = Alignment.CenterVertically,
          horizontalArrangement = Arrangement.SpaceBetween,
        ) {
          Text(
            text = formattedOutput,
            fontFamily = JetBrainsMonoFamily,
            style = MaterialTheme.typography.titleSmall,
            fontWeight = FontWeight.Bold,
            color = contrastText,
            modifier = Modifier.testTag("css_color_preview_label"),
          )
          Text(
            text = "Alpha ${(aVal * 100).roundToInt()}%",
            style = MaterialTheme.typography.labelSmall,
            color = contrastText.copy(alpha = 0.85f),
          )
        }
      }

      // Format Selector
      Row(
        modifier = Modifier.fillMaxWidth(),
        horizontalArrangement = Arrangement.spacedBy(6.dp),
      ) {
        CssColorFormat.entries.forEach { fmt ->
          val sel = format == fmt
          Surface(
            onClick = { format = fmt },
            shape = RoundedCornerShape(8.dp),
            color = if (sel) ocongColors.indigoActiveBg else ocongColors.bgInput,
            border = BorderStroke(1.dp, if (sel) ocongColors.accent else ocongColors.borderSubtle),
            modifier = Modifier.weight(1f).heightIn(min = 40.dp).testTag("css_color_format_${fmt.name}"),
          ) {
            Box(contentAlignment = Alignment.Center) {
              Text(
                text = fmt.label,
                style = MaterialTheme.typography.labelMedium,
                fontWeight = if (sel) FontWeight.Bold else FontWeight.Medium,
                color = if (sel) ocongColors.accent else ocongColors.textPrimary,
              )
            }
          }
        }
      }

      // Manual HEX input
      OutlinedTextField(
        value = hexDraft,
        onValueChange = { next ->
          hexDraft = next
          val parsed = parseHexColor(next)
          if (parsed != null) {
            hexInvalid = false
            rVal = ((parsed ushr 16) and 0xFF).toFloat()
            gVal = ((parsed ushr 8) and 0xFF).toFloat()
            bVal = (parsed and 0xFF).toFloat()
            aVal = ((parsed ushr 24) and 0xFF) / 255f
          } else {
            hexInvalid = next.isNotBlank()
          }
        },
        label = { Text("Kode HEX") },
        placeholder = { OcongPlaceholderText(stringResource(R.string.placeholder_css_hex_input)) },
        isError = hexInvalid,
        supportingText = if (hexInvalid) {
          { Text("Gunakan format #RGB, #RRGGBB, atau #RRGGBBAA.") }
        } else null,
        singleLine = true,
        modifier = Modifier.fillMaxWidth().testTag("css_color_hex_input"),
      )

      if (format == CssColorFormat.HSL) {
        ColorChannelSlider(
          label = "Hue (${hue.roundToInt()}°)",
          value = hue,
          valueRange = 0f..360f,
          onValueChange = { newH ->
            syncRgbFromArgb(hslToArgb(newH, sat, light, aVal))
          },
        )
        ColorChannelSlider(
          label = "Saturation (${sat.roundToInt()}%)",
          value = sat,
          valueRange = 0f..100f,
          onValueChange = { newS ->
            syncRgbFromArgb(hslToArgb(hue, newS, light, aVal))
          },
        )
        ColorChannelSlider(
          label = "Lightness (${light.roundToInt()}%)",
          value = light,
          valueRange = 0f..100f,
          onValueChange = { newL ->
            syncRgbFromArgb(hslToArgb(hue, sat, newL, aVal))
          },
        )
      } else {
        ColorChannelSlider(
          label = "Red (${rVal.roundToInt()})",
          value = rVal,
          valueRange = 0f..255f,
          onValueChange = {
            rVal = it
            hexDraft = formatColorAsHex(
              ((aVal * 255f).roundToInt() shl 24) or (it.roundToInt() shl 16) or (gVal.roundToInt() shl 8) or bVal.roundToInt(),
            )
            hexInvalid = false
          },
        )
        ColorChannelSlider(
          label = "Green (${gVal.roundToInt()})",
          value = gVal,
          valueRange = 0f..255f,
          onValueChange = {
            gVal = it
            hexDraft = formatColorAsHex(
              ((aVal * 255f).roundToInt() shl 24) or (rVal.roundToInt() shl 16) or (it.roundToInt() shl 8) or bVal.roundToInt(),
            )
            hexInvalid = false
          },
        )
        ColorChannelSlider(
          label = "Blue (${bVal.roundToInt()})",
          value = bVal,
          valueRange = 0f..255f,
          onValueChange = {
            bVal = it
            hexDraft = formatColorAsHex(
              ((aVal * 255f).roundToInt() shl 24) or (rVal.roundToInt() shl 16) or (gVal.roundToInt() shl 8) or it.roundToInt(),
            )
            hexInvalid = false
          },
        )
      }

      ColorChannelSlider(
        label = "Alpha (${(aVal * 100).roundToInt()}%)",
        value = aVal,
        valueRange = 0f..1f,
        onValueChange = {
          aVal = it
          hexDraft = formatColorAsHex(
            ((it * 255f).roundToInt() shl 24) or (rVal.roundToInt() shl 16) or (gVal.roundToInt() shl 8) or bVal.roundToInt(),
          )
          hexInvalid = false
        },
      )

      Text("Palet Cepat", style = MaterialTheme.typography.labelSmall, color = ocongColors.textSecondary)
      Row(
        modifier = Modifier.fillMaxWidth(),
        horizontalArrangement = Arrangement.spacedBy(6.dp),
      ) {
        COLOR_PRESET_SWATCHES.take(6).forEach { swatch ->
          Box(
            modifier =
              Modifier
                .size(32.dp)
                .clip(CircleShape)
                .background(Color(swatch))
                .clickable { syncRgbFromArgb(swatch) },
          )
        }
      }
      Row(
        modifier = Modifier.fillMaxWidth(),
        horizontalArrangement = Arrangement.spacedBy(6.dp),
      ) {
        COLOR_PRESET_SWATCHES.drop(6).forEach { swatch ->
          Box(
            modifier =
              Modifier
                .size(32.dp)
                .clip(CircleShape)
                .background(Color(swatch))
                .clickable { syncRgbFromArgb(swatch) },
          )
        }
      }
    }
  }
}

@Composable
private fun ColorChannelSlider(
  label: String,
  value: Float,
  valueRange: ClosedFloatingPointRange<Float>,
  onValueChange: (Float) -> Unit,
) {
  val ocongColors = LocalOcongColors.current
  Column(verticalArrangement = Arrangement.spacedBy(0.dp)) {
    Text(label, style = MaterialTheme.typography.labelSmall, color = ocongColors.textPrimary)
    Slider(
      value = value.coerceIn(valueRange.start, valueRange.endInclusive),
      onValueChange = onValueChange,
      valueRange = valueRange,
    )
  }
}
