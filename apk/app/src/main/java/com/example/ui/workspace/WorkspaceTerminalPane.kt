package com.example.ui.workspace

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.detectHorizontalDragGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.DeleteSweep
import androidx.compose.material.icons.filled.PlayArrow
import androidx.compose.material.icons.filled.Terminal
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.example.R
import com.example.ui.theme.JetBrainsMonoFamily
import com.example.ui.theme.LocalOcongColors
import com.example.ui.theme.OcongPlaceholderText

@Composable
fun WorkspaceResizableDivider(
  onDragDeltaDp: (Float) -> Unit,
  modifier: Modifier = Modifier,
  testTag: String = "workspace_resizable_divider",
) {
  val ocongColors = LocalOcongColors.current
  val density = LocalDensity.current
  Box(
    modifier =
      modifier
        .width(12.dp)
        .fillMaxHeight()
        .background(ocongColors.bgMain)
        .pointerInput(density) {
          detectHorizontalDragGestures { change, dragAmount ->
            change.consume()
            val deltaDp = with(density) { dragAmount.toDp().value }
            onDragDeltaDp(deltaDp)
          }
        }
        .testTag(testTag),
    contentAlignment = Alignment.Center,
  ) {
    Box(
      modifier =
        Modifier
          .width(2.dp)
          .fillMaxHeight()
          .background(ocongColors.borderSubtle),
    )
    Surface(
      shape = RoundedCornerShape(999.dp),
      color = ocongColors.border,
      modifier = Modifier.width(4.dp).height(34.dp),
    ) {}
  }
}

@Composable
fun WorkspaceTerminalPane(
  consoleLogs: List<ConsoleLogEntry>,
  projectName: String,
  entryFilePath: String,
  filePaths: List<String>,
  phpRuntime: PhpPreviewRuntimeState?,
  onRunPreview: () -> Unit,
  onSelectEntryFile: (String) -> Unit,
  onLogMessage: (level: String, message: String) -> Unit,
  onClearLogs: () -> Unit,
  onClose: () -> Unit,
  modifier: Modifier = Modifier,
) {
  val ocongColors = LocalOcongColors.current
  var commandInput by rememberSaveable { mutableStateOf("") }
  val listState = rememberLazyListState()

  LaunchedEffect(consoleLogs.size) {
    if (consoleLogs.isNotEmpty()) {
      listState.animateScrollToItem(consoleLogs.lastIndex)
    }
  }

  val submitCommand: () -> Unit = {
    val cmd = commandInput.trim()
    if (cmd.isNotEmpty()) {
      commandInput = ""
      executeWorkspaceTerminalCommand(
        rawCommand = cmd,
        projectName = projectName,
        entryFilePath = entryFilePath,
        filePaths = filePaths,
        onRunPreview = onRunPreview,
        onSelectEntryFile = onSelectEntryFile,
        onLogMessage = onLogMessage,
        onClearLogs = onClearLogs,
      )
    }
  }

  Surface(
    color = ocongColors.bgSidebar,
    border = BorderStroke(1.dp, ocongColors.border),
    modifier = modifier.fillMaxSize().testTag("workspace_terminal_panel"),
  ) {
    Column(modifier = Modifier.fillMaxSize()) {
      Row(
        modifier =
          Modifier
            .fillMaxWidth()
            .background(ocongColors.bgElevated)
            .padding(horizontal = 8.dp, vertical = 2.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(6.dp),
      ) {
        Icon(
          imageVector = Icons.Filled.Terminal,
          contentDescription = null,
          tint = ocongColors.accent,
          modifier = Modifier.size(16.dp),
        )
        Text(
          text = "Terminal Workspace (Helper · ${consoleLogs.size})",
          style = MaterialTheme.typography.labelMedium,
          fontWeight = FontWeight.Bold,
          color = ocongColors.textPrimary,
          maxLines = 1,
          overflow = TextOverflow.Ellipsis,
          modifier = Modifier.weight(1f),
        )
        OutlinedButton(
          onClick = onRunPreview,
          contentPadding = PaddingValues(horizontal = 10.dp),
          modifier = Modifier.heightIn(min = 44.dp).testTag("terminal_run_preview_button"),
        ) {
          Icon(Icons.Filled.PlayArrow, contentDescription = null, modifier = Modifier.size(14.dp))
          Spacer(modifier = Modifier.width(4.dp))
          Text("Run", style = MaterialTheme.typography.labelSmall)
        }
        IconButton(
          onClick = onClearLogs,
          modifier = Modifier.size(44.dp).testTag("terminal_clear_button"),
        ) {
          Icon(Icons.Filled.DeleteSweep, contentDescription = "Bersihkan terminal", tint = ocongColors.textSecondary, modifier = Modifier.size(18.dp))
        }
        IconButton(
          onClick = onClose,
          modifier = Modifier.size(44.dp).testTag("terminal_close_button"),
        ) {
          Icon(Icons.Filled.Close, contentDescription = "Tutup terminal", tint = ocongColors.textPrimary, modifier = Modifier.size(18.dp))
        }
      }
      HorizontalDivider(color = ocongColors.borderSubtle)

      if (phpRuntime != null && phpRuntime.diagnostics.requestStatus != "IDLE") {
        val diag = phpRuntime.diagnostics
        Surface(color = ocongColors.bgMain, modifier = Modifier.fillMaxWidth()) {
          Text(
            text = "PHP: ${diag.requestStatus} · Entry: ${phpRuntime.effectiveEntryPath} · ${diag.durationMs}ms",
            fontFamily = JetBrainsMonoFamily,
            style = MaterialTheme.typography.labelSmall,
            color = if (phpRuntime.errors.isNotEmpty()) ocongColors.danger else ocongColors.accent,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
            modifier = Modifier.padding(horizontal = 10.dp, vertical = 4.dp),
          )
        }
        HorizontalDivider(color = ocongColors.borderSubtle)
      }

      LazyColumn(
        state = listState,
        modifier = Modifier.weight(1f).fillMaxWidth().padding(horizontal = 10.dp, vertical = 6.dp),
        verticalArrangement = Arrangement.spacedBy(4.dp),
      ) {
        if (consoleLogs.isEmpty()) {
          item {
            Text(
              text = "Siap ($projectName · entry: $entryFilePath). Helper lokal Android — bukan shell laptop. Ketik `help`, `files`, `run`, atau `clear`.",
              fontFamily = JetBrainsMonoFamily,
              style = MaterialTheme.typography.labelSmall,
              color = ocongColors.textMuted,
            )
          }
        }
        items(consoleLogs, key = { it.id }) { log ->
          val tint =
            when (log.level.lowercase()) {
              "error" -> ocongColors.danger
              "warn" -> ocongColors.warning
              "cmd" -> ocongColors.accent
              else -> ocongColors.textSecondary
            }
          Text(
            text = "[${log.level.uppercase()}] ${log.message}",
            fontFamily = JetBrainsMonoFamily,
            style = MaterialTheme.typography.labelSmall,
            color = tint,
          )
        }
      }

      HorizontalDivider(color = ocongColors.borderSubtle)
      Row(
        modifier = Modifier.fillMaxWidth().padding(horizontal = 8.dp, vertical = 4.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(6.dp),
      ) {
        OutlinedTextField(
          value = commandInput,
          onValueChange = { commandInput = it },
          placeholder = { OcongPlaceholderText(stringResource(R.string.placeholder_terminal_command)) },
          singleLine = true,
          keyboardOptions = KeyboardOptions(imeAction = ImeAction.Send),
          keyboardActions = KeyboardActions(onSend = { submitCommand() }),
          modifier = Modifier.weight(1f).testTag("terminal_command_input"),
        )
        OutlinedButton(
          onClick = submitCommand,
          enabled = commandInput.isNotBlank(),
          modifier = Modifier.heightIn(min = 48.dp).testTag("terminal_command_send_button"),
        ) {
          Text("Kirim")
        }
      }
    }
  }
}

fun executeWorkspaceTerminalCommand(
  rawCommand: String,
  projectName: String,
  entryFilePath: String,
  filePaths: List<String>,
  onRunPreview: () -> Unit,
  onSelectEntryFile: (String) -> Unit,
  onLogMessage: (level: String, message: String) -> Unit,
  onClearLogs: () -> Unit,
) {
  val cmd = rawCommand.trim()
  onLogMessage("cmd", "$ $cmd")
  val lower = cmd.lowercase()
  when {
    lower == "clear" || lower == "cls" -> {
      onClearLogs()
    }
    lower == "help" || lower == "?" -> {
      onLogMessage(
        "info",
        "Perintah helper lokal Android: help | files | pwd | run | entry <path> | clear\nCatatan: Ini bukan shell OS laptop. Untuk Bash/PowerShell/Zsh asli, gunakan mode Local Companion pada desktop Web.",
      )
    }
    lower == "pwd" -> {
      onLogMessage("info", "/workspace/$projectName (entry: $entryFilePath)")
    }
    lower == "files" || lower == "ls" -> {
      if (filePaths.isEmpty()) {
        onLogMessage("info", "(project kosong)")
      } else {
        onLogMessage("info", filePaths.joinToString("\n"))
      }
    }
    lower == "run" || lower == "preview" -> {
      onLogMessage("info", "Menjalankan preview untuk $entryFilePath...")
      onRunPreview()
    }
    lower.startsWith("entry ") -> {
      val target = cmd.substringAfter(' ').trim()
      if (target in filePaths) {
        onSelectEntryFile(target)
        onLogMessage("info", "Entry preview diubah ke $target")
      } else {
        onLogMessage("warn", "File tidak ditemukan di project: $target")
      }
    }
    lower.substringBefore(' ') in
      setOf("bash", "sh", "zsh", "python", "python3", "pip", "pip3", "node", "npm", "npx", "composer", "php") -> {
      val tool = lower.substringBefore(' ')
      onLogMessage(
        "warn",
        "Runtime shell/CLI \"$tool\" belum tersedia di backend Cloudflare Worker (tidak disimulasikan). Gunakan `run` untuk Live Preview HTML/CSS/JS atau PHP/SQLite.",
      )
    }
    else -> {
      onLogMessage("warn", "Perintah workspace tidak dikenal: \"$cmd\". Ketik `help` untuk daftar perintah.")
    }
  }
}
