package com.example.ui.workspace

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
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
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.Check
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.CloudOff
import androidx.compose.material.icons.filled.CloudUpload
import androidx.compose.material.icons.filled.Code
import androidx.compose.material.icons.filled.ContentCopy
import androidx.compose.material.icons.filled.ContentPaste
import androidx.compose.material.icons.filled.CreateNewFolder
import androidx.compose.material.icons.filled.DataObject
import androidx.compose.material.icons.filled.Delete
import androidx.compose.material.icons.filled.Download
import androidx.compose.material.icons.filled.DriveFileRenameOutline
import androidx.compose.material.icons.filled.FileCopy
import androidx.compose.material.icons.filled.Folder
import androidx.compose.material.icons.filled.FolderOpen
import androidx.compose.material.icons.filled.History
import androidx.compose.material.icons.filled.Hub
import androidx.compose.material.icons.filled.MoreVert
import androidx.compose.material.icons.filled.NoteAdd
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.material.icons.filled.Search
import androidx.compose.material.icons.filled.Sync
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
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.example.R
import com.example.core.workspace.CodebaseIntelEngine
import com.example.core.workspace.WorkspaceFileEntry
import com.example.core.workspace.WorkspaceSearchSnapshot
import com.example.ui.adaptive.OcongAdaptiveDialog
import com.example.ui.theme.JetBrainsMonoFamily
import com.example.ui.theme.LocalOcongColors
import com.example.ui.theme.OcongPlaceholderText

@Composable
fun WorkspaceExplorerPane(
  files: List<IdeFileNode>,
  virtualFolders: Set<String>,
  activeFileId: String?,
  entryFilePath: String,
  onSelectFile: (IdeFileNode) -> Unit,
  onCreateFile: (String) -> Unit,
  onCreateFolder: (String) -> Unit,
  onRenameFile: (IdeFileNode, String) -> Unit,
  onDuplicateFile: (IdeFileNode, String) -> Unit,
  onDeleteFile: (IdeFileNode) -> Unit,
  onOpenVersionHistory: (IdeFileNode) -> Unit,
  onSetEntryFile: (String) -> Unit,
  onOpenSearch: () -> Unit,
  modifier: Modifier = Modifier,
  projectEntries: List<WorkspaceFileEntry> = emptyList(),
  onSelectFileAtLine: ((IdeFileNode, Int) -> Unit)? = null,
  onRenameFolder: ((oldPath: String, newPath: String) -> Unit)? = null,
  onDeleteFolder: ((folderPath: String) -> Unit)? = null,
  onMoveFile: ((IdeFileNode, String) -> Unit)? = null,
  copiedFilePath: String? = null,
  onCopyFileToClipboard: ((IdeFileNode) -> Unit)? = null,
  onPasteCopiedFile: ((targetFolder: String) -> Unit)? = null,
  requestedTab: WorkspaceExplorerTab? = null,
  onRequestedTabHandled: () -> Unit = {},
  githubState: WorkspaceGitHubUiState = WorkspaceGitHubUiState(),
  isOnline: Boolean = true,
  isLoggedIn: Boolean = true,
  hasActiveProject: Boolean = true,
  canImportAsCloudProject: Boolean = false,
  onRefreshGitHubStatus: () -> Unit = {},
  onStartGitHubOAuth: () -> Unit = {},
  onConnectGitHubPat: (String) -> Unit = {},
  onDisconnectGitHub: () -> Unit = {},
  onGitHubRepoFilterChange: (String) -> Unit = {},
  onLoadGitHubRepos: (String) -> Unit = {},
  onSelectGitHubRepo: (String) -> Unit = {},
  onSelectGitHubBranch: (String) -> Unit = {},
  onLinkGitHubRepo: () -> Unit = {},
  onUnlinkGitHubRepo: () -> Unit = {},
  onPullFromGitHub: (Boolean) -> Unit = {},
  onPushToGitHub: () -> Unit = {},
  onGitHubCommitMessageChange: (String) -> Unit = {},
  onImportGitHubAsProject: () -> Unit = {},
) {
  val ocongColors = LocalOcongColors.current
  var activeTab by rememberSaveable { mutableStateOf(WorkspaceExplorerTab.FILES) }
  var inlineSearchQuery by rememberSaveable { mutableStateOf("") }
  var symbolScopeCurrentOnly by rememberSaveable { mutableStateOf(false) }
  var patDraft by rememberSaveable { mutableStateOf("") }
  var patVisible by rememberSaveable { mutableStateOf(false) }
  var replaceOnPull by rememberSaveable { mutableStateOf(false) }

  LaunchedEffect(requestedTab) {
    if (requestedTab != null) {
      activeTab = requestedTab
      if (requestedTab == WorkspaceExplorerTab.GITHUB && isLoggedIn && isOnline && !githubState.isLoadingStatus) {
        onRefreshGitHubStatus()
      }
      onRequestedTabHandled()
    }
  }

  val collapsedFolders = remember { mutableStateMapOf<String, Boolean>() }
  var createFileFolder by remember { mutableStateOf<String?>(null) }
  var newFileNameDraft by remember { mutableStateOf("") }
  var createFolderOpen by remember { mutableStateOf(false) }
  var newFolderDraft by remember { mutableStateOf("") }
  var renameTarget by remember { mutableStateOf<IdeFileNode?>(null) }
  var renameDraft by remember { mutableStateOf("") }
  var renameFolderTarget by remember { mutableStateOf<String?>(null) }
  var renameFolderDraft by remember { mutableStateOf("") }
  var deleteFolderTarget by remember { mutableStateOf<String?>(null) }
  var duplicateTarget by remember { mutableStateOf<IdeFileNode?>(null) }
  var duplicateDraft by remember { mutableStateOf("") }
  var moveTarget by remember { mutableStateOf<IdeFileNode?>(null) }
  var moveDraft by remember { mutableStateOf("") }
  var deleteTarget by remember { mutableStateOf<IdeFileNode?>(null) }

  val effectiveEntries =
    remember(projectEntries, files) {
      if (projectEntries.isNotEmpty()) projectEntries
      else files.map { WorkspaceFileEntry(path = it.path, content = "", language = it.language) }
    }

  val activeFileNode = remember(files, activeFileId) { files.firstOrNull { it.id == activeFileId } }

  val openFileAtLine: (String, Int) -> Unit = { targetPath, lineOneBased ->
    val node = files.firstOrNull { it.path == targetPath }
    if (node != null) {
      if (onSelectFileAtLine != null) {
        onSelectFileAtLine(node, lineOneBased)
      } else {
        onSelectFile(node)
      }
    }
  }

  val treeRows = remember(files, virtualFolders) { buildFolderTreeOrder(files, virtualFolders) }
  val visibleRows =
    remember(treeRows, collapsedFolders.toMap()) {
      treeRows.filter { row ->
        val path =
          when (row) {
            is TreeRowItem.FolderRow -> row.fullPath
            is TreeRowItem.FileRow -> row.file.path
          }
        val parts = path.split('/')
        var acc = ""
        var hidden = false
        for (i in 0 until parts.lastIndex) {
          acc = if (acc.isEmpty()) parts[i] else "$acc/${parts[i]}"
          if (collapsedFolders[acc] == true) {
            hidden = true
            break
          }
        }
        !hidden
      }
    }

  BoxWithConstraints(
    modifier = modifier.fillMaxSize().background(ocongColors.ideBgPanel),
  ) {
    val isNarrowSidebar = maxWidth < 250.dp
    val isCompactVertical = maxHeight < 420.dp

    Column(modifier = Modifier.fillMaxSize()) {
      // Explorer Tabs: Files | Search | Symbol
      Row(
        modifier =
          Modifier
            .fillMaxWidth()
            .background(ocongColors.ideBgHeader)
            .horizontalScroll(rememberScrollState())
            .padding(horizontal = 6.dp, vertical = 4.dp),
        horizontalArrangement = Arrangement.spacedBy(4.dp),
        verticalAlignment = Alignment.CenterVertically,
      ) {
        WorkspaceExplorerTab.entries.forEach { tab ->
          val selected = activeTab == tab
          Surface(
            onClick = {
              activeTab = tab
              if (tab == WorkspaceExplorerTab.GITHUB && isLoggedIn && isOnline && !githubState.connected && !githubState.isLoadingStatus && githubState.account == null) {
                onRefreshGitHubStatus()
              }
            },
            shape = RoundedCornerShape(7.dp),
            color = if (selected) ocongColors.indigoActiveBg else ocongColors.ideBgPanel,
            border = BorderStroke(1.dp, if (selected) ocongColors.accent else ocongColors.ideBorder),
            modifier = Modifier.heightIn(min = 34.dp).testTag(tab.tag),
          ) {
            Row(
              modifier = Modifier.padding(horizontal = 8.dp, vertical = 4.dp),
              verticalAlignment = Alignment.CenterVertically,
              horizontalArrangement = Arrangement.spacedBy(4.dp),
            ) {
              val tabIcon =
                when (tab) {
                  WorkspaceExplorerTab.FILES -> Icons.Filled.FolderOpen
                  WorkspaceExplorerTab.SEARCH -> Icons.Filled.Search
                  WorkspaceExplorerTab.SYMBOL -> Icons.Filled.DataObject
                  WorkspaceExplorerTab.GITHUB -> Icons.Filled.Hub
                }
              Icon(
                imageVector = tabIcon,
                contentDescription = tab.label,
                tint = if (selected) ocongColors.accent else ocongColors.textMuted,
                modifier = Modifier.size(13.dp),
              )
              Text(
                text = tab.label,
                style = MaterialTheme.typography.labelSmall,
                fontWeight = if (selected) FontWeight.Bold else FontWeight.Medium,
                color = if (selected) ocongColors.textPrimary else ocongColors.textSecondary,
                maxLines = 1,
              )
            }
          }
        }
      }
      HorizontalDivider(color = ocongColors.ideBorder)

      when (activeTab) {
        WorkspaceExplorerTab.FILES -> {
          Row(
            modifier =
              Modifier
                .fillMaxWidth()
                .padding(
                  horizontal = if (isNarrowSidebar) 6.dp else 10.dp,
                  vertical = if (isCompactVertical) 2.dp else 4.dp,
                ),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.SpaceBetween,
          ) {
            Text(
              text = if (isNarrowSidebar) "${files.size}" else "FILES (${files.size})",
              style = MaterialTheme.typography.labelMedium,
              fontWeight = FontWeight.Bold,
              color = ocongColors.textSecondary,
              maxLines = 1,
              overflow = TextOverflow.Ellipsis,
            )
            Row(verticalAlignment = Alignment.CenterVertically) {
              IconButton(
                onClick = {
                  activeTab = WorkspaceExplorerTab.SEARCH
                  if (projectEntries.isEmpty()) onOpenSearch()
                },
                modifier = Modifier.size(44.dp).testTag("explorer_search_button"),
              ) {
                Icon(Icons.Filled.Search, contentDescription = "Cari simbol & kode", tint = ocongColors.textSecondary, modifier = Modifier.size(18.dp))
              }
              IconButton(
                onClick = {
                  newFileNameDraft = ""
                  createFileFolder = ""
                },
                modifier = Modifier.size(44.dp).testTag("explorer_new_file_button"),
              ) {
                Icon(Icons.Filled.NoteAdd, contentDescription = "Tambah file baru", tint = ocongColors.accent, modifier = Modifier.size(18.dp))
              }
              IconButton(
                onClick = {
                  newFolderDraft = ""
                  createFolderOpen = true
                },
                modifier = Modifier.size(44.dp).testTag("explorer_new_folder_button"),
              ) {
                Icon(Icons.Filled.CreateNewFolder, contentDescription = "Tambah folder", tint = ocongColors.textSecondary, modifier = Modifier.size(18.dp))
              }
              if (copiedFilePath != null && onPasteCopiedFile != null) {
                IconButton(
                  onClick = { onPasteCopiedFile("") },
                  modifier = Modifier.size(44.dp).testTag("explorer_paste_file_button"),
                ) {
                  Icon(Icons.Filled.ContentPaste, contentDescription = "Tempel salinan file ke root", tint = ocongColors.emerald, modifier = Modifier.size(18.dp))
                }
              }
            }
          }
          if (copiedFilePath != null && onPasteCopiedFile != null) {
            Surface(
              color = ocongColors.indigoActiveBg,
              modifier = Modifier.fillMaxWidth().testTag("explorer_clipboard_banner"),
            ) {
              Row(
                modifier = Modifier.fillMaxWidth().padding(horizontal = 8.dp, vertical = 4.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(6.dp),
              ) {
                Icon(Icons.Filled.ContentCopy, contentDescription = null, tint = ocongColors.accent, modifier = Modifier.size(13.dp))
                Text(
                  text = "Disalin: ${copiedFilePath.substringAfterLast('/')}",
                  style = MaterialTheme.typography.labelSmall,
                  color = ocongColors.textPrimary,
                  maxLines = 1,
                  overflow = TextOverflow.Ellipsis,
                  modifier = Modifier.weight(1f),
                )
                TextButton(
                  onClick = { onPasteCopiedFile("") },
                  contentPadding = PaddingValues(horizontal = 8.dp, vertical = 0.dp),
                  modifier = Modifier.heightIn(min = 32.dp),
                ) {
                  Text("Tempel", style = MaterialTheme.typography.labelSmall)
                }
              }
            }
          }
          HorizontalDivider(color = ocongColors.ideBorder)

          if (visibleRows.isEmpty()) {
            Box(modifier = Modifier.weight(1f).fillMaxWidth().padding(16.dp), contentAlignment = Alignment.Center) {
              Text(
                text = "Belum ada file. Ketuk ikon + File di atas untuk mulai.",
                style = MaterialTheme.typography.bodySmall,
                color = ocongColors.textMuted,
              )
            }
          } else {
            LazyColumn(
              modifier = Modifier.weight(1f).fillMaxWidth().padding(vertical = 4.dp),
            ) {
              items(
                items = visibleRows,
                key = {
                  when (it) {
                    is TreeRowItem.FolderRow -> "dir_${it.fullPath}"
                    is TreeRowItem.FileRow -> "file_${it.file.id}_${it.file.path}"
                  }
                },
              ) { row ->
                when (row) {
                  is TreeRowItem.FolderRow -> {
                    val isCollapsed = collapsedFolders[row.fullPath] == true
                    var folderMenuOpen by remember { mutableStateOf(false) }
                    Row(
                      modifier =
                        Modifier
                          .fillMaxWidth()
                          .heightIn(min = 44.dp)
                          .clickable { collapsedFolders[row.fullPath] = !isCollapsed }
                          .padding(start = (if (isNarrowSidebar) 8 else 12 + row.depth * 12).dp, end = 2.dp),
                      verticalAlignment = Alignment.CenterVertically,
                      horizontalArrangement = Arrangement.spacedBy(6.dp),
                    ) {
                      Icon(
                        imageVector = if (isCollapsed) Icons.Filled.Folder else Icons.Filled.FolderOpen,
                        contentDescription = null,
                        tint = ocongColors.warning,
                        modifier = Modifier.size(17.dp),
                      )
                      Text(
                        text = row.name,
                        style = MaterialTheme.typography.bodyMedium,
                        fontWeight = FontWeight.Medium,
                        color = ocongColors.textPrimary,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                        modifier = Modifier.weight(1f),
                      )
                      Box {
                        IconButton(
                          onClick = { folderMenuOpen = true },
                          modifier = Modifier.size(44.dp).testTag("explorer_folder_menu_${row.fullPath}"),
                        ) {
                          Icon(
                            Icons.Filled.MoreVert,
                            contentDescription = "Aksi folder ${row.name}",
                            tint = ocongColors.textMuted,
                            modifier = Modifier.size(17.dp),
                          )
                        }
                        DropdownMenu(expanded = folderMenuOpen, onDismissRequest = { folderMenuOpen = false }) {
                          DropdownMenuItem(
                            text = { Text("Tambah File di Folder") },
                            leadingIcon = { Icon(Icons.Filled.NoteAdd, contentDescription = null) },
                            onClick = {
                              folderMenuOpen = false
                              newFileNameDraft = "${row.fullPath}/"
                              createFileFolder = row.fullPath
                            },
                          )
                          if (copiedFilePath != null && onPasteCopiedFile != null) {
                            DropdownMenuItem(
                              text = { Text("Tempel File di Folder Ini") },
                              leadingIcon = { Icon(Icons.Filled.ContentPaste, contentDescription = null) },
                              onClick = {
                                folderMenuOpen = false
                                onPasteCopiedFile(row.fullPath)
                              },
                            )
                          }
                          if (onRenameFolder != null) {
                            DropdownMenuItem(
                              text = { Text("Ubah Nama Folder") },
                              leadingIcon = { Icon(Icons.Filled.DriveFileRenameOutline, contentDescription = null) },
                              onClick = {
                                folderMenuOpen = false
                                renameFolderTarget = row.fullPath
                                renameFolderDraft = row.fullPath
                              },
                            )
                          }
                          if (onDeleteFolder != null) {
                            DropdownMenuItem(
                              text = { Text("Hapus Folder", color = ocongColors.danger) },
                              leadingIcon = { Icon(Icons.Filled.Delete, contentDescription = null, tint = ocongColors.danger) },
                              onClick = {
                                folderMenuOpen = false
                                deleteFolderTarget = row.fullPath
                              },
                            )
                          }
                        }
                      }
                    }
                  }
                  is TreeRowItem.FileRow -> {
                    val file = row.file
                    val isSelected = file.id == activeFileId
                    val isEntry = file.path == entryFilePath
                    var menuOpen by remember { mutableStateOf(false) }

                    Surface(
                      color = if (isSelected) ocongColors.indigoActiveBg else ocongColors.ideBgPanel,
                      modifier =
                        Modifier
                          .fillMaxWidth()
                          .heightIn(min = 44.dp)
                          .clickable { onSelectFile(file) }
                          .testTag("explorer_file_${file.path}"),
                    ) {
                      Row(
                        modifier =
                          Modifier
                            .fillMaxWidth()
                            .padding(start = ((if (isNarrowSidebar) 8 else 14) + row.depth * 12).dp, end = 2.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(6.dp),
                      ) {
                        Icon(
                          imageVector = Icons.Filled.Code,
                          contentDescription = null,
                          tint = if (isSelected) ocongColors.accent else ocongColors.textMuted,
                          modifier = Modifier.size(15.dp),
                        )
                        Column(modifier = Modifier.weight(1f)) {
                          Row(
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(5.dp),
                          ) {
                            Text(
                              text = row.name,
                              style = MaterialTheme.typography.bodyMedium,
                              color = if (isSelected) ocongColors.textPrimary else ocongColors.textSecondary,
                              maxLines = 1,
                              overflow = TextOverflow.Ellipsis,
                              modifier = Modifier.weight(1f, fill = false),
                            )
                            if (file.dirty) {
                              Box(
                                modifier = Modifier.size(7.dp).background(ocongColors.warning, CircleShape),
                              )
                            }
                            if (isEntry && !isNarrowSidebar) {
                              Surface(
                                shape = RoundedCornerShape(4.dp),
                                color = ocongColors.emeraldBg,
                              ) {
                                Text(
                                  text = "ENTRY",
                                  style = MaterialTheme.typography.labelSmall,
                                  color = ocongColors.emerald,
                                  modifier = Modifier.padding(horizontal = 4.dp, vertical = 1.dp),
                                )
                              }
                            }
                          }
                        }
                        Box {
                          IconButton(
                            onClick = { menuOpen = true },
                            modifier = Modifier.size(44.dp).testTag("explorer_menu_${file.path}"),
                          ) {
                            Icon(
                              Icons.Filled.MoreVert,
                              contentDescription = "Aksi file ${file.path}",
                              tint = ocongColors.textMuted,
                              modifier = Modifier.size(17.dp),
                            )
                          }
                          DropdownMenu(expanded = menuOpen, onDismissRequest = { menuOpen = false }) {
                            DropdownMenuItem(
                              text = { Text("Riwayat Versi") },
                              leadingIcon = { Icon(Icons.Filled.History, contentDescription = null) },
                              onClick = {
                                menuOpen = false
                                onOpenVersionHistory(file)
                              },
                            )
                            DropdownMenuItem(
                              text = { Text("Jadikan Entry Preview") },
                              leadingIcon = { Icon(Icons.Filled.FolderOpen, contentDescription = null) },
                              onClick = {
                                menuOpen = false
                                onSetEntryFile(file.path)
                              },
                            )
                            DropdownMenuItem(
                              text = { Text("Ubah Nama / Path") },
                              leadingIcon = { Icon(Icons.Filled.DriveFileRenameOutline, contentDescription = null) },
                              onClick = {
                                menuOpen = false
                                renameTarget = file
                                renameDraft = file.path
                              },
                            )
                            if (onCopyFileToClipboard != null) {
                              DropdownMenuItem(
                                text = { Text("Salin File") },
                                leadingIcon = { Icon(Icons.Filled.ContentCopy, contentDescription = null) },
                                onClick = {
                                  menuOpen = false
                                  onCopyFileToClipboard(file)
                                },
                                modifier = Modifier.testTag("explorer_copy_file_${file.path}"),
                              )
                            }
                            if (onMoveFile != null) {
                              DropdownMenuItem(
                                text = { Text("Pindahkan File") },
                                leadingIcon = { Icon(Icons.Filled.FolderOpen, contentDescription = null) },
                                onClick = {
                                  menuOpen = false
                                  moveTarget = file
                                  moveDraft = file.path
                                },
                                modifier = Modifier.testTag("explorer_move_file_${file.path}"),
                              )
                            }
                            DropdownMenuItem(
                              text = { Text("Duplikasi") },
                              leadingIcon = { Icon(Icons.Filled.FileCopy, contentDescription = null) },
                              onClick = {
                                menuOpen = false
                                duplicateTarget = file
                                val parent = file.path.substringBeforeLast('/', "")
                                val base = file.path.substringAfterLast('/')
                                val dotIdx = base.lastIndexOf('.')
                                val copiedBase =
                                  if (dotIdx > 0 && dotIdx < base.length - 1) {
                                    "${base.substring(0, dotIdx)}_copy.${base.substring(dotIdx + 1)}"
                                  } else {
                                    "${base}_copy"
                                  }
                                duplicateDraft = if (parent.isNotEmpty()) "$parent/$copiedBase" else copiedBase
                              },
                            )
                            DropdownMenuItem(
                              text = { Text("Hapus File", color = ocongColors.danger) },
                              leadingIcon = { Icon(Icons.Filled.Delete, contentDescription = null, tint = ocongColors.danger) },
                              onClick = {
                                menuOpen = false
                                deleteTarget = file
                              },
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
        }

        WorkspaceExplorerTab.SEARCH -> {
          val indexSnapshot =
            remember(effectiveEntries) {
              CodebaseIntelEngine.buildProjectIndex(effectiveEntries)
            }
          val searchSnapshot =
            remember(effectiveEntries, indexSnapshot, inlineSearchQuery) {
              CodebaseIntelEngine.searchProject(effectiveEntries, indexSnapshot, inlineSearchQuery)
            }
          Column(
            modifier = Modifier.weight(1f).fillMaxWidth().padding(8.dp).testTag("explorer_search_panel"),
            verticalArrangement = Arrangement.spacedBy(8.dp),
          ) {
            OutlinedTextField(
              value = inlineSearchQuery,
              onValueChange = { inlineSearchQuery = it },
              placeholder = { OcongPlaceholderText(stringResource(R.string.placeholder_explorer_search)) },
              singleLine = true,
              trailingIcon = {
                if (inlineSearchQuery.isNotEmpty()) {
                  IconButton(onClick = { inlineSearchQuery = "" }) {
                    Icon(Icons.Filled.Close, contentDescription = "Bersihkan")
                  }
                }
              },
              modifier = Modifier.fillMaxWidth().testTag("explorer_inline_search_input"),
            )

            LazyColumn(
              modifier = Modifier.weight(1f).fillMaxWidth(),
              verticalArrangement = Arrangement.spacedBy(6.dp),
            ) {
              if (inlineSearchQuery.isBlank()) {
                items(files.take(25), key = { "qs_${it.id}" }) { node ->
                  Surface(
                    onClick = { openFileAtLine(node.path, 1) },
                    shape = RoundedCornerShape(8.dp),
                    color = ocongColors.ideBgHeader,
                    border = BorderStroke(1.dp, ocongColors.ideBorder),
                    modifier = Modifier.fillMaxWidth().heightIn(min = 42.dp),
                  ) {
                    Row(
                      modifier = Modifier.padding(horizontal = 10.dp, vertical = 8.dp),
                      verticalAlignment = Alignment.CenterVertically,
                      horizontalArrangement = Arrangement.spacedBy(6.dp),
                    ) {
                      Icon(Icons.Filled.Code, contentDescription = null, tint = ocongColors.accent, modifier = Modifier.size(14.dp))
                      Text(
                        text = node.path,
                        fontFamily = JetBrainsMonoFamily,
                        style = MaterialTheme.typography.bodySmall,
                        color = ocongColors.textPrimary,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                      )
                    }
                  }
                }
              } else {
                if (searchSnapshot.files.isNotEmpty()) {
                  item {
                    Text("File (${searchSnapshot.files.size})", style = MaterialTheme.typography.labelSmall, color = ocongColors.accent)
                  }
                  items(searchSnapshot.files.take(15), key = { "sf_${it.path}" }) { meta ->
                    Surface(
                      onClick = { openFileAtLine(meta.path, 1) },
                      shape = RoundedCornerShape(8.dp),
                      color = ocongColors.ideBgHeader,
                      border = BorderStroke(1.dp, ocongColors.ideBorder),
                      modifier = Modifier.fillMaxWidth(),
                    ) {
                      Column(modifier = Modifier.padding(8.dp)) {
                        Text(meta.path, fontFamily = JetBrainsMonoFamily, style = MaterialTheme.typography.labelMedium, color = ocongColors.textPrimary)
                        Text("${meta.language} • ${meta.lines} baris", style = MaterialTheme.typography.labelSmall, color = ocongColors.textMuted)
                      }
                    }
                  }
                }
                if (searchSnapshot.symbols.isNotEmpty()) {
                  item {
                    Text("Simbol (${searchSnapshot.symbols.size})", style = MaterialTheme.typography.labelSmall, color = ocongColors.accent)
                  }
                  items(searchSnapshot.symbols.take(15), key = { "ss_${it.file}_${it.line}_${it.name}" }) { sym ->
                    Surface(
                      onClick = { openFileAtLine(sym.file, sym.line) },
                      shape = RoundedCornerShape(8.dp),
                      color = ocongColors.ideBgHeader,
                      border = BorderStroke(1.dp, ocongColors.ideBorder),
                      modifier = Modifier.fillMaxWidth(),
                    ) {
                      Column(modifier = Modifier.padding(8.dp)) {
                        Text(sym.name, fontFamily = JetBrainsMonoFamily, style = MaterialTheme.typography.labelMedium, color = ocongColors.textPrimary)
                        Text("${sym.kind} • ${sym.file}:${sym.line}", style = MaterialTheme.typography.labelSmall, color = ocongColors.textMuted)
                      }
                    }
                  }
                }
                if (searchSnapshot.matches.isNotEmpty()) {
                  item {
                    Text("Kecocokan Baris (${searchSnapshot.matches.size})", style = MaterialTheme.typography.labelSmall, color = ocongColors.accent)
                  }
                  items(searchSnapshot.matches.take(30), key = { "sm_${it.path}_${it.line}_${it.preview.hashCode()}" }) { match ->
                    Surface(
                      onClick = { openFileAtLine(match.path, match.line) },
                      shape = RoundedCornerShape(8.dp),
                      color = ocongColors.ideBgHeader,
                      border = BorderStroke(1.dp, ocongColors.ideBorder),
                      modifier = Modifier.fillMaxWidth().testTag("explorer_search_match_${match.path}_${match.line}"),
                    ) {
                      Column(modifier = Modifier.padding(8.dp)) {
                        Text("${match.path}:${match.line}", fontFamily = JetBrainsMonoFamily, style = MaterialTheme.typography.labelSmall, color = ocongColors.accent)
                        Text(match.preview, fontFamily = JetBrainsMonoFamily, style = MaterialTheme.typography.bodySmall, color = ocongColors.textPrimary, maxLines = 2, overflow = TextOverflow.Ellipsis)
                      }
                    }
                  }
                }
                if (searchSnapshot.files.isEmpty() && searchSnapshot.symbols.isEmpty() && searchSnapshot.matches.isEmpty()) {
                  item {
                    Text("Tidak ditemukan hasil untuk \"$inlineSearchQuery\".", style = MaterialTheme.typography.bodySmall, color = ocongColors.textMuted)
                  }
                }
              }
            }
          }
        }

        WorkspaceExplorerTab.SYMBOL -> {
          val indexSnapshot =
            remember(effectiveEntries) {
              CodebaseIntelEngine.buildProjectIndex(effectiveEntries)
            }
          val filteredSymbols =
            remember(indexSnapshot, symbolScopeCurrentOnly, activeFileNode?.path) {
              if (symbolScopeCurrentOnly && activeFileNode != null) {
                indexSnapshot.symbols.filter { it.file == activeFileNode.path }
              } else {
                indexSnapshot.symbols
              }
            }

          Column(
            modifier = Modifier.weight(1f).fillMaxWidth().padding(8.dp).testTag("explorer_symbol_panel"),
            verticalArrangement = Arrangement.spacedBy(8.dp),
          ) {
            Row(
              modifier = Modifier.fillMaxWidth(),
              horizontalArrangement = Arrangement.spacedBy(6.dp),
            ) {
              Surface(
                onClick = { symbolScopeCurrentOnly = false },
                shape = RoundedCornerShape(7.dp),
                color = if (!symbolScopeCurrentOnly) ocongColors.indigoActiveBg else ocongColors.ideBgHeader,
                border = BorderStroke(1.dp, if (!symbolScopeCurrentOnly) ocongColors.accent else ocongColors.ideBorder),
                modifier = Modifier.weight(1f).heightIn(min = 34.dp),
              ) {
                Box(contentAlignment = Alignment.Center, modifier = Modifier.padding(horizontal = 6.dp)) {
                  Text("Project (${indexSnapshot.symbols.size})", style = MaterialTheme.typography.labelSmall, color = ocongColors.textPrimary, maxLines = 1)
                }
              }
              Surface(
                onClick = { symbolScopeCurrentOnly = true },
                shape = RoundedCornerShape(7.dp),
                color = if (symbolScopeCurrentOnly) ocongColors.indigoActiveBg else ocongColors.ideBgHeader,
                border = BorderStroke(1.dp, if (symbolScopeCurrentOnly) ocongColors.accent else ocongColors.ideBorder),
                modifier = Modifier.weight(1f).heightIn(min = 34.dp),
              ) {
                Box(contentAlignment = Alignment.Center, modifier = Modifier.padding(horizontal = 6.dp)) {
                  Text("File Aktif", style = MaterialTheme.typography.labelSmall, color = ocongColors.textPrimary, maxLines = 1)
                }
              }
            }

            if (filteredSymbols.isEmpty()) {
              Box(modifier = Modifier.weight(1f).fillMaxWidth(), contentAlignment = Alignment.Center) {
                Text(
                  text = "Belum ada fungsi atau class terdeteksi.",
                  style = MaterialTheme.typography.bodySmall,
                  color = ocongColors.textMuted,
                )
              }
            } else {
              LazyColumn(
                modifier = Modifier.weight(1f).fillMaxWidth(),
                verticalArrangement = Arrangement.spacedBy(6.dp),
              ) {
                items(
                  items = filteredSymbols,
                  key = { "sym_${it.file}_${it.line}_${it.name}" },
                ) { sym ->
                  Surface(
                    onClick = { openFileAtLine(sym.file, sym.line) },
                    shape = RoundedCornerShape(8.dp),
                    color = ocongColors.ideBgHeader,
                    border = BorderStroke(1.dp, ocongColors.ideBorder),
                    modifier = Modifier.fillMaxWidth().testTag("explorer_symbol_item_${sym.name}"),
                  ) {
                    Row(
                      modifier = Modifier.padding(horizontal = 10.dp, vertical = 8.dp),
                      verticalAlignment = Alignment.CenterVertically,
                      horizontalArrangement = Arrangement.spacedBy(8.dp),
                    ) {
                      Surface(
                        shape = RoundedCornerShape(4.dp),
                        color = ocongColors.indigoActiveBg,
                      ) {
                        Text(
                          text = sym.kind.take(3).uppercase(),
                          style = MaterialTheme.typography.labelSmall,
                          fontWeight = FontWeight.Bold,
                          color = ocongColors.accent,
                          modifier = Modifier.padding(horizontal = 5.dp, vertical = 2.dp),
                        )
                      }
                      Column(modifier = Modifier.weight(1f)) {
                        Text(
                          text = sym.name,
                          fontFamily = JetBrainsMonoFamily,
                          style = MaterialTheme.typography.labelMedium,
                          fontWeight = FontWeight.SemiBold,
                          color = ocongColors.textPrimary,
                          maxLines = 1,
                          overflow = TextOverflow.Ellipsis,
                        )
                        Text(
                          text = "${sym.file}:${sym.line}",
                          style = MaterialTheme.typography.labelSmall,
                          color = ocongColors.textMuted,
                          maxLines = 1,
                          overflow = TextOverflow.Ellipsis,
                        )
                      }
                    }
                  }
                }
              }
            }
          }
        }

        WorkspaceExplorerTab.GITHUB -> {
          Column(
            modifier =
              Modifier
                .weight(1f)
                .fillMaxWidth()
                .verticalScroll(rememberScrollState())
                .padding(8.dp)
                .testTag("explorer_github_panel"),
            verticalArrangement = Arrangement.spacedBy(8.dp),
          ) {
            Row(
              modifier = Modifier.fillMaxWidth(),
              verticalAlignment = Alignment.CenterVertically,
              horizontalArrangement = Arrangement.SpaceBetween,
            ) {
              Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(6.dp),
              ) {
                Icon(Icons.Filled.Hub, contentDescription = null, tint = ocongColors.accent, modifier = Modifier.size(16.dp))
                Text(
                  text = "GITHUB WORKSPACE",
                  style = MaterialTheme.typography.labelMedium,
                  fontWeight = FontWeight.Bold,
                  color = ocongColors.textPrimary,
                )
              }
              IconButton(
                onClick = onRefreshGitHubStatus,
                enabled = isLoggedIn && isOnline && !githubState.isLoadingStatus && !githubState.isConnecting && !githubState.isSyncing,
                modifier = Modifier.size(36.dp).testTag("explorer_github_refresh_button"),
              ) {
                Icon(
                  Icons.Filled.Refresh,
                  contentDescription = "Muat ulang status GitHub",
                  tint = if (isLoggedIn && isOnline) ocongColors.textSecondary else ocongColors.textMuted,
                  modifier = Modifier.size(18.dp),
                )
              }
            }

            if (githubState.isLoadingStatus || githubState.isConnecting || githubState.isSyncing) {
              Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(8.dp),
              ) {
                CircularProgressIndicator(modifier = Modifier.size(16.dp), strokeWidth = 2.dp, color = ocongColors.accent)
                Text(
                  text =
                    when {
                      githubState.isSyncing -> "Menyinkronkan GitHub..."
                      githubState.isConnecting -> "Menghubungkan GitHub..."
                      else -> "Memuat data GitHub..."
                    },
                  style = MaterialTheme.typography.labelSmall,
                  color = ocongColors.textSecondary,
                )
              }
            }

            githubState.errorMessage?.takeIf { it.isNotBlank() }?.let { errMsg ->
              Surface(
                shape = RoundedCornerShape(8.dp),
                color = ocongColors.bgInput,
                border = BorderStroke(1.dp, ocongColors.danger),
                modifier = Modifier.fillMaxWidth().testTag("explorer_github_error_banner"),
              ) {
                Text(
                  text = errMsg,
                  style = MaterialTheme.typography.labelSmall,
                  color = ocongColors.danger,
                  modifier = Modifier.padding(8.dp),
                )
              }
            }

            githubState.statusMessage?.takeIf { it.isNotBlank() }?.let { okMsg ->
              Surface(
                shape = RoundedCornerShape(8.dp),
                color = ocongColors.indigoActiveBg,
                border = BorderStroke(1.dp, ocongColors.accent),
                modifier = Modifier.fillMaxWidth().testTag("explorer_github_status_banner"),
              ) {
                Text(
                  text = okMsg,
                  style = MaterialTheme.typography.labelSmall,
                  color = ocongColors.textPrimary,
                  modifier = Modifier.padding(8.dp),
                )
              }
            }

            if (!isLoggedIn) {
              Surface(
                shape = RoundedCornerShape(8.dp),
                color = ocongColors.ideBgHeader,
                border = BorderStroke(1.dp, ocongColors.ideBorder),
                modifier = Modifier.fillMaxWidth(),
              ) {
                Column(modifier = Modifier.padding(10.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                  Text("Login Diperlukan", style = MaterialTheme.typography.labelMedium, fontWeight = FontWeight.Bold, color = ocongColors.textPrimary)
                  Text(
                    "Masuk ke akun Chat Ocong untuk menghubungkan akun GitHub dan melakukan pull/push repository.",
                    style = MaterialTheme.typography.bodySmall,
                    color = ocongColors.textSecondary,
                  )
                }
              }
            } else if (!isOnline) {
              Surface(
                shape = RoundedCornerShape(8.dp),
                color = ocongColors.ideBgHeader,
                border = BorderStroke(1.dp, ocongColors.warning),
                modifier = Modifier.fillMaxWidth(),
              ) {
                Row(
                  modifier = Modifier.padding(10.dp),
                  verticalAlignment = Alignment.CenterVertically,
                  horizontalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                  Icon(Icons.Filled.CloudOff, contentDescription = null, tint = ocongColors.warning, modifier = Modifier.size(18.dp))
                  Text(
                    "Mode offline: sambungkan internet untuk sinkronisasi GitHub.",
                    style = MaterialTheme.typography.bodySmall,
                    color = ocongColors.textSecondary,
                  )
                }
              }
            } else {
              Surface(
                shape = RoundedCornerShape(8.dp),
                color = ocongColors.ideBgHeader,
                border = BorderStroke(1.dp, ocongColors.ideBorder),
                modifier = Modifier.fillMaxWidth(),
              ) {
                Column(modifier = Modifier.padding(10.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                  if (githubState.connected && githubState.account != null) {
                    Row(
                      modifier = Modifier.fillMaxWidth(),
                      verticalAlignment = Alignment.CenterVertically,
                      horizontalArrangement = Arrangement.SpaceBetween,
                    ) {
                      Column(modifier = Modifier.weight(1f)) {
                        Text(
                          text = "@${githubState.account.login}",
                          style = MaterialTheme.typography.labelMedium,
                          fontWeight = FontWeight.Bold,
                          color = ocongColors.emerald,
                          maxLines = 1,
                          overflow = TextOverflow.Ellipsis,
                        )
                        val hint = githubState.account.tokenHint.takeIf { it.isNotBlank() }
                        if (hint != null) {
                          Text(
                            text = "Token: $hint",
                            fontFamily = JetBrainsMonoFamily,
                            style = MaterialTheme.typography.labelSmall,
                            color = ocongColors.textMuted,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                          )
                        }
                      }
                      OutlinedButton(
                        onClick = onDisconnectGitHub,
                        enabled = !githubState.isSyncing && !githubState.isConnecting && !githubState.isLoadingStatus,
                        contentPadding = PaddingValues(horizontal = 10.dp, vertical = 4.dp),
                        modifier = Modifier.heightIn(min = 34.dp).testTag("explorer_github_disconnect_button"),
                      ) {
                        Text("Putus", style = MaterialTheme.typography.labelSmall, color = ocongColors.danger)
                      }
                    }
                  } else {
                    Text(
                      text = "Hubungkan Akun GitHub",
                      style = MaterialTheme.typography.labelMedium,
                      fontWeight = FontWeight.Bold,
                      color = ocongColors.textPrimary,
                    )
                    Text(
                      text = "Login langsung dengan akun GitHub atau masukkan Personal Access Token (PAT) dengan akses repo untuk memilih, pull, atau push repository.",
                      style = MaterialTheme.typography.labelSmall,
                      color = ocongColors.textSecondary,
                    )
                    Button(
                      onClick = onStartGitHubOAuth,
                      enabled = !githubState.isSyncing && !githubState.isConnecting && !githubState.isLoadingStatus,
                      shape = RoundedCornerShape(10.dp),
                      colors =
                        ButtonDefaults.buttonColors(
                          containerColor = Color.Black,
                          contentColor = Color.White,
                          disabledContainerColor = Color(0xFF1A1A1A),
                          disabledContentColor = Color(0xFFB3B3B3),
                        ),
                      border = BorderStroke(1.dp, Color(0xFF2F3542)),
                      contentPadding = PaddingValues(horizontal = 14.dp, vertical = 10.dp),
                      modifier = Modifier.fillMaxWidth().heightIn(min = 44.dp).testTag("explorer_github_oauth_button"),
                    ) {
                      Icon(
                        painter = painterResource(id = R.drawable.ic_github_mark),
                        contentDescription = null,
                        tint = Color.White,
                        modifier = Modifier.size(20.dp),
                      )
                      Spacer(modifier = Modifier.width(10.dp))
                      Text(
                        text =
                          if (githubState.isConnecting || githubState.awaitingOAuthReturn) {
                            "Menghubungkan..."
                          } else {
                            "Sign in with GitHub"
                          },
                        style = MaterialTheme.typography.labelLarge,
                        fontWeight = FontWeight.SemiBold,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                      )
                    }
                    Row(
                      modifier = Modifier.fillMaxWidth().padding(vertical = 2.dp),
                      verticalAlignment = Alignment.CenterVertically,
                      horizontalArrangement = Arrangement.spacedBy(8.dp),
                    ) {
                      HorizontalDivider(modifier = Modifier.weight(1f), color = ocongColors.ideBorder)
                      Text(
                        text = "atau",
                        style = MaterialTheme.typography.labelSmall,
                        color = ocongColors.textMuted,
                      )
                      HorizontalDivider(modifier = Modifier.weight(1f), color = ocongColors.ideBorder)
                    }
                    OutlinedTextField(
                      value = patDraft,
                      onValueChange = { patDraft = it },
                      label = { Text("GitHub PAT") },
                      placeholder = { OcongPlaceholderText(stringResource(R.string.placeholder_github_pat)) },
                      singleLine = true,
                      visualTransformation = if (patVisible) VisualTransformation.None else PasswordVisualTransformation(),
                      trailingIcon = {
                        TextButton(onClick = { patVisible = !patVisible }) {
                          Text(if (patVisible) "Sembunyi" else "Lihat", style = MaterialTheme.typography.labelSmall)
                        }
                      },
                      modifier = Modifier.fillMaxWidth().testTag("explorer_github_pat_input"),
                    )
                    Button(
                      onClick = {
                        val token = patDraft.trim()
                        if (token.isNotEmpty()) {
                          onConnectGitHubPat(token)
                          patDraft = ""
                        }
                      },
                      enabled = patDraft.isNotBlank() && !githubState.isSyncing && !githubState.isConnecting && !githubState.isLoadingStatus,
                      modifier = Modifier.fillMaxWidth().heightIn(min = 42.dp).testTag("explorer_github_connect_button"),
                    ) {
                      Icon(Icons.Filled.Hub, contentDescription = null, modifier = Modifier.size(16.dp))
                      Spacer(modifier = Modifier.width(6.dp))
                      Text("Hubungkan GitHub")
                    }
                  }
                }
              }

              if (githubState.connected) {
                githubState.link?.let { linked ->
                  Surface(
                    shape = RoundedCornerShape(8.dp),
                    color = ocongColors.indigoActiveBg,
                    border = BorderStroke(1.dp, ocongColors.accent),
                    modifier = Modifier.fillMaxWidth().testTag("explorer_github_linked_card"),
                  ) {
                    Column(modifier = Modifier.padding(10.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                      Row(
                        modifier = Modifier.fillMaxWidth(),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.SpaceBetween,
                      ) {
                        Column(modifier = Modifier.weight(1f)) {
                          Text(
                            text = linked.fullName,
                            fontFamily = JetBrainsMonoFamily,
                            style = MaterialTheme.typography.labelMedium,
                            fontWeight = FontWeight.Bold,
                            color = ocongColors.textPrimary,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                          )
                          val shaSuffix = linked.lastCommitSha.takeIf { it.isNotBlank() }?.take(7)?.let { " • $it" }.orEmpty()
                          Text(
                            text = "Branch: ${linked.branch}$shaSuffix",
                            style = MaterialTheme.typography.labelSmall,
                            color = ocongColors.textSecondary,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                          )
                        }
                        TextButton(
                          onClick = onUnlinkGitHubRepo,
                          enabled = hasActiveProject && !githubState.isSyncing,
                          modifier = Modifier.testTag("explorer_github_unlink_button"),
                        ) {
                          Text("Putus Link", style = MaterialTheme.typography.labelSmall, color = ocongColors.danger)
                        }
                      }
                    }
                  }
                }

                Surface(
                  shape = RoundedCornerShape(8.dp),
                  color = ocongColors.ideBgHeader,
                  border = BorderStroke(1.dp, ocongColors.ideBorder),
                  modifier = Modifier.fillMaxWidth(),
                ) {
                  Column(modifier = Modifier.padding(10.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Row(
                      modifier = Modifier.fillMaxWidth(),
                      verticalAlignment = Alignment.CenterVertically,
                      horizontalArrangement = Arrangement.SpaceBetween,
                    ) {
                      Text(
                        text = "Repository (${githubState.repos.size})",
                        style = MaterialTheme.typography.labelMedium,
                        fontWeight = FontWeight.Bold,
                        color = ocongColors.textPrimary,
                      )
                      TextButton(
                        onClick = { onLoadGitHubRepos(githubState.repoFilter) },
                        enabled = !githubState.isLoadingRepos && !githubState.isSyncing,
                      ) {
                        Text(if (githubState.isLoadingRepos) "Memuat..." else "Muat Repo", style = MaterialTheme.typography.labelSmall)
                      }
                    }

                    OutlinedTextField(
                      value = githubState.repoFilter,
                      onValueChange = onGitHubRepoFilterChange,
                      placeholder = { OcongPlaceholderText(stringResource(R.string.placeholder_github_repo_filter)) },
                      singleLine = true,
                      trailingIcon = {
                        IconButton(
                          onClick = { onLoadGitHubRepos(githubState.repoFilter) },
                          enabled = !githubState.isLoadingRepos,
                        ) {
                          Icon(Icons.Filled.Search, contentDescription = "Cari repository", modifier = Modifier.size(18.dp))
                        }
                      },
                      modifier = Modifier.fillMaxWidth().testTag("explorer_github_repo_filter_input"),
                    )

                    val filterLower = githubState.repoFilter.trim().lowercase()
                    val visibleRepos =
                      remember(githubState.repos, filterLower) {
                        val list =
                          if (filterLower.isEmpty()) githubState.repos
                          else githubState.repos.filter {
                            it.fullName.lowercase().contains(filterLower) ||
                              it.name.lowercase().contains(filterLower)
                          }
                        val top = list.take(15)
                        val selected = githubState.selectedOwnerRepo
                        if (selected.isNotBlank() && top.none { it.fullName == selected }) {
                          val chosen = list.firstOrNull { it.fullName == selected }
                          if (chosen != null) listOf(chosen) + top.take(14) else top
                        } else {
                          top
                        }
                      }

                    if (visibleRepos.isEmpty() && !githubState.isLoadingRepos) {
                      Text(
                        text = if (githubState.repos.isEmpty()) "Tekan \"Muat Repo\" untuk menampilkan repository GitHub." else "Tidak ada repository cocok dengan filter.",
                        style = MaterialTheme.typography.labelSmall,
                        color = ocongColors.textMuted,
                      )
                    } else {
                      Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                        visibleRepos.forEach { repo ->
                          val isRepoSelected = repo.fullName == githubState.selectedOwnerRepo
                          Surface(
                            onClick = { onSelectGitHubRepo(repo.fullName) },
                            shape = RoundedCornerShape(7.dp),
                            color = if (isRepoSelected) ocongColors.indigoActiveBg else ocongColors.ideBgPanel,
                            border = BorderStroke(1.dp, if (isRepoSelected) ocongColors.accent else ocongColors.ideBorder),
                            modifier = Modifier.fillMaxWidth().testTag("explorer_github_repo_item_${repo.fullName}"),
                          ) {
                            Row(
                              modifier = Modifier.padding(horizontal = 8.dp, vertical = 6.dp),
                              verticalAlignment = Alignment.CenterVertically,
                              horizontalArrangement = Arrangement.SpaceBetween,
                            ) {
                              Column(modifier = Modifier.weight(1f)) {
                                Text(
                                  text = repo.fullName,
                                  fontFamily = JetBrainsMonoFamily,
                                  style = MaterialTheme.typography.labelSmall,
                                  fontWeight = if (isRepoSelected) FontWeight.Bold else FontWeight.Medium,
                                  color = ocongColors.textPrimary,
                                  maxLines = 1,
                                  overflow = TextOverflow.Ellipsis,
                                )
                                Text(
                                  text = "${repo.defaultBranch} • ${if (repo.isPrivate) "Private" else "Public"}",
                                  style = MaterialTheme.typography.labelSmall,
                                  color = ocongColors.textMuted,
                                  maxLines = 1,
                                )
                              }
                              if (isRepoSelected) {
                                Icon(Icons.Filled.Check, contentDescription = null, tint = ocongColors.accent, modifier = Modifier.size(16.dp))
                              }
                            }
                          }
                        }
                      }
                    }

                    if (githubState.selectedOwnerRepo.isNotBlank()) {
                      Text(
                        text = if (githubState.isLoadingBranches) "Branch Target (Memuat...)" else "Branch Target",
                        style = MaterialTheme.typography.labelSmall,
                        fontWeight = FontWeight.SemiBold,
                        color = ocongColors.textSecondary,
                      )
                      val branchOptions =
                        remember(githubState.branches, githubState.selectedBranch) {
                          val names = githubState.branches.map { it.name }.toMutableList()
                          val cur = githubState.selectedBranch.ifBlank { "main" }
                          if (cur !in names) names.add(0, cur)
                          names.distinct()
                        }
                      Row(
                        modifier = Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()),
                        horizontalArrangement = Arrangement.spacedBy(6.dp),
                      ) {
                        branchOptions.forEach { branchName ->
                          val selectedBranch = branchName == githubState.selectedBranch.ifBlank { "main" }
                          Surface(
                            onClick = { onSelectGitHubBranch(branchName) },
                            shape = RoundedCornerShape(7.dp),
                            color = if (selectedBranch) ocongColors.indigoActiveBg else ocongColors.ideBgPanel,
                            border = BorderStroke(1.dp, if (selectedBranch) ocongColors.accent else ocongColors.ideBorder),
                            modifier = Modifier.heightIn(min = 32.dp),
                          ) {
                            Box(contentAlignment = Alignment.Center, modifier = Modifier.padding(horizontal = 8.dp, vertical = 4.dp)) {
                              Text(
                                text = branchName,
                                fontFamily = JetBrainsMonoFamily,
                                style = MaterialTheme.typography.labelSmall,
                                fontWeight = if (selectedBranch) FontWeight.Bold else FontWeight.Medium,
                                color = if (selectedBranch) ocongColors.textPrimary else ocongColors.textSecondary,
                                maxLines = 1,
                              )
                            }
                          }
                        }
                      }

                      Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.spacedBy(6.dp),
                      ) {
                        OutlinedButton(
                          onClick = onLinkGitHubRepo,
                          enabled = hasActiveProject && !githubState.isSyncing,
                          contentPadding = PaddingValues(horizontal = 8.dp, vertical = 6.dp),
                          modifier = Modifier.weight(1f).heightIn(min = 38.dp).testTag("explorer_github_link_button"),
                        ) {
                          Icon(Icons.Filled.Sync, contentDescription = null, modifier = Modifier.size(14.dp))
                          Spacer(modifier = Modifier.width(4.dp))
                          Text("Tautkan", style = MaterialTheme.typography.labelSmall, maxLines = 1)
                        }
                        if (canImportAsCloudProject) {
                          Button(
                            onClick = onImportGitHubAsProject,
                            enabled = !githubState.isSyncing,
                            contentPadding = PaddingValues(horizontal = 8.dp, vertical = 6.dp),
                            modifier = Modifier.weight(1f).heightIn(min = 38.dp).testTag("explorer_github_import_button"),
                          ) {
                            Icon(Icons.Filled.Add, contentDescription = null, modifier = Modifier.size(14.dp))
                            Spacer(modifier = Modifier.width(4.dp))
                            Text("Impor Baru", style = MaterialTheme.typography.labelSmall, maxLines = 1)
                          }
                        }
                      }
                    }
                  }
                }

                val canPullOrPush = hasActiveProject && (githubState.link != null || githubState.selectedOwnerRepo.isNotBlank())
                if (hasActiveProject) {
                  Surface(
                    shape = RoundedCornerShape(8.dp),
                    color = ocongColors.ideBgHeader,
                    border = BorderStroke(1.dp, ocongColors.ideBorder),
                    modifier = Modifier.fillMaxWidth(),
                  ) {
                    Column(modifier = Modifier.padding(10.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                      Text(
                        text = "Pull & Push Workspace",
                        style = MaterialTheme.typography.labelMedium,
                        fontWeight = FontWeight.Bold,
                        color = ocongColors.textPrimary,
                      )

                      Surface(
                        onClick = { replaceOnPull = !replaceOnPull },
                        shape = RoundedCornerShape(7.dp),
                        color = if (replaceOnPull) ocongColors.indigoActiveBg else ocongColors.ideBgPanel,
                        border = BorderStroke(1.dp, if (replaceOnPull) ocongColors.accent else ocongColors.ideBorder),
                        modifier = Modifier.fillMaxWidth(),
                      ) {
                        Row(
                          modifier = Modifier.padding(horizontal = 8.dp, vertical = 6.dp),
                          verticalAlignment = Alignment.CenterVertically,
                          horizontalArrangement = Arrangement.SpaceBetween,
                        ) {
                          Text(
                            text = if (replaceOnPull) "Mode Pull: Timpa & bersihkan file lama" else "Mode Pull: Gabung & perbarui file",
                            style = MaterialTheme.typography.labelSmall,
                            color = ocongColors.textPrimary,
                            modifier = Modifier.weight(1f),
                          )
                          if (replaceOnPull) {
                            Icon(Icons.Filled.Check, contentDescription = null, tint = ocongColors.accent, modifier = Modifier.size(15.dp))
                          }
                        }
                      }

                      OutlinedButton(
                        onClick = { onPullFromGitHub(replaceOnPull) },
                        enabled = canPullOrPush && !githubState.isSyncing,
                        modifier = Modifier.fillMaxWidth().heightIn(min = 40.dp).testTag("explorer_github_pull_button"),
                      ) {
                        Icon(Icons.Filled.Download, contentDescription = null, modifier = Modifier.size(16.dp))
                        Spacer(modifier = Modifier.width(6.dp))
                        Text("Pull dari GitHub")
                      }

                      OutlinedTextField(
                        value = githubState.commitMessage,
                        onValueChange = onGitHubCommitMessageChange,
                        label = { Text("Pesan Commit") },
                        placeholder = { OcongPlaceholderText(stringResource(R.string.placeholder_github_commit)) },
                        singleLine = true,
                        modifier = Modifier.fillMaxWidth().testTag("explorer_github_commit_input"),
                      )

                      Button(
                        onClick = onPushToGitHub,
                        enabled = canPullOrPush && !githubState.isSyncing,
                        modifier = Modifier.fillMaxWidth().heightIn(min = 42.dp).testTag("explorer_github_push_button"),
                      ) {
                        Icon(Icons.Filled.CloudUpload, contentDescription = null, modifier = Modifier.size(16.dp))
                        Spacer(modifier = Modifier.width(6.dp))
                        Text("Push ke GitHub")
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

  createFileFolder?.let {
    OcongAdaptiveDialog(
      onDismissRequest = { createFileFolder = null },
      title = "Buat File Baru",
      actions = {
        TextButton(onClick = { createFileFolder = null }, modifier = Modifier.heightIn(min = 48.dp)) { Text("Batal") }
        Button(
          onClick = {
            onCreateFile(newFileNameDraft)
            createFileFolder = null
          },
          enabled = newFileNameDraft.isNotBlank(),
          modifier = Modifier.heightIn(min = 48.dp).testTag("new_file_confirm_button"),
        ) { Text("Buat") }
      },
    ) {
      OutlinedTextField(
        value = newFileNameDraft,
        onValueChange = { newFileNameDraft = it },
        label = { Text("Path relatif") },
        placeholder = { OcongPlaceholderText(stringResource(R.string.placeholder_explorer_new_file)) },
        singleLine = true,
        modifier = Modifier.fillMaxWidth().testTag("new_file_path_input"),
      )
    }
  }

  if (createFolderOpen) {
    OcongAdaptiveDialog(
      onDismissRequest = { createFolderOpen = false },
      title = "Buat Folder Virtual",
      actions = {
        TextButton(onClick = { createFolderOpen = false }, modifier = Modifier.heightIn(min = 48.dp)) { Text("Batal") }
        Button(
          onClick = {
            onCreateFolder(newFolderDraft)
            createFolderOpen = false
          },
          enabled = newFolderDraft.isNotBlank(),
          modifier = Modifier.heightIn(min = 48.dp),
        ) { Text("Tambah") }
      },
    ) {
      OutlinedTextField(
        value = newFolderDraft,
        onValueChange = { newFolderDraft = it },
        label = { Text("Nama folder") },
        placeholder = { OcongPlaceholderText(stringResource(R.string.placeholder_explorer_new_folder)) },
        singleLine = true,
        modifier = Modifier.fillMaxWidth(),
      )
    }
  }

  renameTarget?.let { target ->
    OcongAdaptiveDialog(
      onDismissRequest = { renameTarget = null },
      title = "Ubah Nama File",
      actions = {
        TextButton(onClick = { renameTarget = null }, modifier = Modifier.heightIn(min = 48.dp)) { Text("Batal") }
        Button(
          onClick = {
            onRenameFile(target, renameDraft)
            renameTarget = null
          },
          enabled = renameDraft.isNotBlank(),
          modifier = Modifier.heightIn(min = 48.dp),
        ) { Text("Simpan") }
      },
    ) {
      OutlinedTextField(
        value = renameDraft,
        onValueChange = { renameDraft = it },
        label = { Text("Path baru") },
        placeholder = { OcongPlaceholderText(stringResource(R.string.placeholder_explorer_rename_file)) },
        singleLine = true,
        modifier = Modifier.fillMaxWidth(),
      )
    }
  }

  duplicateTarget?.let { target ->
    OcongAdaptiveDialog(
      onDismissRequest = { duplicateTarget = null },
      title = "Duplikasi File",
      actions = {
        TextButton(onClick = { duplicateTarget = null }, modifier = Modifier.heightIn(min = 48.dp)) { Text("Batal") }
        Button(
          onClick = {
            onDuplicateFile(target, duplicateDraft)
            duplicateTarget = null
          },
          enabled = duplicateDraft.isNotBlank(),
          modifier = Modifier.heightIn(min = 48.dp),
        ) { Text("Duplikasi") }
      },
    ) {
      OutlinedTextField(
        value = duplicateDraft,
        onValueChange = { duplicateDraft = it },
        label = { Text("Path file hasil duplikasi") },
        placeholder = { OcongPlaceholderText(stringResource(R.string.placeholder_explorer_duplicate_file)) },
        singleLine = true,
        modifier = Modifier.fillMaxWidth(),
      )
    }
  }

  moveTarget?.let { target ->
    val availableFolders =
      remember(treeRows) {
        treeRows.filterIsInstance<TreeRowItem.FolderRow>().map { it.fullPath }.distinct()
      }
    val fileNameOnly = remember(target.path) { target.path.substringAfterLast('/') }
    OcongAdaptiveDialog(
      onDismissRequest = { moveTarget = null },
      title = "Pindahkan File",
      modifier = Modifier.testTag("explorer_move_file_dialog"),
      actions = {
        TextButton(onClick = { moveTarget = null }, modifier = Modifier.heightIn(min = 48.dp)) { Text("Batal") }
        Button(
          onClick = {
            onMoveFile?.invoke(target, moveDraft)
            moveTarget = null
          },
          enabled = moveDraft.isNotBlank() && moveDraft.trim() != target.path,
          modifier = Modifier.heightIn(min = 48.dp).testTag("explorer_move_file_confirm"),
        ) { Text("Pindahkan") }
      },
    ) {
      Column(verticalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.fillMaxWidth()) {
        Text("Asal: ${target.path}", style = MaterialTheme.typography.labelSmall, color = ocongColors.textSecondary)
        if (availableFolders.isNotEmpty()) {
          Row(
            modifier = Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()),
            horizontalArrangement = Arrangement.spacedBy(6.dp),
          ) {
            Surface(
              onClick = { moveDraft = fileNameOnly },
              shape = RoundedCornerShape(6.dp),
              color = ocongColors.ideBgHeader,
              border = BorderStroke(1.dp, ocongColors.ideBorder),
              modifier = Modifier.heightIn(min = 34.dp),
            ) {
              Box(contentAlignment = Alignment.Center, modifier = Modifier.padding(horizontal = 8.dp)) {
                Text("/ (root)", style = MaterialTheme.typography.labelSmall, color = ocongColors.textPrimary)
              }
            }
            availableFolders.forEach { folder ->
              Surface(
                onClick = { moveDraft = "$folder/$fileNameOnly" },
                shape = RoundedCornerShape(6.dp),
                color = ocongColors.ideBgHeader,
                border = BorderStroke(1.dp, ocongColors.ideBorder),
                modifier = Modifier.heightIn(min = 34.dp),
              ) {
                Box(contentAlignment = Alignment.Center, modifier = Modifier.padding(horizontal = 8.dp)) {
                  Text("$folder/", style = MaterialTheme.typography.labelSmall, color = ocongColors.accent)
                }
              }
            }
          }
        }
        OutlinedTextField(
          value = moveDraft,
          onValueChange = { moveDraft = it },
          label = { Text("Path tujuan") },
          placeholder = { OcongPlaceholderText(stringResource(R.string.placeholder_explorer_move_file)) },
          singleLine = true,
          modifier = Modifier.fillMaxWidth().testTag("explorer_move_file_input"),
        )
      }
    }
  }

  deleteTarget?.let { target ->
    OcongAdaptiveDialog(
      onDismissRequest = { deleteTarget = null },
      title = "Hapus File?",
      actions = {
        TextButton(onClick = { deleteTarget = null }, modifier = Modifier.heightIn(min = 48.dp)) { Text("Batal") }
        Button(
          onClick = {
            onDeleteFile(target)
            deleteTarget = null
          },
          colors = ButtonDefaults.buttonColors(containerColor = ocongColors.danger),
          modifier = Modifier.heightIn(min = 48.dp),
        ) { Text("Hapus") }
      },
    ) {
      Text("File \"${target.path}\" akan dihapus dari project.", color = ocongColors.textSecondary)
    }
  }

  renameFolderTarget?.let { oldFolder ->
    OcongAdaptiveDialog(
      onDismissRequest = { renameFolderTarget = null },
      title = "Ubah Nama Folder",
      actions = {
        TextButton(onClick = { renameFolderTarget = null }, modifier = Modifier.heightIn(min = 48.dp)) { Text("Batal") }
        Button(
          onClick = {
            onRenameFolder?.invoke(oldFolder, renameFolderDraft)
            renameFolderTarget = null
          },
          enabled = renameFolderDraft.isNotBlank() && renameFolderDraft.trim() != oldFolder,
          modifier = Modifier.heightIn(min = 48.dp).testTag("explorer_rename_folder_confirm"),
        ) { Text("Simpan") }
      },
    ) {
      OutlinedTextField(
        value = renameFolderDraft,
        onValueChange = { renameFolderDraft = it },
        label = { Text("Path folder baru") },
        placeholder = { OcongPlaceholderText(stringResource(R.string.placeholder_explorer_rename_folder)) },
        singleLine = true,
        modifier = Modifier.fillMaxWidth().testTag("explorer_rename_folder_input"),
      )
    }
  }

  deleteFolderTarget?.let { folder ->
    val folderPrefix = "$folder/"
    val filesInFolder = files.filter { it.path.startsWith(folderPrefix) }
    val nestedSubfolders =
      buildSet {
        for (f in filesInFolder) {
          val rel = f.path.removePrefix(folderPrefix)
          val parts = rel.split('/')
          var acc = folder
          for (i in 0 until parts.lastIndex) {
            acc = "$acc/${parts[i]}"
            add(acc)
          }
        }
        for (vf in virtualFolders) {
          if (vf.startsWith(folderPrefix)) {
            add(vf)
          }
        }
      }
    val dirtyFilesInFolder = filesInFolder.filter { it.dirty }

    OcongAdaptiveDialog(
      onDismissRequest = { deleteFolderTarget = null },
      title = "Hapus Folder?",
      modifier = Modifier.testTag("explorer_delete_folder_dialog"),
      actions = {
        TextButton(onClick = { deleteFolderTarget = null }, modifier = Modifier.heightIn(min = 48.dp)) { Text("Batal") }
        Button(
          onClick = {
            onDeleteFolder?.invoke(folder)
            deleteFolderTarget = null
          },
          colors = ButtonDefaults.buttonColors(containerColor = ocongColors.danger),
          modifier = Modifier.heightIn(min = 48.dp).testTag("explorer_delete_folder_confirm"),
        ) { Text("Hapus Folder") }
      },
    ) {
      Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Text(
          text =
            if (filesInFolder.isEmpty() && nestedSubfolders.isEmpty()) {
              "Folder kosong \"$folder\" akan dihapus dari project."
            } else {
              "${filesInFolder.size} file dan ${nestedSubfolders.size} subfolder di dalam \"$folder/\" akan dihapus permanen beserta seluruh isinya."
            },
          color = ocongColors.textSecondary,
        )
        if (dirtyFilesInFolder.isNotEmpty()) {
          Surface(
            shape = RoundedCornerShape(8.dp),
            color = ocongColors.warningBg,
            border = BorderStroke(1.dp, ocongColors.warning.copy(alpha = 0.6f)),
            modifier = Modifier.fillMaxWidth().testTag("explorer_delete_folder_dirty_warning"),
          ) {
            Text(
              text =
                "Peringatan: ${dirtyFilesInFolder.size} tab belum disimpan (${dirtyFilesInFolder.take(3).joinToString(", ") { it.path.substringAfterLast('/') }}${if (dirtyFilesInFolder.size > 3) ", …" else ""}) akan ikut terhapus.",
              style = MaterialTheme.typography.labelSmall,
              color = ocongColors.warning,
              fontWeight = FontWeight.SemiBold,
              modifier = Modifier.padding(10.dp),
            )
          }
        }
      }
    }
  }
}

@Composable
fun WorkspaceVersionHistoryDialog(
  filePath: String,
  versions: List<WorkspaceVersionItem>,
  isLoading: Boolean,
  onRestore: (WorkspaceVersionItem) -> Unit,
  onDismiss: () -> Unit,
) {
  val ocongColors = LocalOcongColors.current
  OcongAdaptiveDialog(
    onDismissRequest = onDismiss,
    title = "Riwayat Versi: $filePath",
    maxWidthLandscape = 620.dp,
    actions = {
      TextButton(onClick = onDismiss, modifier = Modifier.heightIn(min = 48.dp)) { Text("Tutup") }
    },
  ) {
    if (isLoading) {
      Box(modifier = Modifier.fillMaxWidth().padding(20.dp), contentAlignment = Alignment.Center) {
        CircularProgressIndicator(color = ocongColors.accent)
      }
    } else if (versions.isEmpty()) {
      Text("Belum ada riwayat versi tersimpan.", style = MaterialTheme.typography.bodySmall, color = ocongColors.textMuted)
    } else {
      LazyColumn(
        modifier = Modifier.weight(1f, fill = false).fillMaxWidth(),
        verticalArrangement = Arrangement.spacedBy(8.dp),
      ) {
        items(versions, key = { it.id }) { ver ->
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
                Text(ver.summary.ifBlank { "Snapshot" }, fontWeight = FontWeight.SemiBold, color = ocongColors.textPrimary)
                Text(ver.createdAtLabel, style = MaterialTheme.typography.labelSmall, color = ocongColors.textMuted)
              }
              OutlinedButton(
                onClick = { onRestore(ver) },
                modifier = Modifier.heightIn(min = 48.dp),
              ) { Text("Pulihkan") }
            }
          }
        }
      }
    }
  }
}

@Composable
fun WorkspaceSearchDialog(
  query: String,
  results: WorkspaceSearchSnapshot?,
  isLoading: Boolean,
  onQueryChange: (String) -> Unit,
  onSelectFilePath: (String) -> Unit,
  onDismiss: () -> Unit,
) {
  val ocongColors = LocalOcongColors.current
  OcongAdaptiveDialog(
    onDismissRequest = onDismiss,
    title = "Codebase Intelligence & Search",
    maxWidthLandscape = 680.dp,
    actions = {
      TextButton(onClick = onDismiss, modifier = Modifier.heightIn(min = 48.dp)) { Text("Tutup") }
    },
  ) {
    OutlinedTextField(
      value = query,
      onValueChange = onQueryChange,
      label = { Text("Cari kode project") },
      placeholder = { OcongPlaceholderText(stringResource(R.string.placeholder_explorer_intel_search)) },
      singleLine = true,
      modifier = Modifier.fillMaxWidth().testTag("workspace_intel_search_input"),
    )
    if (isLoading) {
      CircularProgressIndicator(modifier = Modifier.size(24.dp), color = ocongColors.accent)
    } else if (results != null) {
      LazyColumn(
        modifier = Modifier.weight(1f, fill = false).fillMaxWidth(),
        verticalArrangement = Arrangement.spacedBy(6.dp),
      ) {
        if (results.symbols.isNotEmpty()) {
          item {
            Text("Simbol (${results.symbols.size})", style = MaterialTheme.typography.labelSmall, color = ocongColors.accent)
          }
          items(results.symbols.take(15)) { sym ->
            Surface(
              onClick = {
                onSelectFilePath(sym.file)
                onDismiss()
              },
              shape = RoundedCornerShape(8.dp),
              color = ocongColors.bgInput,
              modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp),
            ) {
              Column(modifier = Modifier.padding(10.dp)) {
                Text("${sym.kind} ${sym.name}", fontWeight = FontWeight.SemiBold, color = ocongColors.textPrimary)
                Text("${sym.file}:${sym.line}", style = MaterialTheme.typography.labelSmall, color = ocongColors.textMuted)
              }
            }
          }
        }
        if (results.matches.isNotEmpty()) {
          item {
            Text("Kecocokan Kode (${results.matches.size})", style = MaterialTheme.typography.labelSmall, color = ocongColors.accent)
          }
          items(results.matches.take(20)) { m ->
            Surface(
              onClick = {
                onSelectFilePath(m.path)
                onDismiss()
              },
              shape = RoundedCornerShape(8.dp),
              color = ocongColors.bgInput,
              modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp),
            ) {
              Column(modifier = Modifier.padding(10.dp)) {
                Text("${m.path}:${m.line}", style = MaterialTheme.typography.labelSmall, color = ocongColors.accent)
                Text(m.preview, style = MaterialTheme.typography.bodySmall, color = ocongColors.textPrimary, maxLines = 2, overflow = TextOverflow.Ellipsis)
              }
            }
          }
        }
        if (results.symbols.isEmpty() && results.matches.isEmpty() && query.isNotBlank()) {
          item {
            Text("Tidak ada kecocokan untuk \"$query\".", style = MaterialTheme.typography.bodySmall, color = ocongColors.textMuted)
          }
        }
      }
    }
  }
}
