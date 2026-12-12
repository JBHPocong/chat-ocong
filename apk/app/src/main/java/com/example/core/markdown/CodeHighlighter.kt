package com.example.core.markdown

import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight

object CodeHighlighter {

  private val KEYWORDS =
    setOf(
      "abstract", "actual", "as", "async", "await", "break", "by", "case", "catch", "chan", "class",
      "companion", "const", "constructor", "continue", "crate", "data", "def", "default", "defer",
      "delete", "do", "echo", "elif", "else", "elseif", "empty", "end", "endif", "endforeach",
      "endwhile", "enum", "expect", "export", "extends", "fallthrough", "false", "final", "finally",
      "fn", "for", "foreach", "from", "fun", "func", "function", "global", "go", "if", "impl",
      "implements", "import", "in", "include", "include_once", "init", "inner", "interface", "internal",
      "is", "isset", "lateinit", "let", "loop", "match", "mod", "mut", "namespace", "new", "nil",
      "none", "None", "null", "object", "open", "operator", "or", "out", "override", "package", "print",
      "private", "protected", "pub", "public", "raise", "range", "ref", "require", "require_once",
      "return", "sealed", "select", "self", "Self", "static", "struct", "super", "suspend", "switch",
      "this", "throw", "throws", "trait", "true", "True", "False", "try", "type", "typeof", "unset",
      "unsafe", "use", "using", "val", "var", "vararg", "void", "when", "where", "while", "with",
      "yield", "SELECT", "FROM", "WHERE", "INSERT", "INTO", "VALUES", "UPDATE", "SET", "DELETE",
      "CREATE", "TABLE", "ALTER", "DROP", "JOIN", "ON", "AND", "OR", "NOT", "NULL", "PRIMARY",
      "KEY", "ORDER", "BY", "LIMIT", "GROUP", "HAVING", "AS", "DISTINCT", "COUNT",
      "local", "export", "fi", "then", "done", "esac", "elif", "function",
    )

  fun highlight(
    code: String,
    language: String,
    isDark: Boolean,
    matchedBrackets: Pair<Int, Int>? = null,
  ): AnnotatedString {
    val baseText = if (isDark) Color(0xFFE4E4E7) else Color(0xFF1F2937)
    val keywordColor = if (isDark) Color(0xFFC084FC) else Color(0xFF7C3AED)
    val stringColor = if (isDark) Color(0xFF86EFAC) else Color(0xFF15803D)
    val commentColor = if (isDark) Color(0xFF71717A) else Color(0xFF6B7280)
    val numberColor = if (isDark) Color(0xFFFBBF24) else Color(0xFFD97706)
    val typeOrTagColor = if (isDark) Color(0xFF60A5FA) else Color(0xFF2563EB)
    val annotationColor = if (isDark) Color(0xFFF472B6) else Color(0xFFDB2777)
    val bracketHighlightBg = if (isDark) Color(0xFF334155) else Color(0xFFDBEAFE)
    val bracketHighlightFg = if (isDark) Color(0xFF38BDF8) else Color(0xFF1D4ED8)

    val normLang = language.trim().lowercase()
    val supportsHashComments = normLang in setOf("python", "py", "bash", "sh", "zsh", "yaml", "yml", "toml", "php", "ruby", "rb", "ini", "dockerfile", "makefile")
    val supportsDashComments = normLang in setOf("sql", "lua")
    val supportsTags = normLang in setOf("html", "htm", "xml", "svg", "jsx", "tsx", "php", "vue", "svelte")
    val isCssFamily = normLang in setOf("css", "scss", "sass")
    val isConfigFamily = normLang in setOf("yaml", "yml", "toml", "ini")

    return buildAnnotatedString {
      append(code)
      addStyle(SpanStyle(color = baseText), 0, code.length)

      var i = 0
      val len = code.length
      while (i < len) {
        val ch = code[i]

        // 1. Line comments // or # (unless CSS hex #fff) or --
        if (ch == '/' && i + 1 < len && code[i + 1] == '/') {
          val end = code.indexOf('\n', i).let { if (it == -1) len else it }
          addStyle(SpanStyle(color = commentColor, fontStyle = FontStyle.Italic), i, end)
          i = end
          continue
        }
        if (supportsHashComments && ch == '#') {
          val end = code.indexOf('\n', i).let { if (it == -1) len else it }
          addStyle(SpanStyle(color = commentColor, fontStyle = FontStyle.Italic), i, end)
          i = end
          continue
        }
        if (supportsDashComments && ch == '-' && i + 1 < len && code[i + 1] == '-') {
          val end = code.indexOf('\n', i).let { if (it == -1) len else it }
          addStyle(SpanStyle(color = commentColor, fontStyle = FontStyle.Italic), i, end)
          i = end
          continue
        }

        // 2. Block comments /* ... */
        if (ch == '/' && i + 1 < len && code[i + 1] == '*') {
          val closeIdx = code.indexOf("*/", i + 2)
          val end = if (closeIdx == -1) len else closeIdx + 2
          addStyle(SpanStyle(color = commentColor, fontStyle = FontStyle.Italic), i, end)
          i = end
          continue
        }

        // 3. Strings "...", '...', `...`
        if (ch == '"' || ch == '\'' || ch == '`') {
          val quote = ch
          var j = i + 1
          while (j < len) {
            if (code[j] == '\\' && j + 1 < len) {
              j += 2
              continue
            }
            if (code[j] == quote) {
              j += 1
              break
            }
            if (code[j] == '\n' && quote != '`') break
            j++
          }
          val isJsonKey = normLang == "json" && j < len && code.substring(j).trimStart().startsWith(":")
          addStyle(SpanStyle(color = if (isJsonKey) typeOrTagColor else stringColor), i, j)
          i = j
          continue
        }

        // 4. CSS hex colors (#RRGGBB) & @rules
        if (isCssFamily && ch == '#') {
          var j = i + 1
          while (j < len && code[j].isLetterOrDigit()) j++
          if (j > i + 1) {
            addStyle(SpanStyle(color = numberColor), i, j)
            i = j
            continue
          }
        }

        // 5. Annotations @Composable, CSS @media, or PHP/Bash variables $var
        if (ch == '@' || (normLang in setOf("php", "bash", "sh", "zsh") && ch == '$')) {
          var j = i + 1
          while (j < len && (code[j].isLetterOrDigit() || code[j] == '_' || code[j] == '-')) j++
          if (j > i + 1) {
            addStyle(SpanStyle(color = annotationColor), i, j)
            i = j
            continue
          }
        }

        // 6. HTML/XML/PHP tags <div, </div, <?php
        if (supportsTags && ch == '<') {
          var j = i + 1
          if (j < len && (code[j] == '/' || code[j] == '?')) j++
          val nameStart = j
          while (j < len && (code[j].isLetterOrDigit() || code[j] == '-' || code[j] == ':')) j++
          if (j > nameStart) {
            addStyle(SpanStyle(color = typeOrTagColor, fontWeight = FontWeight.SemiBold), i, j)
            i = j
            continue
          }
        }

        // 7. Numbers & CSS units
        if (ch.isDigit() && (i == 0 || !code[i - 1].isLetterOrDigit())) {
          var j = i + 1
          while (j < len && (code[j].isLetterOrDigit() || code[j] == '.' || code[j] == '_' || (isCssFamily && code[j] == '%'))) j++
          addStyle(SpanStyle(color = numberColor), i, j)
          i = j
          continue
        }

        // 8. Identifiers / Keywords / Types / CSS or YAML keys
        if (ch.isLetter() || ch == '_' || (isCssFamily && ch == '-' && i + 1 < len && code[i + 1].isLetter())) {
          var j = i + 1
          while (j < len && (code[j].isLetterOrDigit() || code[j] == '_' || (isCssFamily && code[j] == '-') || (isConfigFamily && code[j] == '-'))) j++
          val word = code.substring(i, j)
          val after = if (j < len) code.substring(j).trimStart() else ""
          when {
            (isCssFamily || isConfigFamily) && (after.startsWith(":") || (isConfigFamily && after.startsWith("="))) ->
              addStyle(SpanStyle(color = typeOrTagColor, fontWeight = FontWeight.Medium), i, j)
            word in KEYWORDS ->
              addStyle(SpanStyle(color = keywordColor, fontWeight = FontWeight.SemiBold), i, j)
            word.first().isUpperCase() && word.any { it.isLowerCase() } ->
              addStyle(SpanStyle(color = typeOrTagColor), i, j)
          }
          i = j
          continue
        }

        i++
      }

      if (matchedBrackets != null) {
        val (firstIdx, secondIdx) = matchedBrackets
        if (firstIdx in 0 until len) {
          addStyle(
            SpanStyle(
              color = bracketHighlightFg,
              background = bracketHighlightBg,
              fontWeight = FontWeight.Bold,
            ),
            firstIdx,
            firstIdx + 1,
          )
        }
        if (secondIdx in 0 until len && secondIdx != firstIdx) {
          addStyle(
            SpanStyle(
              color = bracketHighlightFg,
              background = bracketHighlightBg,
              fontWeight = FontWeight.Bold,
            ),
            secondIdx,
            secondIdx + 1,
          )
        }
      }
    }
  }
}
