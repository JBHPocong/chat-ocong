package com.example.ui.workspace

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.Archive
import androidx.compose.material.icons.filled.CenterFocusStrong
import androidx.compose.material.icons.filled.Check
import androidx.compose.material.icons.filled.Code
import androidx.compose.material.icons.filled.DeleteOutline
import androidx.compose.material.icons.filled.DriveFileRenameOutline
import androidx.compose.material.icons.filled.FolderOpen
import androidx.compose.material.icons.filled.Fullscreen
import androidx.compose.material.icons.filled.KeyboardArrowDown
import androidx.compose.material.icons.filled.Menu
import androidx.compose.material.icons.filled.MoreVert
import androidx.compose.material.icons.filled.PlayArrow
import androidx.compose.material.icons.filled.Terminal
import androidx.compose.material.icons.filled.Tune
import androidx.compose.material.icons.filled.Unarchive
import androidx.compose.material.icons.filled.VerticalSplit
import androidx.compose.material.icons.filled.Visibility
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.example.ui.theme.LocalOcongColors

@Composable
fun WorkspaceIdeToolbar(
  projectName: String,
  hasSelectedProject: Boolean,
  layoutMode: WorkspaceLayoutMode,
  onSelectLayoutMode: (WorkspaceLayoutMode) -> Unit,
  onOpenProjectPicker: () -> Unit,
  onNewProject: () -> Unit,
  onRenameProject: () -> Unit,
  onDeleteProject: () -> Unit,
  onImportZip: () -> Unit,
  onExportZip: () -> Unit,
  onLivePreviewClick: () -> Unit,
  onOpenWorkspaceSettings: (() -> Unit)? = null,
  onOpenCommandPalette: (() -> Unit)? = null,
  onOpenNavigationDrawer: (() -> Unit)? = null,
  onBackToChat: (() -> Unit)? = null,
  isBusy: Boolean = false,
  projectPickerTestTag: String = "workspace_project_selector_button",
  extraMenuItems: (@Composable ColumnScope.(onDismiss: () -> Unit) -> Unit)? = null,
  trailingBadges: (@Composable () -> Unit)? = null,
  modifier: Modifier = Modifier,
) {
  val ocongColors = LocalOcongColors.current
  var menuOpen by remember { mutableStateOf(false) }

  Surface(
    color = ocongColors.ideBgHeader,
    modifier = modifier.fillMaxWidth().testTag("workspace_ide_toolbar"),
  ) {
    Column {
      BoxWithConstraints(modifier = Modifier.fillMaxWidth()) {
        val isPhonePortrait = maxWidth < 600.dp
        val isCompactWidth = maxWidth < 880.dp
        val chipMinHeight = if (isPhonePortrait) 44.dp else 40.dp

        Row(
          modifier =
            Modifier
              .fillMaxWidth()
              .padding(horizontal = 8.dp, vertical = if (isPhonePortrait) 4.dp else 5.dp),
          verticalAlignment = Alignment.CenterVertically,
          horizontalArrangement = Arrangement.spacedBy(6.dp),
        ) {
          // 1. Compact Project Selector Pill (always clear which project is active)
          IdeToolbarButton(
            icon = Icons.Filled.FolderOpen,
            label = projectName.ifBlank { if (isPhonePortrait) "Project" else "Pilih Project" },
            trailingIcon = Icons.Filled.KeyboardArrowDown,
            contentDescription = "Pilih Project",
            highlighted = hasSelectedProject,
            minHeight = chipMinHeight,
            maxLabelWidthDp = if (isPhonePortrait) 160 else if (isCompactWidth) 220 else 280,
            tag = projectPickerTestTag,
            onClick = onOpenProjectPicker,
          )

          Spacer(modifier = Modifier.weight(1f))

          if (trailingBadges != null) {
            trailingBadges()
          }

          // 2. Primary Run / Preview Action (always visible)
          IdeToolbarButton(
            icon = Icons.Filled.PlayArrow,
            label = if (isPhonePortrait) "Run" else "Run Preview",
            contentDescription = "Jalankan Live Preview",
            highlighted = true,
            enabled = hasSelectedProject,
            minHeight = chipMinHeight,
            tag = "workspace_live_preview_button",
            onClick = onLivePreviewClick,
          )

          // 2.5 Command Palette quick trigger (for touch devices & Ctrl+Shift+P parity)
          if (onOpenCommandPalette != null && hasSelectedProject) {
            IconButton(
              onClick = onOpenCommandPalette,
              modifier = Modifier.size(if (isPhonePortrait) 44.dp else 40.dp).testTag("workspace_command_palette_button"),
            ) {
              Icon(
                imageVector = Icons.Filled.Terminal,
                contentDescription = "Command Palette (Ctrl+Shift+P)",
                tint = ocongColors.textSecondary,
                modifier = Modifier.size(19.dp),
              )
            }
          }

          // 3. Overflow Menu (MoreVert) housing all secondary layout, project & workspace controls
          Box {
            IconButton(
              onClick = { menuOpen = true },
              modifier = Modifier.size(44.dp).testTag("workspace_toolbar_menu_button"),
            ) {
              Icon(
                imageVector = Icons.Filled.MoreVert,
                contentDescription = "Menu Workspace Lainnya",
                tint = ocongColors.textPrimary,
              )
            }

            DropdownMenu(
              expanded = menuOpen,
              onDismissRequest = { menuOpen = false },
            ) {
              // Layout Modes (Focus Mode, Editor Only, Split View, Preview Only)
              DropdownMenuItem(
                text = {
                  Text(
                    text = WorkspaceLayoutMode.FOCUS_MODE.label,
                    fontWeight = if (layoutMode == WorkspaceLayoutMode.FOCUS_MODE) FontWeight.Bold else FontWeight.Normal,
                  )
                },
                leadingIcon = {
                  Icon(
                    imageVector =
                      if (layoutMode == WorkspaceLayoutMode.FOCUS_MODE) Icons.Filled.CenterFocusStrong
                      else Icons.Filled.Fullscreen,
                    contentDescription = null,
                    tint = if (layoutMode == WorkspaceLayoutMode.FOCUS_MODE) ocongColors.accent else ocongColors.textSecondary,
                  )
                },
                trailingIcon = {
                  if (layoutMode == WorkspaceLayoutMode.FOCUS_MODE) {
                    Icon(Icons.Filled.Check, contentDescription = null, tint = ocongColors.accent, modifier = Modifier.size(16.dp))
                  }
                },
                onClick = {
                  menuOpen = false
                  onSelectLayoutMode(WorkspaceLayoutMode.FOCUS_MODE)
                },
                modifier = Modifier.testTag("workspace_fullscreen_toggle"),
              )
              DropdownMenuItem(
                text = {
                  Text(
                    text = WorkspaceLayoutMode.EDITOR_ONLY.label,
                    fontWeight = if (layoutMode == WorkspaceLayoutMode.EDITOR_ONLY) FontWeight.Bold else FontWeight.Normal,
                  )
                },
                leadingIcon = {
                  Icon(
                    imageVector = Icons.Filled.Code,
                    contentDescription = null,
                    tint = if (layoutMode == WorkspaceLayoutMode.EDITOR_ONLY) ocongColors.accent else ocongColors.textSecondary,
                  )
                },
                trailingIcon = {
                  if (layoutMode == WorkspaceLayoutMode.EDITOR_ONLY) {
                    Icon(Icons.Filled.Check, contentDescription = null, tint = ocongColors.accent, modifier = Modifier.size(16.dp))
                  }
                },
                onClick = {
                  menuOpen = false
                  onSelectLayoutMode(WorkspaceLayoutMode.EDITOR_ONLY)
                },
                modifier = Modifier.testTag(WorkspaceLayoutMode.EDITOR_ONLY.tag),
              )
              DropdownMenuItem(
                text = {
                  Text(
                    text = WorkspaceLayoutMode.SPLIT_VIEW.label,
                    fontWeight = if (layoutMode == WorkspaceLayoutMode.SPLIT_VIEW) FontWeight.Bold else FontWeight.Normal,
                  )
                },
                leadingIcon = {
                  Icon(
                    imageVector = Icons.Filled.VerticalSplit,
                    contentDescription = null,
                    tint = if (layoutMode == WorkspaceLayoutMode.SPLIT_VIEW) ocongColors.accent else ocongColors.textSecondary,
                  )
                },
                trailingIcon = {
                  if (layoutMode == WorkspaceLayoutMode.SPLIT_VIEW) {
                    Icon(Icons.Filled.Check, contentDescription = null, tint = ocongColors.accent, modifier = Modifier.size(16.dp))
                  }
                },
                onClick = {
                  menuOpen = false
                  onSelectLayoutMode(WorkspaceLayoutMode.SPLIT_VIEW)
                },
                modifier = Modifier.testTag(WorkspaceLayoutMode.SPLIT_VIEW.tag),
              )
              DropdownMenuItem(
                text = {
                  Text(
                    text = WorkspaceLayoutMode.PREVIEW_ONLY.label,
                    fontWeight = if (layoutMode == WorkspaceLayoutMode.PREVIEW_ONLY) FontWeight.Bold else FontWeight.Normal,
                  )
                },
                leadingIcon = {
                  Icon(
                    imageVector = Icons.Filled.Visibility,
                    contentDescription = null,
                    tint = if (layoutMode == WorkspaceLayoutMode.PREVIEW_ONLY) ocongColors.accent else ocongColors.textSecondary,
                  )
                },
                trailingIcon = {
                  if (layoutMode == WorkspaceLayoutMode.PREVIEW_ONLY) {
                    Icon(Icons.Filled.Check, contentDescription = null, tint = ocongColors.accent, modifier = Modifier.size(16.dp))
                  }
                },
                onClick = {
                  menuOpen = false
                  onSelectLayoutMode(WorkspaceLayoutMode.PREVIEW_ONLY)
                },
                modifier = Modifier.testTag(WorkspaceLayoutMode.PREVIEW_ONLY.tag),
              )

              HorizontalDivider(color = ocongColors.borderSubtle)

              // Project Management Actions
              DropdownMenuItem(
                text = { Text("Project Baru") },
                leadingIcon = { Icon(Icons.Filled.Add, contentDescription = null) },
                enabled = !isBusy,
                onClick = {
                  menuOpen = false
                  onNewProject()
                },
                modifier = Modifier.testTag("workspace_new_project_button"),
              )
              if (hasSelectedProject) {
                DropdownMenuItem(
                  text = { Text("Ubah Nama Project") },
                  leadingIcon = { Icon(Icons.Filled.DriveFileRenameOutline, contentDescription = null) },
                  enabled = !isBusy,
                  onClick = {
                    menuOpen = false
                    onRenameProject()
                  },
                  modifier = Modifier.testTag("workspace_rename_project_button"),
                )
                DropdownMenuItem(
                  text = { Text("Import ZIP") },
                  leadingIcon = { Icon(Icons.Filled.Unarchive, contentDescription = null) },
                  enabled = !isBusy,
                  onClick = {
                    menuOpen = false
                    onImportZip()
                  },
                  modifier = Modifier.testTag("workspace_import_zip_button"),
                )
                DropdownMenuItem(
                  text = { Text("Export ZIP") },
                  leadingIcon = { Icon(Icons.Filled.Archive, contentDescription = null) },
                  enabled = !isBusy,
                  onClick = {
                    menuOpen = false
                    onExportZip()
                  },
                  modifier = Modifier.testTag("workspace_export_zip_button"),
                )
                DropdownMenuItem(
                  text = { Text("Hapus Project", color = ocongColors.danger) },
                  leadingIcon = { Icon(Icons.Filled.DeleteOutline, contentDescription = null, tint = ocongColors.danger) },
                  enabled = !isBusy,
                  onClick = {
                    menuOpen = false
                    onDeleteProject()
                  },
                  modifier = Modifier.testTag("workspace_delete_project_button"),
                )
              }

              // Workspace Settings & Extra Actions
              if (onOpenWorkspaceSettings != null) {
                HorizontalDivider(color = ocongColors.borderSubtle)
                DropdownMenuItem(
                  text = { Text("Pengaturan Workspace") },
                  leadingIcon = { Icon(Icons.Filled.Tune, contentDescription = null) },
                  onClick = {
                    menuOpen = false
                    onOpenWorkspaceSettings()
                  },
                  modifier = Modifier.testTag("workspace_settings_menu_item"),
                )
              }

              extraMenuItems?.invoke(this) { menuOpen = false }

              if (onOpenNavigationDrawer != null || onBackToChat != null) {
                HorizontalDivider(color = ocongColors.borderSubtle)
              }
              if (onOpenNavigationDrawer != null) {
                DropdownMenuItem(
                  text = { Text("Navigasi Aplikasi") },
                  leadingIcon = { Icon(Icons.Filled.Menu, contentDescription = null) },
                  onClick = {
                    menuOpen = false
                    onOpenNavigationDrawer()
                  },
                )
              }
              if (onBackToChat != null) {
                DropdownMenuItem(
                  text = { Text("Kembali ke Chat") },
                  leadingIcon = { Icon(Icons.AutoMirrored.Filled.ArrowBack, contentDescription = null) },
                  onClick = {
                    menuOpen = false
                    onBackToChat()
                  },
                  modifier = Modifier.testTag("workspace_back_to_chat_button"),
                )
              }
            }
          }
        }
      }
      HorizontalDivider(color = ocongColors.ideBorder)
    }
  }
}

@Composable
private fun IdeToolbarButton(
  icon: ImageVector,
  label: String?,
  contentDescription: String,
  minHeight: Dp,
  tag: String,
  onClick: () -> Unit,
  trailingIcon: ImageVector? = null,
  highlighted: Boolean = false,
  enabled: Boolean = true,
  tint: Color? = null,
  maxLabelWidthDp: Int = 180,
) {
  val ocongColors = LocalOcongColors.current
  val iconTint =
    when {
      !enabled -> ocongColors.textMuted.copy(alpha = 0.45f)
      tint != null -> tint
      highlighted -> ocongColors.accent
      else -> ocongColors.textSecondary
    }
  val bg =
    if (highlighted) ocongColors.indigoActiveBg else ocongColors.ideBgPanel
  val border =
    if (highlighted) ocongColors.accent.copy(alpha = 0.65f) else ocongColors.ideBorder

  Surface(
    onClick = onClick,
    enabled = enabled,
    shape = RoundedCornerShape(8.dp),
    color = bg,
    border = BorderStroke(1.dp, border),
    modifier = Modifier.heightIn(min = minHeight).testTag(tag),
  ) {
    Row(
      modifier = Modifier.padding(horizontal = if (label == null) 9.dp else 10.dp, vertical = 4.dp),
      verticalAlignment = Alignment.CenterVertically,
      horizontalArrangement = Arrangement.spacedBy(5.dp),
    ) {
      Icon(
        imageVector = icon,
        contentDescription = contentDescription,
        tint = iconTint,
        modifier = Modifier.size(16.dp),
      )
      if (!label.isNullOrBlank()) {
        Text(
          text = label,
          style = MaterialTheme.typography.labelMedium,
          fontWeight = if (highlighted) FontWeight.SemiBold else FontWeight.Medium,
          color = if (!enabled) ocongColors.textMuted.copy(alpha = 0.5f) else ocongColors.textPrimary,
          maxLines = 1,
          overflow = TextOverflow.Ellipsis,
          modifier = Modifier.padding(end = 1.dp).widthIn(max = maxLabelWidthDp.dp),
        )
      }
      if (trailingIcon != null) {
        Icon(
          imageVector = trailingIcon,
          contentDescription = null,
          tint = ocongColors.textMuted,
          modifier = Modifier.size(15.dp),
        )
      }
    }
  }
}
