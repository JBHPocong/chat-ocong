package com.example.core.diff

import com.example.data.repository.ChatMessageModel

enum class DiffLineType {
  CONTEXT,
  ADD,
  DELETE,
}

data class DiffLine(
  val type: DiffLineType,
  val oldLineNumber: Int?,
  val newLineNumber: Int?,
  val text: String,
)

data class CodeDiffPair(
  val original: String,
  val fixed: String,
  val language: String,
  val markdown: String,
  val changelogMarkdown: String,
)

object DiffEngine {

  private val FENCE_WITH_LANG = Regex("```([a-zA-Z0-9_+-]+)\\n")
  private val ANY_CODE_BLOCK = Regex("```([a-zA-Z0-9_+-]*)\\n([\\s\\S]*?)```")
  private val PERBAIKAN_HEADING = Regex("###\\s*🛠️?\\s*Perbaikan", RegexOption.IGNORE_CASE)
  private val CHANGELOG_SECTION =
    Regex("###\\s*📝\\s*Perubahan([\\s\\S]*?)(?=###\\s*⚡|$)", RegexOption.IGNORE_CASE)
  private val ANALISIS_SECTION =
    Regex("###\\s*🔍\\s*Analisis([\\s\\S]*?)(?=###|$)", RegexOption.IGNORE_CASE)

  fun extractCodePairFromMessages(
    assistantMsg: ChatMessageModel,
    msgIndex: Int,
    allMessages: List<ChatMessageModel>,
  ): CodeDiffPair? {
    var original = assistantMsg.originalCode
    var fixed = assistantMsg.fixedCode

    if (fixed.isBlank()) {
      val headingMatch = PERBAIKAN_HEADING.find(assistantMsg.content)
      val region =
        if (headingMatch != null) assistantMsg.content.substring(headingMatch.range.first)
        else assistantMsg.content
      val blockMatch = ANY_CODE_BLOCK.find(region)
      if (blockMatch != null) {
        fixed = blockMatch.groupValues[2].trim()
      }
    }

    if (fixed.isBlank()) return null

    if (original.isBlank() && msgIndex > 0) {
      for (i in (msgIndex - 1) downTo 0) {
        val msg = allMessages[i]
        if (msg.role == "user") {
          if (msg.originalCode.isNotBlank()) {
            original = msg.originalCode
            break
          }
          val m = ANY_CODE_BLOCK.find(msg.content)
          if (m != null) {
            original = m.groupValues[2].trim()
            break
          }
        }
      }
    }

    val langMatch = FENCE_WITH_LANG.find(assistantMsg.content)
    val lang = langMatch?.groupValues?.getOrNull(1)?.lowercase() ?: "txt"
    val changelog = extractChangelogSection(assistantMsg.content)

    return CodeDiffPair(
      original = original,
      fixed = fixed,
      language = lang,
      markdown = assistantMsg.content,
      changelogMarkdown = changelog,
    )
  }

  fun extractChangelogSection(markdown: String): String {
    val changes = CHANGELOG_SECTION.find(markdown)?.groupValues?.getOrNull(1)?.trim()
    if (!changes.isNullOrBlank()) return changes
    val analysis = ANALISIS_SECTION.find(markdown)?.groupValues?.getOrNull(1)?.trim()
    if (!analysis.isNullOrBlank()) return analysis
    return "Perubahan tercantum pada panel Before / After dan Unified Diff."
  }

  fun computeLineDiff(
    beforeText: String,
    afterText: String,
  ): List<DiffLine> {
    val a = if (beforeText.isEmpty()) emptyList() else beforeText.split('\n')
    val b = if (afterText.isEmpty()) emptyList() else afterText.split('\n')
    val n = a.size
    val m = b.size

    if (n == 0 && m == 0) return emptyList()

    // Guard for huge files matching script.js (> 250_000 DP cells)
    if (n.toLong() * m.toLong() > 250_000L) {
      val fallback = ArrayList<DiffLine>(n + m)
      a.forEachIndexed { idx, line ->
        fallback += DiffLine(DiffLineType.DELETE, idx + 1, null, line)
      }
      b.forEachIndexed { idx, line ->
        fallback += DiffLine(DiffLineType.ADD, null, idx + 1, line)
      }
      return fallback
    }

    val dp = Array(n + 1) { IntArray(m + 1) }
    for (i in n - 1 downTo 0) {
      for (j in m - 1 downTo 0) {
        dp[i][j] =
          if (a[i] == b[j]) {
            dp[i + 1][j + 1] + 1
          } else {
            maxOf(dp[i + 1][j], dp[i][j + 1])
          }
      }
    }

    val diff = mutableListOf<DiffLine>()
    var i = 0
    var j = 0
    while (i < n && j < m) {
      if (a[i] == b[j]) {
        diff += DiffLine(DiffLineType.CONTEXT, i + 1, j + 1, a[i])
        i++
        j++
      } else if (dp[i + 1][j] >= dp[i][j + 1]) {
        diff += DiffLine(DiffLineType.DELETE, i + 1, null, a[i])
        i++
      } else {
        diff += DiffLine(DiffLineType.ADD, null, j + 1, b[j])
        j++
      }
    }
    while (i < n) {
      diff += DiffLine(DiffLineType.DELETE, i + 1, null, a[i])
      i++
    }
    while (j < m) {
      diff += DiffLine(DiffLineType.ADD, null, j + 1, b[j])
      j++
    }
    return diff
  }
}
