package com.example.core.chat

import com.example.core.workspace.CodebaseIntelEngine
import com.example.core.workspace.WorkspaceFileEntry

data class ExtractedChatProject(
  val title: String,
  val template: String,
  val entryFile: String,
  val files: List<WorkspaceFileEntry>,
)

object ChatProjectExtractor {
  private val FENCE_OPEN_RE = Regex("^```([^\\n`]*)\\s*$")
  private val HEADING_PATH_RE =
    Regex("(?:^|\\s)[`\"*_]*([A-Za-z0-9._-]+(?:/[A-Za-z0-9._-]+)*\\.[A-Za-z0-9]{1,10})[`\"*_]*")
  private val COMMENT_PATH_RE =
    Regex("^(?://|/\\*|<!--|#|--)\\s*(?:file\\s*:)?\\s*([A-Za-z0-9._-]+(?:/[A-Za-z0-9._-]+)*\\.[A-Za-z0-9]{1,10})")

  fun extract(markdown: String, fallbackTitle: String = "Project dari Chat"): ExtractedChatProject? {
    if (markdown.isBlank()) return null
    val lines = markdown.replace("\r\n", "\n").split('\n')
    val collected = linkedMapOf<String, WorkspaceFileEntry>()

    var idx = 0
    var unnamedCounter = 0
    while (idx < lines.size) {
      val trimmed = lines[idx].trimStart()
      val openMatch = FENCE_OPEN_RE.matchEntire(trimmed)
      if (openMatch == null) {
        idx++
        continue
      }

      val infoRaw = openMatch.groupValues[1].trim()
      val infoParts = infoRaw.split(Regex("\\s+")).filter { it.isNotBlank() }
      val langHint = infoParts.firstOrNull().orEmpty().lowercase()
      val explicitInfoPath = infoParts.drop(1).firstOrNull()?.let { CodebaseIntelEngine.normalizeProjectPath(it) }

      val bodyLines = mutableListOf<String>()
      idx++
      while (idx < lines.size && !lines[idx].trimStart().startsWith("```")) {
        bodyLines += lines[idx]
        idx++
      }
      if (idx < lines.size) idx++ // consume closing ```

      val rawBody = bodyLines.joinToString("\n").trimEnd()
      if (rawBody.isBlank()) continue

      // Look for path hint in header info, preceding lines, or first comment line
      val precedingContext =
        (maxOf(0, idx - bodyLines.size - 4) until maxOf(0, idx - bodyLines.size - 1))
          .map { lines[it].trim() }
          .lastOrNull { it.isNotEmpty() && !it.startsWith("```") }
          .orEmpty()

      val commentPath =
        bodyLines.firstOrNull()?.trim()?.let { firstLine ->
          COMMENT_PATH_RE.find(firstLine)?.groupValues?.getOrNull(1)?.let {
            CodebaseIntelEngine.normalizeProjectPath(it)
          }
        }
      val headingPath =
        HEADING_PATH_RE.findAll(precedingContext)
          .lastOrNull()
          ?.groupValues
          ?.getOrNull(1)
          ?.let { CodebaseIntelEngine.normalizeProjectPath(it) }

      val resolvedPath =
        explicitInfoPath
          ?: commentPath
          ?: headingPath
          ?: inferDefaultFileName(langHint, rawBody, collected.keys, ++unnamedCounter)
          ?: continue

      collected[resolvedPath] =
        WorkspaceFileEntry(
          path = resolvedPath,
          content = rawBody,
          language = CodebaseIntelEngine.detectLanguageFromPath(resolvedPath),
        )
    }

    if (collected.isEmpty()) return null
    val files = collected.values.toList()
    val hasWebOrRunnable =
      files.any {
        val ext = it.path.substringAfterLast('.', "").lowercase()
        ext in setOf("html", "htm", "php", "css", "js", "jsx", "ts", "tsx", "svg")
      } || files.size >= 2
    if (!hasWebOrRunnable) return null

    val hasPhp = files.any { it.path.endsWith(".php", ignoreCase = true) }
    val entryFile =
      files.firstOrNull { it.path.equals("index.html", ignoreCase = true) }?.path
        ?: files.firstOrNull { it.path.equals("index.php", ignoreCase = true) }?.path
        ?: files.firstOrNull { it.path.endsWith(".html", ignoreCase = true) }?.path
        ?: files.firstOrNull { it.path.endsWith(".php", ignoreCase = true) }?.path
        ?: files.first().path

    val cleanTitle =
      fallbackTitle
        .replace(Regex("[^A-Za-z0-9 _-]"), " ")
        .trim()
        .take(36)
        .ifBlank { "Project Chat Ocong" }

    return ExtractedChatProject(
      title = cleanTitle,
      template = if (hasPhp) "php" else "web",
      entryFile = entryFile,
      files = files.take(CodebaseIntelEngine.MAX_FILES_PER_PROJECT),
    )
  }

  private fun inferDefaultFileName(
    langHint: String,
    body: String,
    existingPaths: Set<String>,
    counter: Int,
  ): String? {
    val candidate =
      when (langHint) {
        "html", "htm" -> "index.html"
        "php" -> "index.php"
        "css", "scss" -> "styles.css"
        "js", "javascript" -> "app.js"
        "ts", "typescript" -> "main.ts"
        "jsx" -> "App.jsx"
        "tsx" -> "App.tsx"
        "json" -> "data.json"
        "sql" -> "schema.sql"
        "py", "python" -> "main.py"
        else -> {
          val trimmed = body.trimStart().lowercase()
          when {
            trimmed.startsWith("<!doctype html") || trimmed.startsWith("<html") -> "index.html"
            trimmed.startsWith("<?php") -> "index.php"
            else -> null
          }
        }
      } ?: return null

    if (candidate !in existingPaths) return candidate
    val base = candidate.substringBeforeLast('.')
    val ext = candidate.substringAfterLast('.')
    return "${base}_$counter.$ext"
  }
}
