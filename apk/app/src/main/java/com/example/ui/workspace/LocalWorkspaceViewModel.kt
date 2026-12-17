package com.example.ui.workspace

import android.net.Uri
import androidx.lifecycle.ViewModel
import androidx.lifecycle.ViewModelProvider
import androidx.lifecycle.viewModelScope
import com.example.core.chat.ExtractedChatProject
import com.example.core.workspace.CodebaseIntelEngine
import com.example.core.workspace.WorkspaceFileEntry
import com.example.core.workspace.WorkspaceSearchSnapshot
import com.example.data.local.db.LocalProjectEntity
import com.example.data.local.db.LocalProjectFileEntity
import com.example.data.repository.LocalProjectRepository
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch

enum class LocalPaneTab(val label: String, val tag: String) {
  EXPLORER("Explorer", "local_tab_explorer"),
  EDITOR("Editor", "local_tab_editor"),
  PREVIEW("Preview", "local_tab_preview"),
}

data class LocalWorkspaceUiState(
  val projects: List<LocalProjectEntity> = emptyList(),
  val activeProject: LocalProjectEntity? = null,
  val files: List<LocalProjectFileEntity> = emptyList(),
  val virtualFolders: Set<String> = emptySet(),
  val openTabs: List<EditorTabState> = emptyList(),
  val activeTabFileId: String? = null,
  val previewEntries: List<WorkspaceFileEntry> = emptyList(),
  val activePane: LocalPaneTab = LocalPaneTab.EDITOR,
  val isSaving: Boolean = false,
  val autosaveEnabled: Boolean = true,
  val isSyncingCloud: Boolean = false,
  val versionDialogPath: String? = null,
  val versions: List<WorkspaceVersionItem> = emptyList(),
  val isLoadingVersions: Boolean = false,
  val isSearchDialogVisible: Boolean = false,
  val searchQuery: String = "",
  val searchResults: WorkspaceSearchSnapshot? = null,
  val isCommandPaletteOpen: Boolean = false,
  val pendingZipImport: PendingZipImport? = null,
  val zipConflictStrategy: ZipConflictStrategy = ZipConflictStrategy.OVERWRITE,
  val isZipBusy: Boolean = false,
  val zipImportProgress: ZipImportProgressState = ZipImportProgressState(),
  val canReopenClosedTab: Boolean = false,
  val copiedFilePath: String? = null,
  val ownerUserId: Long = 0L,
  val safPermissionMissing: Boolean = false,
  val isSafBusy: Boolean = false,
  val consoleLogs: List<ConsoleLogEntry> = emptyList(),
  val githubState: WorkspaceGitHubUiState = WorkspaceGitHubUiState(),
  val toastMessage: String? = null,
)

class LocalWorkspaceViewModel(
  private val repository: LocalProjectRepository,
) : ViewModel() {

  private val _uiState = MutableStateFlow(LocalWorkspaceUiState())
  val uiState: StateFlow<LocalWorkspaceUiState> = _uiState.asStateFlow()

  private var projectsObserveJob: Job? = null
  private var filesObserveJob: Job? = null
  private var autosaveJob: Job? = null
  private var zipJob: Job? = null
  private var githubReposSeq: Long = 0L
  private var githubBranchesSeq: Long = 0L
  private var githubBranchesJob: Job? = null
  private var githubUserSelectedBranchForRepo: String? = null
  private val closedTabsHistory = ArrayDeque<EditorTabState>()
  private var activeOwnerUserId: Long = 0L
  private val dateFormatter = SimpleDateFormat("dd MMM HH:mm", Locale.forLanguageTag("id-ID"))

  init {
    observeProjectsForOwner(0L)
  }

  fun onUserSessionChanged(userId: Long) {
    if (userId == activeOwnerUserId && projectsObserveJob != null) return
    activeOwnerUserId = userId
    closedTabsHistory.clear()
    filesObserveJob?.cancel()
    zipJob?.cancel()
    githubBranchesJob?.cancel()
    githubReposSeq++
    githubBranchesSeq++
    githubUserSelectedBranchForRepo = null
    _uiState.update {
      it.copy(
        ownerUserId = userId,
        activeProject = null,
        files = emptyList(),
        openTabs = emptyList(),
        activeTabFileId = null,
        previewEntries = emptyList(),
        virtualFolders = emptySet(),
        pendingZipImport = null,
        isZipBusy = false,
        zipImportProgress = ZipImportProgressState(),
        canReopenClosedTab = false,
        copiedFilePath = null,
        safPermissionMissing = false,
      )
    }
    observeProjectsForOwner(userId)
  }

  private fun observeProjectsForOwner(ownerId: Long) {
    projectsObserveJob?.cancel()
    projectsObserveJob =
      viewModelScope.launch {
        repository.ensureStarterSampleIfEmpty(ownerId)
        repository.observeProjectsByOwner(ownerId).collect { list ->
          val currentActiveId = _uiState.value.activeProject?.id
          val nextActive =
            list.firstOrNull { it.id == currentActiveId } ?: list.firstOrNull()
          val safMissing = nextActive != null && !repository.hasValidSafPermission(nextActive)
          _uiState.update {
            it.copy(
              ownerUserId = ownerId,
              projects = list,
              activeProject = nextActive,
              safPermissionMissing = safMissing,
            )
          }
          if (nextActive != null && nextActive.id != currentActiveId) {
            observeProjectFiles(nextActive.id)
            refreshLocalGitHubLink(nextActive.id)
          } else if (nextActive == null) {
            filesObserveJob?.cancel()
            _uiState.update {
              it.copy(
                files = emptyList(),
                openTabs = emptyList(),
                activeTabFileId = null,
                previewEntries = emptyList(),
                safPermissionMissing = false,
              )
            }
          }
        }
      }
  }

  fun selectProject(projectId: String) {
    val target = _uiState.value.projects.firstOrNull { it.id == projectId } ?: return
    val isSameProject = _uiState.value.activeProject?.id == projectId
    if (!isSameProject) {
      closedTabsHistory.clear()
    }
    val safMissing = !repository.hasValidSafPermission(target)
    _uiState.update {
      it.copy(
        activeProject = target,
        openTabs = if (isSameProject) it.openTabs else emptyList(),
        activeTabFileId = if (isSameProject) it.activeTabFileId else null,
        virtualFolders = emptySet(),
        consoleLogs = emptyList(),
        canReopenClosedTab = if (isSameProject) closedTabsHistory.isNotEmpty() else false,
        copiedFilePath = if (isSameProject) it.copiedFilePath else null,
        safPermissionMissing = safMissing,
      )
    }
    observeProjectFiles(projectId)
    refreshLocalGitHubLink(projectId)
  }

  fun selectPane(tab: LocalPaneTab) {
    _uiState.update { it.copy(activePane = tab) }
    if (tab == LocalPaneTab.PREVIEW) {
      refreshPreviewEntries()
    }
  }

  fun createProject(name: String, description: String, template: String) {
    val ownerId = _uiState.value.ownerUserId
    viewModelScope.launch {
      repository
        .createProject(name, description, template, ownerUserId = ownerId)
        .onSuccess { created ->
          selectProject(created.id)
          showToast("Project lokal \"${created.name}\" dibuat.")
        }
        .onFailure { err -> showToast(err.message ?: "Gagal membuat project lokal.") }
    }
  }

  fun openProjectFromChat(extracted: ExtractedChatProject) {
    val ownerId = _uiState.value.ownerUserId
    viewModelScope.launch {
      repository
        .createProjectWithEntries(
          name = extracted.title,
          description = "Dibuka langsung dari Chat Ocong AI",
          template = extracted.template,
          entryFile = extracted.entryFile,
          entries = extracted.files,
          ownerUserId = ownerId,
        )
        .onSuccess { created ->
          selectProject(created.id)
          _uiState.update { it.copy(activePane = LocalPaneTab.PREVIEW) }
          refreshPreviewEntries()
          showToast("Proyek \"${created.name}\" dibuka di Local Workspace & Preview.")
        }
        .onFailure { err -> showToast(err.message ?: "Gagal membuka proyek dari Chat.") }
    }
  }

  fun renameProject(projectId: String, newName: String) {
    val clean = newName.trim()
    if (clean.isBlank()) return
    viewModelScope.launch {
      repository
        .updateProjectMeta(projectId = projectId, name = clean)
        .onSuccess { updated ->
          _uiState.update { s ->
            s.copy(
              activeProject = if (s.activeProject?.id == projectId) updated else s.activeProject,
              toastMessage = "Project diubah namanya menjadi \"${updated.name}\".",
            )
          }
        }
        .onFailure { err -> showToast(err.message ?: "Gagal mengubah nama project lokal.") }
    }
  }

  fun deleteProject(projectId: String) {
    viewModelScope.launch {
      repository
        .deleteProject(projectId)
        .onSuccess { showToast("Project lokal dihapus.") }
        .onFailure { err -> showToast(err.message ?: "Gagal menghapus project lokal.") }
    }
  }

  fun openFile(fileNode: IdeFileNode) {
    val projectId = _uiState.value.activeProject?.id ?: return
    val existing = _uiState.value.openTabs.firstOrNull { it.fileId == fileNode.id }
    if (existing != null) {
      _uiState.update { it.copy(activeTabFileId = existing.fileId, activePane = LocalPaneTab.EDITOR) }
      return
    }
    viewModelScope.launch {
      val content = repository.readFileContent(projectId, fileNode.path)
      val newTab =
        EditorTabState(
          fileId = fileNode.id,
          path = fileNode.path,
          language = fileNode.language,
          content = content,
          savedContent = content,
        )
      _uiState.update { s ->
        s.copy(
          openTabs = s.openTabs + newTab,
          activeTabFileId = newTab.fileId,
          activePane = LocalPaneTab.EDITOR,
        )
      }
    }
  }

  fun selectEditorTab(fileId: String) {
    _uiState.update { it.copy(activeTabFileId = fileId) }
  }

  fun closeEditorTab(fileId: String) {
    _uiState.update { s ->
      val closing = s.openTabs.firstOrNull { it.fileId == fileId }
      if (closing != null) {
        closedTabsHistory.removeAll { it.fileId == closing.fileId }
        closedTabsHistory.addLast(closing)
        while (closedTabsHistory.size > 20) closedTabsHistory.removeFirst()
      }
      val nextTabs = s.openTabs.filterNot { it.fileId == fileId }
      val nextActive =
        if (s.activeTabFileId == fileId) nextTabs.lastOrNull()?.fileId else s.activeTabFileId
      s.copy(
        openTabs = nextTabs,
        activeTabFileId = nextActive,
        canReopenClosedTab = closedTabsHistory.isNotEmpty(),
      )
    }
  }

  fun closeOtherEditorTabs(keepFileId: String) {
    _uiState.update { s ->
      val keepTab = s.openTabs.firstOrNull { it.fileId == keepFileId } ?: return@update s
      s.openTabs.filter { it.fileId != keepFileId }.forEach { tab ->
        closedTabsHistory.removeAll { it.fileId == tab.fileId }
        closedTabsHistory.addLast(tab)
      }
      while (closedTabsHistory.size > 20) closedTabsHistory.removeFirst()
      s.copy(
        openTabs = listOf(keepTab),
        activeTabFileId = keepTab.fileId,
        canReopenClosedTab = closedTabsHistory.isNotEmpty(),
      )
    }
  }

  fun reopenLastClosedTab() {
    val projectId = _uiState.value.activeProject?.id ?: return
    while (closedTabsHistory.isNotEmpty()) {
      val popped = closedTabsHistory.removeLast()
      val state = _uiState.value
      val currentFile = state.files.firstOrNull { it.id == popped.fileId }
      if (currentFile != null) {
        val existing = state.openTabs.firstOrNull { it.fileId == currentFile.id }
        if (existing != null) {
          _uiState.update {
            it.copy(
              activeTabFileId = existing.fileId,
              activePane = LocalPaneTab.EDITOR,
              canReopenClosedTab = closedTabsHistory.isNotEmpty(),
            )
          }
          return
        }
        viewModelScope.launch {
          val content = repository.readFileContent(projectId, currentFile.relativePath)
          val restoredTab =
            EditorTabState(
              fileId = currentFile.id,
              path = currentFile.relativePath,
              language = currentFile.language,
              content = content,
              savedContent = content,
            )
          _uiState.update {
            it.copy(
              openTabs = it.openTabs + restoredTab,
              activeTabFileId = restoredTab.fileId,
              activePane = LocalPaneTab.EDITOR,
              canReopenClosedTab = closedTabsHistory.isNotEmpty(),
            )
          }
        }
        return
      }
    }
    _uiState.update { it.copy(canReopenClosedTab = false) }
  }

  fun updateTabContent(fileId: String, nextContent: String) {
    _uiState.update { s ->
      val nextTabs =
        s.openTabs.map { tab ->
          if (tab.fileId == fileId) tab.copy(content = nextContent) else tab
        }
      s.copy(openTabs = nextTabs)
    }
    refreshPreviewEntries()
    if (_uiState.value.autosaveEnabled) {
      autosaveJob?.cancel()
      autosaveJob =
        viewModelScope.launch {
          delay(1000)
          saveTab(fileId, autosave = true)
        }
    }
  }

  fun toggleAutosave() {
    _uiState.update { it.copy(autosaveEnabled = !it.autosaveEnabled) }
  }

  fun saveTab(fileId: String, autosave: Boolean = false) {
    val state = _uiState.value
    val projectId = state.activeProject?.id ?: return
    val tab = state.openTabs.firstOrNull { it.fileId == fileId } ?: return
    if (!tab.isDirty && autosave) return
    viewModelScope.launch {
      _uiState.update { it.copy(isSaving = true) }
      repository
        .saveFileContent(projectId, fileId, tab.content, recordVersion = !autosave)
        .onSuccess {
          _uiState.update { s ->
            s.copy(
              isSaving = false,
              openTabs =
                s.openTabs.map { t ->
                  if (t.fileId == fileId) t.copy(savedContent = tab.content) else t
                },
              toastMessage = if (autosave) s.toastMessage else "${tab.path} disimpan ke perangkat.",
            )
          }
          refreshPreviewEntries()
        }
        .onFailure { err ->
          _uiState.update {
            it.copy(
              isSaving = false,
              toastMessage = if (autosave) it.toastMessage else (err.message ?: "Gagal menyimpan file."),
            )
          }
        }
    }
  }

  fun createFile(rawPath: String) {
    val projectId = _uiState.value.activeProject?.id ?: return
    viewModelScope.launch {
      repository
        .createFile(projectId, rawPath)
        .onSuccess { created ->
          openFile(IdeFileNode(created.id, created.relativePath, created.language, created.sizeBytes))
          showToast("File ${created.relativePath} dibuat.")
        }
        .onFailure { err -> showToast(err.message ?: "Gagal membuat file.") }
    }
  }

  fun createVirtualFolder(folderPath: String) {
    val clean = folderPath.trim().trim('/')
    if (clean.isEmpty()) return
    _uiState.update { it.copy(virtualFolders = it.virtualFolders + clean) }
  }

  fun renameFile(file: IdeFileNode, newPath: String) {
    val projectId = _uiState.value.activeProject?.id ?: return
    viewModelScope.launch {
      repository
        .renameFile(projectId, file.id, newPath)
        .onSuccess { updated ->
          _uiState.update { s ->
            s.copy(
              openTabs =
                s.openTabs.map { t ->
                  if (t.fileId == updated.id) t.copy(path = updated.relativePath, language = updated.language) else t
                },
              toastMessage = "Nama file diubah ke ${updated.relativePath}.",
            )
          }
          refreshPreviewEntries()
        }
        .onFailure { err -> showToast(err.message ?: "Gagal mengubah nama file.") }
    }
  }

  fun moveFile(file: IdeFileNode, newPath: String) {
    renameFile(file, newPath)
  }

  fun copyFileToClipboard(file: IdeFileNode) {
    _uiState.update {
      it.copy(
        copiedFilePath = file.path,
        toastMessage = "${file.path} siap ditempel ke folder tujuan.",
      )
    }
  }

  fun clearCopiedFile() {
    _uiState.update { it.copy(copiedFilePath = null) }
  }

  fun pasteCopiedFile(targetFolderRaw: String) {
    val state = _uiState.value
    val projectId = state.activeProject?.id ?: return
    val sourcePath = state.copiedFilePath ?: return
    val sourceFile = state.files.firstOrNull { it.relativePath == sourcePath }
    if (sourceFile == null) {
      _uiState.update { it.copy(copiedFilePath = null, toastMessage = "File sumber tidak lagi ditemukan.") }
      return
    }
    val folderClean = targetFolderRaw.trim().replace('\\', '/').trim('/')
    val fileName = sourceFile.relativePath.substringAfterLast('/')
    val desiredPath = if (folderClean.isEmpty()) fileName else "$folderClean/$fileName"
    val existingPaths = state.files.map { it.relativePath }.toSet()
    val resolvedPath =
      if (desiredPath !in existingPaths) desiredPath
      else buildUniqueCopyPath(desiredPath, existingPaths)
    if (resolvedPath == null) {
      showToast("Gagal menyusun path tujuan untuk salinan.")
      return
    }
    viewModelScope.launch {
      repository
        .duplicateFile(projectId, sourceFile.id, resolvedPath)
        .onSuccess { created ->
          openFile(IdeFileNode(created.id, created.relativePath, created.language, created.sizeBytes))
          showToast("File ditempel ke ${created.relativePath}.")
        }
        .onFailure { err -> showToast(err.message ?: "Gagal menempel file.") }
    }
  }

  fun duplicateFile(file: IdeFileNode, newPath: String) {
    val projectId = _uiState.value.activeProject?.id ?: return
    viewModelScope.launch {
      repository
        .duplicateFile(projectId, file.id, newPath)
        .onSuccess { created ->
          openFile(IdeFileNode(created.id, created.relativePath, created.language, created.sizeBytes))
          showToast("File diduplikasi ke ${created.relativePath}.")
        }
        .onFailure { err -> showToast(err.message ?: "Gagal menduplikasi file.") }
    }
  }

  fun deleteFile(file: IdeFileNode) {
    val projectId = _uiState.value.activeProject?.id ?: return
    viewModelScope.launch {
      repository
        .deleteFile(projectId, file.id)
        .onSuccess {
          closeEditorTab(file.id)
          refreshPreviewEntries()
          showToast("${file.path} dihapus.")
        }
        .onFailure { err -> showToast(err.message ?: "Gagal menghapus file.") }
    }
  }

  fun renameFolder(oldFolderRaw: String, newFolderRaw: String) {
    val projectId = _uiState.value.activeProject?.id ?: return
    val oldNorm = oldFolderRaw.trim().replace('\\', '/').trim('/')
    val newNorm = newFolderRaw.trim().replace('\\', '/').trim('/')
    if (oldNorm.isEmpty() || newNorm.isEmpty() || oldNorm == newNorm) return
    viewModelScope.launch {
      repository
        .renameFolder(projectId, oldNorm, newNorm)
        .onSuccess { renamed ->
          val byId = renamed.associateBy { it.id }
          _uiState.update { s ->
            val nextFolders =
              s.virtualFolders.map { folder ->
                when {
                  folder == oldNorm -> newNorm
                  folder.startsWith("$oldNorm/") -> "$newNorm/${folder.removePrefix("$oldNorm/")}"
                  else -> folder
                }
              }.toSet()
            val nextTabs =
              s.openTabs.map { tab ->
                val updated = byId[tab.fileId]
                if (updated != null) tab.copy(path = updated.relativePath, language = updated.language)
                else tab
              }
            s.copy(
              virtualFolders = nextFolders,
              openTabs = nextTabs,
              toastMessage = "Folder \"$oldNorm\" diubah menjadi \"$newNorm\".",
            )
          }
          refreshPreviewEntries()
        }
        .onFailure { err -> showToast(err.message ?: "Gagal mengubah nama folder.") }
    }
  }

  fun deleteFolder(folderRaw: String) {
    val projectId = _uiState.value.activeProject?.id ?: return
    val folderNorm = folderRaw.trim().replace('\\', '/').trim('/')
    if (folderNorm.isEmpty()) return
    viewModelScope.launch {
      repository
        .deleteFolder(projectId, folderNorm)
        .onSuccess { deletedIds ->
          val deletedSet = deletedIds.toSet()
          _uiState.update { s ->
            val nextTabs = s.openTabs.filterNot { it.fileId in deletedSet }
            val nextActive =
              if (s.activeTabFileId != null && nextTabs.none { it.fileId == s.activeTabFileId }) {
                nextTabs.lastOrNull()?.fileId
              } else {
                s.activeTabFileId
              }
            val nextFolders =
              s.virtualFolders.filterNot { it == folderNorm || it.startsWith("$folderNorm/") }.toSet()
            val nextCopied =
              if (s.copiedFilePath != null &&
                (s.copiedFilePath == folderNorm || s.copiedFilePath.startsWith("$folderNorm/"))
              ) {
                null
              } else {
                s.copiedFilePath
              }
            s.copy(
              virtualFolders = nextFolders,
              openTabs = nextTabs,
              activeTabFileId = nextActive,
              copiedFilePath = nextCopied,
              toastMessage = "Folder \"$folderNorm\" dihapus (${deletedIds.size} file).",
            )
          }
          refreshPreviewEntries()
        }
        .onFailure { err ->
          val safMissing = !repository.hasValidSafPermission(_uiState.value.activeProject)
          _uiState.update { it.copy(safPermissionMissing = safMissing) }
          showToast(err.message ?: "Gagal menghapus folder.")
        }
    }
  }

  fun setEntryFile(path: String) {
    val projectId = _uiState.value.activeProject?.id ?: return
    viewModelScope.launch {
      repository
        .updateProjectMeta(projectId = projectId, entryFile = path)
        .onSuccess { showToast("Entry preview diatur ke $path.") }
    }
  }

  fun openVersionHistory(file: IdeFileNode) {
    val projectId = _uiState.value.activeProject?.id ?: return
    _uiState.update { it.copy(versionDialogPath = file.path, isLoadingVersions = true, versions = emptyList()) }
    viewModelScope.launch {
      val list = repository.listVersions(projectId, file.path)
      val mapped =
        list.map { v ->
          WorkspaceVersionItem(
            id = v.id,
            path = v.relativePath,
            summary = v.summary,
            createdAtLabel = dateFormatter.format(Date(v.createdAt)),
            previewSnippet = v.content.take(100),
          )
        }
      _uiState.update { it.copy(versions = mapped, isLoadingVersions = false) }
    }
  }

  fun dismissVersionHistory() {
    _uiState.update { it.copy(versionDialogPath = null, versions = emptyList()) }
  }

  fun restoreVersion(item: WorkspaceVersionItem) {
    val projectId = _uiState.value.activeProject?.id ?: return
    viewModelScope.launch {
      repository
        .restoreVersion(projectId, item.id)
        .onSuccess { restored ->
          _uiState.update { s ->
            s.copy(
              versionDialogPath = null,
              openTabs =
                s.openTabs.map { t ->
                  if (t.fileId == restored.entity.id) {
                    t.copy(content = restored.content, savedContent = restored.content)
                  } else {
                    t
                  }
                },
              toastMessage = "${item.path} dipulihkan.",
            )
          }
          refreshPreviewEntries()
        }
        .onFailure { err -> showToast(err.message ?: "Gagal memulihkan versi.") }
    }
  }

  fun cancelZipImport() {
    zipJob?.cancel()
    zipJob = null
    _uiState.update {
      it.copy(
        isZipBusy = false,
        zipImportProgress = ZipImportProgressState(),
        toastMessage = "Impor ZIP dibatalkan.",
      )
    }
  }

  fun prepareImportZip(uri: Uri) {
    val projectId = _uiState.value.activeProject?.id ?: return
    zipJob?.cancel()
    zipJob =
      viewModelScope.launch {
        _uiState.update {
          it.copy(
            isZipBusy = true,
            zipImportProgress =
              ZipImportProgressState(
                isActive = true,
                phase = "Memeriksa arsip ZIP...",
              ),
          )
        }
        try {
          repository
            .inspectZipUri(projectId, uri) { prog ->
              _uiState.update {
                it.copy(
                  zipImportProgress =
                    ZipImportProgressState(
                      isActive = true,
                      phase = prog.phase,
                      bytesProcessed = prog.bytesProcessed,
                      totalBytes = prog.totalBytes,
                      filesProcessed = prog.filesProcessed,
                      currentEntryName = prog.currentEntryName,
                    ),
                )
              }
            }
            .onSuccess { report ->
              _uiState.update {
                it.copy(
                  isZipBusy = false,
                  zipImportProgress = ZipImportProgressState(),
                  zipConflictStrategy = ZipConflictStrategy.OVERWRITE,
                  pendingZipImport = PendingZipImport(uri = uri, report = report),
                )
              }
            }
            .onFailure { err ->
              _uiState.update {
                it.copy(
                  isZipBusy = false,
                  zipImportProgress = ZipImportProgressState(),
                )
              }
              showToast(err.message ?: "Gagal memeriksa arsip ZIP.")
            }
        } catch (ce: CancellationException) {
          _uiState.update {
            it.copy(
              isZipBusy = false,
              zipImportProgress = ZipImportProgressState(),
            )
          }
          throw ce
        }
      }
  }

  fun setZipConflictStrategy(strategy: ZipConflictStrategy) {
    _uiState.update { it.copy(zipConflictStrategy = strategy) }
  }

  fun dismissPendingZipImport() {
    _uiState.update { it.copy(pendingZipImport = null) }
  }

  fun confirmPendingZipImport() {
    val state = _uiState.value
    val pending = state.pendingZipImport ?: return
    val strategy = state.zipConflictStrategy
    _uiState.update { it.copy(pendingZipImport = null) }
    importZip(pending.uri, strategy)
  }

  fun importZip(
    uri: Uri,
    strategy: ZipConflictStrategy = ZipConflictStrategy.OVERWRITE,
  ) {
    val projectId = _uiState.value.activeProject?.id ?: return
    zipJob?.cancel()
    zipJob =
      viewModelScope.launch {
        _uiState.update {
          it.copy(
            isZipBusy = true,
            zipImportProgress =
              ZipImportProgressState(
                isActive = true,
                phase = "Mengekstrak arsip ZIP ke Local Project...",
              ),
          )
        }
        try {
          repository
            .importZipStreamIntoProject(projectId, uri, strategy) { prog ->
              _uiState.update {
                it.copy(
                  zipImportProgress =
                    ZipImportProgressState(
                      isActive = true,
                      phase = prog.phase,
                      bytesProcessed = prog.bytesProcessed,
                      totalBytes = prog.totalBytes,
                      filesProcessed = prog.filesProcessed,
                      currentEntryName = prog.currentEntryName,
                    ),
                )
              }
            }
            .onSuccess { summary ->
              _uiState.update {
                it.copy(
                  isZipBusy = false,
                  zipImportProgress = ZipImportProgressState(),
                )
              }
              refreshPreviewEntries()
              showToast("${summary.totalImportedCount} file berhasil diimpor (${summary.totalSkippedCount} dilewati).")
            }
            .onFailure { err ->
              _uiState.update {
                it.copy(
                  isZipBusy = false,
                  zipImportProgress = ZipImportProgressState(),
                )
              }
              showToast(err.message ?: "Gagal mengimpor ZIP.")
            }
        } catch (ce: CancellationException) {
          _uiState.update {
            it.copy(
              isZipBusy = false,
              zipImportProgress = ZipImportProgressState(),
            )
          }
          throw ce
        }
      }
  }

  fun exportZip() {
    val projectId = _uiState.value.activeProject?.id ?: return
    viewModelScope.launch {
      _uiState.update { it.copy(isZipBusy = true) }
      repository
        .exportProjectZip(projectId)
        .onSuccess { _uiState.update { it.copy(isZipBusy = false) } }
        .onFailure { err ->
          _uiState.update { it.copy(isZipBusy = false) }
          showToast(err.message ?: "Gagal mengekspor ZIP.")
        }
    }
  }

  fun exportZipToUri(uri: Uri) {
    val projectId = _uiState.value.activeProject?.id ?: return
    viewModelScope.launch {
      _uiState.update { it.copy(isZipBusy = true) }
      repository
        .exportProjectZipToUri(projectId, uri)
        .onSuccess {
          _uiState.update { it.copy(isZipBusy = false) }
          showToast("File ZIP berhasil disimpan ke perangkat.")
        }
        .onFailure { err ->
          _uiState.update { it.copy(isZipBusy = false) }
          showToast(err.message ?: "Gagal menyimpan file ZIP.")
        }
    }
  }

  fun openSafFolderAsProject(treeUri: Uri, customName: String? = null) {
    val ownerId = _uiState.value.ownerUserId
    viewModelScope.launch {
      _uiState.update { it.copy(isSafBusy = true) }
      repository
        .importSafDirectoryAsProject(treeUri = treeUri, ownerUserId = ownerId, customName = customName, linkLiveSaf = true)
        .onSuccess { project ->
          _uiState.update { it.copy(isSafBusy = false, safPermissionMissing = false) }
          selectProject(project.id)
          showToast("Folder SAF \"${project.name}\" dibuka.")
        }
        .onFailure { err ->
          _uiState.update { it.copy(isSafBusy = false) }
          showToast(err.message ?: "Gagal membuka folder perangkat (SAF).")
        }
    }
  }

  fun relinkSafFolder(treeUri: Uri) {
    val projectId = _uiState.value.activeProject?.id ?: return
    viewModelScope.launch {
      _uiState.update { it.copy(isSafBusy = true) }
      repository
        .relinkSafPermission(projectId, treeUri)
        .onSuccess { updated ->
          _uiState.update { it.copy(isSafBusy = false, activeProject = updated, safPermissionMissing = false) }
          showToast("Izin folder SAF dipulihkan.")
        }
        .onFailure { err ->
          _uiState.update { it.copy(isSafBusy = false) }
          showToast(err.message ?: "Gagal memulihkan izin SAF.")
        }
    }
  }

  fun syncActiveProjectFromSaf() {
    val projectId = _uiState.value.activeProject?.id ?: return
    viewModelScope.launch {
      _uiState.update { it.copy(isSafBusy = true) }
      repository
        .syncProjectFromSaf(projectId)
        .onSuccess { count ->
          _uiState.update { it.copy(isSafBusy = false, safPermissionMissing = false) }
          refreshPreviewEntries()
          showToast("$count file disinkronkan dari folder SAF.")
        }
        .onFailure { err ->
          val safMissing = !repository.hasValidSafPermission(_uiState.value.activeProject)
          _uiState.update { it.copy(isSafBusy = false, safPermissionMissing = safMissing) }
          showToast(err.message ?: "Gagal menyinkronkan folder SAF.")
        }
    }
  }

  fun exportActiveProjectToSafTree(treeUri: Uri) {
    val projectId = _uiState.value.activeProject?.id ?: return
    viewModelScope.launch {
      _uiState.update { it.copy(isSafBusy = true) }
      repository
        .exportProjectToSafTree(projectId, treeUri)
        .onSuccess { count ->
          _uiState.update { it.copy(isSafBusy = false) }
          showToast("$count file diekspor ke folder perangkat (SAF).")
        }
        .onFailure { err ->
          _uiState.update { it.copy(isSafBusy = false) }
          showToast(err.message ?: "Gagal mengekspor ke folder SAF.")
        }
    }
  }

  fun openCommandPalette() {
    _uiState.update { it.copy(isCommandPaletteOpen = true) }
  }

  fun dismissCommandPalette() {
    _uiState.update { it.copy(isCommandPaletteOpen = false) }
  }

  fun openSearchDialog() {
    _uiState.update { it.copy(isSearchDialogVisible = true, searchQuery = "", searchResults = null) }
  }

  fun dismissSearchDialog() {
    _uiState.update { it.copy(isSearchDialogVisible = false) }
  }

  fun onSearchQueryChange(query: String) {
    val projectId = _uiState.value.activeProject?.id ?: return
    _uiState.update { it.copy(searchQuery = query) }
    viewModelScope.launch {
      val result = repository.searchLocalProject(projectId, query)
      _uiState.update { it.copy(searchResults = result) }
    }
  }

  fun openFileByPath(path: String) {
    val file = _uiState.value.files.firstOrNull { it.relativePath == path } ?: return
    openFile(IdeFileNode(file.id, file.relativePath, file.language, file.sizeBytes))
  }

  fun pushActiveProjectToCloud(onCloudProjectCreated: (String) -> Unit = {}) {
    val projectId = _uiState.value.activeProject?.id ?: return
    viewModelScope.launch {
      _uiState.update { it.copy(isSyncingCloud = true) }
      repository
        .pushLocalProjectToCloud(projectId)
        .onSuccess { cloudId ->
          _uiState.update { it.copy(isSyncingCloud = false, toastMessage = "Berhasil disinkronkan ke Cloud ($cloudId)!") }
          onCloudProjectCreated(cloudId)
        }
        .onFailure { err ->
          _uiState.update { it.copy(isSyncingCloud = false, toastMessage = err.message ?: "Gagal sinkron ke Cloud.") }
        }
    }
  }

  fun addConsoleLog(level: String, message: String) {
    _uiState.update { s ->
      val next = (s.consoleLogs + ConsoleLogEntry(System.nanoTime(), level, message)).takeLast(80)
      s.copy(consoleLogs = next)
    }
  }

  fun clearConsoleLogs() {
    _uiState.update { it.copy(consoleLogs = emptyList()) }
  }

  fun clearToast() {
    _uiState.update { it.copy(toastMessage = null) }
  }

  // -------------------- GitHub Workspace Integration --------------------

  fun refreshLocalGitHubLink(projectId: String) {
    viewModelScope.launch {
      val link = repository.readLocalGitHubLink(projectId)
      _uiState.update { s ->
        if (s.activeProject?.id != projectId) s
        else {
          s.copy(
            githubState =
              s.githubState.copy(
                link = link,
                selectedOwnerRepo = link?.fullName ?: s.githubState.selectedOwnerRepo,
                selectedBranch = link?.branch ?: s.githubState.selectedBranch,
              ),
          )
        }
      }
      if (link != null && _uiState.value.githubState.connected) {
        loadGitHubBranches(link.owner, link.repo, preferredBranch = link.branch)
      }
    }
  }

  fun refreshGitHubStatus() {
    viewModelScope.launch {
      _uiState.update { s ->
        s.copy(githubState = s.githubState.copy(isLoadingStatus = true, errorMessage = null))
      }
      repository
        .getGitHubStatus()
        .onSuccess { status ->
          _uiState.update { s ->
            s.copy(
              githubState =
                s.githubState.copy(
                  connected = status.connected,
                  account = status.account,
                  oauthAvailable = status.oauthAvailable,
                  isLoadingStatus = false,
                  awaitingOAuthReturn = false,
                  repos = if (status.connected) s.githubState.repos else emptyList(),
                  branches = if (status.connected) s.githubState.branches else emptyList(),
                ),
            )
          }
          if (status.connected && _uiState.value.githubState.repos.isEmpty()) {
            loadGitHubRepos()
          }
        }
        .onFailure { err ->
          _uiState.update { s ->
            s.copy(
              githubState =
                s.githubState.copy(
                  isLoadingStatus = false,
                  errorMessage = err.message ?: "Gagal memeriksa koneksi GitHub.",
                ),
            )
          }
        }
    }
  }

  fun connectGitHubPat(token: String) {
    val clean = token.trim()
    if (clean.isEmpty()) {
      _uiState.update { s ->
        s.copy(githubState = s.githubState.copy(errorMessage = "Masukkan Personal Access Token GitHub terlebih dahulu."))
      }
      return
    }
    viewModelScope.launch {
      _uiState.update { s ->
        s.copy(githubState = s.githubState.copy(isConnecting = true, errorMessage = null, statusMessage = null))
      }
      repository
        .connectGitHubToken(clean)
        .onSuccess { res ->
          val login = res.account?.login.orEmpty()
          _uiState.update { s ->
            s.copy(
              githubState =
                s.githubState.copy(
                  connected = res.connected,
                  account = res.account,
                  oauthAvailable = res.oauthAvailable,
                  isConnecting = false,
                  errorMessage = null,
                  statusMessage = if (login.isNotBlank()) "Terhubung ke GitHub (@$login)." else "GitHub terhubung.",
                ),
              toastMessage = if (login.isNotBlank()) "Akun GitHub @$login terhubung." else "Akun GitHub terhubung.",
            )
          }
          loadGitHubRepos()
        }
        .onFailure { err ->
          val msg = err.message ?: "Gagal menghubungkan token GitHub."
          _uiState.update { s ->
            s.copy(githubState = s.githubState.copy(isConnecting = false, errorMessage = msg), toastMessage = msg)
          }
        }
    }
  }

  fun startGitHubOAuth() {
    val current = _uiState.value.githubState
    if (current.isConnecting || current.isSyncing) return
    viewModelScope.launch {
      _uiState.update { s ->
        s.copy(
          githubState =
            s.githubState.copy(
              isConnecting = true,
              pendingOAuthUrl = null,
              errorMessage = null,
              statusMessage = null,
            ),
        )
      }
      repository
        .getGitHubOAuthUrl()
        .onSuccess { res ->
          val url = res.url.trim()
          if (!url.startsWith("https://github.com/login/oauth/authorize")) {
            val msg = res.error?.takeIf { it.isNotBlank() } ?: "URL otorisasi GitHub tidak valid."
            _uiState.update { s ->
              s.copy(
                githubState = s.githubState.copy(isConnecting = false, awaitingOAuthReturn = false, errorMessage = msg),
                toastMessage = msg,
              )
            }
            return@onSuccess
          }
          _uiState.update { s ->
            s.copy(
              githubState =
                s.githubState.copy(
                  isConnecting = false,
                  pendingOAuthUrl = url,
                  awaitingOAuthReturn = true,
                  errorMessage = null,
                ),
            )
          }
        }
        .onFailure { err ->
          val msg = err.message ?: "Gagal memulai login GitHub."
          _uiState.update { s ->
            s.copy(
              githubState = s.githubState.copy(isConnecting = false, awaitingOAuthReturn = false, errorMessage = msg),
              toastMessage = msg,
            )
          }
        }
    }
  }

  fun consumePendingGitHubOAuthUrl() {
    _uiState.update { s ->
      if (s.githubState.pendingOAuthUrl == null) s
      else s.copy(githubState = s.githubState.copy(pendingOAuthUrl = null))
    }
  }

  fun onGitHubOAuthLaunchFailed(message: String) {
    val msg = message.ifBlank { "Gagal membuka browser untuk otorisasi GitHub." }
    _uiState.update { s ->
      s.copy(
        githubState =
          s.githubState.copy(
            isConnecting = false,
            pendingOAuthUrl = null,
            awaitingOAuthReturn = false,
            errorMessage = msg,
          ),
        toastMessage = msg,
      )
    }
  }

  fun onAppResumedFromGitHubOAuth(callbackError: String? = null, forceRefresh: Boolean = false) {
    val current = _uiState.value.githubState
    if (!current.awaitingOAuthReturn && !forceRefresh) return
    if (!callbackError.isNullOrBlank()) {
      _uiState.update { s ->
        s.copy(
          githubState =
            s.githubState.copy(
              isConnecting = false,
              pendingOAuthUrl = null,
              awaitingOAuthReturn = false,
              errorMessage = if (current.awaitingOAuthReturn) callbackError else s.githubState.errorMessage,
            ),
          toastMessage = if (current.awaitingOAuthReturn) callbackError else s.toastMessage,
        )
      }
      return
    }
    _uiState.update { s ->
      s.copy(githubState = s.githubState.copy(awaitingOAuthReturn = false))
    }
    refreshGitHubStatus()
  }

  fun disconnectGitHub() {
    viewModelScope.launch {
      _uiState.update { s ->
        s.copy(githubState = s.githubState.copy(isConnecting = true, errorMessage = null))
      }
      repository
        .disconnectGitHub()
        .onSuccess { res ->
          _uiState.update { s ->
            s.copy(
              githubState =
                WorkspaceGitHubUiState(
                  connected = false,
                  oauthAvailable = res.oauthAvailable || s.githubState.oauthAvailable,
                  link = s.githubState.link,
                  statusMessage = "Koneksi akun GitHub diputus.",
                ),
              toastMessage = "Akun GitHub diputus.",
            )
          }
        }
        .onFailure { err ->
          val msg = err.message ?: "Gagal memutus akun GitHub."
          _uiState.update { s ->
            s.copy(githubState = s.githubState.copy(isConnecting = false, errorMessage = msg), toastMessage = msg)
          }
        }
    }
  }

  fun onGitHubRepoFilterChange(query: String) {
    _uiState.update { s -> s.copy(githubState = s.githubState.copy(repoFilter = query)) }
  }

  fun onGitHubCommitMessageChange(message: String) {
    _uiState.update { s -> s.copy(githubState = s.githubState.copy(commitMessage = message)) }
  }

  fun loadGitHubRepos(query: String = _uiState.value.githubState.repoFilter) {
    val requestSeq = ++githubReposSeq
    viewModelScope.launch {
      _uiState.update { s ->
        s.copy(githubState = s.githubState.copy(isLoadingRepos = true, errorMessage = null))
      }
      repository
        .listGitHubRepos(query = query)
        .onSuccess { repos ->
          if (requestSeq != githubReposSeq) return@onSuccess
          _uiState.update { s ->
            val currentSel = s.githubState.selectedOwnerRepo
            val linkedFull = s.githubState.link?.fullName.orEmpty()
            val nextSel =
              when {
                currentSel.isNotBlank() && repos.any { it.fullName == currentSel } -> currentSel
                linkedFull.isNotBlank() && repos.any { it.fullName == linkedFull } -> linkedFull
                currentSel.isNotBlank() -> currentSel
                else -> repos.firstOrNull()?.fullName.orEmpty()
              }
            val matchedRepo = repos.firstOrNull { it.fullName == nextSel }
            val nextBranch =
              s.githubState.selectedBranch.ifBlank {
                s.githubState.link?.branch?.ifBlank { null } ?: matchedRepo?.defaultBranch.orEmpty()
              }
            s.copy(
              githubState =
                s.githubState.copy(
                  repos = repos,
                  selectedOwnerRepo = nextSel,
                  selectedBranch = nextBranch,
                  isLoadingRepos = false,
                ),
            )
          }
          val sel = _uiState.value.githubState.selectedOwnerRepo
          if (sel.contains('/')) {
            val parts = sel.split('/', limit = 2)
            loadGitHubBranches(parts[0], parts[1], preferredBranch = _uiState.value.githubState.selectedBranch)
          }
        }
        .onFailure { err ->
          if (requestSeq != githubReposSeq) return@onFailure
          val msg = err.message ?: "Gagal memuat repository GitHub."
          _uiState.update { s ->
            s.copy(githubState = s.githubState.copy(isLoadingRepos = false, errorMessage = msg), toastMessage = msg)
          }
        }
    }
  }

  fun selectGitHubRepo(fullName: String) {
    val clean = fullName.trim()
    githubUserSelectedBranchForRepo = null
    val matched = _uiState.value.githubState.repos.firstOrNull { it.fullName == clean }
    val defaultBranch = matched?.defaultBranch?.ifBlank { "main" } ?: "main"
    _uiState.update { s ->
      s.copy(
        githubState =
          s.githubState.copy(
            selectedOwnerRepo = clean,
            selectedBranch = defaultBranch,
            branches = emptyList(),
            isLoadingBranches = clean.contains('/'),
            errorMessage = null,
          ),
      )
    }
    if (clean.contains('/')) {
      val parts = clean.split('/', limit = 2)
      loadGitHubBranches(parts[0], parts[1], preferredBranch = defaultBranch)
    } else {
      githubBranchesSeq++
      githubBranchesJob?.cancel()
    }
  }

  fun selectGitHubBranch(branch: String) {
    githubUserSelectedBranchForRepo = _uiState.value.githubState.selectedOwnerRepo
    _uiState.update { s ->
      s.copy(githubState = s.githubState.copy(selectedBranch = branch.trim(), errorMessage = null))
    }
  }

  private fun loadGitHubBranches(owner: String, repo: String, preferredBranch: String = "") {
    if (owner.isBlank() || repo.isBlank()) return
    val requestSeq = ++githubBranchesSeq
    githubBranchesJob?.cancel()
    githubBranchesJob =
      viewModelScope.launch {
        _uiState.update { s -> s.copy(githubState = s.githubState.copy(isLoadingBranches = true)) }
        repository
          .listGitHubBranches(owner, repo)
          .onSuccess { res ->
            if (requestSeq != githubBranchesSeq) return@onSuccess
            _uiState.update { s ->
              val currentFull = "$owner/$repo"
              if (s.githubState.selectedOwnerRepo.isNotBlank() && s.githubState.selectedOwnerRepo != currentFull) {
                s.copy(githubState = s.githubState.copy(isLoadingBranches = false))
              } else {
                val branchNames = res.branches.map { it.name }
                val userPickedForRepo = githubUserSelectedBranchForRepo == currentFull
                val chosen =
                  when {
                    userPickedForRepo && s.githubState.selectedBranch.isNotBlank() && (branchNames.isEmpty() || s.githubState.selectedBranch in branchNames) -> s.githubState.selectedBranch
                    preferredBranch.isNotBlank() && (branchNames.isEmpty() || preferredBranch in branchNames) -> preferredBranch
                    s.githubState.selectedBranch.isNotBlank() -> s.githubState.selectedBranch
                    res.repo?.defaultBranch?.isNotBlank() == true -> res.repo.defaultBranch
                    else -> branchNames.firstOrNull().orEmpty()
                  }
                s.copy(
                  githubState =
                    s.githubState.copy(
                      branches = res.branches,
                      selectedBranch = chosen,
                      isLoadingBranches = false,
                    ),
                )
              }
            }
          }
          .onFailure {
            if (requestSeq != githubBranchesSeq) return@onFailure
            _uiState.update { s -> s.copy(githubState = s.githubState.copy(isLoadingBranches = false)) }
          }
      }
  }

  fun linkActiveProjectToGitHub() {
    val projectId = _uiState.value.activeProject?.id ?: return
    val target = resolveSelectedGitHubOwnerRepo() ?: run {
      _uiState.update { s ->
        s.copy(githubState = s.githubState.copy(errorMessage = "Pilih repository GitHub terlebih dahulu."))
      }
      return
    }
    val branch = _uiState.value.githubState.selectedBranch.trim()
    viewModelScope.launch {
      _uiState.update { s ->
        s.copy(githubState = s.githubState.copy(isSyncing = true, errorMessage = null, statusMessage = null))
      }
      repository
        .linkLocalGitHub(projectId, target.first, target.second, branch)
        .onSuccess { link ->
          _uiState.update { s ->
            s.copy(
              githubState =
                s.githubState.copy(
                  link = link,
                  selectedOwnerRepo = link.fullName,
                  selectedBranch = link.branch,
                  isSyncing = false,
                  statusMessage = "Project lokal ditautkan ke ${link.fullName}.",
                ),
              toastMessage = "Repository GitHub ditautkan ke project lokal.",
            )
          }
        }
        .onFailure { err ->
          val msg = err.message ?: "Gagal menautkan repository GitHub."
          _uiState.update { s ->
            s.copy(githubState = s.githubState.copy(isSyncing = false, errorMessage = msg), toastMessage = msg)
          }
        }
    }
  }

  fun unlinkActiveProjectFromGitHub() {
    val projectId = _uiState.value.activeProject?.id ?: return
    viewModelScope.launch {
      repository
        .unlinkLocalGitHub(projectId)
        .onSuccess {
          _uiState.update { s ->
            s.copy(
              githubState =
                s.githubState.copy(
                  link = null,
                  statusMessage = "Tautan GitHub pada project lokal ini dihapus.",
                ),
              toastMessage = "Tautan GitHub dilepas.",
            )
          }
        }
        .onFailure { err -> showToast(err.message ?: "Gagal melepas tautan GitHub.") }
    }
  }

  fun pullFromGitHub(replaceAll: Boolean = false) {
    val projectId = _uiState.value.activeProject?.id ?: return
    val target = resolveSelectedGitHubOwnerRepo()
    val branch = _uiState.value.githubState.selectedBranch.trim().ifEmpty { null }
    viewModelScope.launch {
      _uiState.update { s ->
        s.copy(githubState = s.githubState.copy(isSyncing = true, errorMessage = null, statusMessage = null))
      }
      repository
        .pullGitHubIntoLocalProject(
          projectId = projectId,
          owner = target?.first,
          repo = target?.second,
          branch = branch,
          replaceAll = replaceAll,
        )
        .onSuccess { res ->
          // Refresh any open editor tabs to reflect pulled disk contents
          val updatedTabs =
            _uiState.value.openTabs.map { tab ->
              val freshContent = repository.readFileContent(projectId, tab.path)
              tab.copy(content = freshContent, savedContent = freshContent)
            }
          val summary =
            if (res.emptyRepo) "Repository GitHub kosong (${res.link.branch})."
            else "Pull selesai: ${res.importedCount} baru, ${res.updatedCount} diperbarui."
          _uiState.update { s ->
            s.copy(
              openTabs = updatedTabs,
              githubState =
                s.githubState.copy(
                  link = res.link,
                  selectedOwnerRepo = res.link.fullName,
                  selectedBranch = res.link.branch,
                  isSyncing = false,
                  statusMessage = summary,
                ),
              toastMessage = summary,
            )
          }
          refreshPreviewEntries()
        }
        .onFailure { err ->
          val msg = err.message ?: "Gagal pull file dari GitHub."
          _uiState.update { s ->
            s.copy(githubState = s.githubState.copy(isSyncing = false, errorMessage = msg), toastMessage = msg)
          }
        }
    }
  }

  fun pushToGitHub() {
    val projectId = _uiState.value.activeProject?.id ?: return
    val target = resolveSelectedGitHubOwnerRepo()
    val branch = _uiState.value.githubState.selectedBranch.trim().ifEmpty { null }
    val message = _uiState.value.githubState.commitMessage.trim()
    viewModelScope.launch {
      _uiState.update { s ->
        s.copy(githubState = s.githubState.copy(isSyncing = true, errorMessage = null, statusMessage = null))
      }
      // Persist any unsaved open tabs locally before pushing so disk matches editor
      for (tab in _uiState.value.openTabs) {
        if (tab.isDirty) {
          repository.saveFileContent(projectId, tab.fileId, tab.content, recordVersion = true).onSuccess {
            _uiState.update { s ->
              s.copy(openTabs = s.openTabs.map { t -> if (t.fileId == tab.fileId) t.copy(savedContent = tab.content) else t })
            }
          }
        }
      }
      repository
        .pushLocalProjectToGitHub(
          projectId = projectId,
          owner = target?.first,
          repo = target?.second,
          branch = branch,
          message = message,
        )
        .onSuccess { res ->
          val summary = "Push berhasil: ${res.filesPushed} file ke branch ${res.branch}."
          _uiState.update { s ->
            s.copy(
              githubState =
                s.githubState.copy(
                  link = res.link,
                  selectedOwnerRepo = res.link.fullName,
                  selectedBranch = res.branch.ifBlank { s.githubState.selectedBranch },
                  commitMessage = "",
                  lastCommitUrl = res.commitUrl.ifBlank { null },
                  isSyncing = false,
                  statusMessage = summary,
                ),
              toastMessage = summary,
            )
          }
        }
        .onFailure { err ->
          val msg = err.message ?: "Gagal push perubahan ke GitHub."
          _uiState.update { s ->
            s.copy(githubState = s.githubState.copy(isSyncing = false, errorMessage = msg), toastMessage = msg)
          }
        }
    }
  }

  private fun resolveSelectedGitHubOwnerRepo(): Pair<String, String>? {
    val gh = _uiState.value.githubState
    val full = gh.selectedOwnerRepo.trim().ifEmpty { gh.link?.fullName.orEmpty().trim() }
    if (full.contains('/')) {
      val parts = full.split('/', limit = 2)
      if (parts[0].isNotBlank() && parts[1].isNotBlank()) {
        return parts[0].trim() to parts[1].trim()
      }
    }
    val link = gh.link
    if (link != null && link.owner.isNotBlank() && link.repo.isNotBlank()) {
      return link.owner to link.repo
    }
    return null
  }

  fun notifyToast(msg: String) {
    showToast(msg)
  }

  private fun showToast(msg: String) {
    _uiState.update { it.copy(toastMessage = msg) }
  }

  private fun observeProjectFiles(projectId: String) {
    filesObserveJob?.cancel()
    filesObserveJob =
      viewModelScope.launch {
        repository.observeFiles(projectId).collect { list ->
          _uiState.update { it.copy(files = list) }
          refreshPreviewEntries()
          if (_uiState.value.openTabs.isEmpty() && list.isNotEmpty()) {
            val preferred =
              list.firstOrNull { it.relativePath == _uiState.value.activeProject?.entryFile }
                ?: list.first()
            openFile(IdeFileNode(preferred.id, preferred.relativePath, preferred.language, preferred.sizeBytes))
          }
        }
      }
  }

  private fun refreshPreviewEntries() {
    val projectId = _uiState.value.activeProject?.id ?: return
    viewModelScope.launch {
      val diskEntries = repository.readAllWorkspaceEntries(projectId)
      val dirtyMap = _uiState.value.openTabs.associate { it.path to it.content }
      val merged =
        diskEntries.map { entry ->
          val override = dirtyMap[entry.path]
          if (override != null) entry.copy(content = override) else entry
        }
      _uiState.update { it.copy(previewEntries = merged) }
    }
  }

  class Factory(
    private val repository: LocalProjectRepository,
  ) : ViewModelProvider.Factory {
    @Suppress("UNCHECKED_CAST")
    override fun <T : ViewModel> create(modelClass: Class<T>): T {
      return LocalWorkspaceViewModel(repository) as T
    }
  }
}
