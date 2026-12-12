package com.example.ui.workspace

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.AutoAwesome
import androidx.compose.material.icons.filled.History
import androidx.compose.material.icons.filled.Memory
import androidx.compose.material.icons.filled.PlayArrow
import androidx.compose.material.icons.filled.Stop
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.luminance
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.example.R
import com.example.ui.chat.MarkdownMessageView
import com.example.ui.theme.JetBrainsMonoFamily
import com.example.ui.theme.LocalOcongColors
import com.example.ui.theme.OcongPlaceholderText

@Composable
fun AgenticCodingPanel(
  state: CloudWorkspaceUiState,
  onTaskChange: (String) -> Unit,
  onStartAgent: () -> Unit,
  onCancelAgent: () -> Unit,
  onOpenMemory: () -> Unit,
  onOpenCheckpoints: () -> Unit,
  modifier: Modifier = Modifier,
) {
  val ocongColors = LocalOcongColors.current
  val isDarkTheme = ocongColors.bgMain.luminance() < 0.5f

  BoxWithConstraints(
    modifier = modifier.fillMaxSize().background(ocongColors.bgMain),
  ) {
    val isCompactHeight = maxHeight < 460.dp
    val isCompactWidth = maxWidth < 380.dp
    val useInlineTaskBar = isCompactHeight && maxWidth >= 460.dp

    Column(
      modifier = Modifier.fillMaxSize().padding(if (isCompactHeight) 10.dp else 14.dp),
      verticalArrangement = Arrangement.spacedBy(if (isCompactHeight) 8.dp else 12.dp),
    ) {
      Row(
        modifier = Modifier.fillMaxWidth(),
        horizontalArrangement = Arrangement.SpaceBetween,
        verticalAlignment = Alignment.CenterVertically,
      ) {
        Row(
          verticalAlignment = Alignment.CenterVertically,
          horizontalArrangement = Arrangement.spacedBy(6.dp),
          modifier = Modifier.weight(1f),
        ) {
          Icon(Icons.Filled.AutoAwesome, contentDescription = null, tint = ocongColors.accent, modifier = Modifier.size(18.dp))
          Text(
            text = if (isCompactWidth) "Agent AI (10)" else "Agentic Coding (10 Langkah)",
            style = if (isCompactHeight) MaterialTheme.typography.titleSmall else MaterialTheme.typography.titleMedium,
            fontWeight = FontWeight.Bold,
            color = ocongColors.textPrimary,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
          )
        }
        Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
          OutlinedButton(
            onClick = onOpenMemory,
            contentPadding = PaddingValues(horizontal = if (isCompactWidth) 8.dp else 12.dp),
            modifier = Modifier.heightIn(min = 48.dp).testTag("agent_memory_button"),
          ) {
            Icon(Icons.Filled.Memory, contentDescription = null, modifier = Modifier.size(16.dp))
            if (!isCompactWidth) {
              Spacer(modifier = Modifier.width(4.dp))
              Text("Memory")
            }
          }
          OutlinedButton(
            onClick = onOpenCheckpoints,
            contentPadding = PaddingValues(horizontal = if (isCompactWidth) 8.dp else 12.dp),
            modifier = Modifier.heightIn(min = 48.dp).testTag("agent_checkpoints_button"),
          ) {
            Icon(Icons.Filled.History, contentDescription = null, modifier = Modifier.size(16.dp))
            if (!isCompactWidth) {
              Spacer(modifier = Modifier.width(4.dp))
              Text("Checkpoint")
            }
          }
        }
      }

      if (useInlineTaskBar) {
        Row(
          modifier = Modifier.fillMaxWidth(),
          verticalAlignment = Alignment.CenterVertically,
          horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
          OutlinedTextField(
            value = state.agentTaskInput,
            onValueChange = onTaskChange,
            placeholder = { OcongPlaceholderText(stringResource(R.string.placeholder_agent_task)) },
            singleLine = true,
            modifier = Modifier.weight(1f).testTag("agent_task_input"),
          )
          if (state.isAgentRunning) {
            Button(
              onClick = onCancelAgent,
              colors = ButtonDefaults.buttonColors(containerColor = ocongColors.danger),
              modifier = Modifier.heightIn(min = 48.dp).testTag("agent_stop_button"),
            ) {
              Icon(Icons.Filled.Stop, contentDescription = null, modifier = Modifier.size(18.dp))
              Spacer(modifier = Modifier.width(4.dp))
              Text("Stop")
            }
          } else {
            Button(
              onClick = onStartAgent,
              enabled = state.activeProject != null && state.agentTaskInput.trim().length >= 3,
              modifier = Modifier.heightIn(min = 48.dp).testTag("agent_start_button"),
            ) {
              Icon(Icons.Filled.PlayArrow, contentDescription = null, modifier = Modifier.size(18.dp))
              Spacer(modifier = Modifier.width(4.dp))
              Text("Jalankan")
            }
          }
        }
      } else {
        OutlinedTextField(
          value = state.agentTaskInput,
          onValueChange = onTaskChange,
          label = { Text("Instruksi perubahan multi-file untuk Ocong AI") },
          placeholder = {
            OcongPlaceholderText(
              text = stringResource(R.string.placeholder_agent_task_example),
              maxLines = 2,
            )
          },
          minLines = if (isCompactHeight) 1 else 2,
          maxLines = if (isCompactHeight) 2 else 4,
          modifier = Modifier.fillMaxWidth().testTag("agent_task_input"),
        )

        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
          if (state.isAgentRunning) {
            Button(
              onClick = onCancelAgent,
              colors = ButtonDefaults.buttonColors(containerColor = ocongColors.danger),
              modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp).testTag("agent_stop_button"),
            ) {
              Icon(Icons.Filled.Stop, contentDescription = null, modifier = Modifier.size(18.dp))
              Spacer(modifier = Modifier.width(6.dp))
              Text("Hentikan Agent")
            }
          } else {
            Button(
              onClick = onStartAgent,
              enabled = state.activeProject != null && state.agentTaskInput.trim().length >= 3,
              modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp).testTag("agent_start_button"),
            ) {
              Icon(Icons.Filled.PlayArrow, contentDescription = null, modifier = Modifier.size(18.dp))
              Spacer(modifier = Modifier.width(6.dp))
              Text("Jalankan Agentic Coding")
            }
          }
        }
      }

      state.agentStep?.let { step ->
        Surface(
          shape = RoundedCornerShape(12.dp),
          color = ocongColors.bgElevated,
          border = BorderStroke(1.dp, ocongColors.border),
        ) {
          Column(modifier = Modifier.fillMaxWidth().padding(10.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
            Text(
              text = "Langkah ${step.currentStep}/10 · ${step.title}",
              style = MaterialTheme.typography.labelLarge,
              fontWeight = FontWeight.Bold,
              color = ocongColors.accent,
            )
            LinearProgressIndicator(
              progress = { (step.currentStep / 10f).coerceIn(0.05f, 1f) },
              modifier = Modifier.fillMaxWidth(),
              color = ocongColors.accent,
            )
            state.agentUsage?.let { u ->
              Text(
                text = "Token: ${u.totalTokens} (prompt ${u.promptTokens}, output ${u.candidateTokens})",
                style = MaterialTheme.typography.labelSmall,
                color = ocongColors.textMuted,
              )
            }
          }
        }
      }

      HorizontalDivider(color = ocongColors.borderSubtle)

      LazyColumn(
        modifier = Modifier.weight(1f).fillMaxWidth(),
        verticalArrangement = Arrangement.spacedBy(8.dp),
      ) {
        state.postApplyReview?.let { review ->
          item {
            Surface(
              shape = RoundedCornerShape(12.dp),
              color = ocongColors.emeraldBg,
              border = BorderStroke(1.dp, ocongColors.emerald.copy(alpha = 0.5f)),
            ) {
              Column(modifier = Modifier.fillMaxWidth().padding(12.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                Text("AI Post-Apply Review (Langkah 9–10)", fontWeight = FontWeight.Bold, color = ocongColors.emerald)
                MarkdownMessageView(markdown = review, isDarkTheme = isDarkTheme)
              }
            }
          }
        }

        state.agentPlan?.let { plan ->
          item {
            Surface(
              shape = RoundedCornerShape(12.dp),
              color = ocongColors.bgSidebar,
              border = BorderStroke(1.dp, ocongColors.borderSubtle),
            ) {
              Column(modifier = Modifier.fillMaxWidth().padding(12.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                Text("Rencana Implementasi", fontWeight = FontWeight.Bold, color = ocongColors.textPrimary)
                if (plan.goalSummary.isNotBlank()) {
                  Text(plan.goalSummary, style = MaterialTheme.typography.bodySmall, color = ocongColors.textSecondary)
                }
                plan.plan.forEach { st ->
                  Text("• [${st.action.uppercase()}] ${st.file}: ${st.description}", style = MaterialTheme.typography.labelSmall, color = ocongColors.textPrimary)
                }
                if (plan.riskNotes.isNotBlank()) {
                  Text("Catatan risiko: ${plan.riskNotes}", style = MaterialTheme.typography.labelSmall, color = ocongColors.warning)
                }
              }
            }
          }
        }

        if (state.agentLogs.isNotEmpty()) {
          item {
            Text("Log Eksekusi", style = MaterialTheme.typography.labelMedium, fontWeight = FontWeight.Bold, color = ocongColors.textSecondary)
          }
          items(state.agentLogs) { line ->
            Text(
              text = "> $line",
              fontFamily = JetBrainsMonoFamily,
              style = MaterialTheme.typography.labelSmall,
              color = ocongColors.textSecondary,
            )
          }
        }

        if (state.agentRuns.isNotEmpty()) {
          item {
            Text("Riwayat Agent Runs", style = MaterialTheme.typography.labelMedium, fontWeight = FontWeight.Bold, color = ocongColors.textSecondary)
          }
          items(state.agentRuns.take(8), key = { it.id }) { run ->
            Surface(
              shape = RoundedCornerShape(10.dp),
              color = ocongColors.bgSidebar,
              border = BorderStroke(1.dp, ocongColors.borderSubtle),
            ) {
              Column(modifier = Modifier.fillMaxWidth().padding(10.dp), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                Text(run.task, fontWeight = FontWeight.SemiBold, color = ocongColors.textPrimary, maxLines = 2)
                Text("${run.status.uppercase()} · ${run.iterations} iterasi · ${run.created_at}", style = MaterialTheme.typography.labelSmall, color = ocongColors.textMuted)
              }
            }
          }
        }
      }
    }
  }
}
