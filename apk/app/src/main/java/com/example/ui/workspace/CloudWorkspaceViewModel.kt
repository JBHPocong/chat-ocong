package com.example.ui.workspace

import android.content.Context
import android.net.Uri
import androidx.lifecycle.ViewModel
import androidx.lifecycle.ViewModelProvider
import androidx.lifecycle.viewModelScope
import com.example.core.chat.ExtractedChatProject
import com.example.core.network.AgentPlanDto
import com.example.core.network.AgentRunRecordDto
import com.example.core.network.AgentSseEvent
import com.example.core.network.AgentUsageDto
import com.example.core.network.CreateProjectFileRequest
import com.example.core.network.PatchOperationDto
import com.example.core.network.PhpPreviewRequest
import com.example.core.network.ProjectCheckpointDto
import com.example.core.network.ProjectDto
import com.example.core.network.ProjectFileDto
import com.example.core.network.ProjectIndexResponse
import com.example.core.preview.PreviewBundler
import com.example.core.workspace.CodebaseIntelEngine
import com.example.core.workspace.WorkspaceContentMatch
import com.example.core.workspace.WorkspaceDepInfo
import com.example.core.workspace.WorkspaceFileEntry
import com.example.core.workspace.WorkspaceFileMeta
import com.example.core.workspace.WorkspaceIndexSnapshot
import com.example.core.workspace.WorkspaceRelationInfo
import com.example.core.workspace.WorkspaceSearchSnapshot
import com.example.core.workspace.WorkspaceSymbolInfo
import com.example.data.repository.CloudWorkspaceRepository
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch

enum class CloudPaneTab(val label: String, val tag: String) {
  EXPLORER("Explorer", "cloud_tab_explorer"),
  EDITOR("Editor", "cloud_tab_editor"),
  PREVIEW("Preview", "cloud_tab_preview"),
  AGENT("Agent AI", "cloud_tab_agent"),
}

data class PendingAgentProposal(
  val runId: String,
  val summary: String,
  val warnings: List<String>,
  val patches: List<PatchOperationDto>,
  val plan: AgentPlanDto?,
  val usage: AgentUsageDto?,
  val iterations: Int,
)

data class AgentStepProgressUi(
  val currentStep: Int = 0,
  val title: String = "",
  val status: String = "",
  val iterations: Int = 0,
  val maxIterations: Int = 10,
)

data class CloudWorkspaceUiState(
  val projects: List<ProjectDto> = emptyList(),
  val activeProject: ProjectDto? = null,
  val files: List<ProjectFileDto> = emptyList(),
  val virtualFolders: Set<String> = emptySet(),
  val openTabs: List<EditorTabState> = emptyList(),
  val activeTabFileId: String? = null,
  val activePane: CloudPaneTab = CloudPaneTab.EDITOR,
  val isLoadingProjects: Boolean = false,
  val isLoadingDetail: Boolean = false,
  val isSaving: Boolean = false,
  val autosaveEnabled: Boolean = true,
  val phpRuntime: PhpPreviewRuntimeState = PhpPreviewRuntimeState(),
  val consoleLogs: List<ConsoleLogEntry> = emptyList(),
  val versionDialogPath: String? = null,
  val versions: List<WorkspaceVersionItem> = emptyList(),
  val isLoadingVersions: Boolean = false,
  val isSearchDialogVisible: Boolean = false,
  val searchQuery: String = "",
  val searchResults: WorkspaceSearchSnapshot? = null,
  val isSearching: Boolean = false,
  val indexSnapshot: WorkspaceIndexSnapshot? = null,
  val isIntelDialogVisible: Boolean = false,
  val checkpoints: List<ProjectCheckpointDto> = emptyList(),
  val isCheckpointsDialogVisible: Boolean = false,
  val agentTaskInput: String = "",
  val isAgentRunning: Boolean = false,
  val agentStep: AgentStepProgressUi? = null,
  val agentLogs: List<String> = emptyList(),
  val agentPlan: AgentPlanDto? = null,
  val agentUsage: AgentUsageDto? = null,
  val agentRuns: List<AgentRunRecordDto> = emptyList(),
  val pendingProposal: PendingAgentProposal? = null,
  val isApplyingPatch: Boolean = false,
  val postApplyReview: String? = null,
  val isCommandPaletteOpen: Boolean = false,
  val pendingZipImport: PendingZipImport? = null,
  val zipConflictStrategy: ZipConflictStrategy = ZipConflictStrategy.OVERWRITE,
  val isZipBusy: Boolean = false,
  val zipImportProgress: ZipImportProgressState = ZipImportProgressState(),
  val canReopenClosedTab: Boolean = false,
  val copiedFilePath: String? = null,
  val isProOrAdmin: Boolean = false,
  val githubState: WorkspaceGitHubUiState = WorkspaceGitHubUiState(),
  val errorMessage: String? = null,
  val upgradePromptMessage: String? = null,
  val toastMessage: String? = null,
)

class CloudWorkspaceViewModel(
  private val repository: CloudWorkspaceRepository,
) : ViewModel() {

  private val _uiState = MutableStateFlow(CloudWorkspaceUiState())
  val uiState: StateFlow<CloudWorkspaceUiState> = _uiState.asStateFlow()

  private var autosaveJob: Job? = null
  private var agentStreamJob: Job? = null
  private var zipJob: Job? = null
  private var githubReposSeq: Long = 0L
  private var githubBranchesSeq: Long = 0L
  private var githubBranchesJob: Job? = null
  private var githubUserSelectedBranchForRepo: String? = null
  private var lastLoadedUserId: Long? = null
  private var lastLoadedIsProOrAdmin: Boolean = false
  private val closedTabsHistory = ArrayDeque<EditorTabState>()

  fun onUserSessionChanged(userId: Long?, isProOrAdmin: Boolean) {
    if (userId == null) {
      lastLoadedUserId = null
      lastLoadedIsProOrAdmin = false
      agentStreamJob?.cancel()
      zipJob?.cancel()
      githubBranchesJob?.cancel()
      githubReposSeq++
      githubBranchesSeq++
      githubUserSelectedBranchForRepo = null
      closedTabsHistory.clear()
      _uiState.value = CloudWorkspaceUiState()
      return
    }
    val upgradedToPro = lastLoadedUserId == userId && !lastLoadedIsProOrAdmin && isProOrAdmin
    _uiState.update {
      it.copy(
        isProOrAdmin = isProOrAdmin,
        upgradePromptMessage = if (isProOrAdmin) null else it.upgradePromptMessage,
      )
    }
    if (lastLoadedUserId != userId || upgradedToPro) {
      lastLoadedUserId = userId
      lastLoadedIsProOrAdmin = isProOrAdmin
      loadProjects()
      refreshGitHubStatus()
    }
  }

  fun selectPane(tab: CloudPaneTab) {
    _uiState.update { it.copy(activePane = tab) }
  }

  fun loadProjects(selectProjectId: String? = null) {
    viewModelScope.launch {
      _uiState.update { it.copy(isLoadingProjects = true, errorMessage = null) }
      repository
        .listProjects()
        .onSuccess { list ->
          val target =
            selectProjectId?.let { wanted -> list.firstOrNull { it.id == wanted } }
              ?: _uiState.value.activeProject?.let { cur -> list.firstOrNull { it.id == cur.id } }
              ?: list.firstOrNull()
          _uiState.update { it.copy(projects = list, isLoadingProjects = false, errorMessage = null) }
          if (target != null) {
            selectProject(target.id)
          } else {
            _uiState.update { it.copy(activeProject = null, files = emptyList(), openTabs = emptyList(), activeTabFileId = null) }
          }
        }
        .onFailure { err ->
          val msg = err.message ?: "Gagal memuat Cloud Projects."
          val isQuotaOrPlanGate = isEntitlementOrQuotaError(err, msg)
          _uiState.update {
            it.copy(
              isLoadingProjects = false,
              errorMessage = msg,
              upgradePromptMessage = if (isQuotaOrPlanGate && !it.isProOrAdmin) msg else it.upgradePromptMessage,
              toastMessage = msg,
            )
          }
        }
    }
  }

  fun selectProject(projectId: String) {
    viewModelScope.launch {
      _uiState.update { it.copy(isLoadingDetail = true) }
      repository
        .getProjectDetail(projectId)
        .onSuccess { res ->
          val isSameProject = _uiState.value.activeProject?.id == projectId
          if (!isSameProject) {
            closedTabsHistory.clear()
          }
          val prevTabs = if (isSameProject) _uiState.value.openTabs else emptyList()
          val firstFile =
            res.files.firstOrNull { it.path == res.project.entry_file } ?: res.files.firstOrNull()
          val initialTabs =
            if (prevTabs.isNotEmpty()) {
              prevTabs.mapNotNull { tab ->
                val fresh = res.files.firstOrNull { it.id == tab.fileId }
                if (fresh == null) null
                else if (tab.isDirty) tab else tab.copy(path = fresh.path, content = fresh.content, savedContent = fresh.content)
              }
            } else if (firstFile != null) {
              listOf(EditorTabState(firstFile.id, firstFile.path, firstFile.language, firstFile.content, firstFile.content))
            } else {
              emptyList()
            }
          _uiState.update { s ->
            s.copy(
              activeProject = res.project,
              files = res.files,
              openTabs = initialTabs,
              activeTabFileId = initialTabs.firstOrNull { it.fileId == s.activeTabFileId }?.fileId ?: initialTabs.firstOrNull()?.fileId,
              isLoadingDetail = false,
              phpRuntime = PhpPreviewRuntimeState(entryPath = res.project.entry_file),
              postApplyReview = null,
              canReopenClosedTab = if (isSameProject) closedTabsHistory.isNotEmpty() else false,
              copiedFilePath = if (isSameProject) s.copiedFilePath else null,
            )
          }
          refreshAgentRuns(projectId)
          refreshProjectGitHubLink(projectId)
        }
        .onFailure { err ->
          _uiState.update { it.copy(isLoadingDetail = false, toastMessage = err.message ?: "Gagal memuat detail project.") }
        }
    }
  }

  fun createProject(name: String, description: String, template: String) {
    viewModelScope.launch {
      repository
        .createProject(name.trim(), description.trim(), template)
        .onSuccess { res ->
          _uiState.update { s ->
            s.copy(
              projects = listOf(res.project) + s.projects.filterNot { it.id == res.project.id },
              errorMessage = null,
              toastMessage = "Cloud project \"${res.project.name}\" dibuat.",
            )
          }
          selectProject(res.project.id)
        }
        .onFailure { err ->
          val msg = err.message ?: "Gagal membuat cloud project."
          if (isEntitlementOrQuotaError(err, msg) && !_uiState.value.isProOrAdmin) {
            _uiState.update { it.copy(upgradePromptMessage = msg, toastMessage = msg) }
          } else {
            showToast(msg)
          }
        }
    }
  }

  fun openProjectFromChat(extracted: ExtractedChatProject) {
    viewModelScope.launch {
      repository
        .createProjectWithEntries(
          name = extracted.title,
          description = "Dibuka langsung dari Chat Ocong AI",
          template = extracted.template,
          entryFile = extracted.entryFile,
          entries = extracted.files,
        )
        .onSuccess { res ->
          _uiState.update { s ->
            s.copy(
              projects = listOf(res.project) + s.projects.filterNot { it.id == res.project.id },
              activeProject = res.project,
              files = res.files,
              activePane = CloudPaneTab.PREVIEW,
              errorMessage = null,
              toastMessage = "Proyek \"${res.project.name}\" dibuka di Cloud Workspace & Preview.",
            )
          }
          selectProject(res.project.id)
          if (extracted.entryFile.endsWith(".php", ignoreCase = true)) {
            runPhpPreview(extracted.entryFile, "GET", "", "")
          }
        }
        .onFailure { err ->
          val msg = err.message ?: "Gagal membuka proyek di Cloud Workspace."
          if (isEntitlementOrQuotaError(err, msg) && !_uiState.value.isProOrAdmin) {
            _uiState.update { it.copy(upgradePromptMessage = msg, toastMessage = msg) }
          } else {
            showToast(msg)
          }
        }
    }
  }

  fun renameProject(projectId: String, newName: String) {
    val clean = newName.trim()
    if (clean.isBlank()) return
    viewModelScope.launch {
      repository
        .renameProject(projectId, clean)
        .onSuccess { updated ->
          _uiState.update { s ->
            s.copy(
              projects = s.projects.map { p -> if (p.id == updated.id) updated else p },
              activeProject = if (s.activeProject?.id == updated.id) updated else s.activeProject,
              toastMessage = "Nama project diubah menjadi \"${updated.name}\".",
            )
          }
        }
        .onFailure { err -> showToast(err.message ?: "Gagal mengubah nama cloud project.") }
    }
  }

  fun deleteProject(projectId: String) {
    viewModelScope.launch {
      repository
        .deleteProject(projectId)
        .onSuccess {
          val remaining = _uiState.value.projects.filterNot { it.id == projectId }
          _uiState.update {
            it.copy(
              projects = remaining,
              activeProject = remaining.firstOrNull(),
              files = emptyList(),
              openTabs = emptyList(),
              activeTabFileId = null,
              toastMessage = "Cloud project dihapus.",
            )
          }
          remaining.firstOrNull()?.let { selectProject(it.id) }
        }
        .onFailure { err -> showToast(err.message ?: "Gagal menghapus cloud project.") }
    }
  }

  fun openFile(fileNode: IdeFileNode) {
    val file = _uiState.value.files.firstOrNull { it.id == fileNode.id } ?: return
    val existing = _uiState.value.openTabs.firstOrNull { it.fileId == file.id }
    if (existing != null) {
      _uiState.update { it.copy(activeTabFileId = existing.fileId, activePane = CloudPaneTab.EDITOR) }
      return
    }
    val tab = EditorTabState(file.id, file.path, file.language, file.content, file.content)
    _uiState.update { s ->
      s.copy(
        openTabs = s.openTabs + tab,
        activeTabFileId = tab.fileId,
        activePane = CloudPaneTab.EDITOR,
      )
    }
  }

  fun openFileByPath(path: String) {
    val file = _uiState.value.files.firstOrNull { it.path == path } ?: return
    openFile(IdeFileNode(file.id, file.path, file.language, file.size_bytes))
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
      val next = s.openTabs.filterNot { it.fileId == fileId }
      val nextActive = if (s.activeTabFileId == fileId) next.lastOrNull()?.fileId else s.activeTabFileId
      s.copy(
        openTabs = next,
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
              activePane = CloudPaneTab.EDITOR,
              canReopenClosedTab = closedTabsHistory.isNotEmpty(),
            )
          }
          return
        }
        val restoredTab =
          EditorTabState(
            fileId = currentFile.id,
            path = currentFile.path,
            language = currentFile.language,
            content = currentFile.content,
            savedContent = currentFile.content,
          )
        _uiState.update {
          it.copy(
            openTabs = it.openTabs + restoredTab,
            activeTabFileId = restoredTab.fileId,
            activePane = CloudPaneTab.EDITOR,
            canReopenClosedTab = closedTabsHistory.isNotEmpty(),
          )
        }
        return
      }
    }
    _uiState.update { it.copy(canReopenClosedTab = false) }
  }

  fun updateTabContent(fileId: String, nextContent: String) {
    _uiState.update { s ->
      s.copy(openTabs = s.openTabs.map { t -> if (t.fileId == fileId) t.copy(content = nextContent) else t })
    }
    if (_uiState.value.autosaveEnabled) {
      autosaveJob?.cancel()
      autosaveJob =
        viewModelScope.launch {
          delay(1200)
          saveTab(fileId, autosave = true)
        }
    }
  }

  fun saveTab(fileId: String, autosave: Boolean = false) {
    val state = _uiState.value
    val projectId = state.activeProject?.id ?: return
    val tab = state.openTabs.firstOrNull { it.fileId == fileId } ?: return
    if (!tab.isDirty && autosave) return
    viewModelScope.launch {
      _uiState.update { it.copy(isSaving = true) }
      repository
        .saveFile(projectId, fileId, tab.content, autosave = autosave)
        .onSuccess { updated ->
          _uiState.update { s ->
            s.copy(
              isSaving = false,
              files = s.files.map { f -> if (f.id == updated.id) updated else f },
              openTabs = s.openTabs.map { t -> if (t.fileId == fileId) t.copy(savedContent = updated.content, content = if (t.content == tab.content) updated.content else t.content) else t },
              toastMessage = if (autosave) s.toastMessage else "${updated.path} disimpan ke Cloud.",
            )
          }
        }
        .onFailure { err ->
          _uiState.update { it.copy(isSaving = false, toastMessage = if (autosave) it.toastMessage else (err.message ?: "Gagal menyimpan.")) }
        }
    }
  }

  fun toggleAutosave() {
    _uiState.update { it.copy(autosaveEnabled = !it.autosaveEnabled) }
  }

  fun createFile(rawPath: String) {
    val projectId = _uiState.value.activeProject?.id ?: return
    viewModelScope.launch {
      repository
        .createFile(projectId, rawPath.trim())
        .onSuccess { created ->
          _uiState.update { s -> s.copy(files = s.files + created) }
          openFile(IdeFileNode(created.id, created.path, created.language, created.size_bytes))
          showToast("File ${created.path} dibuat di Cloud.")
        }
        .onFailure { err -> showToast(err.message ?: "Gagal membuat file.") }
    }
  }

  fun createVirtualFolder(folderPath: String) {
    val clean = folderPath.trim().trim('/')
    if (clean.isNotEmpty()) _uiState.update { it.copy(virtualFolders = it.virtualFolders + clean) }
  }

  fun renameFile(file: IdeFileNode, newPath: String) {
    val projectId = _uiState.value.activeProject?.id ?: return
    viewModelScope.launch {
      repository
        .renameFile(projectId, file.id, newPath.trim())
        .onSuccess { updated ->
          _uiState.update { s ->
            s.copy(
              files = s.files.map { f -> if (f.id == updated.id) updated else f },
              openTabs = s.openTabs.map { t -> if (t.fileId == updated.id) t.copy(path = updated.path, language = updated.language) else t },
              toastMessage = "Path diubah ke ${updated.path}.",
            )
          }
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
    val sourceFile = state.files.firstOrNull { it.path == sourcePath }
    if (sourceFile == null) {
      _uiState.update { it.copy(copiedFilePath = null, toastMessage = "File sumber tidak lagi ditemukan.") }
      return
    }
    val folderClean = targetFolderRaw.trim().replace('\\', '/').trim('/')
    val fileName = sourceFile.path.substringAfterLast('/')
    val desiredPath = if (folderClean.isEmpty()) fileName else "$folderClean/$fileName"
    val existingPaths = state.files.map { it.path }.toSet()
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
          _uiState.update { s -> s.copy(files = s.files + created) }
          openFile(IdeFileNode(created.id, created.path, created.language, created.size_bytes))
          showToast("File ditempel ke ${created.path}.")
        }
        .onFailure { err -> showToast(err.message ?: "Gagal menempel file.") }
    }
  }

  fun duplicateFile(file: IdeFileNode, newPath: String) {
    val projectId = _uiState.value.activeProject?.id ?: return
    viewModelScope.launch {
      repository
        .duplicateFile(projectId, file.id, newPath.trim())
        .onSuccess { created ->
          _uiState.update { s -> s.copy(files = s.files + created) }
          openFile(IdeFileNode(created.id, created.path, created.language, created.size_bytes))
          showToast("File diduplikasi ke ${created.path}.")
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
          _uiState.update { s -> s.copy(files = s.files.filterNot { it.id == file.id }, toastMessage = "${file.path} dihapus.") }
        }
        .onFailure { err -> showToast(err.message ?: "Gagal menghapus file.") }
    }
  }

  fun renameFolder(oldFolderRaw: String, newFolderRaw: String) {
    val state = _uiState.value
    val projectId = state.activeProject?.id ?: return
    val oldNorm = oldFolderRaw.trim().replace('\\', '/').trim('/')
    val newNorm = newFolderRaw.trim().replace('\\', '/').trim('/')
    if (oldNorm.isEmpty() || newNorm.isEmpty() || oldNorm == newNorm) return
    if (newNorm.startsWith("$oldNorm/")) {
      showToast("Tidak dapat memindahkan folder ke dalam subfolder-nya sendiri.")
      return
    }
    val matching = state.files.filter { it.path.startsWith("$oldNorm/") }
    val existingPaths = state.files.map { it.path }.toSet()
    for (file in matching) {
      val nextPath = CodebaseIntelEngine.normalizeProjectPath("$newNorm/${file.path.removePrefix("$oldNorm/")}")
      if (nextPath == null) {
        showToast("Nama path tujuan tidak valid.")
        return
      }
      if (nextPath in existingPaths && !nextPath.startsWith("$oldNorm/")) {
        showToast("Konflik: file $nextPath sudah ada.")
        return
      }
    }

    viewModelScope.launch {
      val updatedMap = mutableMapOf<String, ProjectFileDto>()
      for (file in matching) {
        val nextPath = "$newNorm/${file.path.removePrefix("$oldNorm/")}"
        val res = repository.renameFile(projectId, file.id, nextPath)
        res.onSuccess { updatedMap[it.id] = it }
        res.onFailure { err ->
          showToast(err.message ?: "Gagal mengubah nama folder pada ${file.path}.")
          return@launch
        }
      }
      _uiState.update { s ->
        val nextFolders =
          s.virtualFolders.map { folder ->
            when {
              folder == oldNorm -> newNorm
              folder.startsWith("$oldNorm/") -> "$newNorm/${folder.removePrefix("$oldNorm/")}"
              else -> folder
            }
          }.toSet()
        s.copy(
          virtualFolders = nextFolders,
          files = s.files.map { f -> updatedMap[f.id] ?: f },
          openTabs =
            s.openTabs.map { t ->
              val upd = updatedMap[t.fileId]
              if (upd != null) t.copy(path = upd.path, language = upd.language) else t
            },
          toastMessage = "Folder \"$oldNorm\" diubah menjadi \"$newNorm\".",
        )
      }
      val entry = _uiState.value.activeProject?.entry_file
      if (entry != null && entry.startsWith("$oldNorm/")) {
        setEntryFile("$newNorm/${entry.removePrefix("$oldNorm/")}")
      }
    }
  }

  fun deleteFolder(folderRaw: String) {
    val state = _uiState.value
    val activeProj = state.activeProject ?: return
    val projectId = activeProj.id
    val folderNorm = folderRaw.trim().replace('\\', '/').trim('/')
    if (folderNorm.isEmpty()) return
    val targets = state.files.filter { it.path.startsWith("$folderNorm/") }
    viewModelScope.launch {
      val deletedIds = mutableSetOf<String>()
      val failedPaths = mutableListOf<String>()
      var lastErrorMessage: String? = null
      for (file in targets) {
        repository.deleteFile(projectId, file.id).onSuccess {
          deletedIds += file.id
        }.onFailure { err ->
          failedPaths += file.path
          lastErrorMessage = err.message
        }
      }
      var remainingAfterDelete: List<ProjectFileDto> = emptyList()
      _uiState.update { s ->
        val nextTabs = s.openTabs.filterNot { it.fileId in deletedIds }
        val nextActive =
          if (s.activeTabFileId != null && nextTabs.none { it.fileId == s.activeTabFileId }) {
            nextTabs.lastOrNull()?.fileId
          } else {
            s.activeTabFileId
          }
        val nextFiles = s.files.filterNot { it.id in deletedIds }
        remainingAfterDelete = nextFiles
        val nextFolders =
          if (failedPaths.isEmpty()) {
            s.virtualFolders.filterNot { it == folderNorm || it.startsWith("$folderNorm/") }.toSet()
          } else {
            s.virtualFolders
          }
        val nextCopied =
          if (failedPaths.isEmpty() &&
            s.copiedFilePath != null &&
            (s.copiedFilePath == folderNorm || s.copiedFilePath.startsWith("$folderNorm/"))
          ) {
            null
          } else {
            s.copiedFilePath
          }
        val msg =
          when {
            failedPaths.isNotEmpty() ->
              "Sebagian file di \"$folderNorm\" gagal dihapus (${failedPaths.size}): ${failedPaths.take(3).joinToString(", ")}${lastErrorMessage?.let { " — $it" }.orEmpty()}"
            targets.isEmpty() -> "Folder \"$folderNorm\" dihapus."
            else -> "Folder \"$folderNorm\" dihapus (${deletedIds.size} file)."
          }
        s.copy(
          virtualFolders = nextFolders,
          files = nextFiles,
          openTabs = nextTabs,
          activeTabFileId = nextActive,
          copiedFilePath = nextCopied,
          toastMessage = msg,
        )
      }
      if (failedPaths.isEmpty() && activeProj.entry_file.startsWith("$folderNorm/")) {
        val nextEntry =
          PreviewBundler.pickDefaultEntry(
            remainingAfterDelete.map { WorkspaceFileEntry(it.path, it.content, it.language) },
          )
        if (nextEntry.isNotBlank()) {
          setEntryFile(nextEntry)
        }
      }
    }
  }

  fun setEntryFile(path: String) {
    val projectId = _uiState.value.activeProject?.id ?: return
    viewModelScope.launch {
      repository
        .updateProjectEntry(projectId, path)
        .onSuccess { updated ->
          _uiState.update { s ->
            s.copy(
              activeProject = updated,
              phpRuntime =
                s.phpRuntime.copy(
                  entryPath = path,
                  redirectedTo = null,
                  errors = emptyList(),
                  renderedHtml = "",
                  isLoading = false,
                  executionCount = 0,
                  diagnostics = PhpPreviewDiagnostics(),
                ),
              toastMessage = "Entry preview diubah ke $path.",
            )
          }
        }
        .onFailure { err -> showToast(err.message ?: "Gagal mengubah entry file.") }
    }
  }

  fun openVersionHistory(file: IdeFileNode) {
    val projectId = _uiState.value.activeProject?.id ?: return
    _uiState.update { it.copy(versionDialogPath = file.path, isLoadingVersions = true, versions = emptyList()) }
    viewModelScope.launch {
      repository
        .getFileVersions(projectId, file.id)
        .onSuccess { list ->
          val mapped =
            list.map { v ->
              WorkspaceVersionItem(v.id, v.path, v.summary, v.created_at, v.content.take(100))
            }
          _uiState.update { it.copy(versions = mapped, isLoadingVersions = false) }
        }
        .onFailure { err ->
          _uiState.update { it.copy(isLoadingVersions = false, toastMessage = err.message ?: "Gagal memuat versi.") }
        }
    }
  }

  fun dismissVersionHistory() {
    _uiState.update { it.copy(versionDialogPath = null, versions = emptyList()) }
  }

  fun restoreVersion(item: WorkspaceVersionItem) {
    val state = _uiState.value
    val projectId = state.activeProject?.id ?: return
    val fileId = state.files.firstOrNull { it.path == item.path }?.id ?: return
    viewModelScope.launch {
      repository
        .restoreFileVersion(projectId, fileId, item.id)
        .onSuccess { restored ->
          _uiState.update { s ->
            s.copy(
              versionDialogPath = null,
              files = s.files.map { f -> if (f.id == restored.id) restored else f },
              openTabs = s.openTabs.map { t -> if (t.fileId == restored.id) t.copy(content = restored.content, savedContent = restored.content) else t },
              toastMessage = "${restored.path} dipulihkan.",
            )
          }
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

  fun prepareImportZip(context: Context, uri: Uri) {
    val state = _uiState.value
    if (state.activeProject == null) return
    val existingPaths = state.files.map { it.path }.toSet()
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
            .inspectZipUri(context, uri, existingPaths) { prog ->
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
                  pendingZipImport =
                    PendingZipImport(
                      uri = uri,
                      report = report,
                    ),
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

  fun confirmPendingZipImport(context: Context) {
    val state = _uiState.value
    val pending = state.pendingZipImport ?: return
    val strategy = state.zipConflictStrategy
    _uiState.update { it.copy(pendingZipImport = null) }
    importZip(context, pending.uri, strategy)
  }

  fun importZip(
    context: Context,
    uri: Uri,
    strategy: ZipConflictStrategy = ZipConflictStrategy.OVERWRITE,
  ) {
    val state = _uiState.value
    val projectId = state.activeProject?.id ?: return
    val existingPaths = state.files.map { it.path }.toSet()
    zipJob?.cancel()
    zipJob =
      viewModelScope.launch {
        _uiState.update {
          it.copy(
            isZipBusy = true,
            zipImportProgress =
              ZipImportProgressState(
                isActive = true,
                phase = "Menyiapkan arsip ZIP untuk Cloud Workspace...",
              ),
          )
        }
        try {
          repository
            .importZipStreaming(context, projectId, uri, existingPaths, strategy) { prog ->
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
            .onSuccess { files ->
              _uiState.update {
                it.copy(
                  isZipBusy = false,
                  zipImportProgress = ZipImportProgressState(),
                  files = files,
                  toastMessage = "ZIP berhasil diimpor ke Cloud (${files.size} total file).",
                )
              }
              selectProject(projectId)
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

  fun exportZip(context: Context) {
    val project = _uiState.value.activeProject ?: return
    viewModelScope.launch {
      _uiState.update { it.copy(isZipBusy = true) }
      repository
        .exportZipAndShare(context, project.id, project.name)
        .onSuccess { _uiState.update { it.copy(isZipBusy = false) } }
        .onFailure { err ->
          _uiState.update { it.copy(isZipBusy = false) }
          showToast(err.message ?: "Gagal mengekspor ZIP.")
        }
    }
  }

  fun exportZipToUri(context: Context, uri: Uri) {
    val project = _uiState.value.activeProject ?: return
    viewModelScope.launch {
      _uiState.update { it.copy(isZipBusy = true) }
      repository
        .exportZipToUri(context, project.id, uri)
        .onSuccess {
          _uiState.update { it.copy(isZipBusy = false) }
          showToast("ZIP Cloud project disimpan ke perangkat.")
        }
        .onFailure { err ->
          _uiState.update { it.copy(isZipBusy = false) }
          showToast(err.message ?: "Gagal menyimpan file ZIP.")
        }
    }
  }

  fun runPhpPreview(entryPath: String, method: String, query: String, postBody: String) {
    val state = _uiState.value
    val projectId = state.activeProject?.id ?: return
    val normMethod = if (method.trim().equals("POST", ignoreCase = true)) "POST" else "GET"
    val effectivePostBody = if (normMethod == "POST") postBody else ""
    val postContentType =
      when {
        normMethod != "POST" -> ""
        effectivePostBody.trim().startsWith("{") || effectivePostBody.trim().startsWith("[") -> "application/json"
        else -> "application/x-www-form-urlencoded"
      }
    val dirtyDrafts =
      state.openTabs
        .filter { it.isDirty }
        .map { CreateProjectFileRequest(path = it.path, content = it.content) }

    viewModelScope.launch {
      _uiState.update { s ->
        s.copy(
          phpRuntime =
            s.phpRuntime.copy(
              entryPath = entryPath,
              method = normMethod,
              query = query,
              postBody = effectivePostBody,
              isLoading = true,
              errors = emptyList(),
              diagnostics =
                s.phpRuntime.diagnostics.copy(
                  requestStatus = "RUNNING",
                  entryResolved = entryPath,
                ),
            ),
        )
      }

      val outcome =
        repository.executePhpPreview(
          projectId = projectId,
          request =
            PhpPreviewRequest(
              entryPath = entryPath,
              method = normMethod,
              query = query,
              postBody = effectivePostBody,
              contentType = postContentType,
              cookies = state.phpRuntime.cookies,
              sessionStore = state.phpRuntime.sessionStore,
              dirtyFiles = dirtyDrafts,
            ),
        )

      val res = outcome.response
      if (outcome.failureMessage == null && res != null) {
        val effectiveEntry =
          res.redirectedTo?.takeIf { it.isNotBlank() }
            ?: res.entryPath?.takeIf { it.isNotBlank() }
            ?: entryPath
        val effectiveQuery =
          if (!res.redirectedTo.isNullOrBlank() && res.redirectedTo != entryPath) {
            res.query
          } else {
            res.query.ifBlank { query }
          }
        val projectEntries = buildWorkspacePreviewEntries()
        val combinedErrors = outcome.errorDetails
        val bundledHtml =
          PreviewBundler.bundlePhpOutputHtml(
            rawHtml = res.html,
            effectiveEntryPath = effectiveEntry,
            files = projectEntries,
            phpErrors = combinedErrors,
            diagnostics = outcome.diagnostics,
          )

        _uiState.update { s ->
          val nextLogs =
            if (combinedErrors.isNotEmpty()) {
              (s.consoleLogs + combinedErrors.mapIndexed { idx, msg -> ConsoleLogEntry(System.nanoTime() + idx, "error", "[PHP] $msg") }).takeLast(80)
            } else {
              s.consoleLogs
            }
          s.copy(
            phpRuntime =
              s.phpRuntime.copy(
                entryPath = entryPath,
                method = normMethod,
                query = effectiveQuery,
                postBody = effectivePostBody,
                cookies = res.cookies.ifEmpty { s.phpRuntime.cookies },
                sessionStore = res.sessionStore.ifEmpty { s.phpRuntime.sessionStore },
                redirectedTo = res.redirectedTo,
                errors = combinedErrors,
                renderedHtml = bundledHtml,
                isLoading = false,
                executionCount = s.phpRuntime.executionCount + 1,
                diagnostics = outcome.diagnostics,
              ),
            consoleLogs = nextLogs,
          )
        }
      } else {
        val msg = outcome.failureMessage ?: "Gagal menjalankan PHP Preview."
        val errorLines = outcome.errorDetails.ifEmpty { listOf(msg) }
        val errorHtml =
          PreviewBundler.buildPhpErrorNoticeHtml(
            title = "PHP Preview Gagal (${outcome.diagnostics.httpStatus?.let { "HTTP $it" } ?: outcome.diagnostics.requestStatus})",
            messages = errorLines,
            diagnostics = outcome.diagnostics,
          )
        _uiState.update { s ->
          s.copy(
            phpRuntime =
              s.phpRuntime.copy(
                entryPath = entryPath,
                method = normMethod,
                query = query,
                postBody = effectivePostBody,
                isLoading = false,
                errors = errorLines,
                renderedHtml = errorHtml,
                executionCount = s.phpRuntime.executionCount + 1,
                diagnostics = outcome.diagnostics,
              ),
            consoleLogs =
              (s.consoleLogs + ConsoleLogEntry(System.nanoTime(), "error", "[PHP Preview] $msg")).takeLast(80),
            upgradePromptMessage =
              if ((outcome.isQuotaOrPlanError || isEntitlementOrQuotaError(null, msg)) && !s.isProOrAdmin) msg
              else s.upgradePromptMessage,
          )
        }
      }
    }
  }

  fun openSearchDialog() {
    _uiState.update { it.copy(isSearchDialogVisible = true, searchQuery = "", searchResults = null) }
  }

  fun dismissSearchDialog() {
    _uiState.update { it.copy(isSearchDialogVisible = false) }
  }

  fun onSearchQueryChange(query: String) {
    val projectId = _uiState.value.activeProject?.id ?: return
    _uiState.update { it.copy(searchQuery = query, isSearching = true) }
    viewModelScope.launch {
      repository
        .searchProject(projectId, query)
        .onSuccess { res ->
          val snap =
            WorkspaceSearchSnapshot(
              files = res.files.map { f -> WorkspaceFileMeta(f.path, f.language, f.lines, f.size_bytes, emptyList(), f.imports) },
              symbols = res.symbols.map { s -> WorkspaceSymbolInfo(s.name, s.kind, s.file, s.line, s.exported) },
              matches = res.matches.map { m -> WorkspaceContentMatch(m.path, m.line, m.preview) },
            )
          _uiState.update { it.copy(searchResults = snap, isSearching = false) }
        }
        .onFailure { _uiState.update { it.copy(isSearching = false) } }
    }
  }

  fun openIntelDialog() {
    val projectId = _uiState.value.activeProject?.id ?: return
    _uiState.update { it.copy(isIntelDialogVisible = true) }
    viewModelScope.launch {
      repository.getProjectIndex(projectId).onSuccess { idx ->
        _uiState.update { it.copy(indexSnapshot = idx.toSnapshot()) }
      }
    }
  }

  fun dismissIntelDialog() {
    _uiState.update { it.copy(isIntelDialogVisible = false) }
  }

  fun openCheckpointsDialog() {
    val projectId = _uiState.value.activeProject?.id ?: return
    _uiState.update { it.copy(isCheckpointsDialogVisible = true) }
    viewModelScope.launch {
      repository.getCheckpoints(projectId).onSuccess { list ->
        _uiState.update { it.copy(checkpoints = list) }
      }
    }
  }

  fun dismissCheckpointsDialog() {
    _uiState.update { it.copy(isCheckpointsDialogVisible = false) }
  }

  fun rollbackToCheckpoint(checkpointId: String) {
    val projectId = _uiState.value.activeProject?.id ?: return
    viewModelScope.launch {
      repository
        .rollbackCheckpoint(projectId, checkpointId)
        .onSuccess {
          _uiState.update { it.copy(isCheckpointsDialogVisible = false, toastMessage = "Project berhasil di-rollback!") }
          selectProject(projectId)
        }
        .onFailure { err -> showToast(err.message ?: "Gagal rollback checkpoint.") }
    }
  }

  // -------------------- Agentic Coding (10-Step Pipeline) --------------------

  fun onAgentTaskChange(task: String) {
    _uiState.update { it.copy(agentTaskInput = task) }
  }

  fun startAgentRun() {
    val state = _uiState.value
    val projectId = state.activeProject?.id ?: return
    val task = state.agentTaskInput.trim()
    if (task.length < 3 || state.isAgentRunning) return

    val activeFile = state.openTabs.firstOrNull { it.fileId == state.activeTabFileId }?.path
    agentStreamJob?.cancel()
    agentStreamJob =
      viewModelScope.launch {
        _uiState.update {
          it.copy(
            isAgentRunning = true,
            agentStep = AgentStepProgressUi(currentStep = 1, title = "Memulai Agentic Coding...", status = "running"),
            agentLogs = listOf("Menghubungkan ke Ocong Agentic Coding..."),
            agentPlan = null,
            agentUsage = null,
            pendingProposal = null,
            postApplyReview = null,
          )
        }
        repository.streamAgentRun(projectId, task, activeFile).collect { ev ->
          when (ev) {
            is AgentSseEvent.Init ->
              _uiState.update { s -> s.copy(agentLogs = s.agentLogs + "Run ID: ${ev.runId}") }
            is AgentSseEvent.Step ->
              _uiState.update { s ->
                s.copy(
                  agentStep =
                    AgentStepProgressUi(
                      currentStep = ev.step,
                      title = ev.title,
                      status = ev.status,
                      iterations = ev.iterations,
                      maxIterations = ev.maxIterations,
                    ),
                )
              }
            is AgentSseEvent.Log ->
              _uiState.update { s ->
                if (ev.message.isBlank()) s
                else s.copy(agentLogs = (s.agentLogs + ev.message).takeLast(60))
              }
            is AgentSseEvent.Usage ->
              _uiState.update { s ->
                s.copy(agentUsage = AgentUsageDto(ev.promptTokens, ev.candidateTokens, ev.totalTokens))
              }
            is AgentSseEvent.Plan ->
              _uiState.update { s ->
                s.copy(agentPlan = AgentPlanDto(ev.goalSummary, ev.steps, ev.riskNotes))
              }
            is AgentSseEvent.PatchReady ->
              _uiState.update { s ->
                s.copy(
                  isAgentRunning = false,
                  agentPlan = ev.plan ?: s.agentPlan,
                  agentUsage = ev.usage ?: s.agentUsage,
                  pendingProposal =
                    PendingAgentProposal(
                      runId = ev.runId,
                      summary = ev.summary,
                      warnings = ev.warnings,
                      patches = ev.patches,
                      plan = ev.plan,
                      usage = ev.usage,
                      iterations = ev.iterations,
                    ),
                )
              }
            is AgentSseEvent.Done -> {
              _uiState.update { it.copy(isAgentRunning = false) }
              refreshAgentRuns(projectId)
            }
            is AgentSseEvent.Error ->
              _uiState.update { s ->
                s.copy(
                  isAgentRunning = false,
                  agentLogs = s.agentLogs + "ERROR: ${ev.message}",
                  upgradePromptMessage =
                    if (isEntitlementOrQuotaError(null, ev.message) && !s.isProOrAdmin) ev.message
                    else s.upgradePromptMessage,
                  toastMessage = ev.message,
                )
              }
          }
        }
      }
  }

  fun cancelAgentRun() {
    agentStreamJob?.cancel()
    _uiState.update { it.copy(isAgentRunning = false, toastMessage = "Agentic Coding dihentikan.") }
  }

  fun dismissPendingProposal() {
    _uiState.update { it.copy(pendingProposal = null) }
  }

  fun applySelectedPatches(selectedPatches: List<PatchOperationDto>) {
    val state = _uiState.value
    val projectId = state.activeProject?.id ?: return
    val proposal = state.pendingProposal ?: return
    if (selectedPatches.isEmpty()) return

    viewModelScope.launch {
      _uiState.update { it.copy(isApplyingPatch = true) }
      repository
        .applyPatch(
          projectId = projectId,
          label = proposal.summary.ifBlank { state.agentTaskInput }.take(80),
          runId = proposal.runId,
          patches = selectedPatches,
        )
        .onSuccess { res ->
          val paths = res.applied.map { it.path }.filter { it.isNotBlank() }
          _uiState.update {
            it.copy(
              isApplyingPatch = false,
              pendingProposal = null,
              toastMessage = "${paths.size} perubahan diterapkan & checkpoint dibuat.",
            )
          }
          selectProject(projectId)
          // Step 9 & 10: AI Post-Apply Review
          repository.runAgentReview(projectId, proposal.runId, paths).onSuccess { reviewText ->
            _uiState.update { it.copy(postApplyReview = reviewText) }
          }
        }
        .onFailure { err ->
          _uiState.update { it.copy(isApplyingPatch = false, toastMessage = err.message ?: "Gagal menerapkan patch.") }
        }
    }
  }

  fun openCommandPalette() {
    _uiState.update { it.copy(isCommandPaletteOpen = true) }
  }

  fun dismissCommandPalette() {
    _uiState.update { it.copy(isCommandPaletteOpen = false) }
  }

  fun addConsoleLog(level: String, message: String) {
    _uiState.update { s ->
      s.copy(consoleLogs = (s.consoleLogs + ConsoleLogEntry(System.nanoTime(), level, message)).takeLast(80))
    }
  }

  fun clearConsoleLogs() {
    _uiState.update { it.copy(consoleLogs = emptyList()) }
  }

  fun clearToast() {
    _uiState.update { it.copy(toastMessage = null) }
  }

  fun dismissUpgradePrompt() {
    _uiState.update { it.copy(upgradePromptMessage = null) }
  }

  fun clearError() {
    _uiState.update { it.copy(errorMessage = null) }
  }

  fun buildWorkspacePreviewEntries(): List<WorkspaceFileEntry> {
    val dirtyMap = _uiState.value.openTabs.associate { it.path to it.content }
    return _uiState.value.files.map { f ->
      WorkspaceFileEntry(
        path = f.path,
        content = dirtyMap[f.path] ?: f.content,
        language = f.language,
      )
    }
  }

  private fun refreshAgentRuns(projectId: String) {
    viewModelScope.launch {
      repository.getAgentRuns(projectId).onSuccess { runs ->
        _uiState.update { it.copy(agentRuns = runs) }
      }
    }
  }

  // -------------------- GitHub Workspace Integration --------------------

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
          if (status.connected) {
            if (_uiState.value.githubState.repos.isEmpty()) {
              loadGitHubRepos()
            }
            _uiState.value.activeProject?.id?.let { refreshProjectGitHubLink(it) }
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

  fun refreshProjectGitHubLink(projectId: String) {
    viewModelScope.launch {
      repository.getProjectGitHubLink(projectId).onSuccess { link ->
        _uiState.update { s ->
          if (s.activeProject?.id != projectId) s
          else {
            val nextRepo = link?.fullName ?: s.githubState.selectedOwnerRepo
            val nextBranch = link?.branch ?: s.githubState.selectedBranch
            s.copy(
              githubState =
                s.githubState.copy(
                  link = link,
                  selectedOwnerRepo = nextRepo,
                  selectedBranch = nextBranch,
                ),
            )
          }
        }
        if (link != null && _uiState.value.githubState.connected) {
          loadGitHubBranches(link.owner, link.repo, preferredBranch = link.branch)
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
          _uiState.value.activeProject?.id?.let { refreshProjectGitHubLink(it) }
        }
        .onFailure { err ->
          val msg = err.message ?: "Gagal menghubungkan token GitHub."
          _uiState.update { s ->
            s.copy(
              githubState = s.githubState.copy(isConnecting = false, errorMessage = msg),
              toastMessage = msg,
            )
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
            s.copy(
              githubState = s.githubState.copy(isConnecting = false, errorMessage = msg),
              toastMessage = msg,
            )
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
            s.copy(
              githubState = s.githubState.copy(isLoadingRepos = false, errorMessage = msg),
              toastMessage = msg,
            )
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
    val branch = _uiState.value.githubState.selectedBranch.trim().ifEmpty { null }
    viewModelScope.launch {
      _uiState.update { s ->
        s.copy(githubState = s.githubState.copy(isSyncing = true, errorMessage = null, statusMessage = null))
      }
      repository
        .linkProjectGitHub(projectId, target.first, target.second, branch)
        .onSuccess { link ->
          _uiState.update { s ->
            s.copy(
              githubState =
                s.githubState.copy(
                  link = link,
                  selectedOwnerRepo = link?.fullName ?: s.githubState.selectedOwnerRepo,
                  selectedBranch = link?.branch ?: s.githubState.selectedBranch,
                  isSyncing = false,
                  statusMessage = "Project ditautkan ke ${link?.fullName ?: "${target.first}/${target.second}"}.",
                ),
              toastMessage = "Repository GitHub ditautkan ke project.",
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
      _uiState.update { s ->
        s.copy(githubState = s.githubState.copy(isSyncing = true, errorMessage = null))
      }
      repository
        .unlinkProjectGitHub(projectId)
        .onSuccess {
          _uiState.update { s ->
            s.copy(
              githubState =
                s.githubState.copy(
                  link = null,
                  isSyncing = false,
                  statusMessage = "Tautan GitHub pada project ini dihapus.",
                ),
              toastMessage = "Tautan GitHub dilepas.",
            )
          }
        }
        .onFailure { err ->
          val msg = err.message ?: "Gagal melepas tautan GitHub."
          _uiState.update { s ->
            s.copy(githubState = s.githubState.copy(isSyncing = false, errorMessage = msg), toastMessage = msg)
          }
        }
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
        .pullProjectGitHub(
          projectId = projectId,
          owner = target?.first,
          repo = target?.second,
          branch = branch,
          replaceAll = replaceAll,
        )
        .onSuccess { res ->
          val summary =
            if (res.emptyRepo) "Repository GitHub kosong (${res.link?.branch ?: branch ?: "main"})."
            else "Pull selesai: ${res.importedCount} baru, ${res.updatedCount} diperbarui."
          _uiState.update { s ->
            s.copy(
              githubState =
                s.githubState.copy(
                  link = res.link ?: s.githubState.link,
                  selectedOwnerRepo = res.link?.fullName ?: s.githubState.selectedOwnerRepo,
                  selectedBranch = res.link?.branch ?: s.githubState.selectedBranch,
                  isSyncing = false,
                  statusMessage = summary,
                ),
              toastMessage = summary,
            )
          }
          selectProject(projectId)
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
      repository
        .pushProjectGitHub(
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
                  link = res.link ?: s.githubState.link,
                  selectedOwnerRepo = res.link?.fullName ?: s.githubState.selectedOwnerRepo,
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

  fun importGitHubAsProject() {
    val target = resolveSelectedGitHubOwnerRepo() ?: run {
      _uiState.update { s ->
        s.copy(githubState = s.githubState.copy(errorMessage = "Pilih repository GitHub terlebih dahulu."))
      }
      return
    }
    val branch = _uiState.value.githubState.selectedBranch.trim().ifEmpty { null }
    viewModelScope.launch {
      _uiState.update { s ->
        s.copy(githubState = s.githubState.copy(isSyncing = true, errorMessage = null, statusMessage = null))
      }
      repository
        .importGitHubProject(owner = target.first, repo = target.second, branch = branch)
        .onSuccess { res ->
          val summary = "Repo ${res.project.name} diimpor (${res.importedCount} file)."
          _uiState.update { s ->
            s.copy(
              projects = listOf(res.project) + s.projects.filterNot { it.id == res.project.id },
              githubState =
                s.githubState.copy(
                  link = res.link,
                  selectedOwnerRepo = res.link?.fullName ?: "${target.first}/${target.second}",
                  selectedBranch = res.link?.branch ?: s.githubState.selectedBranch,
                  isSyncing = false,
                  statusMessage = summary,
                ),
              toastMessage = summary,
            )
          }
          selectProject(res.project.id)
        }
        .onFailure { err ->
          val msg = err.message ?: "Gagal mengimpor repository GitHub."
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

  private fun isEntitlementOrQuotaError(err: Throwable?, message: String?): Boolean {
    val cause = err?.cause
    val httpCode = (cause as? retrofit2.HttpException)?.code()
    if (httpCode == 403 || httpCode == 429) return true
    val lower = message.orEmpty().lowercase()
    return lower.contains("upgrade") ||
      lower.contains("premium pro") ||
      lower.contains("kuota") ||
      lower.contains("batas maksimal")
  }

  private fun ProjectIndexResponse.toSnapshot(): WorkspaceIndexSnapshot =
    WorkspaceIndexSnapshot(
      totalFiles = totalFiles,
      totalSymbols = totalSymbols,
      files = files.map { WorkspaceFileMeta(it.path, it.language, it.lines, it.size_bytes, emptyList(), it.imports) },
      symbols = symbols.map { WorkspaceSymbolInfo(it.name, it.kind, it.file, it.line, it.exported) },
      dependencies = dependencies.map { WorkspaceDepInfo(it.name, it.version, it.source) },
      relationships = relationships.map { WorkspaceRelationInfo(it.from, it.to, it.importSpecifier) },
    )

  class Factory(
    private val repository: CloudWorkspaceRepository,
  ) : ViewModelProvider.Factory {
    @Suppress("UNCHECKED_CAST")
    override fun <T : ViewModel> create(modelClass: Class<T>): T {
      return CloudWorkspaceViewModel(repository) as T
    }
  }
}
