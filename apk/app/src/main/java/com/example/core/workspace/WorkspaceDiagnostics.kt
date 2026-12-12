package com.example.core.workspace

enum class DiagnosticSeverity {
  ERROR,
  WARNING,
}

data class WorkspaceProblem(
  val filePath: String,
  val line: Int,
  val column: Int,
  val severity: DiagnosticSeverity,
  val message: String,
  val rule: String,
)

fun analyzeWorkspaceDiagnostics(
  files: List<WorkspaceFileEntry>,
  maxProblems: Int = 200,
): List<WorkspaceProblem> {
  if (files.isEmpty()) return emptyList()
  val all = mutableListOf<WorkspaceProblem>()
  for (file in files) {
    val found = analyzeFileDiagnostics(file.path, file.content, file.language)
    for (p in found) {
      all += p
      if (all.size >= maxProblems) return all
    }
  }
  return all
}

fun analyzeFileDiagnostics(
  path: String,
  content: String,
  language: String = CodebaseIntelEngine.detectLanguageFromPath(path),
): List<WorkspaceProblem> {
  if (content.isBlank()) return emptyList()
  val normLang = language.trim().lowercase()
  val problems = mutableListOf<WorkspaceProblem>()
  val lineOffsets = computeLineStartOffsets(content)

  fun toLineCol(offset: Int): Pair<Int, Int> = offsetToLineColumn(lineOffsets, offset)

  when (normLang) {
    "json" -> {
      validateStrictJson(path, content, ::toLineCol, problems)
      return problems
    }
    "html", "htm" -> {
      checkHtmlDiagnostics(path, content, ::toLineCol, problems)
      checkPairedDelimiters(path, content, normLang, ::toLineCol, problems)
      return problems
    }
    "xml", "svg" -> {
      checkHtmlDiagnostics(path, content, ::toLineCol, problems, isXmlStrict = true)
      return problems
    }
    "css", "scss", "sass" -> {
      checkPairedDelimiters(path, content, normLang, ::toLineCol, problems)
      checkCssDeclarations(path, content, ::toLineCol, problems)
      return problems
    }
    "javascript", "jsx", "typescript", "tsx", "php", "java", "kotlin", "c", "cpp", "csharp", "dart", "go", "rust" -> {
      checkPairedDelimiters(path, content, normLang, ::toLineCol, problems)
      if (normLang == "php") {
        checkPhpBasics(path, content, ::toLineCol, problems)
      }
      return problems
    }
    else -> return emptyList()
  }
}

private fun computeLineStartOffsets(text: String): IntArray {
  val starts = ArrayList<Int>(64)
  starts.add(0)
  for (i in text.indices) {
    if (text[i] == '\n') {
      starts.add(i + 1)
    }
  }
  return starts.toIntArray()
}

internal fun offsetToLineColumn(lineStarts: IntArray, offset: Int): Pair<Int, Int> {
  if (lineStarts.isEmpty()) return 1 to 1
  val safeOffset = offset.coerceAtLeast(0)
  var lo = 0
  var hi = lineStarts.lastIndex
  while (lo <= hi) {
    val mid = (lo + hi) ushr 1
    if (lineStarts[mid] <= safeOffset) {
      lo = mid + 1
    } else {
      hi = mid - 1
    }
  }
  val lineIdx = hi.coerceAtLeast(0)
  val lineStart = lineStarts[lineIdx]
  return (lineIdx + 1) to (safeOffset - lineStart + 1)
}

private data class DelimMark(
  val ch: Char,
  val offset: Int,
)

private fun checkPairedDelimiters(
  path: String,
  content: String,
  normLang: String,
  toLineCol: (Int) -> Pair<Int, Int>,
  out: MutableList<WorkspaceProblem>,
) {
  val stack = ArrayDeque<DelimMark>()
  val supportsSlashSlash = normLang in setOf("javascript", "jsx", "typescript", "tsx", "php", "java", "kotlin", "c", "cpp", "csharp", "dart", "go", "rust", "scss", "sass")
  val supportsHashComment = normLang == "php"
  val isHtml = normLang == "html" || normLang == "htm"
  val isBacktickMultiLine = normLang in setOf("javascript", "jsx", "typescript", "tsx")
  val isCss = normLang in setOf("css", "scss", "sass")

  var i = 0
  var inSingle = false
  var singleStart = 0
  var inDouble = false
  var doubleStart = 0
  var inBacktick = false
  var backtickStart = 0
  var inBlockComment = false
  var blockCommentStart = 0
  var inHtmlComment = false
  var htmlCommentStart = 0

  while (i < content.length) {
    val ch = content[i]
    val next = content.getOrNull(i + 1)

    if (inBlockComment) {
      if (ch == '*' && next == '/') {
        inBlockComment = false
        i += 2
        continue
      }
      i++
      continue
    }

    if (inHtmlComment) {
      if (ch == '-' && content.startsWith("-->", i)) {
        inHtmlComment = false
        i += 3
        continue
      }
      i++
      continue
    }

    if (inSingle) {
      if (ch == '\\') {
        i += 2
        continue
      }
      if (ch == '\n' && isCss) {
        val (ln, col) = toLineCol(singleStart)
        out += WorkspaceProblem(path, ln, col, DiagnosticSeverity.ERROR, "String kutip tunggal belum ditutup di baris ini.", "unclosed-string")
        inSingle = false
      } else if (ch == '\'') {
        inSingle = false
      }
      i++
      continue
    }

    if (inDouble) {
      if (ch == '\\') {
        i += 2
        continue
      }
      if (ch == '\n' && isCss) {
        val (ln, col) = toLineCol(doubleStart)
        out += WorkspaceProblem(path, ln, col, DiagnosticSeverity.ERROR, "String kutip ganda belum ditutup di baris ini.", "unclosed-string")
        inDouble = false
      } else if (ch == '"') {
        inDouble = false
      }
      i++
      continue
    }

    if (inBacktick) {
      if (ch == '\\') {
        i += 2
        continue
      }
      if (ch == '`') {
        inBacktick = false
      }
      i++
      continue
    }

    if (isHtml && content.startsWith("<!--", i)) {
      inHtmlComment = true
      htmlCommentStart = i
      i += 4
      continue
    }

    if (!isHtml && ch == '/' && next == '*') {
      inBlockComment = true
      blockCommentStart = i
      i += 2
      continue
    }

    if (supportsSlashSlash && ch == '/' && next == '/') {
      val nl = content.indexOf('\n', i + 2)
      i = if (nl < 0) content.length else nl + 1
      continue
    }

    if (supportsHashComment && ch == '#') {
      val nl = content.indexOf('\n', i + 1)
      i = if (nl < 0) content.length else nl + 1
      continue
    }

    if (ch == '\'' && !isHtml) {
      inSingle = true
      singleStart = i
      i++
      continue
    }

    if (ch == '"' && !isHtml) {
      inDouble = true
      doubleStart = i
      i++
      continue
    }

    if (ch == '`' && (isBacktickMultiLine || normLang == "php")) {
      inBacktick = true
      backtickStart = i
      i++
      continue
    }

    if (isHtml) {
      i++
      continue
    }

    when (ch) {
      '(', '[', '{' -> stack.addLast(DelimMark(ch, i))
      ')', ']', '}' -> {
        val expectedOpen =
          when (ch) {
            ')' -> '('
            ']' -> '['
            else -> '{'
          }
        val top = stack.lastOrNull()
        if (top == null) {
          val (ln, col) = toLineCol(i)
          out += WorkspaceProblem(path, ln, col, DiagnosticSeverity.ERROR, "Tanda tutup '$ch' tidak memiliki pasangan pembuka.", "unmatched-delimiter")
        } else if (top.ch != expectedOpen) {
          val (ln, col) = toLineCol(i)
          out += WorkspaceProblem(path, ln, col, DiagnosticSeverity.ERROR, "Tanda tutup '$ch' tidak cocok dengan '${top.ch}'.", "mismatched-delimiter")
          stack.removeLast()
        } else {
          stack.removeLast()
        }
      }
    }
    i++
  }

  if (inBlockComment) {
    val (ln, col) = toLineCol(blockCommentStart)
    out += WorkspaceProblem(path, ln, col, DiagnosticSeverity.ERROR, "Komentar blok /* belum ditutup dengan */.", "unclosed-comment")
  }
  if (inHtmlComment) {
    val (ln, col) = toLineCol(htmlCommentStart)
    out += WorkspaceProblem(path, ln, col, DiagnosticSeverity.ERROR, "Komentar HTML <!-- belum ditutup dengan -->.", "unclosed-comment")
  }
  if (inSingle) {
    val (ln, col) = toLineCol(singleStart)
    out += WorkspaceProblem(path, ln, col, DiagnosticSeverity.ERROR, "Literal string kutip tunggal (') belum ditutup.", "unclosed-string")
  }
  if (inDouble) {
    val (ln, col) = toLineCol(doubleStart)
    out += WorkspaceProblem(path, ln, col, DiagnosticSeverity.ERROR, "Literal string kutip ganda (\") belum ditutup.", "unclosed-string")
  }
  if (inBacktick) {
    val (ln, col) = toLineCol(backtickStart)
    out += WorkspaceProblem(path, ln, col, DiagnosticSeverity.ERROR, "Template literal (`) belum ditutup.", "unclosed-string")
  }

  while (stack.isNotEmpty()) {
    val unclosed = stack.removeLast()
    val (ln, col) = toLineCol(unclosed.offset)
    val closing =
      when (unclosed.ch) {
        '(' -> ')'
        '[' -> ']'
        else -> '}'
      }
    out += WorkspaceProblem(path, ln, col, DiagnosticSeverity.ERROR, "Kurung '${unclosed.ch}' belum ditutup dengan '$closing'.", "unclosed-delimiter")
  }
}

private val HTML_VOID_TAGS =
  setOf(
    "area", "base", "br", "col", "embed", "hr", "img", "input",
    "link", "meta", "param", "source", "track", "wbr",
  )

private data class TagOpenMark(
  val name: String,
  val offset: Int,
)

private fun checkHtmlDiagnostics(
  path: String,
  content: String,
  toLineCol: (Int) -> Pair<Int, Int>,
  out: MutableList<WorkspaceProblem>,
  isXmlStrict: Boolean = false,
) {
  val stack = ArrayDeque<TagOpenMark>()
  val tagRe = Regex("""<!--[\s\S]*?-->|<script\b[^>]*>[\s\S]*?</script>|<style\b[^>]*>[\s\S]*?</style>|<\?[\s\S]*?\?>|<![^>]*>|<(/?)([a-zA-Z][a-zA-Z0-9:-]*)(?:\s[^>]*)?(/?)>""", RegexOption.IGNORE_CASE)

  for (m in tagRe.findAll(content)) {
    val raw = m.value
    if (raw.startsWith("<!--") || raw.startsWith("<!") || raw.startsWith("<?")) continue
    if (raw.startsWith("<script", true) || raw.startsWith("<style", true)) continue
    val isClose = m.groupValues[1] == "/"
    val tagName = m.groupValues[2].lowercase()
    val isSelfClose = m.groupValues[3] == "/"

    if (!isXmlStrict && tagName in HTML_VOID_TAGS) continue
    if (isSelfClose) continue

    if (!isClose) {
      stack.addLast(TagOpenMark(tagName, m.range.first))
    } else {
      val matchIdx = stack.indexOfLast { it.name == tagName }
      if (matchIdx < 0) {
        val (ln, col) = toLineCol(m.range.first)
        out += WorkspaceProblem(path, ln, col, DiagnosticSeverity.WARNING, "Tag penutup </$tagName> tidak memiliki tag pembuka yang cocok.", "unexpected-close-tag")
      } else {
        while (stack.size - 1 > matchIdx) {
          val unclosed = stack.removeLast()
          val (ln, col) = toLineCol(unclosed.offset)
          out += WorkspaceProblem(path, ln, col, DiagnosticSeverity.WARNING, "Tag <${unclosed.name}> belum ditutup sebelum </$tagName>.", "unclosed-tag")
        }
        stack.removeLast()
      }
    }
  }

  while (stack.isNotEmpty()) {
    val unclosed = stack.removeLast()
    val (ln, col) = toLineCol(unclosed.offset)
    out += WorkspaceProblem(path, ln, col, DiagnosticSeverity.WARNING, "Tag <${unclosed.name}> belum memiliki pasangan penutup </${unclosed.name}>.", "unclosed-tag")
  }
}

private fun checkCssDeclarations(
  path: String,
  content: String,
  toLineCol: (Int) -> Pair<Int, Int>,
  out: MutableList<WorkspaceProblem>,
) {
  // Strip /* ... */ comments preserving newlines/length so line numbers match 1:1
  val masked =
    buildString(content.length) {
      var i = 0
      var inComment = false
      while (i < content.length) {
        val ch = content[i]
        val next = content.getOrNull(i + 1)
        if (inComment) {
          if (ch == '*' && next == '/') {
            append("  ")
            inComment = false
            i += 2
          } else {
            append(if (ch == '\n') '\n' else ' ')
            i++
          }
        } else if (ch == '/' && next == '*') {
          append("  ")
          inComment = true
          i += 2
        } else {
          append(ch)
          i++
        }
      }
    }

  var braceDepth = 0
  var offset = 0
  val lines = masked.split('\n')
  for (lineIdx in lines.indices) {
    val line = lines[lineIdx]
    val trimmed = line.trim()
    val depthBefore = braceDepth
    for (c in line) {
      if (c == '{') braceDepth++
      else if (c == '}' && braceDepth > 0) braceDepth--
    }
    if (depthBefore > 0 && trimmed.isNotEmpty() &&
      !trimmed.startsWith("@") &&
      !trimmed.endsWith("{") &&
      !trimmed.endsWith("}") &&
      !trimmed.contains('{') &&
      !trimmed.contains('}') &&
      !trimmed.startsWith("//")
    ) {
      val colonIdx = trimmed.indexOf(':')
      if (colonIdx <= 0) {
        val (ln, col) = toLineCol(offset + line.indexOf(trimmed))
        out += WorkspaceProblem(path, ln, col, DiagnosticSeverity.WARNING, "Deklarasi CSS tidak valid (tidak ditemukan ':' antara properti dan nilai).", "css-missing-colon")
      } else {
        val valuePart = trimmed.substring(colonIdx + 1).trim()
        if (valuePart.isEmpty() || valuePart == ";") {
          val (ln, col) = toLineCol(offset + line.indexOf(trimmed))
          out += WorkspaceProblem(path, ln, col, DiagnosticSeverity.WARNING, "Nilai properti CSS '${trimmed.substring(0, colonIdx).trim()}' kosong.", "css-empty-value")
        }
      }
    }
    offset += line.length + 1
  }
}

private fun checkPhpBasics(
  path: String,
  content: String,
  toLineCol: (Int) -> Pair<Int, Int>,
  out: MutableList<WorkspaceProblem>,
) {
  val firstTag = content.indexOf("<?")
  if (firstTag >= 0 && !content.contains("<?php", ignoreCase = true) && !content.contains("<?=")) {
    val (ln, col) = toLineCol(firstTag)
    out += WorkspaceProblem(path, ln, col, DiagnosticSeverity.WARNING, "Gunakan tag pembuka standar <?php atau <?= untuk kompatibilitas.", "php-short-tag")
  }
}

private class StrictJsonParser(
  private val input: String,
) {
  var pos = 0
  var errorOffset: Int = -1
  var errorMessage: String? = null

  fun parse(): Boolean {
    skipWs()
    if (!parseValue()) return false
    skipWs()
    if (pos < input.length) {
      fail("Karakter tak terduga '${input[pos]}' setelah akhir JSON.")
      return false
    }
    return true
  }

  private fun fail(msg: String) {
    if (errorMessage == null) {
      errorOffset = pos.coerceAtMost(input.length)
      errorMessage = msg
    }
  }

  private fun skipWs() {
    while (pos < input.length && input[pos] in charArrayOf(' ', '\t', '\r', '\n')) pos++
  }

  private fun parseValue(): Boolean {
    skipWs()
    if (pos >= input.length) {
      fail("Nilai JSON diharapkan tetapi mencapai akhir file.")
      return false
    }
    return when (input[pos]) {
      '{' -> parseObject()
      '[' -> parseArray()
      '"' -> parseString()
      't' -> expectLiteral("true")
      'f' -> expectLiteral("false")
      'n' -> expectLiteral("null")
      '-', in '0'..'9' -> parseNumber()
      else -> {
        fail("Token JSON tidak valid '${input[pos]}'.")
        false
      }
    }
  }

  private fun parseObject(): Boolean {
    pos++ // '{'
    skipWs()
    if (pos < input.length && input[pos] == '}') {
      pos++
      return true
    }
    while (true) {
      skipWs()
      if (pos >= input.length || input[pos] != '"') {
        fail("Key string bertanda kutip ganda diharapkan di dalam objek JSON.")
        return false
      }
      if (!parseString()) return false
      skipWs()
      if (pos >= input.length || input[pos] != ':') {
        fail("Diharapkan ':' setelah key objek JSON.")
        return false
      }
      pos++
      if (!parseValue()) return false
      skipWs()
      if (pos >= input.length) {
        fail("Objek JSON belum ditutup dengan '}'.")
        return false
      }
      when (input[pos]) {
        ',' -> {
          pos++
          skipWs()
          if (pos < input.length && input[pos] == '}') {
            fail("Trailing comma tidak diperbolehkan di JSON sebelum '}'.")
            return false
          }
        }
        '}' -> {
          pos++
          return true
        }
        else -> {
          fail("Diharapkan ',' atau '}' dalam objek JSON.")
          return false
        }
      }
    }
  }

  private fun parseArray(): Boolean {
    pos++ // '['
    skipWs()
    if (pos < input.length && input[pos] == ']') {
      pos++
      return true
    }
    while (true) {
      if (!parseValue()) return false
      skipWs()
      if (pos >= input.length) {
        fail("Array JSON belum ditutup dengan ']'.")
        return false
      }
      when (input[pos]) {
        ',' -> {
          pos++
          skipWs()
          if (pos < input.length && input[pos] == ']') {
            fail("Trailing comma tidak diperbolehkan di JSON sebelum ']'.")
            return false
          }
        }
        ']' -> {
          pos++
          return true
        }
        else -> {
          fail("Diharapkan ',' atau ']' dalam array JSON.")
          return false
        }
      }
    }
  }

  private fun parseString(): Boolean {
    pos++ // opening '"'
    while (pos < input.length) {
      val ch = input[pos]
      when {
        ch == '"' -> {
          pos++
          return true
        }
        ch == '\\' -> {
          pos++
          if (pos >= input.length) {
            fail("Escape sequence tidak lengkap di dalam string JSON.")
            return false
          }
          val esc = input[pos]
          if (esc == 'u') {
            if (pos + 4 >= input.length) {
              fail("Escape unicode \\uXXXX tidak lengkap.")
              return false
            }
            for (k in 1..4) {
              val h = input[pos + k]
              if (h !in '0'..'9' && h !in 'a'..'f' && h !in 'A'..'F') {
                fail("Digit hex \\uXXXX tidak valid.")
                return false
              }
            }
            pos += 5
          } else if (esc in charArrayOf('"', '\\', '/', 'b', 'f', 'n', 'r', 't')) {
            pos++
          } else {
            fail("Escape karakter JSON tidak valid '\\$esc'.")
            return false
          }
        }
        ch.code < 0x20 -> {
          fail("Karakter kontrol tanpa escape tidak valid di dalam string JSON.")
          return false
        }
        else -> pos++
      }
    }
    fail("String JSON belum ditutup dengan kutip ganda.")
    return false
  }

  private fun parseNumber(): Boolean {
    val start = pos
    if (input[pos] == '-') pos++
    if (pos >= input.length || input[pos] !in '0'..'9') {
      fail("Angka JSON tidak valid.")
      return false
    }
    if (input[pos] == '0') {
      pos++
    } else {
      while (pos < input.length && input[pos] in '0'..'9') pos++
    }
    if (pos < input.length && input[pos] == '.') {
      pos++
      if (pos >= input.length || input[pos] !in '0'..'9') {
        fail("Digit desimal dibutuhkan setelah titik pada angka JSON.")
        return false
      }
      while (pos < input.length && input[pos] in '0'..'9') pos++
    }
    if (pos < input.length && (input[pos] == 'e' || input[pos] == 'E')) {
      pos++
      if (pos < input.length && (input[pos] == '+' || input[pos] == '-')) pos++
      if (pos >= input.length || input[pos] !in '0'..'9') {
        fail("Digit eksponen dibutuhkan pada angka JSON.")
        return false
      }
      while (pos < input.length && input[pos] in '0'..'9') pos++
    }
    return pos > start
  }

  private fun expectLiteral(literal: String): Boolean {
    if (input.startsWith(literal, pos)) {
      pos += literal.length
      return true
    }
    fail("Token tidak valid, apakah maksudnya '$literal'?")
    return false
  }
}

private fun validateStrictJson(
  path: String,
  content: String,
  toLineCol: (Int) -> Pair<Int, Int>,
  out: MutableList<WorkspaceProblem>,
) {
  val parser = StrictJsonParser(content)
  if (!parser.parse()) {
    val (ln, col) = toLineCol(parser.errorOffset.coerceAtLeast(0))
    out +=
      WorkspaceProblem(
        filePath = path,
        line = ln,
        column = col,
        severity = DiagnosticSeverity.ERROR,
        message = parser.errorMessage ?: "Sintaks JSON tidak valid.",
        rule = "json-syntax",
      )
  }
}
