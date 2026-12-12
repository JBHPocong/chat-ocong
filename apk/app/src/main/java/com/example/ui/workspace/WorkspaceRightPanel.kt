package com.example.ui.workspace

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.Chat
import androidx.compose.material.icons.filled.AutoAwesome
import androidx.compose.material.icons.filled.BugReport
import androidx.compose.material.icons.filled.Visibility
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.example.ui.theme.LocalOcongColors

@Composable
fun WorkspaceRightPanel(
  activeTab: WorkspaceRightTab,
  onSelectTab: (WorkspaceRightTab) -> Unit,
  previewContent: @Composable () -> Unit,
  agentContent: @Composable () -> Unit,
  chatContent: @Composable () -> Unit,
  previewTabTag: String = WorkspaceRightTab.PREVIEW.tag,
  agentTabTag: String = WorkspaceRightTab.AGENT.tag,
  chatTabTag: String = WorkspaceRightTab.CHAT.tag,
  modifier: Modifier = Modifier,
  problemsContent: @Composable () -> Unit = {},
  problemCount: Int = 0,
  problemsTabTag: String = WorkspaceRightTab.PROBLEMS.tag,
) {
  val ocongColors = LocalOcongColors.current

  Column(
    modifier = modifier.fillMaxSize().background(ocongColors.ideBgCanvas),
  ) {
    Row(
      modifier =
        Modifier
          .fillMaxWidth()
          .background(ocongColors.ideBgHeader)
          .horizontalScroll(rememberScrollState())
          .padding(horizontal = 8.dp, vertical = 5.dp),
      horizontalArrangement = Arrangement.spacedBy(6.dp),
      verticalAlignment = Alignment.CenterVertically,
    ) {
      RightPanelTabChip(
        icon = Icons.Filled.Visibility,
        label = WorkspaceRightTab.PREVIEW.label,
        selected = activeTab == WorkspaceRightTab.PREVIEW,
        tag = previewTabTag,
        onClick = { onSelectTab(WorkspaceRightTab.PREVIEW) },
      )
      RightPanelTabChip(
        icon = Icons.Filled.AutoAwesome,
        label = WorkspaceRightTab.AGENT.label,
        selected = activeTab == WorkspaceRightTab.AGENT,
        tag = agentTabTag,
        onClick = { onSelectTab(WorkspaceRightTab.AGENT) },
      )
      RightPanelTabChip(
        icon = Icons.AutoMirrored.Filled.Chat,
        label = WorkspaceRightTab.CHAT.label,
        selected = activeTab == WorkspaceRightTab.CHAT,
        tag = chatTabTag,
        onClick = { onSelectTab(WorkspaceRightTab.CHAT) },
      )
      RightPanelTabChip(
        icon = Icons.Filled.BugReport,
        label = if (problemCount > 0) "Problems ($problemCount)" else WorkspaceRightTab.PROBLEMS.label,
        selected = activeTab == WorkspaceRightTab.PROBLEMS,
        tag = problemsTabTag,
        onClick = { onSelectTab(WorkspaceRightTab.PROBLEMS) },
      )
    }
    HorizontalDivider(color = ocongColors.ideBorder)

    Box(modifier = Modifier.weight(1f).fillMaxWidth()) {
      when (activeTab) {
        WorkspaceRightTab.PREVIEW -> previewContent()
        WorkspaceRightTab.AGENT -> agentContent()
        WorkspaceRightTab.CHAT -> chatContent()
        WorkspaceRightTab.PROBLEMS -> problemsContent()
      }
    }
  }
}

@Composable
private fun RightPanelTabChip(
  icon: ImageVector,
  label: String,
  selected: Boolean,
  tag: String,
  onClick: () -> Unit,
) {
  val ocongColors = LocalOcongColors.current
  Surface(
    onClick = onClick,
    shape = RoundedCornerShape(8.dp),
    color = if (selected) ocongColors.indigoActiveBg else ocongColors.ideBgPanel,
    border = BorderStroke(1.dp, if (selected) ocongColors.accent else ocongColors.ideBorder),
    modifier = Modifier.heightIn(min = 38.dp).testTag(tag),
  ) {
    Row(
      modifier = Modifier.padding(horizontal = 10.dp, vertical = 5.dp),
      verticalAlignment = Alignment.CenterVertically,
      horizontalArrangement = Arrangement.spacedBy(5.dp),
    ) {
      Icon(
        imageVector = icon,
        contentDescription = label,
        tint = if (selected) ocongColors.accent else ocongColors.textSecondary,
        modifier = Modifier.size(15.dp),
      )
      Text(
        text = label,
        style = MaterialTheme.typography.labelSmall,
        fontWeight = if (selected) FontWeight.Bold else FontWeight.Medium,
        color = if (selected) ocongColors.textPrimary else ocongColors.textSecondary,
        maxLines = 1,
      )
    }
  }
}
