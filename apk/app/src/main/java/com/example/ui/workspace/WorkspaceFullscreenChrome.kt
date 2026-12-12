package com.example.ui.workspace

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.ime
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.Chat
import androidx.compose.material.icons.automirrored.filled.ViewSidebar
import androidx.compose.material.icons.filled.AutoAwesome
import androidx.compose.material.icons.filled.Bolt
import androidx.compose.material.icons.filled.BugReport
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.Code
import androidx.compose.material.icons.filled.FullscreenExit
import androidx.compose.material.icons.filled.KeyboardArrowDown
import androidx.compose.material.icons.filled.MoreVert
import androidx.compose.material.icons.filled.Terminal
import androidx.compose.material.icons.filled.Visibility
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.example.ui.theme.LocalOcongColors

@Composable
fun WorkspaceFullscreenShell(
  projectName: String,
  useLandscapeFullscreen: Boolean,
  hasAgentTab: Boolean,
  activePortraitTab: String,
  onSelectPortraitTab: (String) -> Unit,
  isFullscreenExplorerOpen: Boolean,
  onToggleFullscreenExplorer: () -> Unit,
  onDismissFullscreenExplorer: () -> Unit,
  showLandscapeSideExplorer: Boolean,
  onToggleLandscapeSideExplorer: () -> Unit,
  landscapeRightPanelMode: String,
  onSelectLandscapeRightPanel: (String) -> Unit,
  isTerminalOpenPortrait: Boolean,
  onToggleTerminalPortrait: () -> Unit,
  onCloseTerminalPortrait: () -> Unit,
  explorerWidthDp: Float,
  onExplorerWidthChange: (Float) -> Unit,
  rightPanelWidthDp: Float,
  onRightPanelWidthChange: (Float) -> Unit,
  onExitFullscreen: () -> Unit,
  projectMenuOpen: Boolean,
  onProjectMenuOpenChange: (Boolean) -> Unit,
  projectsMenuContent: @Composable ColumnScope.(onDismiss: () -> Unit) -> Unit,
  overflowMenuOpen: Boolean,
  onOverflowMenuOpenChange: (Boolean) -> Unit,
  overflowMenuContent: @Composable ColumnScope.(onDismiss: () -> Unit) -> Unit,
  explorerContent: @Composable (onFileSelectedCloseOverlay: () -> Unit) -> Unit,
  editorContent: @Composable () -> Unit,
  previewContent: @Composable () -> Unit,
  terminalContent: @Composable (onClose: () -> Unit) -> Unit,
  agentContent: (@Composable () -> Unit)? = null,
  chatContent: (@Composable () -> Unit)? = null,
  onOpenCommandPalette: (() -> Unit)? = null,
  modifier: Modifier = Modifier,
  problemsContent: (@Composable () -> Unit)? = null,
  problemCount: Int = 0,
) {
  val ocongColors = LocalOcongColors.current
  val density = LocalDensity.current
  val isImeVisible = WindowInsets.ime.getBottom(density) > 0

  BoxWithConstraints(
    modifier = modifier.fillMaxSize().background(ocongColors.ideBgCanvas).testTag("workspace_fullscreen_container"),
  ) {
    val isCompactHeight = maxHeight < 420.dp || (isImeVisible && maxHeight < 500.dp)
    val isUltraShortIme = isImeVisible && maxHeight < 260.dp
    val buttonSize = if (isUltraShortIme) 36.dp else if (isCompactHeight) 40.dp else 44.dp
    val showButtonLabels = maxWidth >= 600.dp

    Column(modifier = Modifier.fillMaxSize()) {
      // Compact Full Screen / Focus Mode Workspace Toolbar
      Surface(color = ocongColors.ideBgHeader) {
        Column {
          Row(
            modifier =
              Modifier
                .fillMaxWidth()
                .padding(horizontal = 6.dp, vertical = if (isCompactHeight) 1.dp else 3.dp)
                .testTag("workspace_fullscreen_toolbar"),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(4.dp),
          ) {
            IconButton(
              onClick = onExitFullscreen,
              modifier = Modifier.size(buttonSize).testTag("workspace_fullscreen_toggle"),
            ) {
              Icon(
                imageVector = Icons.Filled.FullscreenExit,
                contentDescription = "Keluar Full Screen",
                tint = ocongColors.accent,
              )
            }

            IconButton(
              onClick = {
                if (useLandscapeFullscreen) onToggleLandscapeSideExplorer() else onToggleFullscreenExplorer()
              },
              modifier = Modifier.size(buttonSize).testTag("workspace_toggle_explorer"),
            ) {
              val explorerActive =
                if (useLandscapeFullscreen) showLandscapeSideExplorer else isFullscreenExplorerOpen
              Icon(
                imageVector = Icons.AutoMirrored.Filled.ViewSidebar,
                contentDescription = "Buka atau tutup Explorer",
                tint = if (explorerActive) ocongColors.accent else ocongColors.textSecondary,
              )
            }

            // Compact Project Selector Menu
            Box(modifier = Modifier.weight(1f)) {
              OutlinedButton(
                onClick = { onProjectMenuOpenChange(true) },
                contentPadding = PaddingValues(horizontal = 8.dp),
                modifier =
                  Modifier
                    .fillMaxWidth()
                    .heightIn(min = buttonSize)
                    .testTag("workspace_fullscreen_project_button"),
              ) {
                Text(
                  text = projectName.ifBlank { "Project" },
                  style = MaterialTheme.typography.labelMedium,
                  maxLines = 1,
                  overflow = TextOverflow.Ellipsis,
                  modifier = Modifier.weight(1f),
                )
                Icon(Icons.Filled.KeyboardArrowDown, contentDescription = null, modifier = Modifier.size(16.dp))
              }
              DropdownMenu(
                expanded = projectMenuOpen,
                onDismissRequest = { onProjectMenuOpenChange(false) },
              ) {
                projectsMenuContent { onProjectMenuOpenChange(false) }
              }
            }

            if (useLandscapeFullscreen) {
              FullscreenToggleChip(
                icon = Icons.Filled.Visibility,
                label = "Preview",
                showLabel = showButtonLabels,
                selected = landscapeRightPanelMode == "PREVIEW",
                minHeight = buttonSize,
                tag = "workspace_toggle_preview",
                onClick = {
                  onSelectLandscapeRightPanel(if (landscapeRightPanelMode == "PREVIEW") "NONE" else "PREVIEW")
                },
              )
              if (hasAgentTab && agentContent != null) {
                FullscreenToggleChip(
                  icon = Icons.Filled.AutoAwesome,
                  label = "AI",
                  showLabel = showButtonLabels,
                  selected = landscapeRightPanelMode == "AGENT",
                  minHeight = buttonSize,
                  tag = "workspace_toggle_agent",
                  onClick = {
                    onSelectLandscapeRightPanel(if (landscapeRightPanelMode == "AGENT") "NONE" else "AGENT")
                  },
                )
              }
              if (chatContent != null) {
                FullscreenToggleChip(
                  icon = Icons.AutoMirrored.Filled.Chat,
                  label = "Chat",
                  showLabel = showButtonLabels,
                  selected = landscapeRightPanelMode == "CHAT",
                  minHeight = buttonSize,
                  tag = "workspace_toggle_chat",
                  onClick = {
                    onSelectLandscapeRightPanel(if (landscapeRightPanelMode == "CHAT") "NONE" else "CHAT")
                  },
                )
              }
              if (problemsContent != null) {
                FullscreenToggleChip(
                  icon = Icons.Filled.BugReport,
                  label = if (problemCount > 0) "Err ($problemCount)" else "Problems",
                  showLabel = showButtonLabels,
                  selected = landscapeRightPanelMode == "PROBLEMS",
                  minHeight = buttonSize,
                  tag = "workspace_toggle_problems",
                  onClick = {
                    onSelectLandscapeRightPanel(if (landscapeRightPanelMode == "PROBLEMS") "NONE" else "PROBLEMS")
                  },
                )
              }
              FullscreenToggleChip(
                icon = Icons.Filled.Terminal,
                label = "Terminal",
                showLabel = showButtonLabels,
                selected = landscapeRightPanelMode == "TERMINAL",
                minHeight = buttonSize,
                tag = "workspace_toggle_terminal",
                onClick = {
                  onSelectLandscapeRightPanel(if (landscapeRightPanelMode == "TERMINAL") "NONE" else "TERMINAL")
                },
              )
            } else {
              FullscreenToggleChip(
                icon = Icons.Filled.Code,
                label = "Editor",
                showLabel = false,
                selected = activePortraitTab == "EDITOR",
                minHeight = buttonSize,
                tag = "fullscreen_tab_editor",
                onClick = { onSelectPortraitTab("EDITOR") },
              )
              FullscreenToggleChip(
                icon = Icons.Filled.Visibility,
                label = "Preview",
                showLabel = false,
                selected = activePortraitTab == "PREVIEW",
                minHeight = buttonSize,
                tag = "fullscreen_tab_preview",
                onClick = { onSelectPortraitTab("PREVIEW") },
              )
              if (hasAgentTab && agentContent != null) {
                FullscreenToggleChip(
                  icon = Icons.Filled.AutoAwesome,
                  label = "Agent AI",
                  showLabel = false,
                  selected = activePortraitTab == "AGENT",
                  minHeight = buttonSize,
                  tag = "fullscreen_tab_agent",
                  onClick = { onSelectPortraitTab("AGENT") },
                )
              }
              if (chatContent != null) {
                FullscreenToggleChip(
                  icon = Icons.AutoMirrored.Filled.Chat,
                  label = "Project Chat",
                  showLabel = false,
                  selected = activePortraitTab == "CHAT",
                  minHeight = buttonSize,
                  tag = "fullscreen_tab_chat",
                  onClick = { onSelectPortraitTab("CHAT") },
                )
              }
              if (problemsContent != null) {
                FullscreenToggleChip(
                  icon = Icons.Filled.BugReport,
                  label = if (problemCount > 0) "Problems ($problemCount)" else "Problems",
                  showLabel = false,
                  selected = activePortraitTab == "PROBLEMS",
                  minHeight = buttonSize,
                  tag = "fullscreen_tab_problems",
                  onClick = { onSelectPortraitTab("PROBLEMS") },
                )
              }
              FullscreenToggleChip(
                icon = Icons.Filled.Terminal,
                label = "Terminal",
                showLabel = false,
                selected = isTerminalOpenPortrait,
                minHeight = buttonSize,
                tag = "workspace_toggle_terminal",
                onClick = onToggleTerminalPortrait,
              )
            }

            if (onOpenCommandPalette != null) {
              IconButton(
                onClick = onOpenCommandPalette,
                modifier = Modifier.size(buttonSize).testTag("workspace_command_palette_button"),
              ) {
                Icon(
                  imageVector = Icons.Filled.Bolt,
                  contentDescription = "Command Palette (Ctrl+Shift+P)",
                  tint = ocongColors.textSecondary,
                )
              }
            }

            Box {
              IconButton(
                onClick = { onOverflowMenuOpenChange(true) },
                modifier = Modifier.size(buttonSize).testTag("workspace_fullscreen_more_button"),
              ) {
                Icon(
                  imageVector = Icons.Filled.MoreVert,
                  contentDescription = "Menu aksi project",
                  tint = ocongColors.textSecondary,
                )
              }
              DropdownMenu(
                expanded = overflowMenuOpen,
                onDismissRequest = { onOverflowMenuOpenChange(false) },
              ) {
                overflowMenuContent { onOverflowMenuOpenChange(false) }
              }
            }
          }
          HorizontalDivider(color = ocongColors.ideBorder)
        }
      }

      // Main Adaptive Full Screen Workspace Body
      BoxWithConstraints(modifier = Modifier.weight(1f).fillMaxWidth()) {
        val bodyWidth = maxWidth
        val bodyHeight = maxHeight

        if (useLandscapeFullscreen) {
          val maxExplorer = (bodyWidth * 0.36f).coerceAtLeast(156.dp)
          val clampedExplorer = explorerWidthDp.dp.coerceIn(148.dp, maxExplorer)
          val remainingAfterExplorer =
            bodyWidth - (if (showLandscapeSideExplorer) clampedExplorer + 12.dp else 0.dp)
          val maxRight = (remainingAfterExplorer - 180.dp).coerceAtLeast(180.dp)
          val clampedRight = rightPanelWidthDp.dp.coerceIn(180.dp, maxRight)

          Row(
            modifier = Modifier.fillMaxSize().testTag("workspace_fullscreen_landscape_layout"),
          ) {
            if (showLandscapeSideExplorer) {
              Box(
                modifier =
                  Modifier
                    .width(clampedExplorer)
                    .fillMaxHeight()
                    .testTag("workspace_fullscreen_explorer_panel"),
              ) {
                explorerContent {}
              }
              WorkspaceResizableDivider(
                testTag = "workspace_explorer_resize_handle",
                onDragDeltaDp = { delta ->
                  onExplorerWidthChange((explorerWidthDp + delta).coerceIn(148f, maxExplorer.value))
                },
              )
            }

            Box(
              modifier =
                Modifier
                  .weight(1f)
                  .fillMaxHeight()
                  .testTag("workspace_fullscreen_editor_host"),
            ) {
              editorContent()
            }

            if (landscapeRightPanelMode != "NONE") {
              WorkspaceResizableDivider(
                testTag = "workspace_right_resize_handle",
                onDragDeltaDp = { delta ->
                  onRightPanelWidthChange((rightPanelWidthDp - delta).coerceIn(180f, maxRight.value))
                },
              )
              Box(
                modifier = Modifier.width(clampedRight).fillMaxHeight(),
              ) {
                when (landscapeRightPanelMode) {
                  "PREVIEW" ->
                    Box(modifier = Modifier.fillMaxSize().testTag("workspace_fullscreen_preview_panel")) {
                      previewContent()
                    }
                  "TERMINAL" ->
                    Box(modifier = Modifier.fillMaxSize().testTag("workspace_fullscreen_terminal_panel")) {
                      terminalContent { onSelectLandscapeRightPanel("NONE") }
                    }
                  "AGENT" ->
                    if (agentContent != null) {
                      Box(modifier = Modifier.fillMaxSize().testTag("workspace_fullscreen_agent_panel")) {
                        agentContent()
                      }
                    }
                  "CHAT" ->
                    if (chatContent != null) {
                      Box(modifier = Modifier.fillMaxSize().testTag("workspace_fullscreen_chat_panel")) {
                        chatContent()
                      }
                    }
                  "PROBLEMS" ->
                    if (problemsContent != null) {
                      Box(modifier = Modifier.fillMaxSize().testTag("workspace_fullscreen_problems_panel")) {
                        problemsContent()
                      }
                    }
                }
              }
            }
          }
        } else {
          // Portrait Full Screen: Editor maximizes full screen, Explorer is drawer overlay, Terminal is bottom sheet
          Box(modifier = Modifier.fillMaxSize().testTag("workspace_fullscreen_portrait_layout")) {
            Box(modifier = Modifier.fillMaxSize()) {
              when (activePortraitTab) {
                "PREVIEW" ->
                  Box(modifier = Modifier.fillMaxSize().testTag("workspace_fullscreen_preview_panel")) {
                    previewContent()
                  }
                "AGENT" ->
                  if (agentContent != null) {
                    Box(modifier = Modifier.fillMaxSize().testTag("workspace_fullscreen_agent_panel")) {
                      agentContent()
                    }
                  } else {
                    Box(modifier = Modifier.fillMaxSize().testTag("workspace_fullscreen_editor_host")) {
                      editorContent()
                    }
                  }
                "CHAT" ->
                  if (chatContent != null) {
                    Box(modifier = Modifier.fillMaxSize().testTag("workspace_fullscreen_chat_panel")) {
                      chatContent()
                    }
                  } else {
                    Box(modifier = Modifier.fillMaxSize().testTag("workspace_fullscreen_editor_host")) {
                      editorContent()
                    }
                  }
                "PROBLEMS" ->
                  if (problemsContent != null) {
                    Box(modifier = Modifier.fillMaxSize().testTag("workspace_fullscreen_problems_panel")) {
                      problemsContent()
                    }
                  } else {
                    Box(modifier = Modifier.fillMaxSize().testTag("workspace_fullscreen_editor_host")) {
                      editorContent()
                    }
                  }
                else ->
                  Box(modifier = Modifier.fillMaxSize().testTag("workspace_fullscreen_editor_host")) {
                    editorContent()
                  }
              }
            }

            if (isTerminalOpenPortrait) {
              val sheetMaxHeight = (bodyHeight * 0.45f).coerceAtLeast(140.dp)
              Surface(
                tonalElevation = 8.dp,
                color = ocongColors.ideBgPanel,
                border = BorderStroke(1.dp, ocongColors.ideBorder),
                modifier =
                  Modifier
                    .align(Alignment.BottomCenter)
                    .fillMaxWidth()
                    .heightIn(min = 132.dp, max = sheetMaxHeight)
                    .testTag("workspace_fullscreen_terminal_sheet"),
              ) {
                terminalContent(onCloseTerminalPortrait)
              }
            }

            if (isFullscreenExplorerOpen) {
              val drawerWidth = (bodyWidth * 0.78f).coerceIn(220.dp, 310.dp)
              Box(modifier = Modifier.fillMaxSize()) {
                Box(
                  modifier =
                    Modifier
                      .fillMaxSize()
                      .background(Color.Black.copy(alpha = 0.45f))
                      .clickable(
                        interactionSource = remember { MutableInteractionSource() },
                        indication = null,
                        onClick = onDismissFullscreenExplorer,
                      )
                      .testTag("workspace_fullscreen_explorer_scrim"),
                )
                Surface(
                  color = ocongColors.ideBgPanel,
                  border = BorderStroke(1.dp, ocongColors.ideBorder),
                  tonalElevation = 8.dp,
                  modifier =
                    Modifier
                      .align(Alignment.CenterStart)
                      .width(drawerWidth)
                      .fillMaxHeight()
                      .testTag("workspace_fullscreen_explorer_drawer"),
                ) {
                  Column(modifier = Modifier.fillMaxSize()) {
                    Row(
                      modifier =
                        Modifier
                          .fillMaxWidth()
                          .background(ocongColors.ideBgHeader)
                          .padding(horizontal = 10.dp, vertical = 2.dp),
                      verticalAlignment = Alignment.CenterVertically,
                      horizontalArrangement = Arrangement.SpaceBetween,
                    ) {
                      Text(
                        text = "File Explorer",
                        style = MaterialTheme.typography.labelLarge,
                        fontWeight = FontWeight.Bold,
                        color = ocongColors.textPrimary,
                      )
                      IconButton(
                        onClick = onDismissFullscreenExplorer,
                        modifier = Modifier.size(40.dp).testTag("workspace_fullscreen_explorer_close"),
                      ) {
                        Icon(
                          Icons.Filled.Close,
                          contentDescription = "Tutup Explorer",
                          tint = ocongColors.textPrimary,
                        )
                      }
                    }
                    HorizontalDivider(color = ocongColors.ideBorder)
                    Box(modifier = Modifier.weight(1f).fillMaxWidth()) {
                      explorerContent(onDismissFullscreenExplorer)
                    }
                  }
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
private fun FullscreenToggleChip(
  icon: ImageVector,
  label: String,
  showLabel: Boolean,
  selected: Boolean,
  minHeight: androidx.compose.ui.unit.Dp,
  tag: String,
  onClick: () -> Unit,
) {
  val ocongColors = LocalOcongColors.current
  Surface(
    onClick = onClick,
    shape = RoundedCornerShape(8.dp),
    color = if (selected) ocongColors.indigoActiveBg else ocongColors.ideBgPanel,
    border = BorderStroke(1.dp, if (selected) ocongColors.accent else ocongColors.ideBorder),
    modifier = Modifier.heightIn(min = minHeight).testTag(tag),
  ) {
    Row(
      modifier = Modifier.padding(horizontal = if (showLabel) 10.dp else 9.dp),
      verticalAlignment = Alignment.CenterVertically,
      horizontalArrangement = Arrangement.spacedBy(4.dp),
    ) {
      Icon(
        imageVector = icon,
        contentDescription = label,
        tint = if (selected) ocongColors.accent else ocongColors.textSecondary,
        modifier = Modifier.size(17.dp),
      )
      if (showLabel) {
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
}
