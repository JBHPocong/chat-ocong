package com.example.ui.chat

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.ClickableText
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Check
import androidx.compose.material.icons.filled.ContentCopy
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.example.core.markdown.CodeHighlighter
import com.example.core.markdown.InlineSpan
import com.example.core.markdown.MarkdownBlock
import com.example.core.markdown.MarkdownParser
import com.example.ui.theme.JetBrainsMonoFamily
import com.example.ui.theme.LocalOcongColors
import kotlinx.coroutines.delay

@Composable
fun MarkdownMessageView(
  markdown: String,
  isDarkTheme: Boolean,
  modifier: Modifier = Modifier,
) {
  val blocks = remember(markdown) { MarkdownParser.parse(markdown) }
  val ocongColors = LocalOcongColors.current

  Column(
    modifier = modifier.fillMaxWidth(),
    verticalArrangement = Arrangement.spacedBy(10.dp),
  ) {
    blocks.forEachIndexed { index, block ->
      when (block) {
        is MarkdownBlock.Heading -> {
          val textStyle =
            when (block.level) {
              1 -> MaterialTheme.typography.titleLarge
              2 -> MaterialTheme.typography.titleMedium
              else -> MaterialTheme.typography.titleSmall
            }
          InlineMarkdownText(
            spans = block.spans,
            style = textStyle.copy(color = ocongColors.textPrimary, fontWeight = FontWeight.Bold),
          )
        }
        is MarkdownBlock.Paragraph -> {
          InlineMarkdownText(
            spans = block.spans,
            style = MaterialTheme.typography.bodyLarge.copy(color = ocongColors.textPrimary),
          )
        }
        is MarkdownBlock.BulletList -> {
          Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
            block.items.forEach { itemSpans ->
              Row(
                modifier = Modifier.fillMaxWidth().padding(start = 4.dp),
                horizontalArrangement = Arrangement.spacedBy(8.dp),
              ) {
                Text(
                  text = "•",
                  style = MaterialTheme.typography.bodyLarge,
                  color = ocongColors.accent,
                  fontWeight = FontWeight.Bold,
                )
                InlineMarkdownText(
                  spans = itemSpans,
                  style = MaterialTheme.typography.bodyLarge.copy(color = ocongColors.textPrimary),
                  modifier = Modifier.weight(1f),
                )
              }
            }
          }
        }
        is MarkdownBlock.OrderedList -> {
          Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
            block.items.forEach { (num, itemSpans) ->
              Row(
                modifier = Modifier.fillMaxWidth().padding(start = 4.dp),
                horizontalArrangement = Arrangement.spacedBy(8.dp),
              ) {
                Text(
                  text = "$num.",
                  style = MaterialTheme.typography.bodyLarge,
                  color = ocongColors.accent,
                  fontWeight = FontWeight.SemiBold,
                )
                InlineMarkdownText(
                  spans = itemSpans,
                  style = MaterialTheme.typography.bodyLarge.copy(color = ocongColors.textPrimary),
                  modifier = Modifier.weight(1f),
                )
              }
            }
          }
        }
        is MarkdownBlock.Blockquote -> {
          Surface(
            modifier = Modifier.fillMaxWidth(),
            shape = RoundedCornerShape(10.dp),
            color = ocongColors.bgSidebar,
            border = BorderStroke(1.dp, ocongColors.border),
          ) {
            Row(
              modifier = Modifier.fillMaxWidth().height(IntrinsicSize.Min).padding(horizontal = 12.dp, vertical = 10.dp),
            ) {
              Box(
                modifier =
                  Modifier
                    .width(3.dp)
                    .fillMaxHeight()
                    .background(ocongColors.accent, RoundedCornerShape(2.dp)),
              )
              Spacer(modifier = Modifier.width(10.dp))
              InlineMarkdownText(
                spans = block.spans,
                style = MaterialTheme.typography.bodyMedium.copy(color = ocongColors.textSecondary),
                modifier = Modifier.weight(1f),
              )
            }
          }
        }
        is MarkdownBlock.CodeBlock -> {
          CodeBlockCard(
            code = block.code,
            language = block.language,
            isDarkTheme = isDarkTheme,
            testTagSuffix = index.toString(),
          )
        }
        is MarkdownBlock.Table -> {
          MarkdownTableCard(headers = block.headers, rows = block.rows)
        }
        MarkdownBlock.HorizontalRule -> {
          HorizontalDivider(color = ocongColors.border)
        }
      }
    }
  }
}

@Suppress("DEPRECATION")
@Composable
private fun InlineMarkdownText(
  spans: List<InlineSpan>,
  style: TextStyle,
  modifier: Modifier = Modifier,
) {
  val ocongColors = LocalOcongColors.current
  val uriHandler = LocalUriHandler.current

  val annotated =
    remember(spans, ocongColors) {
      buildAnnotatedString {
        spans.forEach { span ->
          when (span) {
            is InlineSpan.Plain -> append(span.text)
            is InlineSpan.Bold -> {
              val start = length
              append(span.text)
              addStyle(SpanStyle(fontWeight = FontWeight.Bold), start, length)
            }
            is InlineSpan.Italic -> {
              val start = length
              append(span.text)
              addStyle(SpanStyle(fontStyle = FontStyle.Italic), start, length)
            }
            is InlineSpan.Code -> {
              val start = length
              append(" ${span.text} ")
              addStyle(
                SpanStyle(
                  fontFamily = JetBrainsMonoFamily,
                  background = ocongColors.bgInput,
                  color = ocongColors.accent,
                  fontSize = 13.sp,
                ),
                start,
                length,
              )
            }
            is InlineSpan.Link -> {
              val start = length
              append(span.text)
              addStyle(
                SpanStyle(
                  color = ocongColors.accent,
                  textDecoration = TextDecoration.Underline,
                  fontWeight = FontWeight.Medium,
                ),
                start,
                length,
              )
              addStringAnnotation(tag = "URL", annotation = span.url, start = start, end = length)
            }
          }
        }
      }
    }

  SelectionContainer(modifier = modifier) {
    ClickableText(
      text = annotated,
      style = style,
      onClick = { offset ->
        annotated
          .getStringAnnotations(tag = "URL", start = offset, end = offset)
          .firstOrNull()
          ?.let { ann -> runCatching { uriHandler.openUri(ann.item) } }
      },
    )
  }
}

@Composable
fun CodeBlockCard(
  code: String,
  language: String,
  isDarkTheme: Boolean,
  testTagSuffix: String = "0",
) {
  val ocongColors = LocalOcongColors.current
  val clipboard = LocalClipboardManager.current
  var copied by remember { mutableStateOf(false) }

  LaunchedEffect(copied) {
    if (copied) {
      delay(1800)
      copied = false
    }
  }

  val highlighted =
    remember(code, language, isDarkTheme) {
      CodeHighlighter.highlight(code, language, isDarkTheme)
    }
  val lineNumbers =
    remember(code) {
      val lineCount = code.split('\n').size.coerceAtLeast(1)
      (1..lineCount).joinToString("\n")
    }

  Surface(
    modifier = Modifier.fillMaxWidth(),
    shape = RoundedCornerShape(12.dp),
    color = ocongColors.bgCode,
    border = BorderStroke(1.dp, ocongColors.border),
  ) {
    Column {
      // Code header matching .code-block-header
      Row(
        modifier =
          Modifier
            .fillMaxWidth()
            .background(ocongColors.bgCodeHeader)
            .padding(start = 12.dp, end = 4.dp, top = 2.dp, bottom = 2.dp),
        horizontalArrangement = Arrangement.SpaceBetween,
        verticalAlignment = Alignment.CenterVertically,
      ) {
        Text(
          text = language.ifBlank { "text" }.lowercase(),
          style = MaterialTheme.typography.labelSmall,
          fontFamily = JetBrainsMonoFamily,
          fontWeight = FontWeight.SemiBold,
          color = ocongColors.textSecondary,
        )
        TextButton(
          onClick = {
            clipboard.setText(AnnotatedString(code))
            copied = true
          },
          modifier = Modifier.heightIn(min = 48.dp).testTag("copy_code_button_$testTagSuffix"),
        ) {
          Icon(
            imageVector = if (copied) Icons.Filled.Check else Icons.Filled.ContentCopy,
            contentDescription = "Salin kode",
            modifier = Modifier.size(14.dp),
            tint = if (copied) ocongColors.success else ocongColors.textSecondary,
          )
          Spacer(modifier = Modifier.width(5.dp))
          Text(
            text = if (copied) "Tersalin" else "Salin",
            style = MaterialTheme.typography.labelSmall,
            color = if (copied) ocongColors.success else ocongColors.textSecondary,
          )
        }
      }

      HorizontalDivider(color = ocongColors.borderSubtle)

      // Line numbers gutter + horizontally scrollable syntax-highlighted code
      Row(
        modifier = Modifier.fillMaxWidth().padding(vertical = 10.dp),
        verticalAlignment = Alignment.Top,
      ) {
        Text(
          text = lineNumbers,
          fontFamily = JetBrainsMonoFamily,
          fontSize = 12.5.sp,
          lineHeight = 20.sp,
          color = ocongColors.textMuted,
          modifier = Modifier.padding(start = 12.dp, end = 10.dp),
        )
        SelectionContainer(modifier = Modifier.weight(1f)) {
          Box(
            modifier =
              Modifier
                .fillMaxWidth()
                .horizontalScroll(rememberScrollState())
                .padding(end = 14.dp),
          ) {
            Text(
              text = highlighted,
              fontFamily = JetBrainsMonoFamily,
              fontSize = 13.sp,
              lineHeight = 20.sp,
              softWrap = false,
            )
          }
        }
      }
    }
  }
}

@Composable
private fun MarkdownTableCard(
  headers: List<String>,
  rows: List<List<String>>,
) {
  val ocongColors = LocalOcongColors.current
  Surface(
    modifier = Modifier.fillMaxWidth(),
    shape = RoundedCornerShape(10.dp),
    color = ocongColors.bgSidebar,
    border = BorderStroke(1.dp, ocongColors.border),
  ) {
    Column(modifier = Modifier.horizontalScroll(rememberScrollState()).padding(10.dp)) {
      Row(
        modifier = Modifier.background(ocongColors.bgInput, RoundedCornerShape(6.dp)).padding(8.dp),
        horizontalArrangement = Arrangement.spacedBy(16.dp),
      ) {
        headers.forEach { header ->
          Text(
            text = header,
            style = MaterialTheme.typography.labelMedium,
            fontWeight = FontWeight.Bold,
            color = ocongColors.textPrimary,
            modifier = Modifier.width(120.dp),
          )
        }
      }
      rows.forEachIndexed { rIdx, row ->
        if (rIdx > 0) HorizontalDivider(color = Color.Transparent, modifier = Modifier.height(2.dp))
        Row(
          modifier = Modifier.padding(horizontal = 8.dp, vertical = 6.dp),
          horizontalArrangement = Arrangement.spacedBy(16.dp),
        ) {
          headers.indices.forEach { cIdx ->
            Text(
              text = row.getOrElse(cIdx) { "" },
              style = MaterialTheme.typography.bodySmall,
              color = ocongColors.textSecondary,
              modifier = Modifier.width(120.dp),
            )
          }
        }
        HorizontalDivider(color = ocongColors.borderSubtle)
      }
    }
  }
}
