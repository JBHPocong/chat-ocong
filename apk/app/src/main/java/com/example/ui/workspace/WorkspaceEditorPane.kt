package com.example.ui.workspace

import android.content.Context
import android.net.Uri
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.gestures.calculateZoom
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.ime
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.FormatIndentIncrease
import androidx.compose.material.icons.automirrored.filled.Redo
import androidx.compose.material.icons.automirrored.filled.Undo
import androidx.compose.material.icons.filled.AutoAwesome
import androidx.compose.material.icons.filled.BugReport
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.ColorLens
import androidx.compose.material.icons.filled.ContentCopy
import androidx.compose.material.icons.filled.ContentCut
import androidx.compose.material.icons.filled.ContentPaste
import androidx.compose.material.icons.filled.Download
import androidx.compose.material.icons.filled.FindReplace
import androidx.compose.material.icons.filled.Flag
import androidx.compose.material.icons.filled.FormatAlignLeft
import androidx.compose.material.icons.filled.FormatListBulleted
import androidx.compose.material.icons.filled.MoreHoriz
import androidx.compose.material.icons.filled.MyLocation
import androidx.compose.material.icons.filled.Save
import androidx.compose.material.icons.filled.SelectAll
import androidx.compose.material.icons.filled.Tune
import androidx.compose.material.icons.filled.UnfoldLess
import androidx.compose.material.icons.filled.UnfoldMore
import androidx.compose.material3.Button
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.luminance
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.TextLayoutResult
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.OffsetMapping
import androidx.compose.ui.text.input.TextFieldValue
import androidx.compose.ui.text.input.TransformedText
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.text.rememberTextMeasurer
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.example.R
import com.example.core.markdown.CodeHighlighter
import com.example.core.workspace.CodebaseIntelEngine
import com.example.core.workspace.DiagnosticSeverity
import com.example.core.workspace.WorkspaceFileEntry
import com.example.core.workspace.WorkspaceProblem
import com.example.core.workspace.offsetToLineColumn
import com.example.ui.adaptive.OcongAdaptiveDialog
import com.example.ui.theme.JetBrainsMonoFamily
import com.example.ui.theme.LocalOcongColors
import com.example.ui.theme.OcongPlaceholderText
import kotlin.math.roundToInt

@Immutable
data class WorkspaceEditorSettings(
  val fontSizeSp: Int = 13,
  val showLineNumbers: Boolean = true,
  val wordWrap: Boolean = false,
  val syntaxHighlighting: Boolean = true,
  val tabSize: Int = 2,
  val highlightActiveLine: Boolean = true,
  val showIndentGuides: Boolean = true,
  val autoClosePairs: Boolean = true,
)

private val MOBILE_CODING_SYMBOLS: List<String> =
  listOf("{", "}", "(", ")", "[", "]", ";", ":", "\"", "'", "<", ">", "/", "=", "=>")

@Composable
fun WorkspaceEditorPane(
  openTabs: List<EditorTabState>,
  activeTab: EditorTabState?,
  isSaving: Boolean,
  onSelectTab: (String) -> Unit,
  onCloseTab: (String) -> Unit,
  onContentChange: (String, String) -> Unit,
  onSaveFile: (String) -> Unit,
  onAskAiWithActiveFile: ((String) -> Unit)? = null,
  modifier: Modifier = Modifier,
  controller: WorkspaceEditorController? = null,
  autosaveEnabled: Boolean = true,
  onToggleAutosave: (() -> Unit)? = null,
  isEntryFile: Boolean = false,
  onSetEntryFile: ((String) -> Unit)? = null,
  onCopyWholeFile: ((EditorTabState) -> Unit)? = null,
  onDownloadActiveFile: ((EditorTabState) -> Unit)? = null,
  projectFiles: List<WorkspaceFileEntry> = emptyList(),
  problems: List<WorkspaceProblem> = emptyList(),
  onOpenProblemsPanel: (() -> Unit)? = null,
  onCloseOtherTabs: ((String) -> Unit)? = null,
  canReopenClosedTab: Boolean = false,
  onReopenClosedTab: (() -> Unit)? = null,
  colorPickerRequested: Boolean = false,
  onConsumeColorPickerRequest: (() -> Unit)? = null,
) {
  val ocongColors = LocalOcongColors.current
  val isDarkTheme = ocongColors.bgMain.luminance() < 0.5f
  val activeController = controller ?: rememberWorkspaceEditorController()
  val clipboardManager = LocalClipboardManager.current
  val context = LocalContext.current

  var colorPickerTarget by remember { mutableStateOf<Pair<Int, CssColorToken?>?>(null) }
  var tabActionsMenuOpen by remember { mutableStateOf(false) }
  var symbolOutlineOpen by remember { mutableStateOf(false) }

  LaunchedEffect(colorPickerRequested, activeTab?.fileId) {
    if (colorPickerRequested) {
      colorPickerTarget = (0xFF6366F1.toInt()) to null
      onConsumeColorPickerRequest?.invoke()
    }
  }

  var pendingDownloadTab by remember { mutableStateOf<EditorTabState?>(null) }
  val createFileLauncher =
    rememberLauncherForActivityResult(ActivityResultContracts.CreateDocument("*/*")) { uri: Uri? ->
      val target = pendingDownloadTab
      pendingDownloadTab = null
      if (uri != null && target != null) {
        writeContentToUri(context, uri, target.content)
      }
    }

  val density = LocalDensity.current
  val isImeVisible = WindowInsets.ime.getBottom(density) > 0
  val editorFocusRequester = remember { FocusRequester() }

  BoxWithConstraints(modifier = modifier.fillMaxSize().background(ocongColors.ideBgCanvas)) {
    val isCompactVertical = maxHeight < 360.dp || (isImeVisible && maxHeight < 480.dp)
    val isUltraShortIme = isImeVisible && maxHeight < 220.dp
    val isCompactWidth = maxWidth < 500.dp
    val barTouchMinHeight = if (isUltraShortIme) 34.dp else if (isCompactVertical) 40.dp else 44.dp

    Column(modifier = Modifier.fillMaxSize()) {
      // Multi-tab Editor Strip + Tab Management Actions
      if ((openTabs.isNotEmpty() || canReopenClosedTab) && !isUltraShortIme) {
        Row(
          modifier =
            Modifier
              .fillMaxWidth()
              .background(ocongColors.ideBgHeader)
              .padding(horizontal = 6.dp, vertical = if (isCompactVertical) 2.dp else 4.dp),
          verticalAlignment = Alignment.CenterVertically,
          horizontalArrangement = Arrangement.spacedBy(4.dp),
        ) {
          Row(
            modifier =
              Modifier
                .weight(1f)
                .horizontalScroll(rememberScrollState()),
            horizontalArrangement = Arrangement.spacedBy(6.dp),
            verticalAlignment = Alignment.CenterVertically,
          ) {
            openTabs.forEach { tab ->
              val selected = tab.fileId == activeTab?.fileId
              Surface(
                onClick = { onSelectTab(tab.fileId) },
                shape = RoundedCornerShape(8.dp),
                color = if (selected) ocongColors.ideBgCanvas else ocongColors.ideBgPanel,
                border = BorderStroke(1.dp, if (selected) ocongColors.accent else ocongColors.ideBorder),
                modifier = Modifier.heightIn(min = barTouchMinHeight).testTag("editor_tab_${tab.path}"),
              ) {
                Row(
                  modifier = Modifier.padding(start = 10.dp, end = 2.dp),
                  verticalAlignment = Alignment.CenterVertically,
                  horizontalArrangement = Arrangement.spacedBy(6.dp),
                ) {
                  Text(
                    text = tab.path.substringAfterLast('/'),
                    style = MaterialTheme.typography.labelMedium,
                    fontWeight = if (selected) FontWeight.Bold else FontWeight.Medium,
                    color = if (selected) ocongColors.textPrimary else ocongColors.textSecondary,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                  )
                  if (tab.isDirty) {
                    Box(modifier = Modifier.size(7.dp).background(ocongColors.warning, CircleShape))
                  }
                  IconButton(
                    onClick = { onCloseTab(tab.fileId) },
                    modifier = Modifier.size(if (isCompactVertical) 30.dp else 36.dp),
                  ) {
                    Icon(
                      Icons.Filled.Close,
                      contentDescription = "Tutup tab ${tab.path}",
                      tint = ocongColors.textMuted,
                      modifier = Modifier.size(14.dp),
                    )
                  }
                }
              }
            }
          }

          if (onCloseOtherTabs != null || onReopenClosedTab != null) {
            Box {
              IconButton(
                onClick = { tabActionsMenuOpen = true },
                modifier = Modifier.size(barTouchMinHeight).testTag("editor_tab_actions_button"),
              ) {
                Icon(
                  Icons.Filled.MoreHoriz,
                  contentDescription = "Aksi tab editor",
                  tint = ocongColors.textSecondary,
                  modifier = Modifier.size(18.dp),
                )
              }
              DropdownMenu(expanded = tabActionsMenuOpen, onDismissRequest = { tabActionsMenuOpen = false }) {
                if (onCloseOtherTabs != null) {
                  DropdownMenuItem(
                    text = { Text("Tutup Tab Lain") },
                    enabled = activeTab != null && openTabs.size > 1,
                    onClick = {
                      tabActionsMenuOpen = false
                      activeTab?.let { onCloseOtherTabs(it.fileId) }
                    },
                    modifier = Modifier.testTag("editor_close_other_tabs"),
                  )
                }
                if (onReopenClosedTab != null) {
                  DropdownMenuItem(
                    text = { Text("Buka Kembali Tab Ditutup") },
                    enabled = canReopenClosedTab,
                    onClick = {
                      tabActionsMenuOpen = false
                      onReopenClosedTab()
                    },
                    modifier = Modifier.testTag("editor_reopen_closed_tab"),
                  )
                }
              }
            }
          }
        }
        HorizontalDivider(color = ocongColors.ideBorder)
      }

      if (activeTab == null) {
        Box(modifier = Modifier.weight(1f).fillMaxWidth().padding(20.dp), contentAlignment = Alignment.Center) {
          Text(
            text = "Pilih file dari Explorer untuk mulai mengedit kode.",
            style = MaterialTheme.typography.bodyMedium,
            color = ocongColors.textMuted,
          )
        }
      } else {
        val textFieldValue = activeController.currentValue(activeTab.fileId, activeTab.content)
        val canUndo = activeController.canUndo(activeTab.fileId)
        val canRedo = activeController.canRedo(activeTab.fileId)
        val foldRegions =
          remember(textFieldValue.text, activeTab.language) {
            detectCodeFoldRegions(textFieldValue.text, activeTab.language)
          }
        val foldedLines = activeController.foldedStartLines(activeTab.fileId)
        val hasActiveFolds = foldedLines.isNotEmpty()

        // Editor Toolbar: Nama file, Bahasa, Auto-save, Cari/Ganti, Set Entry, Salin, Unduh, Simpan, Fold, Undo/Redo, Settings, Tanya AI
        Row(
          modifier =
            Modifier
              .fillMaxWidth()
              .background(ocongColors.ideBgPanel)
              .horizontalScroll(rememberScrollState())
              .padding(horizontal = 6.dp, vertical = if (isCompactVertical) 2.dp else 4.dp),
          verticalAlignment = Alignment.CenterVertically,
          horizontalArrangement = Arrangement.spacedBy(5.dp),
        ) {
          // Nama file aktif + bahasa file
          Surface(
            shape = RoundedCornerShape(7.dp),
            color = ocongColors.ideBgHeader,
            border = BorderStroke(1.dp, ocongColors.ideBorder),
            modifier = Modifier.heightIn(min = barTouchMinHeight),
          ) {
            Row(
              modifier = Modifier.padding(horizontal = 8.dp, vertical = 4.dp),
              verticalAlignment = Alignment.CenterVertically,
              horizontalArrangement = Arrangement.spacedBy(6.dp),
            ) {
              Text(
                text = activeTab.path,
                fontFamily = JetBrainsMonoFamily,
                style = MaterialTheme.typography.labelSmall,
                fontWeight = FontWeight.SemiBold,
                color = ocongColors.textPrimary,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
                modifier = Modifier.widthIn(max = 170.dp).testTag("editor_active_filename"),
              )
              Surface(
                shape = RoundedCornerShape(4.dp),
                color = ocongColors.indigoActiveBg,
              ) {
                Text(
                  text = activeTab.language.uppercase(),
                  style = MaterialTheme.typography.labelSmall,
                  fontWeight = FontWeight.Bold,
                  color = ocongColors.accent,
                  modifier = Modifier.padding(horizontal = 5.dp, vertical = 1.dp).testTag("editor_active_language"),
                )
              }
            }
          }

          // Auto-save toggle
          if (onToggleAutosave != null) {
            Surface(
              onClick = onToggleAutosave,
              shape = RoundedCornerShape(7.dp),
              color = if (autosaveEnabled) ocongColors.emeraldBg else ocongColors.ideBgHeader,
              border = BorderStroke(1.dp, if (autosaveEnabled) ocongColors.emerald else ocongColors.ideBorder),
              modifier = Modifier.heightIn(min = barTouchMinHeight).testTag("editor_autosave_toggle"),
            ) {
              Box(contentAlignment = Alignment.Center, modifier = Modifier.padding(horizontal = 8.dp)) {
                Text(
                  text = if (autosaveEnabled) "Auto-save ON" else "Auto-save OFF",
                  style = MaterialTheme.typography.labelSmall,
                  fontWeight = FontWeight.SemiBold,
                  color = if (autosaveEnabled) ocongColors.emerald else ocongColors.textSecondary,
                  maxLines = 1,
                )
              }
            }
          }

          // Cari/Ganti
          IconButton(
            onClick = { activeController.findVisible = !activeController.findVisible },
            modifier = Modifier.size(barTouchMinHeight).testTag("editor_find_toggle"),
          ) {
            Icon(
              Icons.Filled.FindReplace,
              contentDescription = "Cari dan ganti teks",
              tint = if (activeController.findVisible) ocongColors.accent else ocongColors.textSecondary,
              modifier = Modifier.size(18.dp),
            )
          }

          // Set Entry
          if (onSetEntryFile != null) {
            Surface(
              onClick = { onSetEntryFile(activeTab.path) },
              shape = RoundedCornerShape(7.dp),
              color = if (isEntryFile) ocongColors.emeraldBg else ocongColors.ideBgHeader,
              border = BorderStroke(1.dp, if (isEntryFile) ocongColors.emerald else ocongColors.ideBorder),
              modifier = Modifier.heightIn(min = barTouchMinHeight).testTag("editor_set_entry_button"),
            ) {
              Row(
                modifier = Modifier.padding(horizontal = 8.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(4.dp),
              ) {
                Icon(
                  Icons.Filled.Flag,
                  contentDescription = "Set Entry",
                  tint = if (isEntryFile) ocongColors.emerald else ocongColors.textSecondary,
                  modifier = Modifier.size(15.dp),
                )
                Text(
                  text = if (isEntryFile) "Entry" else "Set Entry",
                  style = MaterialTheme.typography.labelSmall,
                  color = if (isEntryFile) ocongColors.emerald else ocongColors.textPrimary,
                  maxLines = 1,
                )
              }
            }
          }

          // Salin isi file
          Surface(
            onClick = {
              clipboardManager.setText(AnnotatedString(activeTab.content))
              onCopyWholeFile?.invoke(activeTab)
            },
            shape = RoundedCornerShape(7.dp),
            color = ocongColors.ideBgHeader,
            border = BorderStroke(1.dp, ocongColors.ideBorder),
            modifier = Modifier.heightIn(min = barTouchMinHeight).testTag("editor_copy_file_button"),
          ) {
            Row(
              modifier = Modifier.padding(horizontal = 8.dp),
              verticalAlignment = Alignment.CenterVertically,
              horizontalArrangement = Arrangement.spacedBy(4.dp),
            ) {
              Icon(Icons.Filled.ContentCopy, contentDescription = "Salin", tint = ocongColors.textSecondary, modifier = Modifier.size(15.dp))
              if (!isCompactWidth) {
                Text("Salin", style = MaterialTheme.typography.labelSmall, color = ocongColors.textPrimary, maxLines = 1)
              }
            }
          }

          // Unduh file aktif
          Surface(
            onClick = {
              if (onDownloadActiveFile != null) {
                onDownloadActiveFile(activeTab)
              } else {
                pendingDownloadTab = activeTab
                runCatching { createFileLauncher.launch(activeTab.path.substringAfterLast('/')) }
              }
            },
            shape = RoundedCornerShape(7.dp),
            color = ocongColors.ideBgHeader,
            border = BorderStroke(1.dp, ocongColors.ideBorder),
            modifier = Modifier.heightIn(min = barTouchMinHeight).testTag("editor_download_file_button"),
          ) {
            Row(
              modifier = Modifier.padding(horizontal = 8.dp),
              verticalAlignment = Alignment.CenterVertically,
              horizontalArrangement = Arrangement.spacedBy(4.dp),
            ) {
              Icon(Icons.Filled.Download, contentDescription = "Unduh", tint = ocongColors.textSecondary, modifier = Modifier.size(15.dp))
              if (!isCompactWidth) {
                Text("Unduh", style = MaterialTheme.typography.labelSmall, color = ocongColors.textPrimary, maxLines = 1)
              }
            }
          }

          // Code Folding toggle all
          if (foldRegions.isNotEmpty()) {
            IconButton(
              onClick = {
                if (hasActiveFolds) activeController.expandAllFolds(activeTab.fileId)
                else activeController.collapseAllFolds(activeTab.fileId, foldRegions)
              },
              modifier = Modifier.size(barTouchMinHeight).testTag("editor_fold_toggle_button"),
            ) {
              Icon(
                imageVector = if (hasActiveFolds) Icons.Filled.UnfoldMore else Icons.Filled.UnfoldLess,
                contentDescription = if (hasActiveFolds) "Buka semua lipatan kode" else "Lipat semua blok kode",
                tint = if (hasActiveFolds) ocongColors.accent else ocongColors.textSecondary,
                modifier = Modifier.size(18.dp),
              )
            }
          }

          // Undo & Redo
          IconButton(
            onClick = {
              activeController.undo(activeTab.fileId, activeTab.content)?.let { next ->
                onContentChange(activeTab.fileId, next)
              }
            },
            enabled = canUndo,
            modifier = Modifier.size(barTouchMinHeight).testTag("editor_undo_button"),
          ) {
            Icon(
              Icons.AutoMirrored.Filled.Undo,
              contentDescription = "Undo",
              tint = if (canUndo) ocongColors.textPrimary else ocongColors.textMuted.copy(alpha = 0.45f),
              modifier = Modifier.size(18.dp),
            )
          }
          IconButton(
            onClick = {
              activeController.redo(activeTab.fileId, activeTab.content)?.let { next ->
                onContentChange(activeTab.fileId, next)
              }
            },
            enabled = canRedo,
            modifier = Modifier.size(barTouchMinHeight).testTag("editor_redo_button"),
          ) {
            Icon(
              Icons.AutoMirrored.Filled.Redo,
              contentDescription = "Redo",
              tint = if (canRedo) ocongColors.textPrimary else ocongColors.textMuted.copy(alpha = 0.45f),
              modifier = Modifier.size(18.dp),
            )
          }

          // Format Dokumen
          IconButton(
            onClick = {
              val formatted =
                formatWorkspaceCode(
                  text = textFieldValue.text,
                  language = activeTab.language,
                  tabSize = activeController.settings.tabSize,
                )
              if (formatted != textFieldValue.text) {
                activeController.applyExternalEditWithUndo(activeTab.fileId, activeTab.content, formatted)
                onContentChange(activeTab.fileId, formatted)
              }
            },
            modifier = Modifier.size(barTouchMinHeight).testTag("editor_format_button"),
          ) {
            Icon(
              Icons.Filled.FormatAlignLeft,
              contentDescription = "Format kode dokumen",
              tint = ocongColors.textSecondary,
              modifier = Modifier.size(18.dp),
            )
          }

          // Go to Line
          IconButton(
            onClick = { activeController.goToLineDialogVisible = true },
            modifier = Modifier.size(barTouchMinHeight).testTag("editor_goto_line_button"),
          ) {
            Icon(
              Icons.Filled.MyLocation,
              contentDescription = "Lompat ke baris",
              tint = ocongColors.textSecondary,
              modifier = Modifier.size(18.dp),
            )
          }

          // Settings
          IconButton(
            onClick = { activeController.settingsDialogVisible = true },
            modifier = Modifier.size(barTouchMinHeight).testTag("editor_settings_button"),
          ) {
            Icon(
              Icons.Filled.Tune,
              contentDescription = "Pengaturan editor kode",
              tint = ocongColors.textSecondary,
              modifier = Modifier.size(18.dp),
            )
          }

          if (onAskAiWithActiveFile != null) {
            OutlinedButton(
              onClick = { onAskAiWithActiveFile(activeTab.path) },
              contentPadding = PaddingValues(horizontal = if (isCompactWidth || isCompactVertical) 8.dp else 12.dp),
              modifier = Modifier.heightIn(min = barTouchMinHeight).testTag("editor_ask_ai_button"),
            ) {
              Icon(Icons.Filled.AutoAwesome, contentDescription = null, modifier = Modifier.size(16.dp), tint = ocongColors.accent)
              if (!isCompactWidth) {
                Spacer(modifier = Modifier.width(4.dp))
                Text("Tanya AI", maxLines = 1)
              }
            }
          }

          // Simpan manual
          Surface(
            onClick = { onSaveFile(activeTab.fileId) },
            enabled = !isSaving,
            shape = RoundedCornerShape(8.dp),
            color = if (activeTab.isDirty) ocongColors.accent else ocongColors.bgElevated,
            border = BorderStroke(1.dp, if (activeTab.isDirty) ocongColors.accent else ocongColors.ideBorder),
            modifier = Modifier.heightIn(min = barTouchMinHeight).testTag("editor_save_button"),
          ) {
            Row(
              modifier = Modifier.padding(horizontal = if (isCompactWidth) 8.dp else 12.dp),
              verticalAlignment = Alignment.CenterVertically,
              horizontalArrangement = Arrangement.spacedBy(5.dp),
            ) {
              Icon(
                Icons.Filled.Save,
                contentDescription = "Simpan file",
                tint = if (activeTab.isDirty) MaterialTheme.colorScheme.onPrimary else ocongColors.textSecondary,
                modifier = Modifier.size(16.dp),
              )
              Text(
                text =
                  when {
                    isSaving -> "Menyimpan..."
                    activeTab.isDirty -> "Simpan*"
                    else -> "Tersimpan"
                  },
                style = MaterialTheme.typography.labelMedium,
                maxLines = 1,
                color = if (activeTab.isDirty) MaterialTheme.colorScheme.onPrimary else ocongColors.textSecondary,
              )
            }
          }
        }
        HorizontalDivider(color = ocongColors.ideBorder)

        // Breadcrumbs + Ln/Col + Symbol Outline + Problems Badge
        val cursorLineCol =
          remember(textFieldValue.text, textFieldValue.selection.start) {
            val starts = ArrayList<Int>(64).apply { add(0) }
            for (idx in textFieldValue.text.indices) {
              if (textFieldValue.text[idx] == '\n') starts.add(idx + 1)
            }
            offsetToLineColumn(starts.toIntArray(), textFieldValue.selection.start)
          }
        val fileMeta =
          remember(activeTab.path, textFieldValue.text, activeTab.language) {
            CodebaseIntelEngine.extractFileMetadata(
              WorkspaceFileEntry(activeTab.path, textFieldValue.text, activeTab.language),
            )
          }
        val activeFileProblems =
          remember(problems, activeTab.path) {
            problems.filter { it.filePath == activeTab.path }
          }
        val totalErrors = remember(problems) { problems.count { it.severity == DiagnosticSeverity.ERROR } }
        val totalWarnings = remember(problems) { problems.count { it.severity == DiagnosticSeverity.WARNING } }

        if (!isUltraShortIme) {
          Row(
            modifier =
              Modifier
                .fillMaxWidth()
                .background(ocongColors.ideBgHeader)
                .horizontalScroll(rememberScrollState())
                .padding(horizontal = 8.dp, vertical = 3.dp)
                .testTag("editor_breadcrumbs_bar"),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(8.dp),
          ) {
            Text(
              text = activeTab.path.replace("/", " > "),
              fontFamily = JetBrainsMonoFamily,
              style = MaterialTheme.typography.labelSmall,
              color = ocongColors.textSecondary,
              maxLines = 1,
            )
            Surface(
              shape = RoundedCornerShape(4.dp),
              color = ocongColors.ideBgPanel,
            ) {
              Text(
                text = "Ln ${cursorLineCol.first}, Col ${cursorLineCol.second} • ${activeController.settings.tabSize} sp",
                fontFamily = JetBrainsMonoFamily,
                style = MaterialTheme.typography.labelSmall,
                color = ocongColors.textMuted,
                modifier = Modifier.padding(horizontal = 6.dp, vertical = 2.dp).testTag("editor_cursor_position"),
              )
            }
            if (fileMeta.symbols.isNotEmpty()) {
              Box {
                Surface(
                  onClick = { symbolOutlineOpen = true },
                  shape = RoundedCornerShape(5.dp),
                  color = ocongColors.ideBgPanel,
                  border = BorderStroke(1.dp, ocongColors.ideBorder),
                  modifier = Modifier.testTag("editor_symbol_outline_button"),
                ) {
                  Row(
                    modifier = Modifier.padding(horizontal = 6.dp, vertical = 2.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(4.dp),
                  ) {
                    Icon(Icons.Filled.FormatListBulleted, contentDescription = "Outline simbol", tint = ocongColors.accent, modifier = Modifier.size(13.dp))
                    Text("Simbol (${fileMeta.symbols.size})", style = MaterialTheme.typography.labelSmall, color = ocongColors.textPrimary)
                  }
                }
                DropdownMenu(expanded = symbolOutlineOpen, onDismissRequest = { symbolOutlineOpen = false }) {
                  fileMeta.symbols.take(25).forEach { sym ->
                    DropdownMenuItem(
                      text = {
                        Text("${sym.kind}: ${sym.name} (Ln ${sym.line})", fontFamily = JetBrainsMonoFamily)
                      },
                      onClick = {
                        symbolOutlineOpen = false
                        activeController.jumpToLineColumn(
                          fileId = activeTab.fileId,
                          externalContent = activeTab.content,
                          lineOneBased = sym.line,
                          columnOneBased = 1,
                          regions = foldRegions,
                        )
                      },
                    )
                  }
                }
              }
            }
            if (onOpenProblemsPanel != null) {
              val hasErr = totalErrors > 0 || activeFileProblems.any { it.severity == DiagnosticSeverity.ERROR }
              val hasWarn = totalWarnings > 0 || activeFileProblems.any { it.severity == DiagnosticSeverity.WARNING }
              Surface(
                onClick = onOpenProblemsPanel,
                shape = RoundedCornerShape(5.dp),
                color =
                  when {
                    hasErr -> ocongColors.dangerBg
                    hasWarn -> ocongColors.warningBg
                    else -> ocongColors.emeraldBg
                  },
                border =
                  BorderStroke(
                    1.dp,
                    when {
                      hasErr -> ocongColors.danger.copy(alpha = 0.55f)
                      hasWarn -> ocongColors.warning.copy(alpha = 0.55f)
                      else -> ocongColors.emerald.copy(alpha = 0.45f)
                    },
                  ),
                modifier = Modifier.testTag("editor_problems_badge"),
              ) {
                Row(
                  modifier = Modifier.padding(horizontal = 6.dp, vertical = 2.dp),
                  verticalAlignment = Alignment.CenterVertically,
                  horizontalArrangement = Arrangement.spacedBy(4.dp),
                ) {
                  Icon(
                    Icons.Filled.BugReport,
                    contentDescription = "Buka panel Problems",
                    tint =
                      when {
                        hasErr -> ocongColors.danger
                        hasWarn -> ocongColors.warning
                        else -> ocongColors.emerald
                      },
                    modifier = Modifier.size(13.dp),
                  )
                  Text(
                    text = if (problems.isEmpty()) "0 Problems" else "${totalErrors}E ${totalWarnings}W",
                    style = MaterialTheme.typography.labelSmall,
                    fontWeight = FontWeight.SemiBold,
                    color =
                      when {
                        hasErr -> ocongColors.danger
                        hasWarn -> ocongColors.warning
                        else -> ocongColors.emerald
                      },
                  )
                }
              }
            }
          }
          HorizontalDivider(color = ocongColors.ideBorder)
        }

        // CSS Inline Color Swatch Strip & Picker Trigger (CSS / SCSS / SASS / HTML)
        val cssColorTokens =
          remember(textFieldValue.text, activeTab.language, projectFiles) {
            parseCssColorTokens(
              content = textFieldValue.text,
              language = activeTab.language,
              allFiles = projectFiles,
            )
          }
        val isColorAwareFile =
          activeTab.language.lowercase() in setOf("css", "scss", "sass", "html", "htm", "vue", "svelte")
        if (isColorAwareFile && !isUltraShortIme) {
          Row(
            modifier =
              Modifier
                .fillMaxWidth()
                .background(ocongColors.ideBgPanel)
                .horizontalScroll(rememberScrollState())
                .padding(horizontal = 8.dp, vertical = 3.dp)
                .testTag("editor_css_colors_strip"),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(6.dp),
          ) {
            Surface(
              onClick = { colorPickerTarget = 0xFF6366F1.toInt() to null },
              shape = RoundedCornerShape(6.dp),
              color = ocongColors.indigoActiveBg,
              border = BorderStroke(1.dp, ocongColors.accent),
              modifier = Modifier.testTag("editor_open_css_color_picker"),
            ) {
              Row(
                modifier = Modifier.padding(horizontal = 7.dp, vertical = 3.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(4.dp),
              ) {
                Icon(Icons.Filled.ColorLens, contentDescription = "Pemilih Warna CSS", tint = ocongColors.accent, modifier = Modifier.size(14.dp))
                Text("Warna CSS", style = MaterialTheme.typography.labelSmall, color = ocongColors.textPrimary)
              }
            }
            cssColorTokens.take(18).forEachIndexed { idx, token ->
              Surface(
                onClick = { colorPickerTarget = token.colorArgb to token },
                shape = RoundedCornerShape(6.dp),
                color = ocongColors.ideBgHeader,
                border = BorderStroke(1.dp, ocongColors.ideBorder),
                modifier = Modifier.testTag("editor_css_color_swatch_$idx"),
              ) {
                Row(
                  modifier = Modifier.padding(horizontal = 6.dp, vertical = 3.dp),
                  verticalAlignment = Alignment.CenterVertically,
                  horizontalArrangement = Arrangement.spacedBy(5.dp),
                ) {
                  Box(
                    modifier =
                      Modifier
                        .size(13.dp)
                        .background(Color(token.colorArgb), RoundedCornerShape(3.dp)),
                  )
                  Text(
                    text = token.rawText.take(22),
                    fontFamily = JetBrainsMonoFamily,
                    style = MaterialTheme.typography.labelSmall,
                    color = ocongColors.textSecondary,
                    maxLines = 1,
                  )
                }
              }
            }
          }
          HorizontalDivider(color = ocongColors.ideBorder)
        }

        // Adaptive Find & Replace Bar
        AnimatedVisibility(visible = activeController.findVisible) {
          val findQuery = activeController.findQuery
          val replaceQuery = activeController.replaceQuery
          val matchCount =
            remember(activeTab.content, findQuery) {
              if (findQuery.isBlank()) 0
              else Regex(Regex.escape(findQuery), RegexOption.IGNORE_CASE).findAll(activeTab.content).count()
            }
          val performReplaceOne: () -> Unit = {
            if (findQuery.isNotEmpty()) {
              val idx = activeTab.content.indexOf(findQuery, ignoreCase = true)
              if (idx >= 0) {
                val updated =
                  activeTab.content.substring(0, idx) +
                    replaceQuery +
                    activeTab.content.substring(idx + findQuery.length)
                activeController.applyExternalEditWithUndo(activeTab.fileId, activeTab.content, updated)
                onContentChange(activeTab.fileId, updated)
              }
            }
          }
          val performReplaceAll: () -> Unit = {
            if (findQuery.isNotEmpty()) {
              val updated =
                Regex(Regex.escape(findQuery), RegexOption.IGNORE_CASE)
                  .replace(activeTab.content, Regex.escapeReplacement(replaceQuery))
              activeController.applyExternalEditWithUndo(activeTab.fileId, activeTab.content, updated)
              onContentChange(activeTab.fileId, updated)
            }
          }

          Column(
            modifier =
              Modifier
                .fillMaxWidth()
                .background(ocongColors.bgElevated)
                .padding(horizontal = 10.dp, vertical = 6.dp)
                .testTag("editor_find_replace_bar"),
            verticalArrangement = Arrangement.spacedBy(6.dp),
          ) {
            if (this@BoxWithConstraints.maxWidth >= 560.dp) {
              Row(
                modifier = Modifier.fillMaxWidth(),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(8.dp),
              ) {
                OutlinedTextField(
                  value = findQuery,
                  onValueChange = { activeController.findQuery = it },
                  placeholder = { OcongPlaceholderText(stringResource(R.string.placeholder_editor_find)) },
                  singleLine = true,
                  modifier = Modifier.weight(1f).testTag("editor_find_input"),
                )
                Text(
                  text = if (findQuery.isBlank()) "0" else "$matchCount",
                  style = MaterialTheme.typography.labelSmall,
                  color = ocongColors.textSecondary,
                )
                OutlinedTextField(
                  value = replaceQuery,
                  onValueChange = { activeController.replaceQuery = it },
                  placeholder = { OcongPlaceholderText(stringResource(R.string.placeholder_editor_replace)) },
                  singleLine = true,
                  modifier = Modifier.weight(1f).testTag("editor_replace_input"),
                )
                OutlinedButton(
                  onClick = performReplaceOne,
                  enabled = findQuery.isNotEmpty() && matchCount > 0,
                  modifier = Modifier.heightIn(min = 44.dp).testTag("editor_replace_one_button"),
                ) { Text("Ganti") }
                OutlinedButton(
                  onClick = performReplaceAll,
                  enabled = findQuery.isNotEmpty() && matchCount > 0,
                  modifier = Modifier.heightIn(min = 44.dp).testTag("editor_replace_all_button"),
                ) { Text("Semua") }
              }
            } else {
              Row(
                modifier = Modifier.fillMaxWidth(),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(8.dp),
              ) {
                OutlinedTextField(
                  value = findQuery,
                  onValueChange = { activeController.findQuery = it },
                  placeholder = { OcongPlaceholderText(stringResource(R.string.placeholder_editor_find)) },
                  singleLine = true,
                  modifier = Modifier.weight(1f).testTag("editor_find_input"),
                )
                Text(
                  text = if (findQuery.isBlank()) "0" else "$matchCount cocok",
                  style = MaterialTheme.typography.labelSmall,
                  color = ocongColors.textSecondary,
                )
              }
              Row(
                modifier = Modifier.fillMaxWidth(),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(8.dp),
              ) {
                OutlinedTextField(
                  value = replaceQuery,
                  onValueChange = { activeController.replaceQuery = it },
                  placeholder = { OcongPlaceholderText(stringResource(R.string.placeholder_editor_replace)) },
                  singleLine = true,
                  modifier = Modifier.weight(1f).testTag("editor_replace_input"),
                )
                OutlinedButton(
                  onClick = performReplaceOne,
                  enabled = findQuery.isNotEmpty() && matchCount > 0,
                  modifier = Modifier.heightIn(min = 44.dp).testTag("editor_replace_one_button"),
                ) { Text("Ganti") }
                OutlinedButton(
                  onClick = performReplaceAll,
                  enabled = findQuery.isNotEmpty() && matchCount > 0,
                  modifier = Modifier.heightIn(min = 44.dp).testTag("editor_replace_all_button"),
                ) { Text("Semua") }
              }
            }
          }
          HorizontalDivider(color = ocongColors.ideBorder)
        }

        // Main Code Editor Viewport (with Code Folding + Syntax Highlighting + Line Numbers)
        val editorSettings = activeController.settings
        val vScroll = rememberScrollState()
        val hScroll = rememberScrollState()
        var textLayoutResult by remember(activeTab.fileId) { mutableStateOf<TextLayoutResult?>(null) }

        val foldResult =
          remember(textFieldValue.text, foldedLines, foldRegions) {
            computeFoldTransformation(
              text = textFieldValue.text,
              foldedStartLines = foldedLines,
              regions = foldRegions,
            )
          }
        val foldStartSet = remember(foldRegions) { foldRegions.map { it.startLine }.toSet() }
        val visibleLines = foldResult.visibleOriginalLines
        val fontSize = editorSettings.fontSizeSp.sp
        val lineHeight = (editorSettings.fontSizeSp + 7).sp
        val lineHeightDp = with(density) { lineHeight.toDp() }
        val codeStyle =
          TextStyle(
            fontFamily = JetBrainsMonoFamily,
            fontSize = fontSize,
            lineHeight = lineHeight,
            color = ocongColors.textPrimary,
          )
        val matchedBrackets =
          remember(textFieldValue.text, textFieldValue.selection.start) {
            findMatchingBrackets(textFieldValue.text, textFieldValue.selection.start)
          }
        val visualTransformation =
          remember(
            editorSettings.syntaxHighlighting,
            activeTab.language,
            isDarkTheme,
            matchedBrackets,
            foldResult,
          ) {
            VisualTransformation { _ ->
              val highlighted =
                if (editorSettings.syntaxHighlighting) {
                  CodeHighlighter.highlight(
                    code = foldResult.transformedText,
                    language = activeTab.language,
                    isDark = isDarkTheme,
                    matchedBrackets = if (foldedLines.isEmpty()) matchedBrackets else null,
                  )
                } else {
                  AnnotatedString(foldResult.transformedText)
                }
              TransformedText(highlighted, foldResult.offsetMapping)
            }
          }

        val completions =
          remember(textFieldValue.text, textFieldValue.selection.start, activeTab.language, projectFiles) {
            suggestCompletions(
              text = textFieldValue.text,
              cursorOffset = textFieldValue.selection.start,
              language = activeTab.language,
              projectFilePaths = projectFiles.map { it.path },
            )
          }
        val textMeasurer = rememberTextMeasurer()
        val tabStepPx =
          remember(editorSettings.fontSizeSp, editorSettings.tabSize, codeStyle) {
            val measured =
              textMeasurer.measure(
                text = " ".repeat(editorSettings.tabSize.coerceIn(2, 8)),
                style = codeStyle,
              )
            measured.size.width.toFloat().coerceAtLeast(12f)
          }

        BoxWithConstraints(
          modifier =
            Modifier
              .weight(1f)
              .fillMaxWidth()
              .pointerInput(activeTab.fileId) {
                awaitEachGesture {
                  awaitFirstDown(requireUnconsumed = false)
                  do {
                    val event = awaitPointerEvent()
                    val pressedCount = event.changes.count { it.pressed }
                    if (pressedCount >= 2) {
                      val zoom = event.calculateZoom()
                      if (zoom != 1f && (zoom > 1.04f || zoom < 0.96f)) {
                        activeController.scaleFont(zoom)
                        event.changes.forEach { it.consume() }
                      }
                    }
                  } while (event.changes.any { it.pressed })
                }
              },
        ) {
          val viewportHeight = maxHeight
          val viewportHeightPx = with(density) { maxHeight.roundToPx() }
          val viewportWidthPx = with(density) { maxWidth.roundToPx() }
          val minEditorAreaHeight = (viewportHeight - 12.dp).coerceAtLeast(36.dp)

          // Auto-scroll active cursor into visible area when typing, jumping to line, or opening keyboard
          LaunchedEffect(
            textFieldValue.selection,
            textFieldValue.text.length,
            isImeVisible,
            viewportHeightPx,
            activeController.scrollToCursorRequest,
          ) {
            val layout = textLayoutResult ?: return@LaunchedEffect
            val rawOffset = textFieldValue.selection.end.coerceIn(0, textFieldValue.text.length)
            val transOffset =
              foldResult.offsetMapping
                .originalToTransformed(rawOffset)
                .coerceIn(0, layout.layoutInput.text.length)
            val rect = layout.getCursorRect(transOffset)
            val marginPx = with(density) { 28.dp.roundToPx() }
            val currentTop = vScroll.value
            val currentBottom = currentTop + viewportHeightPx
            if (rect.bottom + marginPx > currentBottom) {
              val targetY = (rect.bottom + marginPx - viewportHeightPx).roundToInt().coerceAtLeast(0)
              vScroll.animateScrollTo(targetY)
            } else if (rect.top - marginPx < currentTop) {
              val targetY = (rect.top - marginPx).roundToInt().coerceAtLeast(0)
              vScroll.animateScrollTo(targetY)
            }
            if (!editorSettings.wordWrap && viewportWidthPx > 0) {
              val gutterReserve = with(density) { if (editorSettings.showLineNumbers) 64.dp.roundToPx() else 16.dp.roundToPx() }
              val visibleCodeWidth = (viewportWidthPx - gutterReserve).coerceAtLeast(80)
              val currentLeft = hScroll.value
              val currentRight = currentLeft + visibleCodeWidth
              if (rect.right + marginPx > currentRight) {
                hScroll.animateScrollTo((rect.right + marginPx - visibleCodeWidth).roundToInt().coerceAtLeast(0))
              } else if (rect.left - marginPx < currentLeft) {
                hScroll.animateScrollTo((rect.left - marginPx).roundToInt().coerceAtLeast(0))
              }
            }
          }

          Row(
            modifier =
              Modifier
                .fillMaxSize()
                .verticalScroll(vScroll)
                .padding(vertical = 4.dp),
          ) {
            if (editorSettings.showLineNumbers) {
              if (!editorSettings.wordWrap && visibleLines.size <= 350 && foldStartSet.isNotEmpty()) {
                Column(
                  modifier =
                    Modifier
                      .background(ocongColors.ideBgPanel)
                      .padding(horizontal = if (isCompactWidth) 6.dp else 8.dp, vertical = 4.dp),
                ) {
                  visibleLines.forEach { origIdx ->
                    val isFoldable = origIdx in foldStartSet
                    val isFolded = origIdx in foldedLines
                    Row(
                      modifier =
                        Modifier
                          .heightIn(min = lineHeightDp, max = lineHeightDp)
                          .then(
                            if (isFoldable) {
                              Modifier
                                .clickable { activeController.toggleFold(activeTab.fileId, origIdx) }
                                .testTag("fold_gutter_${origIdx + 1}")
                            } else {
                              Modifier
                            },
                          ),
                      verticalAlignment = Alignment.CenterVertically,
                      horizontalArrangement = Arrangement.spacedBy(3.dp),
                    ) {
                      Text(
                        text = "${origIdx + 1}",
                        style = codeStyle.copy(color = ocongColors.textMuted),
                      )
                      Text(
                        text =
                          when {
                            isFolded -> "▸"
                            isFoldable -> "▾"
                            else -> " "
                          },
                        style = codeStyle.copy(color = if (isFoldable) ocongColors.accent else ocongColors.textMuted),
                      )
                    }
                  }
                }
              } else {
                val gutterText =
                  remember(visibleLines) {
                    visibleLines.joinToString("\n") { (it + 1).toString() }
                  }
                Text(
                  text = gutterText,
                  style = codeStyle.copy(color = ocongColors.textMuted),
                  modifier =
                    Modifier
                      .background(ocongColors.ideBgPanel)
                      .padding(horizontal = if (isCompactWidth) 8.dp else 10.dp, vertical = 4.dp),
                )
              }
            }

            Box(
              modifier =
                Modifier
                  .weight(1f)
                  .then(if (editorSettings.wordWrap) Modifier else Modifier.horizontalScroll(hScroll))
                  .padding(horizontal = 10.dp, vertical = 4.dp)
                  .drawBehind {
                    val layout = textLayoutResult ?: return@drawBehind
                    val transformedLen = layout.layoutInput.text.length
                    if (editorSettings.highlightActiveLine) {
                      val rawCursor = textFieldValue.selection.end.coerceIn(0, textFieldValue.text.length)
                      val transCursor = foldResult.offsetMapping.originalToTransformed(rawCursor).coerceIn(0, transformedLen)
                      val cursorLine = layout.getLineForOffset(transCursor)
                      val top = layout.getLineTop(cursorLine)
                      val bottom = layout.getLineBottom(cursorLine)
                      drawRect(
                        color = ocongColors.accent.copy(alpha = if (isDarkTheme) 0.11f else 0.08f),
                        topLeft = Offset(0f, top),
                        size = Size(size.width, (bottom - top).coerceAtLeast(1f)),
                      )
                    }
                    if (editorSettings.showIndentGuides && tabStepPx > 0f && !editorSettings.wordWrap) {
                      val visibleRawLines = foldResult.transformedText.split('\n')
                      val guideColor = ocongColors.ideBorder.copy(alpha = 0.55f)
                      val tabChars = editorSettings.tabSize.coerceIn(2, 8)
                      val maxLineCount = minOf(visibleRawLines.size, layout.lineCount)
                      for (lineIdx in 0 until maxLineCount) {
                        val lineStr = visibleRawLines[lineIdx]
                        val leadingSpaces = lineStr.takeWhile { it == ' ' }.length
                        val levels = leadingSpaces / tabChars
                        if (levels > 0) {
                          val yTop = layout.getLineTop(lineIdx)
                          val yBottom = layout.getLineBottom(lineIdx)
                          for (lvl in 1..levels) {
                            val x = lvl * tabStepPx
                            if (x < size.width) {
                              drawLine(
                                color = guideColor,
                                start = Offset(x, yTop),
                                end = Offset(x, yBottom),
                                strokeWidth = 1.dp.toPx(),
                              )
                            }
                          }
                        }
                      }
                    }
                  },
            ) {
              BasicTextField(
                value = textFieldValue,
                onValueChange = { next ->
                  val updatedText =
                    activeController.onUserValueChange(
                      fileId = activeTab.fileId,
                      externalContent = activeTab.content,
                      rawNext = next,
                    )
                  if (updatedText != activeTab.content) {
                    onContentChange(activeTab.fileId, updatedText)
                  }
                },
                onTextLayout = { textLayoutResult = it },
                textStyle = codeStyle,
                visualTransformation = visualTransformation,
                cursorBrush = SolidColor(ocongColors.accent),
                decorationBox = { innerTextField ->
                  Box(modifier = Modifier.fillMaxWidth()) {
                    if (textFieldValue.text.isEmpty()) {
                      Text(
                        text = stringResource(R.string.placeholder_editor_code),
                        style = codeStyle.copy(color = ocongColors.textMuted),
                        maxLines = 2,
                        overflow = TextOverflow.Ellipsis,
                      )
                    }
                    innerTextField()
                  }
                },
                modifier =
                  Modifier
                    .focusRequester(editorFocusRequester)
                    .then(
                      if (editorSettings.wordWrap) Modifier.fillMaxWidth()
                      else Modifier.widthIn(min = 420.dp).fillMaxWidth(),
                    )
                    .heightIn(min = minEditorAreaHeight)
                    .testTag("workspace_code_editor_input"),
              )
            }
          }
        }

        // Inline IntelliSense / Emmet Autocomplete Bar
        if (completions != null && completions.items.isNotEmpty()) {
          HorizontalDivider(color = ocongColors.ideBorder)
          Row(
            modifier =
              Modifier
                .fillMaxWidth()
                .background(ocongColors.bgElevated)
                .horizontalScroll(rememberScrollState())
                .padding(horizontal = 6.dp, vertical = 3.dp)
                .testTag("editor_completion_bar"),
            horizontalArrangement = Arrangement.spacedBy(6.dp),
            verticalAlignment = Alignment.CenterVertically,
          ) {
            completions.items.forEach { item ->
              Surface(
                onClick = {
                  val updated =
                    activeController.replaceRange(
                      fileId = activeTab.fileId,
                      externalContent = activeTab.content,
                      rangeStart = completions.tokenStart,
                      rangeEnd = completions.tokenEnd,
                      replacement = item.insertText,
                      cursorBackOffset = item.cursorBackOffset,
                    )
                  onContentChange(activeTab.fileId, updated)
                  editorFocusRequester.requestFocus()
                },
                shape = RoundedCornerShape(8.dp),
                color = if (item.isEmmet) ocongColors.indigoActiveBg else ocongColors.bgInput,
                border = BorderStroke(1.dp, if (item.isEmmet) ocongColors.accent else ocongColors.ideBorder),
                modifier = Modifier.heightIn(min = 34.dp).testTag("completion_item_${item.label}"),
              ) {
                Row(
                  modifier = Modifier.padding(horizontal = 8.dp, vertical = 4.dp),
                  verticalAlignment = Alignment.CenterVertically,
                  horizontalArrangement = Arrangement.spacedBy(4.dp),
                ) {
                  Text(
                    text = item.kind.uppercase(),
                    style = MaterialTheme.typography.labelSmall,
                    color = ocongColors.accent,
                    fontWeight = FontWeight.Bold,
                  )
                  Text(
                    text = item.label,
                    fontFamily = JetBrainsMonoFamily,
                    style = MaterialTheme.typography.labelMedium,
                    color = ocongColors.textPrimary,
                  )
                }
              }
            }
          }
        }

        // Mobile Coding Symbol Toolbar (positioned directly above Android keyboard / editor bottom)
        if (activeController.symbolToolbarVisible) {
          HorizontalDivider(color = ocongColors.ideBorder)
          Row(
            modifier =
              Modifier
                .fillMaxWidth()
                .background(ocongColors.ideBgHeader)
                .horizontalScroll(rememberScrollState())
                .padding(horizontal = 6.dp, vertical = 3.dp)
                .testTag("editor_mobile_symbol_toolbar"),
            horizontalArrangement = Arrangement.spacedBy(4.dp),
            verticalAlignment = Alignment.CenterVertically,
          ) {
            SymbolKeyButton(
              label = "Tab",
              tag = "symbol_key_tab",
              compact = isCompactVertical || isUltraShortIme,
              onClick = {
                val indentStr = " ".repeat(activeController.settings.tabSize.coerceIn(2, 8))
                val updated = activeController.insertAtCursor(activeTab.fileId, activeTab.content, indentStr)
                onContentChange(activeTab.fileId, updated)
                editorFocusRequester.requestFocus()
              },
            )
            IconKeyButton(
              icon = Icons.AutoMirrored.Filled.FormatIndentIncrease,
              description = "Indent baris aktif",
              tag = "symbol_key_indent",
              compact = isCompactVertical || isUltraShortIme,
              onClick = {
                val updated = activeController.indentCurrentLine(activeTab.fileId, activeTab.content)
                onContentChange(activeTab.fileId, updated)
                editorFocusRequester.requestFocus()
              },
            )
            MOBILE_CODING_SYMBOLS.forEach { symbol ->
              val backOffset =
                when (symbol) {
                  "{}" -> 1
                  else -> 0
                }
              SymbolKeyButton(
                label = symbol,
                tag = "symbol_key_$symbol",
                compact = isCompactVertical || isUltraShortIme,
                onClick = {
                  val updated =
                    activeController.insertAtCursor(
                      fileId = activeTab.fileId,
                      externalContent = activeTab.content,
                      snippet = symbol,
                      cursorBackOffset = backOffset,
                    )
                  onContentChange(activeTab.fileId, updated)
                  editorFocusRequester.requestFocus()
                },
              )
            }

            // Clipboard & Font Zoom Quick Tools
            IconKeyButton(
              icon = Icons.Filled.SelectAll,
              description = "Select All",
              tag = "editor_select_all_button",
              compact = isCompactVertical,
              onClick = {
                activeController.selectAll(activeTab.fileId, activeTab.content)
                editorFocusRequester.requestFocus()
              },
            )
            IconKeyButton(
              icon = Icons.Filled.ContentCopy,
              description = "Copy",
              tag = "editor_copy_button",
              compact = isCompactVertical,
              onClick = {
                val snippet = activeController.selectedTextOrCurrentLine(activeTab.fileId, activeTab.content)
                if (snippet.isNotEmpty()) {
                  clipboardManager.setText(AnnotatedString(snippet))
                }
              },
            )
            IconKeyButton(
              icon = Icons.Filled.ContentCut,
              description = "Cut",
              tag = "editor_cut_button",
              compact = isCompactVertical,
              onClick = {
                activeController.cutSelection(activeTab.fileId, activeTab.content)?.let { (cutText, nextFull) ->
                  clipboardManager.setText(AnnotatedString(cutText))
                  onContentChange(activeTab.fileId, nextFull)
                }
              },
            )
            IconKeyButton(
              icon = Icons.Filled.ContentPaste,
              description = "Paste",
              tag = "editor_paste_button",
              compact = isCompactVertical,
              onClick = {
                val clipText = clipboardManager.getText()?.text
                if (!clipText.isNullOrEmpty()) {
                  val updated = activeController.insertAtCursor(activeTab.fileId, activeTab.content, clipText)
                  onContentChange(activeTab.fileId, updated)
                }
                editorFocusRequester.requestFocus()
              },
            )
            SymbolKeyButton(
              label = "A-",
              tag = "editor_font_decrease_button",
              compact = isCompactVertical,
              onClick = { activeController.zoomOut() },
            )
            SymbolKeyButton(
              label = "A+",
              tag = "editor_font_increase_button",
              compact = isCompactVertical,
              onClick = { activeController.zoomIn() },
            )
          }
        }
      }
    }
  }

  if (activeController.settingsDialogVisible) {
    WorkspaceEditorSettingsDialog(
      settings = activeController.settings,
      onChange = { activeController.settings = it },
      onDismiss = { activeController.settingsDialogVisible = false },
    )
  }

  if (activeController.goToLineDialogVisible && activeTab != null) {
    val lineCount = remember(activeTab.content) { activeTab.content.count { it == '\n' } + 1 }
    var lineDraft by remember { mutableStateOf("") }
    OcongAdaptiveDialog(
      onDismissRequest = { activeController.goToLineDialogVisible = false },
      title = "Lompat ke Baris (1–$lineCount)",
      subtitle = "Ketik nomor baris atau format baris:kolom.",
      modifier = Modifier.testTag("editor_goto_line_dialog"),
      actions = {
        TextButton(onClick = { activeController.goToLineDialogVisible = false }, modifier = Modifier.heightIn(min = 46.dp)) {
          Text("Batal")
        }
        Button(
          onClick = {
            val parts = lineDraft.trim().split(':')
            val targetLine = parts.getOrNull(0)?.toIntOrNull()
            val targetCol = parts.getOrNull(1)?.toIntOrNull() ?: 1
            if (targetLine != null && targetLine > 0) {
              val regions = detectCodeFoldRegions(activeTab.content, activeTab.language)
              activeController.jumpToLineColumn(
                fileId = activeTab.fileId,
                externalContent = activeTab.content,
                lineOneBased = targetLine.coerceAtMost(lineCount),
                columnOneBased = targetCol.coerceAtLeast(1),
                regions = regions,
              )
              activeController.goToLineDialogVisible = false
            }
          },
          enabled = lineDraft.trim().substringBefore(':').toIntOrNull()?.let { it > 0 } == true,
          modifier = Modifier.heightIn(min = 46.dp).testTag("editor_goto_line_confirm"),
        ) {
          Text("Lompat")
        }
      },
    ) {
      OutlinedTextField(
        value = lineDraft,
        onValueChange = { lineDraft = it },
        label = { Text("Nomor baris (:kolom)") },
        placeholder = { OcongPlaceholderText(stringResource(R.string.placeholder_editor_goto_line)) },
        singleLine = true,
        modifier = Modifier.fillMaxWidth().testTag("editor_goto_line_input"),
      )
    }
  }

  colorPickerTarget?.let { (initialArgb, token) ->
    val tab = activeTab
    if (tab != null) {
      CssColorPickerDialog(
        initialToken = token,
        initialArgb = initialArgb,
        onApplyColor = { formattedColor, targetToken ->
          val updated =
            if (targetToken != null && targetToken.startOffset >= 0 && targetToken.endOffset <= tab.content.length) {
              activeController.replaceRange(
                fileId = tab.fileId,
                externalContent = tab.content,
                rangeStart = targetToken.startOffset,
                rangeEnd = targetToken.endOffset,
                replacement = formattedColor,
              )
            } else {
              activeController.insertAtCursor(
                fileId = tab.fileId,
                externalContent = tab.content,
                snippet = formattedColor,
              )
            }
          onContentChange(tab.fileId, updated)
          colorPickerTarget = null
        },
        onDismiss = { colorPickerTarget = null },
      )
    }
  }
}

private fun writeContentToUri(context: Context, uri: Uri, content: String) {
  runCatching {
    context.contentResolver.openOutputStream(uri)?.use { os ->
      os.write(content.toByteArray(Charsets.UTF_8))
      os.flush()
    }
  }
}

@Composable
private fun SymbolKeyButton(
  label: String,
  tag: String,
  compact: Boolean,
  onClick: () -> Unit,
) {
  val ocongColors = LocalOcongColors.current
  Surface(
    onClick = onClick,
    shape = RoundedCornerShape(7.dp),
    color = ocongColors.bgElevated,
    border = BorderStroke(1.dp, ocongColors.ideBorder),
    modifier =
      Modifier
        .widthIn(min = if (compact) 36.dp else 40.dp)
        .heightIn(min = if (compact) 36.dp else 42.dp)
        .testTag(tag),
  ) {
    Box(
      contentAlignment = Alignment.Center,
      modifier = Modifier.padding(horizontal = 8.dp),
    ) {
      Text(
        text = label,
        fontFamily = JetBrainsMonoFamily,
        style = MaterialTheme.typography.labelMedium,
        fontWeight = FontWeight.SemiBold,
        color = ocongColors.textPrimary,
      )
    }
  }
}

@Composable
private fun IconKeyButton(
  icon: androidx.compose.ui.graphics.vector.ImageVector,
  description: String,
  tag: String,
  compact: Boolean,
  onClick: () -> Unit,
) {
  val ocongColors = LocalOcongColors.current
  Surface(
    onClick = onClick,
    shape = RoundedCornerShape(7.dp),
    color = ocongColors.ideBgPanel,
    border = BorderStroke(1.dp, ocongColors.ideBorder),
    modifier =
      Modifier
        .size(if (compact) 36.dp else 42.dp)
        .testTag(tag),
  ) {
    Box(contentAlignment = Alignment.Center) {
      Icon(
        imageVector = icon,
        contentDescription = description,
        tint = ocongColors.textSecondary,
        modifier = Modifier.size(16.dp),
      )
    }
  }
}

@Composable
internal fun WorkspaceEditorSettingsDialog(
  settings: WorkspaceEditorSettings,
  onChange: (WorkspaceEditorSettings) -> Unit,
  onDismiss: () -> Unit,
) {
  val ocongColors = LocalOcongColors.current
  var fontDraft by remember(settings.fontSizeSp) { mutableIntStateOf(settings.fontSizeSp) }
  var lineNumbersDraft by remember(settings.showLineNumbers) { mutableStateOf(settings.showLineNumbers) }
  var wordWrapDraft by remember(settings.wordWrap) { mutableStateOf(settings.wordWrap) }
  var highlightDraft by remember(settings.syntaxHighlighting) { mutableStateOf(settings.syntaxHighlighting) }
  var tabSizeDraft by remember(settings.tabSize) { mutableIntStateOf(settings.tabSize) }
  var activeLineDraft by remember(settings.highlightActiveLine) { mutableStateOf(settings.highlightActiveLine) }
  var indentGuidesDraft by remember(settings.showIndentGuides) { mutableStateOf(settings.showIndentGuides) }
  var autoCloseDraft by remember(settings.autoClosePairs) { mutableStateOf(settings.autoClosePairs) }

  OcongAdaptiveDialog(
    onDismissRequest = onDismiss,
    title = "Pengaturan Code Editor",
    subtitle = "Berlaku untuk editor Local Project & Cloud Workspace.",
    modifier = Modifier.testTag("editor_settings_dialog"),
    actions = {
      TextButton(onClick = onDismiss, modifier = Modifier.heightIn(min = 48.dp)) {
        Text("Batal")
      }
      Button(
        onClick = {
          onChange(
            WorkspaceEditorSettings(
              fontSizeSp = fontDraft,
              showLineNumbers = lineNumbersDraft,
              wordWrap = wordWrapDraft,
              syntaxHighlighting = highlightDraft,
              tabSize = tabSizeDraft,
              highlightActiveLine = activeLineDraft,
              showIndentGuides = indentGuidesDraft,
              autoClosePairs = autoCloseDraft,
            ),
          )
          onDismiss()
        },
        modifier = Modifier.heightIn(min = 48.dp).testTag("editor_settings_apply_button"),
      ) {
        Text("Terapkan")
      }
    },
  ) { spec ->
    Column(
      modifier = Modifier.fillMaxWidth().verticalScroll(rememberScrollState()),
      verticalArrangement = Arrangement.spacedBy(if (spec.isShortHeight) 8.dp else 12.dp),
    ) {
      Text("Ukuran Font Kode (${fontDraft}sp)", style = MaterialTheme.typography.labelLarge, color = ocongColors.textPrimary)
      Row(
        modifier = Modifier.fillMaxWidth(),
        horizontalArrangement = Arrangement.spacedBy(6.dp),
      ) {
        listOf(11, 12, 13, 14, 16, 18).forEach { sz ->
          val sel = fontDraft == sz
          Surface(
            onClick = { fontDraft = sz },
            shape = RoundedCornerShape(10.dp),
            color = if (sel) ocongColors.indigoActiveBg else ocongColors.bgInput,
            border = BorderStroke(1.dp, if (sel) ocongColors.accent else ocongColors.borderSubtle),
            modifier = Modifier.weight(1f).heightIn(min = 48.dp),
          ) {
            Box(contentAlignment = Alignment.Center) {
              Text(
                text = "$sz",
                style = MaterialTheme.typography.labelMedium,
                fontWeight = if (sel) FontWeight.Bold else FontWeight.Medium,
                color = if (sel) ocongColors.accent else ocongColors.textPrimary,
              )
            }
          }
        }
      }

      Text("Ukuran Tab / Indentasi ($tabSizeDraft spasi)", style = MaterialTheme.typography.labelLarge, color = ocongColors.textPrimary)
      Row(
        modifier = Modifier.fillMaxWidth(),
        horizontalArrangement = Arrangement.spacedBy(6.dp),
      ) {
        listOf(2, 4, 8).forEach { ts ->
          val sel = tabSizeDraft == ts
          Surface(
            onClick = { tabSizeDraft = ts },
            shape = RoundedCornerShape(10.dp),
            color = if (sel) ocongColors.indigoActiveBg else ocongColors.bgInput,
            border = BorderStroke(1.dp, if (sel) ocongColors.accent else ocongColors.borderSubtle),
            modifier = Modifier.weight(1f).heightIn(min = 44.dp).testTag("editor_settings_tabsize_$ts"),
          ) {
            Box(contentAlignment = Alignment.Center) {
              Text(
                text = "$ts Spasi",
                style = MaterialTheme.typography.labelMedium,
                fontWeight = if (sel) FontWeight.Bold else FontWeight.Medium,
                color = if (sel) ocongColors.accent else ocongColors.textPrimary,
              )
            }
          }
        }
      }

      Row(
        modifier = Modifier.fillMaxWidth(),
        horizontalArrangement = Arrangement.SpaceBetween,
        verticalAlignment = Alignment.CenterVertically,
      ) {
        Column(modifier = Modifier.weight(1f)) {
          Text("Syntax Highlighting", style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.SemiBold, color = ocongColors.textPrimary)
          Text("Warnai kata kunci, string, komentar, bracket, dan tag.", style = MaterialTheme.typography.labelSmall, color = ocongColors.textSecondary)
        }
        Switch(checked = highlightDraft, onCheckedChange = { highlightDraft = it })
      }

      Row(
        modifier = Modifier.fillMaxWidth(),
        horizontalArrangement = Arrangement.SpaceBetween,
        verticalAlignment = Alignment.CenterVertically,
      ) {
        Column(modifier = Modifier.weight(1f)) {
          Text("Nomor Baris (Gutter)", style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.SemiBold, color = ocongColors.textPrimary)
          Text("Aktif secara default untuk navigasi baris & lipatan kode.", style = MaterialTheme.typography.labelSmall, color = ocongColors.textSecondary)
        }
        Switch(checked = lineNumbersDraft, onCheckedChange = { lineNumbersDraft = it })
      }

      Row(
        modifier = Modifier.fillMaxWidth(),
        horizontalArrangement = Arrangement.SpaceBetween,
        verticalAlignment = Alignment.CenterVertically,
      ) {
        Column(modifier = Modifier.weight(1f)) {
          Text("Sorot Baris Aktif", style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.SemiBold, color = ocongColors.textPrimary)
          Text("Tandai latar baris kursor saat ini.", style = MaterialTheme.typography.labelSmall, color = ocongColors.textSecondary)
        }
        Switch(checked = activeLineDraft, onCheckedChange = { activeLineDraft = it })
      }

      Row(
        modifier = Modifier.fillMaxWidth(),
        horizontalArrangement = Arrangement.SpaceBetween,
        verticalAlignment = Alignment.CenterVertically,
      ) {
        Column(modifier = Modifier.weight(1f)) {
          Text("Garis Panduan Indentasi", style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.SemiBold, color = ocongColors.textPrimary)
          Text("Tampilkan garis vertikal setiap $tabSizeDraft spasi indentasi.", style = MaterialTheme.typography.labelSmall, color = ocongColors.textSecondary)
        }
        Switch(checked = indentGuidesDraft, onCheckedChange = { indentGuidesDraft = it })
      }

      Row(
        modifier = Modifier.fillMaxWidth(),
        horizontalArrangement = Arrangement.SpaceBetween,
        verticalAlignment = Alignment.CenterVertically,
      ) {
        Column(modifier = Modifier.weight(1f)) {
          Text("Auto-Close Brackets & Quotes", style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.SemiBold, color = ocongColors.textPrimary)
          Text("Otomatis lengkapi (), [], {}, \"\", '', dan `` serta hapus pasangan.", style = MaterialTheme.typography.labelSmall, color = ocongColors.textSecondary)
        }
        Switch(checked = autoCloseDraft, onCheckedChange = { autoCloseDraft = it })
      }

      Row(
        modifier = Modifier.fillMaxWidth(),
        horizontalArrangement = Arrangement.SpaceBetween,
        verticalAlignment = Alignment.CenterVertically,
      ) {
        Column(modifier = Modifier.weight(1f)) {
          Text("Word Wrap", style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.SemiBold, color = ocongColors.textPrimary)
          Text("Bungkus baris panjang otomatis tanpa scroll horizontal.", style = MaterialTheme.typography.labelSmall, color = ocongColors.textSecondary)
        }
        Switch(checked = wordWrapDraft, onCheckedChange = { wordWrapDraft = it })
      }

      Surface(
        shape = RoundedCornerShape(10.dp),
        color = ocongColors.bgInput,
        border = BorderStroke(1.dp, ocongColors.borderSubtle),
        modifier = Modifier.fillMaxWidth(),
      ) {
        Text(
          text = "Catatan Multi-Cursor: Input Compose BasicTextField Android hanya mendukung 1 kursor aktif. Gunakan toolbar Cari & Ganti ('Ganti' / 'Semua') untuk mengubah banyak kemunculan sekaligus.",
          style = MaterialTheme.typography.labelSmall,
          color = ocongColors.textSecondary,
          modifier = Modifier.padding(10.dp),
        )
      }
    }
  }
}
