package com.example.ui.chat

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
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
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Archive
import androidx.compose.material.icons.filled.CloudOff
import androidx.compose.material.icons.filled.Delete
import androidx.compose.material.icons.filled.Edit
import androidx.compose.material.icons.filled.Folder
import androidx.compose.material.icons.filled.MoreVert
import androidx.compose.material.icons.filled.PushPin
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.material.icons.filled.Search
import androidx.compose.material.icons.filled.Unarchive
import androidx.compose.material.icons.filled.VisibilityOff
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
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
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.example.R
import com.example.data.repository.ConversationModel
import com.example.data.repository.SyncStatus
import com.example.ui.adaptive.OcongAdaptiveDialog
import com.example.ui.theme.LocalOcongColors
import com.example.ui.theme.OcongPlaceholderText
import java.text.SimpleDateFormat
import java.util.Calendar
import java.util.Locale
import java.util.TimeZone

@Composable
fun ChatSidebarContent(
  uiState: ChatUiState,
  onNewChat: () -> Unit,
  onToggleTemporary: () -> Unit,
  onSync: () -> Unit,
  onSearchQueryChange: (String) -> Unit,
  onSelectArchiveFilter: (Boolean) -> Unit,
  onSelectConversation: (ConversationModel) -> Unit,
  onRenameConversation: (ConversationModel, String) -> Unit,
  onTogglePinConversation: (ConversationModel) -> Unit,
  onToggleArchiveConversation: (ConversationModel) -> Unit,
  onDeleteConversation: (ConversationModel) -> Unit,
  modifier: Modifier = Modifier,
) {
  val ocongColors = LocalOcongColors.current
  var renamingTarget by remember { mutableStateOf<ConversationModel?>(null) }
  var renameDraft by remember { mutableStateOf("") }
  var deletingTarget by remember { mutableStateOf<ConversationModel?>(null) }

  val grouped = remember(uiState.conversations, uiState.showArchived) {
    groupConversations(uiState.conversations, uiState.showArchived)
  }

  BoxWithConstraints(
    modifier =
      modifier
        .fillMaxHeight()
        .background(ocongColors.bgSidebar),
  ) {
    val compactH = maxHeight < 480.dp
    Column(
      modifier =
        Modifier
          .fillMaxSize()
          .padding(if (compactH) 10.dp else 14.dp),
      verticalArrangement = Arrangement.spacedBy(if (compactH) 6.dp else 10.dp),
    ) {
    // Sidebar brand header matching .sidebar-header
    Row(
      modifier = Modifier.fillMaxWidth(),
      horizontalArrangement = Arrangement.SpaceBetween,
      verticalAlignment = Alignment.CenterVertically,
    ) {
      Row(
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(8.dp),
      ) {
        Surface(
          shape = RoundedCornerShape(8.dp),
          color = ocongColors.indigoActiveBg,
          border = BorderStroke(1.dp, ocongColors.indigoActiveBorder),
          modifier = Modifier.size(28.dp),
        ) {
          Box(contentAlignment = Alignment.Center) {
            Text(
              text = "O",
              style = MaterialTheme.typography.labelLarge,
              fontWeight = FontWeight.Bold,
              color = ocongColors.accent,
            )
          }
        }
        Text(
          text = "Chat Ocong",
          style = MaterialTheme.typography.titleMedium,
          fontWeight = FontWeight.Bold,
          color = ocongColors.textPrimary,
        )
      }
      IconButton(
        onClick = onSync,
        modifier = Modifier.size(48.dp).testTag("chat_sync_button"),
      ) {
        if (uiState.syncStatus is SyncStatus.Syncing) {
          CircularProgressIndicator(modifier = Modifier.size(18.dp), strokeWidth = 2.dp)
        } else {
          Icon(
            imageVector = Icons.Filled.Refresh,
            contentDescription = "Sinkronkan riwayat percakapan",
            tint = ocongColors.textSecondary,
          )
        }
      }
    }

    // Primary action row: Obrolan baru (outlined) + Obrolan Sementara
    Row(
      modifier = Modifier.fillMaxWidth(),
      horizontalArrangement = Arrangement.spacedBy(8.dp),
      verticalAlignment = Alignment.CenterVertically,
    ) {
      OutlinedButton(
        onClick = onNewChat,
        modifier = Modifier.weight(1f).heightIn(min = 48.dp).testTag("chat_new_button"),
        shape = RoundedCornerShape(10.dp),
        border = BorderStroke(1.dp, ocongColors.border),
      ) {
        Icon(
          Icons.Filled.Edit,
          contentDescription = null,
          tint = ocongColors.textPrimary,
          modifier = Modifier.size(16.dp),
        )
        Spacer(modifier = Modifier.width(8.dp))
        Text("Obrolan baru", color = ocongColors.textPrimary)
      }
      Surface(
        onClick = onToggleTemporary,
        modifier = Modifier.size(48.dp).testTag("chat_temp_toggle_button"),
        shape = RoundedCornerShape(10.dp),
        color = if (uiState.temporaryMode) ocongColors.indigoActiveBg else ocongColors.bgInput,
        border = BorderStroke(1.dp, if (uiState.temporaryMode) ocongColors.accent else ocongColors.border),
      ) {
        Box(contentAlignment = Alignment.Center) {
          Icon(
            imageVector = Icons.Filled.VisibilityOff,
            contentDescription = "Mode obrolan sementara",
            tint = if (uiState.temporaryMode) ocongColors.accent else ocongColors.textSecondary,
            modifier = Modifier.size(19.dp),
          )
        }
      }
    }

    // Search field
    OutlinedTextField(
      value = uiState.searchQuery,
      onValueChange = onSearchQueryChange,
      placeholder = {
        OcongPlaceholderText(
          text = stringResource(R.string.placeholder_chat_search),
          style = MaterialTheme.typography.bodySmall,
        )
      },
      leadingIcon = {
        Icon(
          Icons.Filled.Search,
          contentDescription = null,
          tint = ocongColors.textMuted,
          modifier = Modifier.size(18.dp),
        )
      },
      singleLine = true,
      shape = RoundedCornerShape(12.dp),
      modifier = Modifier.fillMaxWidth().testTag("chat_search_input"),
    )

    // Aktif / Arsip filter tabs
    Row(
      modifier = Modifier.fillMaxWidth(),
      horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
      FilterTabChip(
        label = "Aktif",
        selected = !uiState.showArchived,
        onClick = { onSelectArchiveFilter(false) },
        modifier = Modifier.weight(1f).testTag("chat_filter_active"),
      )
      FilterTabChip(
        label = "Arsip",
        selected = uiState.showArchived,
        onClick = { onSelectArchiveFilter(true) },
        modifier = Modifier.weight(1f).testTag("chat_filter_archived"),
      )
    }

    // Sync status / Offline indicator
    if (uiState.syncStatus is SyncStatus.Failed) {
      Surface(
        shape = RoundedCornerShape(10.dp),
        color = if (uiState.syncStatus.isOffline) ocongColors.warningBg else ocongColors.dangerBg,
        border = BorderStroke(1.dp, if (uiState.syncStatus.isOffline) ocongColors.warning else ocongColors.danger),
      ) {
        Row(
          modifier = Modifier.fillMaxWidth().padding(horizontal = 10.dp, vertical = 8.dp),
          verticalAlignment = Alignment.CenterVertically,
          horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
          Icon(
            imageVector = Icons.Filled.CloudOff,
            contentDescription = null,
            tint = if (uiState.syncStatus.isOffline) ocongColors.warning else ocongColors.danger,
            modifier = Modifier.size(16.dp),
          )
          Text(
            text = uiState.syncStatus.message,
            style = MaterialTheme.typography.labelSmall,
            color = ocongColors.textPrimary,
            modifier = Modifier.weight(1f),
            maxLines = 2,
            overflow = TextOverflow.Ellipsis,
          )
          TextButton(
            onClick = onSync,
            modifier = Modifier.heightIn(min = 48.dp).testTag("chat_sync_retry_button"),
          ) {
            Text("Muat Ulang", style = MaterialTheme.typography.labelSmall)
          }
        }
      }
    }

    HorizontalDivider(color = ocongColors.borderSubtle)

    if (grouped.isEmpty()) {
      Box(
        modifier = Modifier.weight(1f).fillMaxWidth(),
        contentAlignment = Alignment.Center,
      ) {
        Text(
          text =
            when {
              uiState.ownerUserId == null -> "Login untuk melihat riwayat chat cloud."
              uiState.searchQuery.isNotBlank() -> "Tidak ada percakapan yang cocok."
              uiState.showArchived -> "Belum ada percakapan di arsip."
              else -> "Belum ada riwayat percakapan."
            },
          style = MaterialTheme.typography.bodySmall,
          color = ocongColors.textMuted,
        )
      }
    } else {
      LazyColumn(
        modifier = Modifier.weight(1f).fillMaxWidth().testTag("chat_history_list"),
        verticalArrangement = Arrangement.spacedBy(4.dp),
      ) {
        grouped.forEach { (sectionTitle, itemsList) ->
          item(key = "hdr_$sectionTitle") {
            Text(
              text = sectionTitle,
              style = MaterialTheme.typography.labelSmall,
              fontWeight = FontWeight.Bold,
              color = ocongColors.textMuted,
              modifier = Modifier.padding(horizontal = 6.dp, vertical = 6.dp),
            )
          }
          items(itemsList, key = { "${sectionTitle}_${it.id}" }) { conv ->
            ConversationRowItem(
              conversation = conv,
              isSelected = conv.id == uiState.activeConversationId,
              onClick = { onSelectConversation(conv) },
              onRenameClick = {
                renamingTarget = conv
                renameDraft = conv.title
              },
              onPinClick = { onTogglePinConversation(conv) },
              onArchiveClick = { onToggleArchiveConversation(conv) },
              onDeleteClick = { deletingTarget = conv },
            )
          }
        }
      }
    }
  }
  }

  renamingTarget?.let { target ->
    OcongAdaptiveDialog(
      onDismissRequest = { renamingTarget = null },
      title = "Ubah Judul Obrolan",
      actions = {
        TextButton(
          onClick = { renamingTarget = null },
          modifier = Modifier.heightIn(min = 48.dp),
        ) {
          Text("Batal")
        }
        Button(
          onClick = {
            onRenameConversation(target, renameDraft)
            renamingTarget = null
          },
          modifier = Modifier.heightIn(min = 48.dp).testTag("chat_rename_confirm"),
        ) {
          Text("Simpan")
        }
      },
    ) {
      OutlinedTextField(
        value = renameDraft,
        onValueChange = { renameDraft = it.take(120) },
        singleLine = true,
        label = { Text("Judul baru") },
        placeholder = { OcongPlaceholderText(stringResource(R.string.placeholder_chat_rename)) },
        modifier = Modifier.fillMaxWidth().testTag("chat_rename_input"),
      )
    }
  }

  deletingTarget?.let { target ->
    OcongAdaptiveDialog(
      onDismissRequest = { deletingTarget = null },
      title = "Hapus Percakapan?",
      actions = {
        TextButton(
          onClick = { deletingTarget = null },
          modifier = Modifier.heightIn(min = 48.dp),
        ) {
          Text("Batal")
        }
        Button(
          onClick = {
            onDeleteConversation(target)
            deletingTarget = null
          },
          colors = ButtonDefaults.buttonColors(containerColor = ocongColors.danger),
          modifier = Modifier.heightIn(min = 48.dp).testTag("chat_delete_confirm"),
        ) {
          Text("Hapus")
        }
      },
    ) {
      Text(
        text = "Percakapan \"${target.title}\" akan dihapus permanen dari server dan cache.",
        style = MaterialTheme.typography.bodyMedium,
        color = ocongColors.textSecondary,
      )
    }
  }
}

@Composable
private fun FilterTabChip(
  label: String,
  selected: Boolean,
  onClick: () -> Unit,
  modifier: Modifier = Modifier,
) {
  val ocongColors = LocalOcongColors.current
  Surface(
    onClick = onClick,
    modifier = modifier.heightIn(min = 48.dp),
    shape = RoundedCornerShape(10.dp),
    color = if (selected) ocongColors.bgElevated else ocongColors.bgInput,
    border = BorderStroke(1.dp, if (selected) ocongColors.accent else ocongColors.borderSubtle),
  ) {
    Box(contentAlignment = Alignment.Center) {
      Text(
        text = label,
        style = MaterialTheme.typography.labelMedium,
        fontWeight = if (selected) FontWeight.Bold else FontWeight.Medium,
        color = if (selected) ocongColors.textPrimary else ocongColors.textSecondary,
      )
    }
  }
}

@Composable
private fun ConversationRowItem(
  conversation: ConversationModel,
  isSelected: Boolean,
  onClick: () -> Unit,
  onRenameClick: () -> Unit,
  onPinClick: () -> Unit,
  onArchiveClick: () -> Unit,
  onDeleteClick: () -> Unit,
) {
  val ocongColors = LocalOcongColors.current
  var menuExpanded by remember { mutableStateOf(false) }

  Surface(
    shape = RoundedCornerShape(10.dp),
    color = if (isSelected) MaterialTheme.colorScheme.primaryContainer.copy(alpha = 0.45f) else ocongColors.bgSidebar,
    border = if (isSelected) BorderStroke(1.dp, ocongColors.accent.copy(alpha = 0.6f)) else null,
    modifier =
      Modifier
        .fillMaxWidth()
        .heightIn(min = 48.dp)
        .clickable(onClick = onClick)
        .testTag("chat_conv_item_${conversation.id}"),
  ) {
    Row(
      modifier = Modifier.fillMaxWidth().padding(start = 10.dp, end = 2.dp, top = 6.dp, bottom = 6.dp),
      verticalAlignment = Alignment.CenterVertically,
      horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
      if (conversation.pinned) {
        Icon(
          imageVector = Icons.Filled.PushPin,
          contentDescription = "Disematkan",
          tint = ocongColors.accent,
          modifier = Modifier.size(14.dp),
        )
      } else if (conversation.projectId.isNotBlank()) {
        Icon(
          imageVector = Icons.Filled.Folder,
          contentDescription = "Terhubung ke proyek",
          tint = ocongColors.warning,
          modifier = Modifier.size(14.dp),
        )
      }

      Column(modifier = Modifier.weight(1f)) {
        Text(
          text = conversation.title.ifBlank { "Obrolan Baru" },
          style = MaterialTheme.typography.bodyMedium,
          color = ocongColors.textPrimary,
          maxLines = 1,
          overflow = TextOverflow.Ellipsis,
        )
        if (conversation.projectName.isNotBlank() || conversation.projectId.isNotBlank()) {
          Text(
            text = conversation.projectName.ifBlank { conversation.projectId },
            style = MaterialTheme.typography.labelSmall,
            color = ocongColors.textMuted,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
          )
        }
      }

      Box {
        IconButton(
          onClick = { menuExpanded = true },
          modifier = Modifier.size(48.dp).testTag("chat_conv_menu_${conversation.id}"),
        ) {
          Icon(
            imageVector = Icons.Filled.MoreVert,
            contentDescription = "Opsi percakapan",
            tint = ocongColors.textSecondary,
            modifier = Modifier.size(18.dp),
          )
        }
        DropdownMenu(
          expanded = menuExpanded,
          onDismissRequest = { menuExpanded = false },
        ) {
          DropdownMenuItem(
            text = { Text("Ubah Judul") },
            leadingIcon = { Icon(Icons.Filled.Edit, contentDescription = null) },
            onClick = {
              menuExpanded = false
              onRenameClick()
            },
          )
          DropdownMenuItem(
            text = { Text(if (conversation.pinned) "Lepas Sematan" else "Sematkan") },
            leadingIcon = { Icon(Icons.Filled.PushPin, contentDescription = null) },
            onClick = {
              menuExpanded = false
              onPinClick()
            },
          )
          DropdownMenuItem(
            text = { Text(if (conversation.archived) "Pulihkan dari Arsip" else "Arsipkan") },
            leadingIcon = {
              Icon(
                if (conversation.archived) Icons.Filled.Unarchive else Icons.Filled.Archive,
                contentDescription = null,
              )
            },
            onClick = {
              menuExpanded = false
              onArchiveClick()
            },
          )
          DropdownMenuItem(
            text = { Text("Hapus", color = ocongColors.danger) },
            leadingIcon = {
              Icon(Icons.Filled.Delete, contentDescription = null, tint = ocongColors.danger)
            },
            onClick = {
              menuExpanded = false
              onDeleteClick()
            },
          )
        }
      }
    }
  }
}

@Composable
fun WorkspaceContextDialog(
  initialProjectId: String,
  initialFilePath: String,
  isProOrAdmin: Boolean,
  onSave: (String, String) -> Unit,
  onClear: () -> Unit,
  onDismiss: () -> Unit,
) {
  val ocongColors = LocalOcongColors.current
  var projectDraft by remember(initialProjectId) { mutableStateOf(initialProjectId) }
  var filePathDraft by remember(initialFilePath) { mutableStateOf(initialFilePath) }

  OcongAdaptiveDialog(
    onDismissRequest = onDismiss,
    title = "Konteks Workspace (Project & File)",
    actions = {
      if (initialProjectId.isNotBlank() || initialFilePath.isNotBlank()) {
        OutlinedButton(
          onClick = {
            onClear()
            onDismiss()
          },
          modifier = Modifier.heightIn(min = 48.dp).testTag("workspace_context_clear_button"),
        ) {
          Text("Reset")
        }
      }
      TextButton(
        onClick = onDismiss,
        modifier = Modifier.heightIn(min = 48.dp),
      ) {
        Text("Tutup")
      }
      Button(
        onClick = { onSave(projectDraft, filePathDraft) },
        modifier = Modifier.heightIn(min = 48.dp).testTag("workspace_context_save_button"),
      ) {
        Text("Terapkan")
      }
    },
  ) {
    Column(
      modifier = Modifier.fillMaxWidth().verticalScroll(rememberScrollState()),
      verticalArrangement = Arrangement.spacedBy(10.dp),
    ) {
      if (!isProOrAdmin) {
        Text(
          text = "Catatan: Project Cloud tersedia untuk Free sesuai kuota, sementara konteks codebase multi-file AI penuh di chat memprioritaskan paket Pro / Admin.",
          style = MaterialTheme.typography.bodySmall,
          color = ocongColors.warning,
        )
      } else {
        Text(
          text = "Sertakan projectId dan activeFilePath agar Ocong AI membaca konteks kode project kamu.",
          style = MaterialTheme.typography.bodySmall,
          color = ocongColors.textSecondary,
        )
      }
      OutlinedTextField(
        value = projectDraft,
        onValueChange = { projectDraft = it },
        label = { Text("Project ID (opsional)") },
        placeholder = { OcongPlaceholderText(stringResource(R.string.placeholder_workspace_project_id)) },
        singleLine = true,
        modifier = Modifier.fillMaxWidth().testTag("workspace_project_id_input"),
      )
      OutlinedTextField(
        value = filePathDraft,
        onValueChange = { filePathDraft = it },
        label = { Text("Active File Path") },
        placeholder = { OcongPlaceholderText(stringResource(R.string.placeholder_workspace_file_path)) },
        singleLine = true,
        modifier = Modifier.fillMaxWidth().testTag("workspace_file_path_input"),
      )
    }
  }
}

private fun groupConversations(
  items: List<ConversationModel>,
  showArchived: Boolean,
): List<Pair<String, List<ConversationModel>>> {
  if (items.isEmpty()) return emptyList()

  val result = mutableListOf<Pair<String, List<ConversationModel>>>()
  val remaining = items.toMutableList()

  if (!showArchived) {
    val pinned = remaining.filter { it.pinned }
    if (pinned.isNotEmpty()) {
      result += "Disematkan" to pinned
      remaining.removeAll(pinned)
    }

    val projects = remaining.filter { it.projectId.isNotBlank() || it.projectName.isNotBlank() }
    if (projects.isNotEmpty()) {
      result += "Proyek" to projects
      remaining.removeAll(projects)
    }
  }

  val nowCal = Calendar.getInstance()
  val today = mutableListOf<ConversationModel>()
  val yesterday = mutableListOf<ConversationModel>()
  val lastWeek = mutableListOf<ConversationModel>()
  val older = mutableListOf<ConversationModel>()

  for (conv in remaining) {
    val ts = parseIsoTimestamp(conv.updatedAt.ifBlank { conv.createdAt })
    if (ts == null) {
      older += conv
      continue
    }
    val diffDays = ((nowCal.timeInMillis - ts) / 86_400_000L).toInt()
    when {
      diffDays <= 0 -> today += conv
      diffDays == 1 -> yesterday += conv
      diffDays <= 7 -> lastWeek += conv
      else -> older += conv
    }
  }

  if (today.isNotEmpty()) result += "Hari ini" to today
  if (yesterday.isNotEmpty()) result += "Kemarin" to yesterday
  if (lastWeek.isNotEmpty()) result += "7 hari terakhir" to lastWeek
  if (older.isNotEmpty()) result += "Sebelumnya" to older
  return result
}

private fun parseIsoTimestamp(raw: String): Long? {
  if (raw.isBlank()) return null
  val patterns = listOf(
    "yyyy-MM-dd'T'HH:mm:ss.SSS'Z'",
    "yyyy-MM-dd'T'HH:mm:ss'Z'",
    "yyyy-MM-dd HH:mm:ss",
    "yyyy-MM-dd",
  )
  for (pattern in patterns) {
    val parsed =
      runCatching {
        SimpleDateFormat(pattern, Locale.US).apply {
          timeZone = TimeZone.getTimeZone("UTC")
        }.parse(raw)?.time
      }.getOrNull()
    if (parsed != null) return parsed
  }
  return null
}
