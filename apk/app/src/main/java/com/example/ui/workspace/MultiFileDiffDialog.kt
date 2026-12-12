package com.example.ui.workspace

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Button
import androidx.compose.material3.Checkbox
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.example.core.diff.DiffEngine
import com.example.core.network.PatchOperationDto
import com.example.ui.adaptive.OcongAdaptiveDialog
import com.example.ui.theme.JetBrainsMonoFamily
import com.example.ui.theme.LocalOcongColors

@Composable
fun MultiFileDiffDialog(
  proposal: PendingAgentProposal,
  isApplying: Boolean,
  onApplySelected: (List<PatchOperationDto>) -> Unit,
  onDismiss: () -> Unit,
) {
  val ocongColors = LocalOcongColors.current
  val selectedStates =
    remember(proposal.runId, proposal.patches.size) {
      mutableStateListOf<Boolean>().apply { repeat(proposal.patches.size) { add(true) } }
    }
  val chosen = proposal.patches.filterIndexed { i, _ -> selectedStates.getOrElse(i) { true } }

  OcongAdaptiveDialog(
    onDismissRequest = onDismiss,
    title = "Tinjau Perubahan Multi-File (${proposal.patches.size})",
    maxWidthLandscape = 760.dp,
    actions = {
      TextButton(onClick = onDismiss, enabled = !isApplying, modifier = Modifier.heightIn(min = 48.dp)) {
        Text("Tolak")
      }
      Button(
        onClick = { onApplySelected(chosen) },
        enabled = !isApplying && chosen.isNotEmpty(),
        modifier = Modifier.heightIn(min = 48.dp).testTag("patch_apply_confirm_button"),
      ) {
        Text(if (isApplying) "Menerapkan..." else "Terapkan (${chosen.size})")
      }
    },
  ) {
    if (proposal.summary.isNotBlank()) {
      Text(proposal.summary, style = MaterialTheme.typography.bodySmall, color = ocongColors.textSecondary)
    }
    if (proposal.warnings.isNotEmpty()) {
      Surface(shape = RoundedCornerShape(8.dp), color = ocongColors.warningBg) {
        Text(
          text = proposal.warnings.joinToString("\n"),
          style = MaterialTheme.typography.labelSmall,
          color = ocongColors.warning,
          modifier = Modifier.fillMaxWidth().padding(8.dp),
        )
      }
    }
    LazyColumn(
      modifier = Modifier.weight(1f, fill = false).fillMaxWidth(),
      verticalArrangement = Arrangement.spacedBy(8.dp),
    ) {
      itemsIndexed(proposal.patches) { idx, patch ->
        val checked = selectedStates.getOrElse(idx) { true }
        val diffLines =
          remember(patch.path, patch.beforeContent, patch.afterContent, patch.content) {
            DiffEngine.computeLineDiff(
              beforeText = patch.beforeContent.orEmpty(),
              afterText = patch.afterContent ?: patch.content.orEmpty(),
            ).take(35)
          }

        Surface(
          shape = RoundedCornerShape(10.dp),
          color = ocongColors.bgInput,
          border = BorderStroke(1.dp, ocongColors.borderSubtle),
        ) {
          Column(modifier = Modifier.fillMaxWidth().padding(10.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            Row(
              verticalAlignment = Alignment.CenterVertically,
              horizontalArrangement = Arrangement.spacedBy(6.dp),
            ) {
              Checkbox(
                checked = checked,
                onCheckedChange = { if (idx < selectedStates.size) selectedStates[idx] = it },
              )
              Column(modifier = Modifier.weight(1f)) {
                Text(
                  text = "${patch.action.uppercase()} · ${patch.path}",
                  style = MaterialTheme.typography.labelLarge,
                  fontWeight = FontWeight.Bold,
                  color = ocongColors.textPrimary,
                )
                if (!patch.reason.isNullOrBlank()) {
                  Text(patch.reason, style = MaterialTheme.typography.labelSmall, color = ocongColors.textMuted)
                }
              }
            }
            Column(
              modifier = Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()),
            ) {
              diffLines.forEach { dl ->
                val prefix =
                  when (dl.type) {
                    com.example.core.diff.DiffLineType.ADD -> "+"
                    com.example.core.diff.DiffLineType.DELETE -> "-"
                    com.example.core.diff.DiffLineType.CONTEXT -> " "
                  }
                val color =
                  when (dl.type) {
                    com.example.core.diff.DiffLineType.ADD -> ocongColors.emerald
                    com.example.core.diff.DiffLineType.DELETE -> ocongColors.danger
                    com.example.core.diff.DiffLineType.CONTEXT -> ocongColors.textSecondary
                  }
                Text(
                  text = "$prefix ${dl.text}",
                  fontFamily = JetBrainsMonoFamily,
                  style = MaterialTheme.typography.labelSmall,
                  color = color,
                )
              }
            }
          }
        }
      }
    }
  }
}
