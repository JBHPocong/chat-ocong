package com.example.ui.workspace

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.example.R
import com.example.core.network.ProjectCheckpointDto
import com.example.core.network.ProjectMemoryDto
import com.example.core.workspace.WorkspaceIndexSnapshot
import com.example.core.workspace.ZipImportPreviewReport
import com.example.ui.adaptive.OcongAdaptiveDialog
import com.example.ui.theme.JetBrainsMonoFamily
import com.example.ui.theme.LocalOcongColors
import com.example.ui.theme.OcongPlaceholderText

@Composable
fun ProjectMemoryEditorDialog(
  initial: ProjectMemoryDto,
  onSave: (ProjectMemoryDto) -> Unit,
  onDismiss: () -> Unit,
) {
  var lang by remember(initial) { mutableStateOf(initial.programming_language) }
  var framework by remember(initial) { mutableStateOf(initial.framework) }
  var goal by remember(initial) { mutableStateOf(initial.project_goal) }
  var conventions by remember(initial) { mutableStateOf(initial.coding_conventions) }
  var architecture by remember(initial) { mutableStateOf(initial.architecture_decisions) }

  OcongAdaptiveDialog(
    onDismissRequest = onDismiss,
    title = "Memory Project Cloud",
    maxWidthLandscape = 680.dp,
    actions = {
      TextButton(onClick = onDismiss, modifier = Modifier.heightIn(min = 48.dp)) { Text("Batal") }
      Button(
        onClick = {
          onSave(
            initial.copy(
              programming_language = lang,
              framework = framework,
              project_goal = goal,
              coding_conventions = conventions,
              architecture_decisions = architecture,
            ),
          )
        },
        modifier = Modifier.heightIn(min = 48.dp),
      ) { Text("Simpan") }
    },
  ) { spec ->
    Column(
      modifier = Modifier.fillMaxWidth().verticalScroll(rememberScrollState()),
      verticalArrangement = Arrangement.spacedBy(8.dp),
    ) {
      if (spec.useTwoColumnForm) {
        Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
          OutlinedTextField(
            value = lang,
            onValueChange = { lang = it },
            label = { Text("Bahasa Utama") },
            placeholder = { OcongPlaceholderText(stringResource(R.string.placeholder_memory_language)) },
            singleLine = true,
            modifier = Modifier.weight(1f),
          )
          OutlinedTextField(
            value = framework,
            onValueChange = { framework = it },
            label = { Text("Framework") },
            placeholder = { OcongPlaceholderText(stringResource(R.string.placeholder_memory_framework)) },
            singleLine = true,
            modifier = Modifier.weight(1f),
          )
        }
      } else {
        OutlinedTextField(
          value = lang,
          onValueChange = { lang = it },
          label = { Text("Bahasa Utama") },
          placeholder = { OcongPlaceholderText(stringResource(R.string.placeholder_memory_language)) },
          singleLine = true,
          modifier = Modifier.fillMaxWidth(),
        )
        OutlinedTextField(
          value = framework,
          onValueChange = { framework = it },
          label = { Text("Framework") },
          placeholder = { OcongPlaceholderText(stringResource(R.string.placeholder_memory_framework)) },
          singleLine = true,
          modifier = Modifier.fillMaxWidth(),
        )
      }
      OutlinedTextField(
        value = goal,
        onValueChange = { goal = it },
        label = { Text("Tujuan Project") },
        placeholder = { OcongPlaceholderText(stringResource(R.string.placeholder_memory_goal), maxLines = 2) },
        modifier = Modifier.fillMaxWidth(),
      )
      OutlinedTextField(
        value = conventions,
        onValueChange = { conventions = it },
        label = { Text("Konvensi Coding") },
        placeholder = { OcongPlaceholderText(stringResource(R.string.placeholder_memory_conventions), maxLines = 2) },
        modifier = Modifier.fillMaxWidth(),
      )
      OutlinedTextField(
        value = architecture,
        onValueChange = { architecture = it },
        label = { Text("Keputusan Arsitektur") },
        placeholder = { OcongPlaceholderText(stringResource(R.string.placeholder_memory_architecture), maxLines = 2) },
        modifier = Modifier.fillMaxWidth(),
      )
    }
  }
}

@Composable
fun CheckpointsRollbackDialog(
  checkpoints: List<ProjectCheckpointDto>,
  onRollback: (String) -> Unit,
  onDismiss: () -> Unit,
) {
  val ocongColors = LocalOcongColors.current
  OcongAdaptiveDialog(
    onDismissRequest = onDismiss,
    title = "Checkpoints & Rollback",
    maxWidthLandscape = 620.dp,
    actions = {
      TextButton(onClick = onDismiss, modifier = Modifier.heightIn(min = 48.dp)) { Text("Tutup") }
    },
  ) {
    if (checkpoints.isEmpty()) {
      Text("Belum ada checkpoint. Checkpoint dibuat otomatis saat menerapkan patch Agent AI.", style = MaterialTheme.typography.bodySmall, color = ocongColors.textMuted)
    } else {
      LazyColumn(
        modifier = Modifier.weight(1f, fill = false).fillMaxWidth(),
        verticalArrangement = Arrangement.spacedBy(8.dp),
      ) {
        items(checkpoints, key = { it.id }) { cp ->
          Surface(
            shape = RoundedCornerShape(10.dp),
            color = ocongColors.bgInput,
            border = BorderStroke(1.dp, ocongColors.borderSubtle),
          ) {
            Row(
              modifier = Modifier.fillMaxWidth().padding(10.dp),
              verticalAlignment = Alignment.CenterVertically,
              horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
              Column(modifier = Modifier.weight(1f)) {
                Text(cp.label.ifBlank { "Checkpoint" }, fontWeight = FontWeight.SemiBold, color = ocongColors.textPrimary)
                Text(cp.created_at, style = MaterialTheme.typography.labelSmall, color = ocongColors.textMuted)
              }
              OutlinedButton(
                onClick = { onRollback(cp.id) },
                colors = ButtonDefaults.outlinedButtonColors(contentColor = ocongColors.warning),
                modifier = Modifier.heightIn(min = 48.dp),
              ) { Text("Rollback") }
            }
          }
        }
      }
    }
  }
}

@Composable
fun ProjectIntelDialog(
  snapshot: WorkspaceIndexSnapshot?,
  onSelectFilePath: (String) -> Unit,
  onDismiss: () -> Unit,
) {
  val ocongColors = LocalOcongColors.current
  OcongAdaptiveDialog(
    onDismissRequest = onDismiss,
    title = "Codebase Intelligence",
    maxWidthLandscape = 680.dp,
    actions = {
      TextButton(onClick = onDismiss, modifier = Modifier.heightIn(min = 48.dp)) { Text("Tutup") }
    },
  ) {
    if (snapshot == null) {
      Text("Mengindeks codebase...", style = MaterialTheme.typography.bodySmall, color = ocongColors.textMuted)
    } else {
      Text(
        text = "${snapshot.totalFiles} file · ${snapshot.totalSymbols} simbol · ${snapshot.dependencies.size} dependensi · ${snapshot.relationships.size} relasi impor",
        style = MaterialTheme.typography.labelMedium,
        color = ocongColors.accent,
        fontWeight = FontWeight.SemiBold,
      )
      LazyColumn(
        modifier = Modifier.weight(1f, fill = false).fillMaxWidth(),
        verticalArrangement = Arrangement.spacedBy(6.dp),
      ) {
        if (snapshot.dependencies.isNotEmpty()) {
          item { Text("Dependensi Terdeteksi", style = MaterialTheme.typography.labelSmall, color = ocongColors.textMuted) }
          items(snapshot.dependencies.take(15)) { dep ->
            Text("• ${dep.name} (${dep.version}) — ${dep.source}", style = MaterialTheme.typography.bodySmall, color = ocongColors.textPrimary)
          }
        }
        item { Text("Daftar File & Simbol", style = MaterialTheme.typography.labelSmall, color = ocongColors.textMuted) }
        items(snapshot.files.take(25)) { f ->
          Surface(
            onClick = {
              onSelectFilePath(f.path)
              onDismiss()
            },
            shape = RoundedCornerShape(8.dp),
            color = ocongColors.bgInput,
            modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp),
          ) {
            Row(
              modifier = Modifier.fillMaxWidth().padding(10.dp),
              horizontalArrangement = Arrangement.SpaceBetween,
              verticalAlignment = Alignment.CenterVertically,
            ) {
              Text(f.path, style = MaterialTheme.typography.bodySmall, color = ocongColors.textPrimary, modifier = Modifier.weight(1f))
              Text("${f.lines} baris · ${f.language}", style = MaterialTheme.typography.labelSmall, color = ocongColors.textMuted)
            }
          }
        }
      }
    }
  }
}

@Composable
fun WorkspaceCommandPaletteDialog(
  actions: List<Pair<String, () -> Unit>>,
  onDismiss: () -> Unit,
) {
  CategorizedCommandPaletteDialog(
    commands =
      actions.mapIndexed { idx, (label, onExec) ->
        WorkspaceCommandAction(
          id = "legacy_$idx",
          title = label,
          category = "Workspace",
          onExecute = onExec,
        )
      },
    onDismiss = onDismiss,
  )
}

@Composable
fun CategorizedCommandPaletteDialog(
  commands: List<WorkspaceCommandAction>,
  onDismiss: () -> Unit,
) {
  val ocongColors = LocalOcongColors.current
  var filter by remember { mutableStateOf("") }
  val filtered =
    remember(commands, filter) {
      filterCommandPaletteActions(commands, filter)
    }

  OcongAdaptiveDialog(
    onDismissRequest = onDismiss,
    title = "Command Palette",
    maxWidthLandscape = 640.dp,
    actions = {
      TextButton(onClick = onDismiss, modifier = Modifier.heightIn(min = 48.dp)) { Text("Tutup") }
    },
  ) {
    OutlinedTextField(
      value = filter,
      onValueChange = { filter = it },
      placeholder = { OcongPlaceholderText(stringResource(R.string.placeholder_command_palette)) },
      singleLine = true,
      modifier = Modifier.fillMaxWidth().testTag("command_palette_input"),
    )
    if (filtered.isEmpty()) {
      Text(
        text = "Tidak ada perintah yang cocok dengan \"$filter\".",
        style = MaterialTheme.typography.bodySmall,
        color = ocongColors.textMuted,
      )
    } else {
      LazyColumn(
        modifier = Modifier.weight(1f, fill = false).fillMaxWidth(),
        verticalArrangement = Arrangement.spacedBy(6.dp),
      ) {
        items(filtered, key = { it.id }) { cmd ->
          Surface(
            onClick = {
              onDismiss()
              cmd.onExecute()
            },
            shape = RoundedCornerShape(8.dp),
            color = ocongColors.bgInput,
            border = BorderStroke(1.dp, ocongColors.borderSubtle),
            modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp).testTag("command_palette_item_${cmd.id}"),
          ) {
            Row(
              modifier = Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 10.dp),
              verticalAlignment = Alignment.CenterVertically,
              horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
              Surface(
                shape = RoundedCornerShape(6.dp),
                color = ocongColors.indigoActiveBg,
              ) {
                Text(
                  text = cmd.category,
                  style = MaterialTheme.typography.labelSmall,
                  color = ocongColors.accent,
                  fontWeight = FontWeight.SemiBold,
                  modifier = Modifier.padding(horizontal = 6.dp, vertical = 2.dp),
                )
              }
              Text(
                text = cmd.title,
                style = MaterialTheme.typography.bodyMedium,
                color = ocongColors.textPrimary,
                modifier = Modifier.weight(1f),
              )
              if (cmd.shortcutHint.isNotBlank()) {
                Surface(
                  shape = RoundedCornerShape(6.dp),
                  color = ocongColors.bgElevated,
                  border = BorderStroke(1.dp, ocongColors.borderSubtle),
                ) {
                  Text(
                    text = cmd.shortcutHint,
                    fontFamily = JetBrainsMonoFamily,
                    style = MaterialTheme.typography.labelSmall,
                    color = ocongColors.textMuted,
                    modifier = Modifier.padding(horizontal = 6.dp, vertical = 2.dp),
                  )
                }
              }
            }
          }
        }
      }
    }
  }
}

@Composable
fun ZipImportConfirmDialog(
  report: ZipImportPreviewReport,
  onConfirm: () -> Unit,
  onDismiss: () -> Unit,
  conflictStrategy: ZipConflictStrategy = ZipConflictStrategy.OVERWRITE,
  onConflictStrategyChange: ((ZipConflictStrategy) -> Unit)? = null,
) {
  val ocongColors = LocalOcongColors.current
  val totalValid = report.totalValidCount
  val totalConflicts = report.totalConflictCount
  val totalSkipped = report.totalSkippedCount
  val displayBytes = if (report.archiveSizeBytes > 0L) report.archiveSizeBytes else report.totalBytes
  val sizeLabel = formatByteCount(displayBytes.coerceAtLeast(1L))
  val effectiveImportCount =
    if (conflictStrategy == ZipConflictStrategy.SKIP && totalConflicts > 0) {
      (totalValid - totalConflicts).coerceAtLeast(0)
    } else {
      totalValid
    }
  val samplePaths = report.sampleValidPaths.ifEmpty { report.validEntries.map { it.path } }

  OcongAdaptiveDialog(
    onDismissRequest = onDismiss,
    title = "Pratinjau Impor Arsip ZIP",
    maxWidthLandscape = 620.dp,
    actions = {
      TextButton(onClick = onDismiss, modifier = Modifier.heightIn(min = 48.dp)) { Text("Batal") }
      Button(
        onClick = onConfirm,
        enabled = effectiveImportCount > 0,
        modifier = Modifier.heightIn(min = 48.dp).testTag("zip_import_confirm_btn"),
      ) {
        Text("Impor ($effectiveImportCount file)")
      }
    },
  ) {
    Column(
      modifier = Modifier.fillMaxWidth().verticalScroll(rememberScrollState()),
      verticalArrangement = Arrangement.spacedBy(8.dp),
    ) {
      Text(
        text = "Ditemukan $totalValid file valid ($sizeLabel) siap diimpor ke workspace.",
        style = MaterialTheme.typography.bodyMedium,
        color = ocongColors.textPrimary,
      )
      if (totalConflicts > 0) {
        Surface(
          shape = RoundedCornerShape(8.dp),
          color = ocongColors.warningBg,
          border = BorderStroke(1.dp, ocongColors.warning.copy(alpha = 0.5f)),
          modifier = Modifier.fillMaxWidth(),
        ) {
          Column(modifier = Modifier.padding(10.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            Text(
              text = "$totalConflicts file bentrok dengan file yang sudah ada:",
              style = MaterialTheme.typography.labelMedium,
              fontWeight = FontWeight.SemiBold,
              color = ocongColors.warning,
            )
            Text(
              text =
                report.conflictPaths.take(8).joinToString(", ") +
                  if (totalConflicts > report.conflictPaths.take(8).size) " …" else "",
              fontFamily = JetBrainsMonoFamily,
              style = MaterialTheme.typography.labelSmall,
              color = ocongColors.textSecondary,
            )
            if (onConflictStrategyChange != null) {
              Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(6.dp),
              ) {
                ZipConflictStrategy.entries.forEach { strategy ->
                  val selected = conflictStrategy == strategy
                  OutlinedButton(
                    onClick = { onConflictStrategyChange(strategy) },
                    border = BorderStroke(1.dp, if (selected) ocongColors.accent else ocongColors.borderSubtle),
                    modifier =
                      Modifier
                        .weight(1f)
                        .heightIn(min = 38.dp)
                        .testTag("zip_conflict_strategy_${strategy.name.lowercase()}"),
                  ) {
                    Text(
                      text = strategy.label,
                      style = MaterialTheme.typography.labelSmall,
                      fontWeight = if (selected) FontWeight.Bold else FontWeight.Medium,
                      color = if (selected) ocongColors.accent else ocongColors.textPrimary,
                      maxLines = 1,
                    )
                  }
                }
              }
            }
          }
        }
      }
      if (totalSkipped > 0) {
        Surface(
          shape = RoundedCornerShape(8.dp),
          color = ocongColors.bgInput,
          border = BorderStroke(1.dp, ocongColors.borderSubtle),
          modifier = Modifier.fillMaxWidth(),
        ) {
          Column(modifier = Modifier.padding(10.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
            Text(
              text = "$totalSkipped entri dilewati (biner, terlarang, atau melebihi batas):",
              style = MaterialTheme.typography.labelSmall,
              color = ocongColors.textMuted,
            )
            Text(
              text =
                report.skippedPaths.take(8).joinToString(", ") +
                  if (totalSkipped > report.skippedPaths.take(8).size) " …" else "",
              fontFamily = JetBrainsMonoFamily,
              style = MaterialTheme.typography.labelSmall,
              color = ocongColors.textMuted,
            )
          }
        }
      }
      if (samplePaths.isNotEmpty()) {
        HorizontalDivider(color = ocongColors.borderSubtle)
        Text(
          text = "Daftar file valid (maks. 12 pertama):",
          style = MaterialTheme.typography.labelSmall,
          color = ocongColors.textSecondary,
        )
        Text(
          text = samplePaths.take(12).joinToString("\n") { "• $it" },
          fontFamily = JetBrainsMonoFamily,
          style = MaterialTheme.typography.labelSmall,
          color = ocongColors.textPrimary,
        )
      }
    }
  }
}

@Composable
fun ZipImportProgressDialog(
  progress: ZipImportProgressState,
  onCancel: () -> Unit,
) {
  val ocongColors = LocalOcongColors.current
  val hasTotal = progress.totalBytes > 0L
  val ratio =
    if (hasTotal) {
      (progress.bytesProcessed.toDouble() / progress.totalBytes.toDouble()).toFloat().coerceIn(0f, 1f)
    } else {
      0f
    }
  val percent = (ratio * 100f).toInt().coerceIn(0, 100)

  OcongAdaptiveDialog(
    onDismissRequest = {},
    title = "Memproses Arsip ZIP",
    maxWidthLandscape = 520.dp,
    modifier = Modifier.testTag("zip_import_progress_dialog"),
    actions = {
      TextButton(
        onClick = onCancel,
        modifier = Modifier.heightIn(min = 48.dp).testTag("zip_import_cancel_btn"),
      ) {
        Text("Batal", color = ocongColors.danger)
      }
    },
  ) {
    Column(
      modifier = Modifier.fillMaxWidth(),
      verticalArrangement = Arrangement.spacedBy(10.dp),
    ) {
      Text(
        text = progress.phase.ifBlank { "Memproses arsip ZIP secara streaming..." },
        style = MaterialTheme.typography.bodyMedium,
        fontWeight = FontWeight.SemiBold,
        color = ocongColors.textPrimary,
      )
      if (hasTotal) {
        androidx.compose.material3.LinearProgressIndicator(
          progress = { ratio },
          color = ocongColors.accent,
          trackColor = ocongColors.bgInput,
          modifier = Modifier.fillMaxWidth(),
        )
      } else {
        androidx.compose.material3.LinearProgressIndicator(
          color = ocongColors.accent,
          trackColor = ocongColors.bgInput,
          modifier = Modifier.fillMaxWidth(),
        )
      }
      Row(
        modifier = Modifier.fillMaxWidth(),
        horizontalArrangement = Arrangement.SpaceBetween,
      ) {
        Text(
          text =
            if (hasTotal) {
              "${formatByteCount(progress.bytesProcessed)} / ${formatByteCount(progress.totalBytes)} ($percent%)"
            } else {
              "${formatByteCount(progress.bytesProcessed)} dibaca"
            },
          style = MaterialTheme.typography.labelMedium,
          color = ocongColors.textSecondary,
        )
        Text(
          text = "${progress.filesProcessed} file diproses",
          style = MaterialTheme.typography.labelMedium,
          color = ocongColors.accent,
          fontWeight = FontWeight.SemiBold,
        )
      }
      if (progress.currentEntryName.isNotBlank()) {
        Text(
          text = progress.currentEntryName,
          fontFamily = JetBrainsMonoFamily,
          style = MaterialTheme.typography.labelSmall,
          color = ocongColors.textMuted,
          maxLines = 2,
        )
      }
    }
  }
}

@Composable
fun ZipExportChoiceDialog(
  projectName: String,
  onSaveToDevice: () -> Unit,
  onShareSheet: () -> Unit,
  onDismiss: () -> Unit,
) {
  val ocongColors = LocalOcongColors.current
  OcongAdaptiveDialog(
    onDismissRequest = onDismiss,
    title = "Ekspor Project ke ZIP",
    maxWidthLandscape = 520.dp,
    actions = {
      TextButton(onClick = onDismiss, modifier = Modifier.heightIn(min = 48.dp)) { Text("Batal") }
    },
  ) {
    Column(verticalArrangement = Arrangement.spacedBy(10.dp), modifier = Modifier.fillMaxWidth()) {
      Text(
        text = "Pilih cara menyimpan arsip ZIP untuk \"$projectName\":",
        style = MaterialTheme.typography.bodySmall,
        color = ocongColors.textSecondary,
      )
      Button(
        onClick = {
          onDismiss()
          onSaveToDevice()
        },
        modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp).testTag("zip_export_saf_btn"),
      ) {
        Text("Simpan ke Penyimpanan Perangkat (SAF)")
      }
      OutlinedButton(
        onClick = {
          onDismiss()
          onShareSheet()
        },
        modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp).testTag("zip_export_share_btn"),
      ) {
        Text("Bagikan via Share Sheet")
      }
    }
  }
}
