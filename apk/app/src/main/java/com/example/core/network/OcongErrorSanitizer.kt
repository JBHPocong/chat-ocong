package com.example.core.network

object OcongErrorSanitizer {
  private val profanityRegex =
    Regex(
      """\b(anjing|anjir|anjay|bangsat|kontol|memek|ngentot|goblok|tolol|bego|idiot|bacot|bajingan|keparat|asu|cok|jancok|tai|perek|lonte|babi|monyet)\b""",
      RegexOption.IGNORE_CASE,
    )

  fun sanitizeUserVisibleError(
    raw: String?,
    fallback: String = "Terjadi kesalahan saat memproses permintaan.",
  ): String {
    val trimmed = raw?.trim().orEmpty()
    if (trimmed.isEmpty()) return fallback

    if (trimmed.contains("Sesi lu habis", ignoreCase = true) ||
      trimmed.contains("token nggak valid", ignoreCase = true)
    ) {
      return "Sesi login kamu sudah berakhir atau token tidak valid. Silakan login ulang."
    }

    val cleaned =
      trimmed
        .replace(profanityRegex, "")
        .replace(Regex("""\s{2,}"""), " ")
        .replace(Regex("""\s+([,.!?])"""), "$1")
        .replace(Regex("""[,;:\s]+([!?])$"""), "$1")
        .trim()
        .trimEnd(',', ';', ':')
        .trim()

    return cleaned.ifBlank { fallback }
  }
}
