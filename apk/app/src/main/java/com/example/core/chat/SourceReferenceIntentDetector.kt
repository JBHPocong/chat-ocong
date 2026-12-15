package com.example.core.chat

object SourceReferenceIntentDetector {
  private val HAS_URL_REGEX = Regex("""https?://\S+""", RegexOption.IGNORE_CASE)
  private val WHITESPACE_REGEX = Regex("""\s+""")

  private val VERB_SOURCE_REGEX =
    Regex(
      """\b(?:kasih|minta|bagi|kirim|berikan|tampilkan|tunjukin|tunjukkan|lihat|liat|share|show|give(?:\s+me)?)\s+(?:dong\s+|nih\s+|aja\s+)?(?:link(?:nya)?|tautan(?:nya)?|sumber(?:\s+referensi)?(?:nya)?|referensi(?:nya)?|url(?:nya)?|website\s+asli(?:nya)?|situs\s+asli(?:nya)?)\b""",
      RegexOption.IGNORE_CASE,
    )

  private val TRAILING_SOURCE_REGEX =
    Regex(
      """\b(?:link(?:nya)?|tautan(?:nya)?|sumber(?:\s+referensi)?(?:nya)?|referensi(?:nya)?|website\s+asli(?:nya)?|situs\s+asli(?:nya)?|url\s+asli(?:nya)?)(?:\s+(?:mana|dong|nih|ya|apa|aja))?[?!.]*$""",
      RegexOption.IGNORE_CASE,
    )

  private val WHERE_SOURCE_REGEX =
    Regex(
      """\b(?:mana|dimana|di\s*mana)\s+(?:link(?:nya)?|tautan(?:nya)?|sumber(?:\s+referensi)?(?:nya)?|referensi(?:nya)?|website\s+asli(?:nya)?|situs\s+asli(?:nya)?|url\s+asli(?:nya)?)\b""",
      RegexOption.IGNORE_CASE,
    )

  private val ORIGIN_REGEX =
    Regex(
      """\b(?:dari\s*mana\s+(?:informasi|info(?:nya)?|data(?:nya)?|sumber(?:nya)?|berita(?:nya)?|jawaban(?:nya)?|itu|tersebut|tadi)|dapat\s+dari\s*mana|dapet\s+dari\s*mana|asal\s+(?:info(?:rmasi)?(?:nya)?|sumber(?:nya)?)|where\s+did\s+you\s+get\s+(?:that|this|those)|sources?\s+please|citations?\s+please)\b""",
      RegexOption.IGNORE_CASE,
    )

  fun isSourceReferenceRequest(rawPrompt: String?): Boolean {
    val clean = rawPrompt.orEmpty().replace(WHITESPACE_REGEX, " ").trim()
    if (clean.isEmpty()) return false
    if (HAS_URL_REGEX.containsMatchIn(clean)) return false
    return VERB_SOURCE_REGEX.containsMatchIn(clean) ||
      TRAILING_SOURCE_REGEX.containsMatchIn(clean) ||
      WHERE_SOURCE_REGEX.containsMatchIn(clean) ||
      ORIGIN_REGEX.containsMatchIn(clean)
  }
}
