package com.example.core.markdown

sealed interface InlineSpan {
  data class Plain(val text: String) : InlineSpan

  data class Bold(val text: String) : InlineSpan

  data class Italic(val text: String) : InlineSpan

  data class Code(val text: String) : InlineSpan

  data class Link(val text: String, val url: String) : InlineSpan
}

sealed interface MarkdownBlock {
  data class Heading(val level: Int, val spans: List<InlineSpan>) : MarkdownBlock

  data class Paragraph(val spans: List<InlineSpan>) : MarkdownBlock

  data class BulletList(val items: List<List<InlineSpan>>) : MarkdownBlock

  data class OrderedList(val items: List<Pair<Int, List<InlineSpan>>>) : MarkdownBlock

  data class Blockquote(val spans: List<InlineSpan>) : MarkdownBlock

  data class CodeBlock(
    val language: String,
    val code: String,
    val isClosed: Boolean = true,
  ) : MarkdownBlock

  data class Table(
    val headers: List<String>,
    val rows: List<List<String>>,
  ) : MarkdownBlock

  data object HorizontalRule : MarkdownBlock
}

object MarkdownParser {

  private val ORDERED_REGEX = Regex("^(\\d+)\\.\\s+(.*)$")
  private val HEADING_REGEX = Regex("^(#{1,6})\\s+(.*)$")
  private val RULE_REGEX = Regex("^([-*_])\\1{2,}$")

  fun parse(markdown: String): List<MarkdownBlock> {
    if (markdown.isEmpty()) return emptyList()
    val lines = markdown.replace("\r\n", "\n").split('\n')
    val blocks = mutableListOf<MarkdownBlock>()
    val paragraphBuffer = mutableListOf<String>()

    fun flushParagraph() {
      if (paragraphBuffer.isNotEmpty()) {
        val text = paragraphBuffer.joinToString("\n").trim()
        if (text.isNotEmpty()) {
          blocks += MarkdownBlock.Paragraph(parseInlines(text))
        }
        paragraphBuffer.clear()
      }
    }

    var idx = 0
    while (idx < lines.size) {
      val line = lines[idx]
      val trimmed = line.trim()

      // 1. Fenced code block ```lang
      if (trimmed.startsWith("```")) {
        flushParagraph()
        val lang = trimmed.removePrefix("```").trim().lowercase()
        val codeLines = mutableListOf<String>()
        idx++
        var closed = false
        while (idx < lines.size) {
          if (lines[idx].trim().startsWith("```")) {
            closed = true
            idx++
            break
          }
          codeLines += lines[idx]
          idx++
        }
        blocks +=
          MarkdownBlock.CodeBlock(
            language = lang.ifEmpty { "txt" },
            code = codeLines.joinToString("\n"),
            isClosed = closed,
          )
        continue
      }

      // 2. Blank line
      if (trimmed.isEmpty()) {
        flushParagraph()
        idx++
        continue
      }

      // 3. Horizontal rule
      if (RULE_REGEX.matches(trimmed)) {
        flushParagraph()
        blocks += MarkdownBlock.HorizontalRule
        idx++
        continue
      }

      // 4. Headings
      val headingMatch = HEADING_REGEX.matchEntire(trimmed)
      if (headingMatch != null) {
        flushParagraph()
        val level = headingMatch.groupValues[1].length
        val content = headingMatch.groupValues[2].trim()
        blocks += MarkdownBlock.Heading(level, parseInlines(content))
        idx++
        continue
      }

      // 5. Blockquote
      if (trimmed.startsWith(">")) {
        flushParagraph()
        val quoteLines = mutableListOf<String>()
        while (idx < lines.size && lines[idx].trim().startsWith(">")) {
          quoteLines += lines[idx].trim().removePrefix(">").trimStart()
          idx++
        }
        blocks += MarkdownBlock.Blockquote(parseInlines(quoteLines.joinToString("\n")))
        continue
      }

      // 6. Markdown Table (header | --- | rows)
      if (trimmed.startsWith("|") && idx + 1 < lines.size && isTableSeparator(lines[idx + 1])) {
        flushParagraph()
        val headers = splitTableRow(trimmed)
        idx += 2
        val rows = mutableListOf<List<String>>()
        while (idx < lines.size && lines[idx].trim().startsWith("|")) {
          rows += splitTableRow(lines[idx].trim())
          idx++
        }
        blocks += MarkdownBlock.Table(headers, rows)
        continue
      }

      // 7. Bullet List
      if (trimmed.startsWith("- ") || trimmed.startsWith("* ")) {
        flushParagraph()
        val items = mutableListOf<List<InlineSpan>>()
        while (idx < lines.size) {
          val t = lines[idx].trim()
          if (t.startsWith("- ") || t.startsWith("* ")) {
            items += parseInlines(t.drop(2).trim())
            idx++
          } else {
            break
          }
        }
        blocks += MarkdownBlock.BulletList(items)
        continue
      }

      // 8. Ordered List
      val firstOrd = ORDERED_REGEX.matchEntire(trimmed)
      if (firstOrd != null) {
        flushParagraph()
        val items = mutableListOf<Pair<Int, List<InlineSpan>>>()
        while (idx < lines.size) {
          val m = ORDERED_REGEX.matchEntire(lines[idx].trim()) ?: break
          val num = m.groupValues[1].toIntOrNull() ?: (items.size + 1)
          items += num to parseInlines(m.groupValues[2].trim())
          idx++
        }
        blocks += MarkdownBlock.OrderedList(items)
        continue
      }

      paragraphBuffer += line
      idx++
    }

    flushParagraph()
    return blocks
  }

  private fun isTableSeparator(line: String): Boolean {
    val t = line.trim()
    return t.startsWith("|") && t.contains("---")
  }

  private fun splitTableRow(line: String): List<String> {
    return line.trim().trim('|').split('|').map { it.trim() }
  }

  fun parseInlines(text: String): List<InlineSpan> {
    if (text.isEmpty()) return emptyList()
    val spans = mutableListOf<InlineSpan>()
    val buf = StringBuilder()
    var i = 0
    val len = text.length

    fun flushPlain() {
      if (buf.isNotEmpty()) {
        spans += InlineSpan.Plain(buf.toString())
        buf.clear()
      }
    }

    while (i < len) {
      // 1. Inline code `...`
      if (text[i] == '`') {
        val end = text.indexOf('`', i + 1)
        if (end > i + 1) {
          flushPlain()
          spans += InlineSpan.Code(text.substring(i + 1, end))
          i = end + 1
          continue
        }
      }

      // 2. Bold **...**
      if (i + 1 < len && text[i] == '*' && text[i + 1] == '*') {
        val end = text.indexOf("**", i + 2)
        if (end > i + 2) {
          flushPlain()
          spans += InlineSpan.Bold(text.substring(i + 2, end))
          i = end + 2
          continue
        }
      }

      // 3. Italic *...*
      if (text[i] == '*') {
        val end = text.indexOf('*', i + 1)
        if (end > i + 1) {
          flushPlain()
          spans += InlineSpan.Italic(text.substring(i + 1, end))
          i = end + 1
          continue
        }
      }

      // 4. Markdown Link [label](url)
      if (text[i] == '[') {
        val closeBracket = text.indexOf(']', i + 1)
        if (closeBracket > i + 1 && closeBracket + 1 < len && text[closeBracket + 1] == '(') {
          val closeParen = text.indexOf(')', closeBracket + 2)
          if (closeParen > closeBracket + 2) {
            val label = text.substring(i + 1, closeBracket)
            val url = text.substring(closeBracket + 2, closeParen)
            if (url.startsWith("http://") || url.startsWith("https://")) {
              flushPlain()
              spans += InlineSpan.Link(label, url)
              i = closeParen + 1
              continue
            }
          }
        }
      }

      buf.append(text[i])
      i++
    }

    flushPlain()
    return spans
  }
}
