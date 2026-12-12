package com.example.core.language

data class AiLanguageOption(
  val code: String,
  val displayName: String,
  val nativeName: String,
)

object AiLanguageCatalog {
  const val MODE_AUTO = "auto"
  const val MODE_FIXED = "fixed"
  const val DEFAULT_CODE = "id"
  const val MEMORY_PREFIX = "[AI_LANGUAGE_PREF]"

  val SUPPORTED_LANGUAGES: List<AiLanguageOption> =
    listOf(
      AiLanguageOption("id", "Bahasa Indonesia", "Indonesia"),
      AiLanguageOption("en", "English", "English"),
      AiLanguageOption("jv", "Basa Jawa", "Basa Jawa"),
      AiLanguageOption("su", "Basa Sunda", "Basa Sunda"),
      AiLanguageOption("ms", "Bahasa Melayu", "Melayu"),
      AiLanguageOption("ar", "Bahasa Arab", "العربية"),
      AiLanguageOption("zh", "Bahasa Mandarin", "中文"),
      AiLanguageOption("ja", "Bahasa Jepang", "日本語"),
      AiLanguageOption("ko", "Bahasa Korea", "한국어"),
      AiLanguageOption("es", "Bahasa Spanyol", "Español"),
      AiLanguageOption("fr", "Bahasa Prancis", "Français"),
      AiLanguageOption("de", "Bahasa Jerman", "Deutsch"),
      AiLanguageOption("pt", "Bahasa Portugis", "Português"),
      AiLanguageOption("ru", "Bahasa Rusia", "Русский"),
      AiLanguageOption("hi", "Bahasa Hindi", "हिन्दी"),
      AiLanguageOption("th", "Bahasa Thailand", "ไทย"),
      AiLanguageOption("vi", "Bahasa Vietnam", "Tiếng Việt"),
    )

  fun findByCode(code: String?): AiLanguageOption? {
    val clean = code?.trim()?.lowercase().orEmpty()
    if (clean.isEmpty()) return null
    return SUPPORTED_LANGUAGES.firstOrNull { it.code == clean }
  }

  fun displayLabel(mode: String, code: String): String {
    if (mode.equals(MODE_AUTO, ignoreCase = true)) {
      return "Otomatis (Ikuti bahasa prompt pengguna)"
    }
    val known = findByCode(code)
    return if (known != null) {
      "${known.displayName} (${known.nativeName})"
    } else {
      val cleanCustom = code.trim()
      if (cleanCustom.isBlank()) "Bahasa Indonesia (Indonesia)" else "Kustom: $cleanCustom"
    }
  }

  fun buildLanguageMemoryInstruction(mode: String, code: String): String {
    val preservationRule =
      "Always preserve source code, identifiers, filenames, commands, and standard technical terms untouched."
    return if (mode.equals(MODE_AUTO, ignoreCase = true)) {
      "$MEMORY_PREFIX Mode: AUTO. Reply naturally in the same language as the user's latest prompt. $preservationRule"
    } else {
      val label = findByCode(code)?.let { "${it.displayName} / ${it.nativeName} (code: ${it.code})" } ?: code.trim()
      "$MEMORY_PREFIX Mode: FIXED ($label). Reply consistently in $label unless the user explicitly asks to translate. $preservationRule"
    }
  }

  fun isLanguageMemoryContent(content: String): Boolean =
    content.trimStart().startsWith(MEMORY_PREFIX)
}
