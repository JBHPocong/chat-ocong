package com.example.ui.diff

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.systemBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Check
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.ContentCopy
import androidx.compose.material3.Button
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.TopAppBarDefaults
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
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import com.example.core.diff.CodeDiffPair
import com.example.core.diff.DiffEngine
import com.example.core.diff.DiffLine
import com.example.core.diff.DiffLineType
import com.example.core.markdown.CodeHighlighter
import com.example.ui.adaptive.rememberAdaptiveLayoutSpec
import com.example.ui.chat.MarkdownMessageView
import com.example.ui.theme.JetBrainsMonoFamily
import com.example.ui.theme.LocalOcongColors
import kotlinx.coroutines.delay

private enum class DiffTab(
  val label: String,
  val tag: String,
) {
  SIDE_BY_SIDE("Before / After", "diff_tab_before_after"),
  UNIFIED("Unified Diff", "diff_tab_unified"),
  CHANGELOG("Changelog", "diff_tab_changelog"),
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun DiffViewerDialog(
  diffPair: CodeDiffPair,
  isDarkTheme: Boolean,
  onDismiss: () -> Unit,
) {
  val ocongColors = LocalOcongColors.current
  val clipboard = LocalClipboardManager.current
  var selectedTab by remember { mutableStateOf(DiffTab.UNIFIED) }
  var copied by remember { mutableStateOf(false) }

  LaunchedEffect(copied) {
    if (copied) {
      delay(1800)
      copied = false
    }
  }

  val unifiedLines =
    remember(diffPair.original, diffPair.fixed) {
      DiffEngine.computeLineDiff(diffPair.original, diffPair.fixed)
    }

  Dialog(
    onDismissRequest = onDismiss,
    properties = DialogProperties(usePlatformDefaultWidth = false),
  ) {
    BoxWithConstraints(modifier = Modifier.fillMaxSize().systemBarsPadding()) {
      val spec = rememberAdaptiveLayoutSpec(maxWidth, maxHeight)
      Scaffold(
        modifier = Modifier.fillMaxSize(),
        containerColor = ocongColors.bgMain,
        topBar = {
          if (spec.useCompactTopBar) {
            Surface(color = ocongColors.bgSidebar) {
              Column {
                Row(
                  modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp).padding(horizontal = 6.dp, vertical = 2.dp),
                  verticalAlignment = Alignment.CenterVertically,
                  horizontalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                  IconButton(
                    onClick = onDismiss,
                    modifier = Modifier.size(48.dp).testTag("diff_close_button"),
                  ) {
                    Icon(Icons.Filled.Close, contentDescription = "Tutup Diff Viewer")
                  }
                  Text(
                    text = "Diff Viewer · ${diffPair.language.uppercase()}",
                    style = MaterialTheme.typography.titleSmall,
                    fontWeight = FontWeight.Bold,
                    color = ocongColors.textPrimary,
                    modifier = Modifier.weight(1f),
                  )
                  Button(
                    onClick = {
                      clipboard.setText(AnnotatedString(diffPair.fixed))
                      copied = true
                    },
                    modifier = Modifier.heightIn(min = 48.dp).testTag("diff_copy_fix_button"),
                    shape = RoundedCornerShape(10.dp),
                  ) {
                    Icon(
                      imageVector = if (copied) Icons.Filled.Check else Icons.Filled.ContentCopy,
                      contentDescription = null,
                      modifier = Modifier.size(16.dp),
                    )
                    Spacer(modifier = Modifier.width(6.dp))
                    Text(if (copied) "Tersalin" else "Salin Fix")
                  }
                }
                HorizontalDivider(color = ocongColors.borderSubtle)
              }
            }
          } else {
            TopAppBar(
              colors =
                TopAppBarDefaults.topAppBarColors(
                  containerColor = ocongColors.bgSidebar,
                  titleContentColor = ocongColors.textPrimary,
                ),
              title = {
                Column {
                  Text(
                    text = "Code Fix & Diff Viewer",
                    style = MaterialTheme.typography.titleMedium,
                    fontWeight = FontWeight.Bold,
                  )
                  Text(
                    text = "Bahasa: ${diffPair.language.uppercase()}",
                    style = MaterialTheme.typography.labelSmall,
                    color = ocongColors.textSecondary,
                  )
                }
              },
              navigationIcon = {
                IconButton(
                  onClick = onDismiss,
                  modifier = Modifier.size(48.dp).testTag("diff_close_button"),
                ) {
                  Icon(Icons.Filled.Close, contentDescription = "Tutup Diff Viewer")
                }
              },
              actions = {
                Button(
                  onClick = {
                    clipboard.setText(AnnotatedString(diffPair.fixed))
                    copied = true
                  },
                  modifier = Modifier.padding(end = 8.dp).heightIn(min = 48.dp).testTag("diff_copy_fix_button"),
                  shape = RoundedCornerShape(10.dp),
                ) {
                  Icon(
                    imageVector = if (copied) Icons.Filled.Check else Icons.Filled.ContentCopy,
                    contentDescription = null,
                    modifier = Modifier.size(16.dp),
                  )
                  Spacer(modifier = Modifier.width(6.dp))
                  Text(if (copied) "Tersalin" else "Salin Fix")
                }
              },
            )
          }
        },
      ) { innerPadding ->
        Column(
          modifier =
            Modifier
              .fillMaxSize()
              .padding(innerPadding)
              .padding(
                horizontal = if (spec.isShortHeight) 10.dp else 14.dp,
                vertical = if (spec.isShortHeight) 6.dp else 10.dp,
              ),
          verticalArrangement = Arrangement.spacedBy(if (spec.isShortHeight) 8.dp else 12.dp),
        ) {
          Column(modifier = Modifier.fillMaxWidth()) {
            Row(
              modifier = Modifier.fillMaxWidth(),
              horizontalArrangement = Arrangement.spacedBy(4.dp),
            ) {
              DiffTab.entries.forEach { tab ->
                val active = selectedTab == tab
                Surface(
                  onClick = { selectedTab = tab },
                  modifier = Modifier.weight(1f).height(48.dp).testTag(tab.tag),
                  color = ocongColors.bgMain,
                ) {
                  Column(
                    horizontalAlignment = Alignment.CenterHorizontally,
                    verticalArrangement = Arrangement.SpaceBetween,
                  ) {
                    Box(
                      contentAlignment = Alignment.Center,
                      modifier = Modifier.weight(1f).padding(horizontal = 6.dp),
                    ) {
                      Text(
                        text = tab.label,
                        style = MaterialTheme.typography.labelMedium,
                        fontWeight = FontWeight.SemiBold,
                        color = if (active) ocongColors.textPrimary else ocongColors.textSecondary,
                      )
                    }
                    Box(
                      modifier =
                        Modifier
                          .fillMaxWidth()
                          .height(2.dp)
                          .background(if (active) ocongColors.accent else androidx.compose.ui.graphics.Color.Transparent),
                    )
                  }
                }
              }
            }
            HorizontalDivider(color = ocongColors.borderSubtle)
          }

          when (selectedTab) {
            DiffTab.SIDE_BY_SIDE ->
              BeforeAfterPane(
                original = diffPair.original,
                fixed = diffPair.fixed,
                language = diffPair.language,
                isDarkTheme = isDarkTheme,
                modifier = Modifier.weight(1f).fillMaxWidth(),
              )
            DiffTab.UNIFIED ->
              UnifiedDiffPane(
                lines = unifiedLines,
                isDarkTheme = isDarkTheme,
                modifier = Modifier.weight(1f).fillMaxWidth(),
              )
            DiffTab.CHANGELOG ->
              Surface(
                modifier = Modifier.weight(1f).fillMaxWidth(),
                shape = RoundedCornerShape(12.dp),
                color = ocongColors.bgSidebar,
                border = BorderStroke(1.dp, ocongColors.border),
              ) {
                Column(
                  modifier = Modifier.verticalScroll(rememberScrollState()).padding(16.dp),
                ) {
                  MarkdownMessageView(
                    markdown = diffPair.changelogMarkdown,
                    isDarkTheme = isDarkTheme,
                  )
                }
              }
          }
        }
      }
    }
  }
}

@Composable
private fun BeforeAfterPane(
  original: String,
  fixed: String,
  language: String,
  isDarkTheme: Boolean,
  modifier: Modifier = Modifier,
) {
  BoxWithConstraints(modifier = modifier) {
    val sideBySide = maxWidth >= 560.dp
    if (sideBySide) {
      Row(
        modifier = Modifier.fillMaxSize(),
        horizontalArrangement = Arrangement.spacedBy(12.dp),
      ) {
        CodePaneCard(
          title = "BEFORE (Kode Asli)",
          code = original.ifBlank { "Kode asli kosong / file baru." },
          language = language,
          isDarkTheme = isDarkTheme,
          accentColor = LocalOcongColors.current.danger,
          modifier = Modifier.weight(1f).fillMaxSize(),
        )
        CodePaneCard(
          title = "AFTER (Perbaikan Ocong AI)",
          code = fixed.ifBlank { "File kosong." },
          language = language,
          isDarkTheme = isDarkTheme,
          accentColor = LocalOcongColors.current.success,
          modifier = Modifier.weight(1f).fillMaxSize(),
        )
      }
    } else {
      Column(
        modifier = Modifier.fillMaxSize().verticalScroll(rememberScrollState()),
        verticalArrangement = Arrangement.spacedBy(12.dp),
      ) {
        CodePaneCard(
          title = "BEFORE (Kode Asli)",
          code = original.ifBlank { "Kode asli kosong / file baru." },
          language = language,
          isDarkTheme = isDarkTheme,
          accentColor = LocalOcongColors.current.danger,
          modifier = Modifier.fillMaxWidth(),
        )
        CodePaneCard(
          title = "AFTER (Perbaikan Ocong AI)",
          code = fixed.ifBlank { "File kosong." },
          language = language,
          isDarkTheme = isDarkTheme,
          accentColor = LocalOcongColors.current.success,
          modifier = Modifier.fillMaxWidth(),
        )
      }
    }
  }
}

@Composable
private fun CodePaneCard(
  title: String,
  code: String,
  language: String,
  isDarkTheme: Boolean,
  accentColor: Color,
  modifier: Modifier = Modifier,
) {
  val ocongColors = LocalOcongColors.current
  val highlighted =
    remember(code, language, isDarkTheme) {
      CodeHighlighter.highlight(code, language, isDarkTheme)
    }

  Surface(
    modifier = modifier,
    shape = RoundedCornerShape(12.dp),
    color = ocongColors.bgCode,
    border = BorderStroke(1.dp, ocongColors.border),
  ) {
    Column {
      Row(
        modifier =
          Modifier
            .fillMaxWidth()
            .background(ocongColors.bgCodeHeader)
            .padding(horizontal = 12.dp, vertical = 10.dp),
        verticalAlignment = Alignment.CenterVertically,
      ) {
        Text(
          text = title,
          style = MaterialTheme.typography.labelMedium,
          fontWeight = FontWeight.Bold,
          color = accentColor,
        )
      }
      HorizontalDivider(color = ocongColors.borderSubtle)
      SelectionContainer {
        Box(
          modifier =
            Modifier
              .fillMaxWidth()
              .horizontalScroll(rememberScrollState())
              .padding(12.dp),
        ) {
          Text(
            text = highlighted,
            fontFamily = JetBrainsMonoFamily,
            fontSize = 12.5.sp,
            lineHeight = 19.sp,
            softWrap = false,
          )
        }
      }
    }
  }
}

@Composable
private fun UnifiedDiffPane(
  lines: List<DiffLine>,
  isDarkTheme: Boolean,
  modifier: Modifier = Modifier,
) {
  val ocongColors = LocalOcongColors.current
  val addBg = if (isDarkTheme) Color(0x2422C55E) else Color(0x1F16A34A)
  val addText = if (isDarkTheme) Color(0xFF86EFAC) else Color(0xFF15803D)
  val delBg = if (isDarkTheme) Color(0x26EF4444) else Color(0x1FDC2626)
  val delText = if (isDarkTheme) Color(0xFFFCA5A5) else Color(0xFFB91C1C)

  Surface(
    modifier = modifier,
    shape = RoundedCornerShape(12.dp),
    color = ocongColors.bgCode,
    border = BorderStroke(1.dp, ocongColors.border),
  ) {
    if (lines.isEmpty()) {
      Box(contentAlignment = Alignment.Center, modifier = Modifier.fillMaxSize().padding(24.dp)) {
        Text(
          text = "Tidak ada perbedaan kode yang terdeteksi.",
          style = MaterialTheme.typography.bodyMedium,
          color = ocongColors.textSecondary,
        )
      }
    } else {
      val hScroll = rememberScrollState()
      LazyColumn(modifier = Modifier.fillMaxSize().padding(vertical = 8.dp)) {
        items(lines) { line ->
          val rowBg =
            when (line.type) {
              DiffLineType.ADD -> addBg
              DiffLineType.DELETE -> delBg
              DiffLineType.CONTEXT -> Color.Transparent
            }
          val textColor =
            when (line.type) {
              DiffLineType.ADD -> addText
              DiffLineType.DELETE -> delText
              DiffLineType.CONTEXT -> ocongColors.textPrimary
            }
          val sign =
            when (line.type) {
              DiffLineType.ADD -> "+"
              DiffLineType.DELETE -> "-"
              DiffLineType.CONTEXT -> " "
            }

          Row(
            modifier =
              Modifier
                .fillMaxWidth()
                .background(rowBg)
                .horizontalScroll(hScroll)
                .padding(horizontal = 10.dp, vertical = 2.dp),
            verticalAlignment = Alignment.CenterVertically,
          ) {
            Text(
              text = line.oldLineNumber?.toString()?.padStart(3) ?: "   ",
              fontFamily = JetBrainsMonoFamily,
              fontSize = 11.sp,
              color = ocongColors.textMuted,
              modifier = Modifier.width(34.dp),
            )
            Text(
              text = line.newLineNumber?.toString()?.padStart(3) ?: "   ",
              fontFamily = JetBrainsMonoFamily,
              fontSize = 11.sp,
              color = ocongColors.textMuted,
              modifier = Modifier.width(34.dp),
            )
            Text(
              text = sign,
              fontFamily = JetBrainsMonoFamily,
              fontSize = 12.sp,
              fontWeight = FontWeight.Bold,
              color = textColor,
              modifier = Modifier.width(16.dp),
            )
            Text(
              text = line.text,
              fontFamily = JetBrainsMonoFamily,
              fontSize = 12.5.sp,
              color = textColor,
              softWrap = false,
            )
          }
        }
      }
    }
  }
}
