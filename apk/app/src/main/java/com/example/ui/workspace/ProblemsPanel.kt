package com.example.ui.workspace

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.CheckCircle
import androidx.compose.material.icons.filled.Error
import androidx.compose.material.icons.filled.Warning
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.example.core.workspace.DiagnosticSeverity
import com.example.core.workspace.WorkspaceProblem
import com.example.ui.theme.JetBrainsMonoFamily
import com.example.ui.theme.LocalOcongColors

@Composable
fun WorkspaceProblemsPane(
  problems: List<WorkspaceProblem>,
  activeFilePath: String?,
  onNavigateToProblem: (WorkspaceProblem) -> Unit,
  modifier: Modifier = Modifier,
) {
  val ocongColors = LocalOcongColors.current
  var activeFileOnly by rememberSaveable { mutableStateOf(false) }

  val filtered =
    remember(problems, activeFileOnly, activeFilePath) {
      if (activeFileOnly && !activeFilePath.isNullOrBlank()) {
        problems.filter { it.filePath == activeFilePath }
      } else {
        problems
      }
    }

  val errorCount = remember(filtered) { filtered.count { it.severity == DiagnosticSeverity.ERROR } }
  val warningCount = remember(filtered) { filtered.count { it.severity == DiagnosticSeverity.WARNING } }

  Column(
    modifier = modifier.fillMaxSize().background(ocongColors.ideBgCanvas).testTag("workspace_problems_pane"),
  ) {
    Column(
      modifier = Modifier.fillMaxWidth().background(ocongColors.ideBgPanel).padding(10.dp),
      verticalArrangement = Arrangement.spacedBy(6.dp),
    ) {
      Row(
        modifier = Modifier.fillMaxWidth(),
        horizontalArrangement = Arrangement.SpaceBetween,
        verticalAlignment = Alignment.CenterVertically,
      ) {
        Text(
          text = "Diagnostics (${filtered.size})",
          style = MaterialTheme.typography.titleSmall,
          fontWeight = FontWeight.Bold,
          color = ocongColors.textPrimary,
        )
        Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
          Surface(
            shape = RoundedCornerShape(6.dp),
            color = ocongColors.dangerBg,
          ) {
            Text(
              text = "$errorCount Error",
              style = MaterialTheme.typography.labelSmall,
              color = ocongColors.danger,
              fontWeight = FontWeight.SemiBold,
              modifier = Modifier.padding(horizontal = 6.dp, vertical = 2.dp),
            )
          }
          Surface(
            shape = RoundedCornerShape(6.dp),
            color = ocongColors.warningBg,
          ) {
            Text(
              text = "$warningCount Warning",
              style = MaterialTheme.typography.labelSmall,
              color = ocongColors.warning,
              fontWeight = FontWeight.SemiBold,
              modifier = Modifier.padding(horizontal = 6.dp, vertical = 2.dp),
            )
          }
        }
      }

      Text(
        text = "Pemeriksaan sintaks heuristik lokal (bracket, string, JSON, tag HTML, aturan dasar CSS — bukan compiler/type-checker penuh).",
        style = MaterialTheme.typography.labelSmall,
        color = ocongColors.textSecondary,
      )

      Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
        Surface(
          onClick = { activeFileOnly = false },
          shape = RoundedCornerShape(7.dp),
          color = if (!activeFileOnly) ocongColors.indigoActiveBg else ocongColors.ideBgHeader,
          border = BorderStroke(1.dp, if (!activeFileOnly) ocongColors.accent else ocongColors.ideBorder),
          modifier = Modifier.heightIn(min = 34.dp),
        ) {
          Box(contentAlignment = Alignment.Center, modifier = Modifier.padding(horizontal = 10.dp)) {
            Text("Semua File (${problems.size})", style = MaterialTheme.typography.labelSmall, color = ocongColors.textPrimary)
          }
        }
        Surface(
          onClick = { activeFileOnly = true },
          shape = RoundedCornerShape(7.dp),
          color = if (activeFileOnly) ocongColors.indigoActiveBg else ocongColors.ideBgHeader,
          border = BorderStroke(1.dp, if (activeFileOnly) ocongColors.accent else ocongColors.ideBorder),
          modifier = Modifier.heightIn(min = 34.dp),
        ) {
          Box(contentAlignment = Alignment.Center, modifier = Modifier.padding(horizontal = 10.dp)) {
            Text("File Aktif", style = MaterialTheme.typography.labelSmall, color = ocongColors.textPrimary)
          }
        }
      }
    }
    HorizontalDivider(color = ocongColors.ideBorder)

    if (filtered.isEmpty()) {
      Box(
        modifier = Modifier.weight(1f).fillMaxWidth().padding(24.dp),
        contentAlignment = Alignment.Center,
      ) {
        Column(
          horizontalAlignment = Alignment.CenterHorizontally,
          verticalArrangement = Arrangement.spacedBy(8.dp),
        ) {
          Icon(
            Icons.Filled.CheckCircle,
            contentDescription = null,
            tint = ocongColors.emerald,
            modifier = Modifier.size(36.dp),
          )
          Text(
            text = "Tidak ada error atau warning sintaks heuristik.",
            style = MaterialTheme.typography.bodySmall,
            color = ocongColors.textSecondary,
          )
        }
      }
    } else {
      LazyColumn(
        modifier = Modifier.weight(1f).fillMaxWidth().padding(10.dp),
        verticalArrangement = Arrangement.spacedBy(8.dp),
      ) {
        items(
          items = filtered,
          key = { "${it.filePath}:${it.line}:${it.column}:${it.rule}:${it.message.hashCode()}" },
        ) { problem ->
          val isErr = problem.severity == DiagnosticSeverity.ERROR
          Surface(
            onClick = { onNavigateToProblem(problem) },
            shape = RoundedCornerShape(10.dp),
            color = ocongColors.ideBgHeader,
            border = BorderStroke(1.dp, if (isErr) ocongColors.danger.copy(alpha = 0.45f) else ocongColors.warning.copy(alpha = 0.45f)),
            modifier = Modifier.fillMaxWidth().testTag("problem_item_${problem.filePath}_${problem.line}_${problem.column}"),
          ) {
            Row(
              modifier = Modifier.fillMaxWidth().padding(10.dp),
              horizontalArrangement = Arrangement.spacedBy(10.dp),
              verticalAlignment = Alignment.Top,
            ) {
              Icon(
                imageVector = if (isErr) Icons.Filled.Error else Icons.Filled.Warning,
                contentDescription = problem.severity.name,
                tint = if (isErr) ocongColors.danger else ocongColors.warning,
                modifier = Modifier.size(18.dp).padding(top = 2.dp),
              )
              Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                Text(
                  text = problem.message,
                  style = MaterialTheme.typography.bodySmall,
                  fontWeight = FontWeight.Medium,
                  color = ocongColors.textPrimary,
                )
                Row(
                  horizontalArrangement = Arrangement.spacedBy(8.dp),
                  verticalAlignment = Alignment.CenterVertically,
                ) {
                  Text(
                    text = "${problem.filePath}:${problem.line}:${problem.column}",
                    fontFamily = JetBrainsMonoFamily,
                    style = MaterialTheme.typography.labelSmall,
                    color = ocongColors.accent,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                  )
                  Text(
                    text = problem.rule,
                    style = MaterialTheme.typography.labelSmall,
                    color = ocongColors.textMuted,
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
