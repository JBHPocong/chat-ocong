package com.example.ui.workspace

import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.Stable
import androidx.compose.runtime.compositionLocalOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.TextRange
import androidx.compose.ui.text.input.OffsetMapping
import androidx.compose.ui.text.input.TextFieldValue
import androidx.compose.ui.text.input.TransformedText
import com.example.data.repository.ChatMessageModel

@Immutable
data class WorkspaceFullscreenBridge(
  val isFullscreen: Boolean = false,
  val onFullscreenChange: (Boolean) -> Unit = {},
  val onOpenNavigationDrawer: (() -> Unit)? = null,
  val onBackToChat: (() -> Unit)? = null,
)

val LocalWorkspaceFullscreenBridge =
  compositionLocalOf<WorkspaceFullscreenBridge?> { null }

@Immutable
data class WorkspaceChatBridge(
  val messages: List<ChatMessageModel> = emptyList(),
  val isStreaming: Boolean = false,
  val isOnline: Boolean = true,
  val onSendPrompt: (projectId: String, filePath: String, prompt: String) -> Unit = { _, _, _ -> },
  val onStopGeneration: () -> Unit = {},
  val onOpenFullChat: (projectId: String, filePath: String) -> Unit = { _, _ -> },
)

val LocalWorkspaceChatBridge =
  compositionLocalOf<WorkspaceChatBridge?> { null }

@Immutable
data class CodeFoldRegion(
  val startLine: Int,
  val endLine: Int,
  val label: String = "",
)

data class FoldedTransformationResult(
  val transformedText: String,
  val offsetMapping: OffsetMapping,
  val visibleOriginalLines: List<Int>,
)

@Immutable
data class CodeCompletionItem(
  val label: String,
  val insertText: String,
  val kind: String,
  val cursorBackOffset: Int = 0,
  val isEmmet: Boolean = false,
)

@Immutable
data class CompletionQueryResult(
  val tokenStart: Int,
  val tokenEnd: Int,
  val prefix: String,
  val items: List<CodeCompletionItem>,
)

private class EditorFileSession(
  initialValue: TextFieldValue,
) {
  var value by mutableStateOf(initialValue)
  val undoStack = ArrayDeque<TextFieldValue>()
  val redoStack = ArrayDeque<TextFieldValue>()
}

@Stable
class WorkspaceEditorController {
  var settings by mutableStateOf(WorkspaceEditorSettings())
  var settingsDialogVisible by mutableStateOf(false)
  var goToLineDialogVisible by mutableStateOf(false)
  var findVisible by mutableStateOf(false)
  var findQuery by mutableStateOf("")
  var replaceQuery by mutableStateOf("")
  var symbolToolbarVisible by mutableStateOf(true)
  var scrollToCursorRequest by mutableIntStateOf(0)
    private set

  private val sessions = mutableStateMapOf<String, EditorFileSession>()
  private val foldedLinesMap = mutableStateMapOf<String, Set<Int>>()

  fun foldedStartLines(fileId: String): Set<Int> = foldedLinesMap[fileId].orEmpty()

  fun toggleFold(fileId: String, startLine: Int) {
    val current = foldedLinesMap[fileId].orEmpty()
    foldedLinesMap[fileId] = if (startLine in current) current - startLine else current + startLine
  }

  fun collapseAllFolds(fileId: String, regions: List<CodeFoldRegion>) {
    foldedLinesMap[fileId] = regions.map { it.startLine }.toSet()
  }

  fun expandAllFolds(fileId: String) {
    foldedLinesMap.remove(fileId)
  }

  fun unfoldLineRangeIfNeeded(fileId: String, lineIndexZeroBased: Int, regions: List<CodeFoldRegion>) {
    val current = foldedLinesMap[fileId].orEmpty()
    if (current.isEmpty()) return
    val covering = regions.filter { it.startLine in current && lineIndexZeroBased in (it.startLine + 1)..it.endLine }
    if (covering.isNotEmpty()) {
      foldedLinesMap[fileId] = current - covering.map { it.startLine }.toSet()
    }
  }

  private fun sessionFor(fileId: String, externalContent: String): EditorFileSession {
    val existing = sessions[fileId]
    if (existing == null) {
      val created = EditorFileSession(TextFieldValue(externalContent, TextRange(externalContent.length)))
      sessions[fileId] = created
      return created
    }
    if (existing.value.text != externalContent) {
      val clampedStart = existing.value.selection.start.coerceIn(0, externalContent.length)
      val clampedEnd = existing.value.selection.end.coerceIn(0, externalContent.length)
      existing.value = TextFieldValue(
        text = externalContent,
        selection = TextRange(clampedStart, clampedEnd),
      )
    }
    return existing
  }

  fun currentValue(fileId: String, externalContent: String): TextFieldValue =
    sessionFor(fileId, externalContent).value

  fun canUndo(fileId: String): Boolean = sessions[fileId]?.undoStack?.isNotEmpty() == true

  fun canRedo(fileId: String): Boolean = sessions[fileId]?.redoStack?.isNotEmpty() == true

  private fun pushUndoSnapshot(session: EditorFileSession, snapshot: TextFieldValue) {
    if (session.undoStack.lastOrNull()?.text == snapshot.text) return
    session.undoStack.addLast(snapshot)
    if (session.undoStack.size > 60) {
      session.undoStack.removeFirst()
    }
    session.redoStack.clear()
  }

  fun updateSelectionOnly(fileId: String, externalContent: String, nextValue: TextFieldValue) {
    val session = sessionFor(fileId, externalContent)
    session.value = nextValue
  }

  fun onUserValueChange(
    fileId: String,
    externalContent: String,
    rawNext: TextFieldValue,
    autoAssist: Boolean = true,
  ): String {
    val session = sessionFor(fileId, externalContent)
    val prev = session.value

    if (prev.text == rawNext.text) {
      session.value = rawNext
      return rawNext.text
    }

    pushUndoSnapshot(session, prev)

    val finalValue =
      if (autoAssist) {
        applySmartEditAssist(
          prev = prev,
          next = rawNext,
          indentSize = settings.tabSize,
          autoClosePairs = settings.autoClosePairs,
        )
      } else {
        rawNext
      }

    session.value = finalValue
    return finalValue.text
  }

  fun applyExternalEditWithUndo(
    fileId: String,
    externalContent: String,
    newText: String,
    newSelection: TextRange = TextRange(newText.length),
  ): String {
    val session = sessionFor(fileId, externalContent)
    if (session.value.text != newText) {
      pushUndoSnapshot(session, session.value)
    }
    val next = TextFieldValue(
      text = newText,
      selection = TextRange(
        newSelection.start.coerceIn(0, newText.length),
        newSelection.end.coerceIn(0, newText.length),
      ),
    )
    session.value = next
    return next.text
  }

  fun insertAtCursor(
    fileId: String,
    externalContent: String,
    snippet: String,
    cursorBackOffset: Int = 0,
  ): String {
    val session = sessionFor(fileId, externalContent)
    val cur = session.value
    val start = cur.selection.min.coerceIn(0, cur.text.length)
    val end = cur.selection.max.coerceIn(0, cur.text.length)
    pushUndoSnapshot(session, cur)

    val nextText = buildString(cur.text.length + snippet.length) {
      append(cur.text, 0, start)
      append(snippet)
      append(cur.text, end, cur.text.length)
    }
    val nextCursor = (start + snippet.length - cursorBackOffset).coerceIn(0, nextText.length)
    session.value = TextFieldValue(nextText, TextRange(nextCursor))
    return nextText
  }

  fun replaceRange(
    fileId: String,
    externalContent: String,
    rangeStart: Int,
    rangeEnd: Int,
    replacement: String,
    cursorBackOffset: Int = 0,
  ): String {
    val session = sessionFor(fileId, externalContent)
    val cur = session.value
    val safeStart = rangeStart.coerceIn(0, cur.text.length)
    val safeEnd = rangeEnd.coerceIn(safeStart, cur.text.length)
    pushUndoSnapshot(session, cur)

    val nextText = buildString(cur.text.length + replacement.length) {
      append(cur.text, 0, safeStart)
      append(replacement)
      append(cur.text, safeEnd, cur.text.length)
    }
    val nextCursor = (safeStart + replacement.length - cursorBackOffset).coerceIn(0, nextText.length)
    session.value = TextFieldValue(nextText, TextRange(nextCursor))
    return nextText
  }

  fun undo(fileId: String, externalContent: String): String? {
    val session = sessionFor(fileId, externalContent)
    val target = session.undoStack.removeLastOrNull() ?: return null
    session.redoStack.addLast(session.value)
    session.value = target
    return target.text
  }

  fun redo(fileId: String, externalContent: String): String? {
    val session = sessionFor(fileId, externalContent)
    val target = session.redoStack.removeLastOrNull() ?: return null
    session.undoStack.addLast(session.value)
    session.value = target
    return target.text
  }

  fun selectAll(fileId: String, externalContent: String) {
    val session = sessionFor(fileId, externalContent)
    session.value = session.value.copy(selection = TextRange(0, session.value.text.length))
  }

  fun selectedTextOrCurrentLine(fileId: String, externalContent: String): String {
    val cur = sessionFor(fileId, externalContent).value
    val min = cur.selection.min.coerceIn(0, cur.text.length)
    val max = cur.selection.max.coerceIn(0, cur.text.length)
    if (max > min) return cur.text.substring(min, max)
    val lineStart = cur.text.lastIndexOf('\n', (min - 1).coerceAtLeast(0)).let { if (it < 0) 0 else it + 1 }
    val lineEnd = cur.text.indexOf('\n', min).let { if (it < 0) cur.text.length else it }
    return cur.text.substring(lineStart, lineEnd)
  }

  fun cutSelection(fileId: String, externalContent: String): Pair<String, String>? {
    val session = sessionFor(fileId, externalContent)
    val cur = session.value
    val min = cur.selection.min.coerceIn(0, cur.text.length)
    val max = cur.selection.max.coerceIn(0, cur.text.length)
    if (max <= min) return null
    val cut = cur.text.substring(min, max)
    pushUndoSnapshot(session, cur)
    val nextText = cur.text.removeRange(min, max)
    session.value = TextFieldValue(nextText, TextRange(min))
    return cut to nextText
  }

  fun indentCurrentLine(fileId: String, externalContent: String): String {
    val session = sessionFor(fileId, externalContent)
    val cur = session.value
    val indentUnit = " ".repeat(settings.tabSize.coerceIn(2, 8))
    val pos = cur.selection.min.coerceIn(0, cur.text.length)
    val lineStart = cur.text.lastIndexOf('\n', (pos - 1).coerceAtLeast(0)).let { if (it < 0) 0 else it + 1 }
    pushUndoSnapshot(session, cur)
    val nextText = buildString(cur.text.length + indentUnit.length) {
      append(cur.text, 0, lineStart)
      append(indentUnit)
      append(cur.text, lineStart, cur.text.length)
    }
    val nextSel = TextRange((cur.selection.start + indentUnit.length).coerceIn(0, nextText.length), (cur.selection.end + indentUnit.length).coerceIn(0, nextText.length))
    session.value = TextFieldValue(nextText, nextSel)
    return nextText
  }

  fun jumpToLine(
    fileId: String,
    externalContent: String,
    lineOneBased: Int,
    regions: List<CodeFoldRegion> = emptyList(),
  ) {
    val session = sessionFor(fileId, externalContent)
    val targetLineZero = (lineOneBased - 1).coerceAtLeast(0)
    if (regions.isNotEmpty()) {
      unfoldLineRangeIfNeeded(fileId, targetLineZero, regions)
    }
    var offset = 0
    var currentLine = 0
    val text = session.value.text
    while (currentLine < targetLineZero && offset < text.length) {
      val nl = text.indexOf('\n', offset)
      if (nl < 0) {
        offset = text.length
        break
      }
      offset = nl + 1
      currentLine++
    }
    val lineEnd = text.indexOf('\n', offset).let { if (it < 0) text.length else it }
    session.value = session.value.copy(selection = TextRange(offset.coerceIn(0, text.length), lineEnd.coerceIn(0, text.length)))
    scrollToCursorRequest++
  }

  fun jumpToLineColumn(
    fileId: String,
    externalContent: String,
    lineOneBased: Int,
    columnOneBased: Int = 1,
    regions: List<CodeFoldRegion> = emptyList(),
  ) {
    val session = sessionFor(fileId, externalContent)
    val targetLineZero = (lineOneBased - 1).coerceAtLeast(0)
    if (regions.isNotEmpty()) {
      unfoldLineRangeIfNeeded(fileId, targetLineZero, regions)
    }
    var offset = 0
    var currentLine = 0
    val text = session.value.text
    while (currentLine < targetLineZero && offset < text.length) {
      val nl = text.indexOf('\n', offset)
      if (nl < 0) {
        offset = text.length
        break
      }
      offset = nl + 1
      currentLine++
    }
    val lineEnd = text.indexOf('\n', offset).let { if (it < 0) text.length else it }
    val targetColZero = (columnOneBased - 1).coerceAtLeast(0)
    val targetPos = (offset + targetColZero).coerceIn(offset.coerceAtMost(text.length), lineEnd.coerceAtMost(text.length))
    session.value = session.value.copy(selection = TextRange(targetPos))
    scrollToCursorRequest++
  }

  fun zoomIn() {
    settings = settings.copy(fontSizeSp = (settings.fontSizeSp + 1).coerceAtMost(22))
  }

  fun zoomOut() {
    settings = settings.copy(fontSizeSp = (settings.fontSizeSp - 1).coerceAtLeast(10))
  }

  fun scaleFont(scaleFactor: Float) {
    if (scaleFactor.isNaN() || scaleFactor <= 0f) return
    val next = (settings.fontSizeSp * scaleFactor).toInt().coerceIn(10, 22)
    if (next != settings.fontSizeSp) {
      settings = settings.copy(fontSizeSp = next)
    }
  }
}

fun detectCodeFoldRegions(text: String, language: String): List<CodeFoldRegion> {
  if (text.isBlank()) return emptyList()
  val lines = text.split('\n')
  if (lines.size < 2) return emptyList()

  val regions = mutableListOf<CodeFoldRegion>()
  val braceStack = ArrayDeque<Pair<Int, String>>()
  val normLang = language.trim().lowercase()

  lines.forEachIndexed { idx, raw ->
    var inSingle = false
    var inDouble = false
    var inBacktick = false
    var escaped = false
    for (i in raw.indices) {
      val ch = raw[i]
      if (escaped) {
        escaped = false
        continue
      }
      if (ch == '\\') {
        escaped = true
        continue
      }
      if (ch == '\'' && !inDouble && !inBacktick) {
        inSingle = !inSingle
        continue
      }
      if (ch == '"' && !inSingle && !inBacktick) {
        inDouble = !inDouble
        continue
      }
      if (ch == '`' && !inSingle && !inDouble) {
        inBacktick = !inBacktick
        continue
      }
      if (inSingle || inDouble || inBacktick) continue

      if (ch == '{') {
        braceStack.addLast(idx to raw.trim().take(48))
      } else if (ch == '}') {
        val opened = braceStack.removeLastOrNull()
        if (opened != null && idx > opened.first) {
          regions += CodeFoldRegion(startLine = opened.first, endLine = idx, label = opened.second)
        }
      }
    }
  }

  if (normLang in setOf("html", "htm", "xml", "svg", "php")) {
    val openTagRe = Regex("""^<([a-zA-Z][a-zA-Z0-9:-]*)(?:\s[^>]*)?>(?!.*</\1>)\s*$""")
    val closeTagRe = Regex("""^</([a-zA-Z][a-zA-Z0-9:-]*)>\s*$""")
    val voidTags = setOf("meta", "link", "br", "hr", "img", "input", "source", "area", "base", "col", "embed", "param", "track", "wbr")
    val tagStack = ArrayDeque<Pair<String, Int>>()
    lines.forEachIndexed { idx, raw ->
      val trimmed = raw.trim()
      if (trimmed.endsWith("/>")) return@forEachIndexed
      openTagRe.find(trimmed)?.let { m ->
        val tag = m.groupValues[1].lowercase()
        if (tag !in voidTags) {
          tagStack.addLast(tag to idx)
        }
      }
      closeTagRe.find(trimmed)?.let { m ->
        val tag = m.groupValues[1].lowercase()
        val matchIdx = tagStack.indexOfLast { it.first == tag }
        if (matchIdx >= 0) {
          val opened = tagStack[matchIdx]
          while (tagStack.size > matchIdx) tagStack.removeLast()
          if (idx > opened.second && regions.none { it.startLine == opened.second }) {
            regions += CodeFoldRegion(startLine = opened.second, endLine = idx, label = "<$tag>")
          }
        }
      }
    }
  }

  return regions
    .distinctBy { it.startLine }
    .sortedBy { it.startLine }
}

fun computeFoldTransformation(
  text: String,
  foldedStartLines: Set<Int>,
  regions: List<CodeFoldRegion>,
): FoldedTransformationResult {
  val lines = text.split('\n')
  if (foldedStartLines.isEmpty() || regions.isEmpty() || lines.size <= 1) {
    return FoldedTransformationResult(
      transformedText = text,
      offsetMapping = OffsetMapping.Identity,
      visibleOriginalLines = lines.indices.toList(),
    )
  }

  val regionByStart =
    regions
      .filter { it.startLine in foldedStartLines && it.endLine > it.startLine && it.startLine in lines.indices }
      .associateBy { it.startLine }

  if (regionByStart.isEmpty()) {
    return FoldedTransformationResult(
      transformedText = text,
      offsetMapping = OffsetMapping.Identity,
      visibleOriginalLines = lines.indices.toList(),
    )
  }

  val lineStarts = IntArray(lines.size)
  val lineEnds = IntArray(lines.size)
  var pos = 0
  for (i in lines.indices) {
    lineStarts[i] = pos
    lineEnds[i] = pos + lines[i].length
    pos += lines[i].length + if (i < lines.lastIndex) 1 else 0
  }

  val origToTrans = IntArray(text.length + 1)
  val transToOrig = ArrayList<Int>(text.length + 1)
  val sb = StringBuilder(text.length)
  val visibleLines = ArrayList<Int>(lines.size)

  var lineIdx = 0
  while (lineIdx < lines.size) {
    visibleLines.add(lineIdx)
    val startOff = lineStarts[lineIdx]
    val endOff = lineEnds[lineIdx]

    for (o in startOff until endOff) {
      origToTrans[o] = sb.length
      transToOrig.add(o)
      sb.append(text[o])
    }

    val fold = regionByStart[lineIdx]
    if (fold != null) {
      val foldEndLine = fold.endLine.coerceAtMost(lines.lastIndex)
      val hiddenCount = (foldEndLine - lineIdx).coerceAtLeast(1)
      val placeholder = " ⋯ (+$hiddenCount baris)"
      for (c in placeholder) {
        transToOrig.add(endOff)
        sb.append(c)
      }
      val transAfterPlaceholder = sb.length
      val skipUntil = lineEnds[foldEndLine]
      for (o in endOff until skipUntil) {
        origToTrans[o] = transAfterPlaceholder
      }
      if (foldEndLine < lines.lastIndex) {
        val nlOrig = lineEnds[foldEndLine]
        origToTrans[nlOrig] = sb.length
        transToOrig.add(nlOrig)
        sb.append('\n')
      }
      lineIdx = foldEndLine + 1
    } else {
      if (lineIdx < lines.lastIndex) {
        origToTrans[endOff] = sb.length
        transToOrig.add(endOff)
        sb.append('\n')
      }
      lineIdx++
    }
  }

  origToTrans[text.length] = sb.length
  transToOrig.add(text.length)

  val transformed = sb.toString()
  val transLen = transformed.length
  val origLen = text.length

  val mapping =
    object : OffsetMapping {
      override fun originalToTransformed(offset: Int): Int {
        return origToTrans[offset.coerceIn(0, origLen)].coerceIn(0, transLen)
      }

      override fun transformedToOriginal(offset: Int): Int {
        return transToOrig[offset.coerceIn(0, transLen)].coerceIn(0, origLen)
      }
    }

  return FoldedTransformationResult(
    transformedText = transformed,
    offsetMapping = mapping,
    visibleOriginalLines = visibleLines,
  )
}

@Composable
fun rememberWorkspaceEditorController(): WorkspaceEditorController =
  remember { WorkspaceEditorController() }

internal fun applySmartEditAssist(
  prev: TextFieldValue,
  next: TextFieldValue,
  indentSize: Int = 2,
  autoClosePairs: Boolean = true,
): TextFieldValue {
  val oldText = prev.text
  val newText = next.text
  if (!prev.selection.collapsed || !next.selection.collapsed) return next
  val delta = newText.length - oldText.length

  // 0. Smart pair backspace deletion: `(|)` + Backspace -> `|`
  if (delta == -1 && autoClosePairs) {
    val delIdx = next.selection.start
    if (delIdx in 0 until oldText.length &&
      oldText.substring(0, delIdx) == newText.substring(0, delIdx) &&
      oldText.substring(delIdx + 1) == newText.substring(delIdx)
    ) {
      val deletedChar = oldText[delIdx]
      val afterChar = oldText.getOrNull(delIdx + 1)
      val expectedClose =
        when (deletedChar) {
          '(' -> ')'
          '[' -> ']'
          '{' -> '}'
          '"' -> '"'
          '\'' -> '\''
          '`' -> '`'
          else -> null
        }
      if (expectedClose != null && afterChar == expectedClose) {
        val cleaned =
          buildString(oldText.length - 2) {
            append(oldText, 0, delIdx)
            append(oldText, delIdx + 2, oldText.length)
          }
        return TextFieldValue(cleaned, TextRange(delIdx))
      }
    }
    return next
  }

  if (delta != 1) return next

  val cursorAfter = next.selection.start
  val insertIdx = cursorAfter - 1
  if (insertIdx < 0 || insertIdx >= newText.length) return next
  if (oldText.substring(0, insertIdx) != newText.substring(0, insertIdx)) return next
  if (oldText.substring(insertIdx) != newText.substring(insertIdx + 1)) return next

  val insertedChar = newText[insertIdx]
  val indentUnit = " ".repeat(indentSize.coerceIn(2, 8))

  // 1. Smart Auto-Indentation on Enter
  if (insertedChar == '\n') {
    val lineStart = oldText.lastIndexOf('\n', (insertIdx - 1).coerceAtLeast(0)).let { if (it < 0) 0 else it + 1 }
    val currentLine = oldText.substring(lineStart, insertIdx)
    val baseIndent = currentLine.takeWhile { it == ' ' || it == '\t' }
    val trimmedLine = currentLine.trimEnd()
    val opensBlock =
      trimmedLine.endsWith("{") ||
        trimmedLine.endsWith("(") ||
        trimmedLine.endsWith("[") ||
        (trimmedLine.endsWith(">") && !trimmedLine.endsWith("/>") && !trimmedLine.startsWith("</"))
    val nextChar = oldText.getOrNull(insertIdx)
    val closesBracket =
      (trimmedLine.endsWith("{") && nextChar == '}') ||
        (trimmedLine.endsWith("(") && nextChar == ')') ||
        (trimmedLine.endsWith("[") && nextChar == ']')

    if (closesBracket) {
      val inserted = "$baseIndent$indentUnit\n$baseIndent"
      val outText = buildString {
        append(newText, 0, cursorAfter)
        append(inserted)
        append(newText, cursorAfter, newText.length)
      }
      val newCursor = cursorAfter + baseIndent.length + indentUnit.length
      return TextFieldValue(outText, TextRange(newCursor))
    }

    val targetIndent = if (opensBlock) "$baseIndent$indentUnit" else baseIndent
    if (targetIndent.isEmpty()) return next
    val outText = buildString {
      append(newText, 0, cursorAfter)
      append(targetIndent)
      append(newText, cursorAfter, newText.length)
    }
    return TextFieldValue(outText, TextRange(cursorAfter + targetIndent.length))
  }

  if (!autoClosePairs) return next

  // 2. Skip-over already auto-closed closing delimiter if immediately ahead
  val nextExistingChar = oldText.getOrNull(insertIdx)
  if (insertedChar in charArrayOf('}', ')', ']', '"', '\'', '`') && nextExistingChar == insertedChar) {
    val prevChar = oldText.getOrNull(insertIdx - 1)
    if (prevChar != '\\') {
      return TextFieldValue(oldText, TextRange(insertIdx + 1))
    }
  }

  // 3. Auto-pair opening brackets & quotes when followed by whitespace/EOF/closing char
  val closingPair =
    when (insertedChar) {
      '{' -> '}'
      '(' -> ')'
      '[' -> ']'
      '"' -> '"'
      '\'' -> '\''
      '`' -> '`'
      else -> null
    }
  if (closingPair != null) {
    val canAutoPair =
      nextExistingChar == null ||
        nextExistingChar.isWhitespace() ||
        nextExistingChar in charArrayOf(')', ']', '}', ';', ',', '>')
    val notEscaped = oldText.getOrNull(insertIdx - 1) != '\\'
    if (canAutoPair && notEscaped) {
      val pairedText = buildString {
        append(newText, 0, cursorAfter)
        append(closingPair)
        append(newText, cursorAfter, newText.length)
      }
      return TextFieldValue(pairedText, TextRange(cursorAfter))
    }
  }

  return next
}

fun findMatchingBrackets(text: String, cursorOffset: Int): Pair<Int, Int>? {
  if (text.isEmpty()) return null
  val candidates = listOf(cursorOffset, cursorOffset - 1).filter { it in text.indices }
  for (idx in candidates) {
    val ch = text[idx]
    val pairInfo =
      when (ch) {
        '(' -> Triple(')', 1, ch)
        '{' -> Triple('}', 1, ch)
        '[' -> Triple(']', 1, ch)
        ')' -> Triple('(', -1, ch)
        '}' -> Triple('{', -1, ch)
        ']' -> Triple('[', -1, ch)
        else -> null
      } ?: continue

    val (target, dir, openOrClose) = pairInfo
    var depth = 0
    var pos = idx
    while (pos in text.indices) {
      val cur = text[pos]
      if (cur == openOrClose) depth++
      else if (cur == target) {
        depth--
        if (depth == 0) {
          return minOf(idx, pos) to maxOf(idx, pos)
        }
      }
      pos += dir
    }
  }
  return null
}

private val LANGUAGE_COMPLETIONS: Map<String, List<CodeCompletionItem>> =
  mapOf(
    "html" to listOf(
      CodeCompletionItem("!", "<!DOCTYPE html>\n<html lang=\"en\">\n<head>\n  <meta charset=\"UTF-8\">\n  <meta name=\"viewport\" content=\"width=device-width, initial-scale=1.0\">\n  <title>Document</title>\n</head>\n<body>\n  \n</body>\n</html>", "emmet", cursorBackOffset = 16, isEmmet = true),
      CodeCompletionItem("div", "<div></div>", "tag", cursorBackOffset = 6, isEmmet = true),
      CodeCompletionItem("span", "<span></span>", "tag", cursorBackOffset = 7, isEmmet = true),
      CodeCompletionItem("p", "<p></p>", "tag", cursorBackOffset = 4, isEmmet = true),
      CodeCompletionItem("h1", "<h1></h1>", "tag", cursorBackOffset = 5, isEmmet = true),
      CodeCompletionItem("a", "<a href=\"\"></a>", "tag", cursorBackOffset = 6, isEmmet = true),
      CodeCompletionItem("button", "<button type=\"button\"></button>", "tag", cursorBackOffset = 9, isEmmet = true),
      CodeCompletionItem("input", "<input type=\"text\" placeholder=\"\" />", "tag", cursorBackOffset = 4, isEmmet = true),
      CodeCompletionItem("form", "<form action=\"\" method=\"post\">\n  \n</form>", "tag", cursorBackOffset = 8, isEmmet = true),
      CodeCompletionItem("ul>li", "<ul>\n  <li></li>\n</ul>", "emmet", cursorBackOffset = 11, isEmmet = true),
      CodeCompletionItem("link:css", "<link rel=\"stylesheet\" href=\"style.css\">", "emmet", isEmmet = true),
      CodeCompletionItem("script:src", "<script src=\"app.js\"></script>", "emmet", isEmmet = true),
    ),
    "php" to listOf(
      CodeCompletionItem("<?php", "<?php\n\n?>", "php", cursorBackOffset = 3),
      CodeCompletionItem("echo", "echo '';", "kw", cursorBackOffset = 2),
      CodeCompletionItem("function", "function name(\$arg) {\n  \n}", "kw", cursorBackOffset = 2),
      CodeCompletionItem("foreach", "foreach (\$items as \$item) {\n  \n}", "kw", cursorBackOffset = 2),
      CodeCompletionItem("isset", "isset(\$_GET[''])", "fn", cursorBackOffset = 3),
      CodeCompletionItem("htmlspecialchars", "htmlspecialchars(\$val, ENT_QUOTES, 'UTF-8')", "fn", cursorBackOffset = 21),
    ),
    "javascript" to listOf(
      CodeCompletionItem("const", "const  = ", "kw", cursorBackOffset = 3),
      CodeCompletionItem("function", "function name() {\n  \n}", "kw", cursorBackOffset = 2),
      CodeCompletionItem("console.log", "console.log();", "fn", cursorBackOffset = 2),
      CodeCompletionItem("document.querySelector", "document.querySelector('')", "dom", cursorBackOffset = 2),
      CodeCompletionItem("addEventListener", "addEventListener('click', (e) => {\n  \n});", "dom", cursorBackOffset = 4),
      CodeCompletionItem("fetch", "fetch('').then(r => r.json())", "api", cursorBackOffset = 21),
      CodeCompletionItem("async", "async function () {\n  \n}", "kw", cursorBackOffset = 2),
    ),
    "css" to listOf(
      CodeCompletionItem("display: flex", "display: flex;\nalign-items: center;\njustify-content: center;", "css"),
      CodeCompletionItem("display: grid", "display: grid;\ngrid-template-columns: repeat(auto-fit, minmax(220px, 1fr));\ngap: 16px;", "css"),
      CodeCompletionItem("flex-direction", "flex-direction: column;", "css"),
      CodeCompletionItem("justify-content", "justify-content: space-between;", "css"),
      CodeCompletionItem("align-items", "align-items: center;", "css"),
      CodeCompletionItem("background-color", "background-color: #;", "css", cursorBackOffset = 1),
      CodeCompletionItem("background", "background: #;", "css", cursorBackOffset = 1),
      CodeCompletionItem("color", "color: #;", "css", cursorBackOffset = 1),
      CodeCompletionItem("border-radius", "border-radius: 12px;", "css"),
      CodeCompletionItem("box-shadow", "box-shadow: 0 8px 24px rgba(0, 0, 0, 0.12);", "css"),
      CodeCompletionItem("position", "position: relative;", "css"),
      CodeCompletionItem("z-index", "z-index: 10;", "css"),
      CodeCompletionItem("padding", "padding: 12px;", "css"),
      CodeCompletionItem("margin", "margin: 0 auto;", "css"),
      CodeCompletionItem("transparent", "transparent", "color"),
      CodeCompletionItem("currentColor", "currentColor", "color"),
      CodeCompletionItem("rebeccapurple", "rebeccapurple", "color"),
    ),
    "json" to listOf(
      CodeCompletionItem("name", "\"name\": \"\"", "key", cursorBackOffset = 1),
      CodeCompletionItem("version", "\"version\": \"1.0.0\"", "key"),
      CodeCompletionItem("scripts", "\"scripts\": {\n  \"dev\": \"\"\n}", "key", cursorBackOffset = 3),
      CodeCompletionItem("dependencies", "\"dependencies\": {\n  \n}", "key", cursorBackOffset = 2),
      CodeCompletionItem("true", "true", "val"),
      CodeCompletionItem("false", "false", "val"),
      CodeCompletionItem("null", "null", "val"),
    ),
  )

fun expandEmmetAbbreviation(prefix: String): CodeCompletionItem? {
  val trimmed = prefix.trim()
  if (trimmed.isEmpty()) return null
  if (trimmed == "!") {
    return LANGUAGE_COMPLETIONS["html"]?.firstOrNull { it.label == "!" }
  }
  val match = Regex("""^([a-zA-Z][a-zA-Z0-9]*)(?:([.#])([a-zA-Z0-9_-]+))$""").find(trimmed)
  if (match != null) {
    val tag = match.groupValues[1]
    val kind = match.groupValues[2]
    val name = match.groupValues[3]
    val attr = if (kind == ".") "class=\"$name\"" else "id=\"$name\""
    val html = "<$tag $attr></$tag>"
    return CodeCompletionItem(
      label = trimmed,
      insertText = html,
      kind = "emmet",
      cursorBackOffset = tag.length + 3,
      isEmmet = true,
    )
  }
  return null
}

fun formatWorkspaceCode(
  text: String,
  language: String,
  tabSize: Int = 2,
): String {
  if (text.isBlank()) return text
  val indentUnit = " ".repeat(tabSize.coerceIn(2, 8))
  val normLang = language.trim().lowercase()
  return when (normLang) {
    "json" -> formatJsonCode(text, indentUnit)
    "html", "htm", "xml", "svg" -> formatMarkupIndentation(text, indentUnit)
    "javascript", "js", "jsx", "typescript", "ts", "tsx",
    "css", "scss", "sass", "php", "java", "kotlin", "c", "cpp", "csharp", "dart", "go", "rust" ->
      formatBraceIndentation(text, indentUnit)
    else -> text.split('\n').joinToString("\n") { it.trimEnd() }
  }
}

private fun formatJsonCode(raw: String, indentUnit: String): String {
  val trimmed = raw.trim()
  val out = StringBuilder(trimmed.length + 32)
  var depth = 0
  var inString = false
  var escaped = false
  var i = 0
  while (i < trimmed.length) {
    val ch = trimmed[i]
    if (inString) {
      out.append(ch)
      if (escaped) {
        escaped = false
      } else if (ch == '\\') {
        escaped = true
      } else if (ch == '"') {
        inString = false
      }
      i++
      continue
    }
    when {
      ch.isWhitespace() -> i++
      ch == '"' -> {
        inString = true
        out.append(ch)
        i++
      }
      ch == '{' || ch == '[' -> {
        out.append(ch)
        // Check if empty object/array immediately closes
        var j = i + 1
        while (j < trimmed.length && trimmed[j].isWhitespace()) j++
        val closing = if (ch == '{') '}' else ']'
        if (j < trimmed.length && trimmed[j] == closing) {
          out.append(closing)
          i = j + 1
        } else {
          depth++
          out.append('\n').append(indentUnit.repeat(depth))
          i++
        }
      }
      ch == '}' || ch == ']' -> {
        depth = (depth - 1).coerceAtLeast(0)
        out.append('\n').append(indentUnit.repeat(depth)).append(ch)
        i++
      }
      ch == ',' -> {
        out.append(',').append('\n').append(indentUnit.repeat(depth))
        i++
      }
      ch == ':' -> {
        out.append(": ")
        i++
      }
      else -> {
        out.append(ch)
        i++
      }
    }
  }
  return out.toString()
}

private fun formatBraceIndentation(raw: String, indentUnit: String): String {
  val lines = raw.replace("\r\n", "\n").split('\n')
  var depth = 0
  val formatted = ArrayList<String>(lines.size)
  for (rawLine in lines) {
    val trimmed = rawLine.trim()
    if (trimmed.isEmpty()) {
      formatted += ""
      continue
    }
    val leadingCloses = trimmed.takeWhile { it == '}' || it == ']' || it == ')' }.length
    val effectiveDepth = (depth - leadingCloses).coerceAtLeast(0)
    formatted += indentUnit.repeat(effectiveDepth) + trimmed

    var openDelta = 0
    var inSingle = false
    var inDouble = false
    var inBacktick = false
    var escaped = false
    var idx = 0
    while (idx < trimmed.length) {
      val c = trimmed[idx]
      val next = trimmed.getOrNull(idx + 1)
      if (escaped) {
        escaped = false
        idx++
        continue
      }
      if (c == '\\' && (inSingle || inDouble || inBacktick)) {
        escaped = true
        idx++
        continue
      }
      if (!inDouble && !inBacktick && c == '\'') {
        inSingle = !inSingle
        idx++
        continue
      }
      if (!inSingle && !inBacktick && c == '"') {
        inDouble = !inDouble
        idx++
        continue
      }
      if (!inSingle && !inDouble && c == '`') {
        inBacktick = !inBacktick
        idx++
        continue
      }
      if (inSingle || inDouble || inBacktick) {
        idx++
        continue
      }
      if (c == '/' && next == '/') break
      when (c) {
        '{' -> openDelta++
        '}' -> openDelta--
      }
      idx++
    }
    depth = (depth + openDelta).coerceAtLeast(0)
  }
  return formatted.joinToString("\n")
}

private fun formatMarkupIndentation(raw: String, indentUnit: String): String {
  val lines = raw.replace("\r\n", "\n").split('\n')
  val voidTags = setOf("area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "param", "source", "track", "wbr")
  val openOnlyRe = Regex("""^<([a-zA-Z][a-zA-Z0-9:-]*)(?:\s[^>]*)?>(?!.*</\1>)\s*$""")
  val closeOnlyRe = Regex("""^</([a-zA-Z][a-zA-Z0-9:-]*)>\s*$""")
  var depth = 0
  val out = ArrayList<String>(lines.size)
  for (rawLine in lines) {
    val trimmed = rawLine.trim()
    if (trimmed.isEmpty()) {
      out += ""
      continue
    }
    val isCloseLine = closeOnlyRe.matches(trimmed)
    val lineDepth = if (isCloseLine) (depth - 1).coerceAtLeast(0) else depth
    out += indentUnit.repeat(lineDepth) + trimmed
    if (isCloseLine) {
      depth = lineDepth
    } else if (!trimmed.endsWith("/>") && !trimmed.startsWith("<!") && !trimmed.startsWith("<?")) {
      val openMatch = openOnlyRe.find(trimmed)
      if (openMatch != null && openMatch.groupValues[1].lowercase() !in voidTags) {
        depth++
      }
    }
  }
  return out.joinToString("\n")
}

fun suggestCompletions(
  text: String,
  cursorOffset: Int,
  language: String,
  projectFilePaths: List<String> = emptyList(),
): CompletionQueryResult? {
  val safeCursor = cursorOffset.coerceIn(0, text.length)
  if (safeCursor == 0) return null

  // 0. Relative import / asset path completion (`src="..."`, `href="..."`, `from '...'`, `./...`)
  if (projectFilePaths.isNotEmpty()) {
    val lineStart = text.lastIndexOf('\n', (safeCursor - 1).coerceAtLeast(0)).let { if (it < 0) 0 else it + 1 }
    val beforeCursorOnLine = text.substring(lineStart, safeCursor)
    val pathCtxMatch =
      Regex("""(?:(?:src|href|from|require|import|@import)\s*[(=\s]*['"]|['"])((?:\./|\.\./|[a-zA-Z0-9_-]+/)?[^'"\s]*)$""")
        .find(beforeCursorOnLine)
    if (pathCtxMatch != null) {
      val pathGroup = pathCtxMatch.groups[1]
      val rawPrefix = pathGroup?.value.orEmpty()
      val isExplicitPathContext =
        beforeCursorOnLine.contains("src=", true) ||
          beforeCursorOnLine.contains("href=", true) ||
          beforeCursorOnLine.contains("from ", false) ||
          beforeCursorOnLine.contains("require(", false) ||
          beforeCursorOnLine.contains("import", false) ||
          rawPrefix.startsWith("./") ||
          rawPrefix.startsWith("../")
      if (isExplicitPathContext && pathGroup != null) {
        val cleanQuery = rawPrefix.removePrefix("./").removePrefix("../").removePrefix("/")
        val matches =
          projectFilePaths
            .filter { p -> cleanQuery.isEmpty() || p.contains(cleanQuery, ignoreCase = true) }
            .distinct()
            .take(8)
        if (matches.isNotEmpty()) {
          val tokenStart = lineStart + pathGroup.range.first
          return CompletionQueryResult(
            tokenStart = tokenStart,
            tokenEnd = safeCursor,
            prefix = rawPrefix,
            items =
              matches.map { path ->
                val insertion = if (rawPrefix.startsWith("./")) "./$path" else path
                CodeCompletionItem(label = path, insertText = insertion, kind = "file")
              },
          )
        }
      }
    }
  }

  var start = safeCursor
  while (start > 0) {
    val c = text[start - 1]
    if (c.isLetterOrDigit() || c in charArrayOf('_', '.', '#', ':', '>', '!', '$', '-')) {
      start--
    } else {
      break
    }
  }
  var prefix = text.substring(start, safeCursor)
  // If we scanned across an HTML closing bracket (e.g. `<p>!`), drop everything up through `>`
  if (prefix.contains('>') && start > 0 && text[start - 1] == '<') {
    val afterGt = prefix.lastIndexOf('>') + 1
    start += afterGt
    prefix = prefix.substring(afterGt)
  }
  if (prefix.isBlank()) return null

  val normLang =
    when (language.trim().lowercase()) {
      "js", "jsx", "ts", "tsx", "javascript", "typescript" -> "javascript"
      "htm", "html", "xml" -> "html"
      "php" -> "php"
      "css", "scss", "sass" -> "css"
      "json" -> "json"
      else -> language.trim().lowercase()
    }

  val results = LinkedHashMap<String, CodeCompletionItem>()

  // Dynamic Emmet for HTML & PHP
  if (normLang == "html" || normLang == "php") {
    expandEmmetAbbreviation(prefix)?.let { em ->
      results[em.label] = em
    }
    LANGUAGE_COMPLETIONS["html"].orEmpty()
      .filter { it.label.startsWith(prefix, ignoreCase = true) }
      .forEach { results.putIfAbsent(it.label, it) }
  }

  LANGUAGE_COMPLETIONS[normLang].orEmpty()
    .filter { it.label.startsWith(prefix, ignoreCase = true) || it.label.contains(prefix, ignoreCase = true) }
    .forEach { results.putIfAbsent(it.label, it) }

  // Local identifier symbols from the current document
  if (prefix.length >= 2) {
    val cleanWordPrefix = prefix.trimStart('$', '.', '#')
    if (cleanWordPrefix.length >= 2) {
      Regex("""[a-zA-Z_][a-zA-Z0-9_]{2,}""")
        .findAll(text)
        .map { it.value }
        .distinct()
        .filter { it != prefix && it.startsWith(cleanWordPrefix, ignoreCase = true) }
        .take(6)
        .forEach { sym ->
          results.putIfAbsent(sym, CodeCompletionItem(label = sym, insertText = sym, kind = "sym"))
        }
    }
  }

  val items = results.values.take(10)
  if (items.isEmpty()) return null
  return CompletionQueryResult(
    tokenStart = start,
    tokenEnd = safeCursor,
    prefix = prefix,
    items = items,
  )
}
