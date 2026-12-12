package com.example.ui.workspace

import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.Cloud
import androidx.compose.material.icons.filled.Delete
import androidx.compose.material.icons.filled.Download
import androidx.compose.material.icons.filled.DriveFileRenameOutline
import androidx.compose.material.icons.filled.FolderOpen
import androidx.compose.material.icons.filled.FolderZip
import androidx.compose.material.icons.filled.Hub
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.material.icons.filled.Terminal
import androidx.compose.material.icons.filled.Tune
import androidx.compose.material.icons.filled.ViewSidebar
import androidx.compose.material.icons.filled.WorkspacePremium
import androidx.compose.material.icons.filled.Workspaces
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.VerticalDivider
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.isCtrlPressed
import androidx.compose.ui.input.key.isShiftPressed
import androidx.compose.ui.input.key.key
import androidx.compose.ui.input.key.onPreviewKeyEvent
import androidx.compose.ui.input.key.type
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.example.R
import com.example.core.network.ProjectDto
import com.example.core.workspace.WorkspaceFileEntry
import com.example.core.workspace.analyzeWorkspaceDiagnostics
import com.example.ui.adaptive.OcongAdaptiveDialog
import com.example.ui.adaptive.rememberAdaptiveLayoutSpec
import com.example.ui.theme.LocalOcongColors
import com.example.ui.theme.OcongPlaceholderText
import kotlinx.coroutines.delay

@Composable
fun CloudWorkspaceScreen(
  state: CloudWorkspaceUiState,
  isProOrAdmin: Boolean,
  isLoggedIn: Boolean,
  isOnline: Boolean,
  viewModel: CloudWorkspaceViewModel,
  onOpenUpgradePro: () -> Unit,
  onOpenLocalWorkspace: () -> Unit,
  onAskAiWithFile: (projectId: String, filePath: String) -> Unit,
  modifier: Modifier = Modifier,
  isFullscreen: Boolean? = null,
  onFullscreenChange: ((Boolean) -> Unit)? = null,
) {
  val ocongColors = LocalOcongColors.current
  val context = LocalContext.current

  if (!isLoggedIn) {
    CloudWorkspaceLoginGate(
      onOpenLocalWorkspace = onOpenLocalWorkspace,
      modifier = modifier,
    )
    return
  }

  val fullscreenBridge = LocalWorkspaceFullscreenBridge.current
  var layoutMode by rememberSaveable { mutableStateOf(WorkspaceLayoutMode.SPLIT_VIEW) }
  var modeBeforeFocus by rememberSaveable { mutableStateOf(WorkspaceLayoutMode.SPLIT_VIEW) }
  var rightTab by rememberSaveable { mutableStateOf(WorkspaceRightTab.PREVIEW) }
  var portraitOverlayExplorerOpen by rememberSaveable { mutableStateOf(false) }
  var editorOverlayRightOpen by rememberSaveable { mutableStateOf(false) }
  var pendingJump by remember { mutableStateOf<Triple<String, Int, Int>?>(null) }
  var colorPickerRequested by remember { mutableStateOf(false) }
  var pendingDirtyAction by remember { mutableStateOf<(() -> Unit)?>(null) }
  var pendingDirtyLabel by remember { mutableStateOf("") }

  val effectiveFullscreen =
    (isFullscreen ?: (fullscreenBridge?.isFullscreen == true || layoutMode == WorkspaceLayoutMode.FOCUS_MODE)) &&
      state.activeProject != null

  val setLayoutMode: (WorkspaceLayoutMode) -> Unit = { target ->
    if (target == WorkspaceLayoutMode.FOCUS_MODE) {
      if (layoutMode != WorkspaceLayoutMode.FOCUS_MODE) {
        modeBeforeFocus = layoutMode
      }
      layoutMode = WorkspaceLayoutMode.FOCUS_MODE
      if (onFullscreenChange != null) onFullscreenChange(true)
      else fullscreenBridge?.onFullscreenChange?.invoke(true)
    } else {
      layoutMode = target
      if (onFullscreenChange != null) onFullscreenChange(false)
      else fullscreenBridge?.onFullscreenChange?.invoke(false)
    }
  }

  val setFullscreen: (Boolean) -> Unit = { next ->
    if (next) {
      setLayoutMode(WorkspaceLayoutMode.FOCUS_MODE)
    } else {
      val restore =
        if (modeBeforeFocus == WorkspaceLayoutMode.FOCUS_MODE) WorkspaceLayoutMode.SPLIT_VIEW
        else modeBeforeFocus
      setLayoutMode(restore)
    }
  }

  val editorController = rememberWorkspaceEditorController()

  var projectListModalOpen by remember { mutableStateOf(false) }
  var createDialogOpen by remember { mutableStateOf(false) }
  var renameDialogOpen by remember { mutableStateOf(false) }
  var renameDraft by remember { mutableStateOf("") }
  var deleteDialogOpen by remember { mutableStateOf(false) }
  var showSideExplorer by rememberSaveable { mutableStateOf(true) }
  var showLandscapeRightPanel by rememberSaveable { mutableStateOf(false) }
  var fullscreenExplorerOpen by rememberSaveable { mutableStateOf(false) }
  var fullscreenTerminalOpen by rememberSaveable { mutableStateOf(false) }
  var landscapeRightPanelMode by rememberSaveable { mutableStateOf("NONE") }
  var explorerWidthDp by rememberSaveable { mutableFloatStateOf(216f) }
  var rightPanelWidthDp by rememberSaveable { mutableFloatStateOf(300f) }
  var fullscreenProjectMenuOpen by remember { mutableStateOf(false) }
  var fullscreenOverflowMenuOpen by remember { mutableStateOf(false) }
  var newName by remember { mutableStateOf("") }
  var newDesc by remember { mutableStateOf("") }
  var newTemplate by remember { mutableStateOf("web") }

  val zipImportLauncher =
    rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()) { uri ->
      if (uri != null) {
        viewModel.prepareImportZip(context, uri)
      }
    }

  var exportChoiceOpen by remember { mutableStateOf(false) }
  val exportZipSafLauncher =
    rememberLauncherForActivityResult(ActivityResultContracts.CreateDocument("application/zip")) { uri ->
      if (uri != null) {
        viewModel.exportZipToUri(context, uri)
      }
    }
  val launchExportZipSaf: () -> Unit = {
    val safeName =
      (state.activeProject?.name ?: "cloud_project")
        .replace(Regex("[^a-zA-Z0-9_-]"), "_")
        .ifBlank { "cloud_project" }
    exportZipSafLauncher.launch("$safeName.zip")
  }

  var pendingDownloadTab by remember { mutableStateOf<EditorTabState?>(null) }
  val downloadFileLauncher =
    rememberLauncherForActivityResult(ActivityResultContracts.CreateDocument("*/*")) { uri ->
      val tab = pendingDownloadTab
      pendingDownloadTab = null
      if (uri != null && tab != null) {
        runCatching {
          context.contentResolver.openOutputStream(uri)?.use { os ->
            os.write(tab.content.toByteArray(Charsets.UTF_8))
            os.flush()
          }
          viewModel.notifyToast("File ${tab.path.substringAfterLast('/')} berhasil diunduh.")
        }.onFailure { err ->
          viewModel.notifyToast(err.message ?: "Gagal menyimpan file.")
        }
      }
    }

  LaunchedEffect(state.toastMessage) {
    if (state.toastMessage != null) {
      delay(2600)
      viewModel.clearToast()
    }
  }

  val ideNodes =
    remember(state.files, state.openTabs) {
      val dirtyIds = state.openTabs.filter { it.isDirty }.map { it.fileId }.toSet()
      state.files.map { f ->
        IdeFileNode(
          id = f.id,
          path = f.path,
          language = f.language,
          sizeBytes = f.size_bytes,
          dirty = f.id in dirtyIds,
        )
      }
    }
  val activeTab = state.openTabs.firstOrNull { it.fileId == state.activeTabFileId }
  val previewEntries =
    remember(state.files, state.openTabs) {
      viewModel.buildWorkspacePreviewEntries()
    }
  val explorerEntries =
    remember(state.files, state.openTabs) {
      val openById = state.openTabs.associateBy { it.fileId }
      state.files.map { f ->
        WorkspaceFileEntry(
          path = f.path,
          content = openById[f.id]?.content ?: f.content,
          language = f.language,
        )
      }
    }
  val problems =
    remember(explorerEntries) {
      analyzeWorkspaceDiagnostics(explorerEntries)
    }

  LaunchedEffect(activeTab?.fileId, activeTab?.content, pendingJump) {
    val jump = pendingJump ?: return@LaunchedEffect
    if (activeTab != null && (activeTab.fileId == jump.first || activeTab.path == jump.first)) {
      val regions = detectCodeFoldRegions(activeTab.content, activeTab.language)
      editorController.jumpToLineColumn(activeTab.fileId, activeTab.content, jump.second, jump.third, regions)
      pendingJump = null
    }
  }

  val selectFileAtLine: (IdeFileNode, Int) -> Unit = { node, line ->
    viewModel.openFile(node)
    pendingJump = Triple(node.id, line, 1)
  }

  val guardDirtyTransition: (Boolean, String, () -> Unit) -> Unit = { hasDirty, label, action ->
    if (hasDirty) {
      pendingDirtyLabel = label
      pendingDirtyAction = action
    } else {
      action()
    }
  }

  val openProblemsTab: () -> Unit = {
    rightTab = WorkspaceRightTab.PROBLEMS
    when {
      effectiveFullscreen -> {
        landscapeRightPanelMode = "PROBLEMS"
        viewModel.selectPane(CloudPaneTab.PREVIEW)
      }
      layoutMode == WorkspaceLayoutMode.EDITOR_ONLY -> editorOverlayRightOpen = true
      layoutMode == WorkspaceLayoutMode.PREVIEW_ONLY -> setLayoutMode(WorkspaceLayoutMode.SPLIT_VIEW)
      else -> {
        showLandscapeRightPanel = true
        viewModel.selectPane(CloudPaneTab.PREVIEW)
      }
    }
  }

  val triggerDownloadActiveFile: (EditorTabState) -> Unit = { tab ->
    pendingDownloadTab = tab
    downloadFileLauncher.launch(tab.path.substringAfterLast('/'))
  }

  BoxWithConstraints(
    modifier =
      modifier
        .fillMaxSize()
        .background(ocongColors.ideBgCanvas)
        .imePadding()
        .onPreviewKeyEvent { ev ->
          if (
            ev.type == KeyEventType.KeyDown &&
              ev.isCtrlPressed &&
              ev.isShiftPressed &&
              ev.key == Key.P &&
              state.activeProject != null
          ) {
            viewModel.openCommandPalette()
            true
          } else {
            false
          }
        }
        .testTag("cloud_workspace_screen"),
  ) {
    val spec = rememberAdaptiveLayoutSpec(maxWidth, maxHeight)
    val isCompactHeight = spec.isShortHeight
    val useLandscapeFullscreen = maxWidth >= 600.dp && maxWidth > maxHeight

    val hasAnyDialog =
      projectListModalOpen ||
        createDialogOpen ||
        renameDialogOpen ||
        deleteDialogOpen ||
        state.pendingProposal != null ||
        state.pendingZipImport != null ||
        state.zipImportProgress.isActive ||
        exportChoiceOpen ||
        state.versionDialogPath != null ||
        state.isSearchDialogVisible ||
        state.isIntelDialogVisible ||
        state.isMemoryDialogVisible ||
        state.isCheckpointsDialogVisible ||
        state.isCommandPaletteOpen ||
        pendingDirtyAction != null ||
        editorController.goToLineDialogVisible ||
        editorController.settingsDialogVisible

    BackHandler(
      enabled =
        effectiveFullscreen ||
          fullscreenExplorerOpen ||
          fullscreenTerminalOpen ||
          fullscreenProjectMenuOpen ||
          fullscreenOverflowMenuOpen ||
          portraitOverlayExplorerOpen ||
          editorOverlayRightOpen ||
          layoutMode == WorkspaceLayoutMode.PREVIEW_ONLY ||
          layoutMode == WorkspaceLayoutMode.EDITOR_ONLY ||
          hasAnyDialog,
    ) {
      when {
        pendingDirtyAction != null -> {
          pendingDirtyAction = null
          pendingDirtyLabel = ""
        }
        editorController.goToLineDialogVisible -> editorController.goToLineDialogVisible = false
        editorController.settingsDialogVisible -> editorController.settingsDialogVisible = false
        projectListModalOpen -> projectListModalOpen = false
        createDialogOpen -> createDialogOpen = false
        renameDialogOpen -> renameDialogOpen = false
        deleteDialogOpen -> deleteDialogOpen = false
        state.pendingProposal != null -> viewModel.dismissPendingProposal()
        state.zipImportProgress.isActive -> viewModel.cancelZipImport()
        state.pendingZipImport != null -> viewModel.dismissPendingZipImport()
        exportChoiceOpen -> exportChoiceOpen = false
        state.versionDialogPath != null -> viewModel.dismissVersionHistory()
        state.isSearchDialogVisible -> viewModel.dismissSearchDialog()
        state.isIntelDialogVisible -> viewModel.dismissIntelDialog()
        state.isMemoryDialogVisible -> viewModel.dismissMemoryDialog()
        state.isCheckpointsDialogVisible -> viewModel.dismissCheckpointsDialog()
        state.isCommandPaletteOpen -> viewModel.dismissCommandPalette()
        fullscreenProjectMenuOpen -> fullscreenProjectMenuOpen = false
        fullscreenOverflowMenuOpen -> fullscreenOverflowMenuOpen = false
        fullscreenExplorerOpen -> fullscreenExplorerOpen = false
        fullscreenTerminalOpen -> fullscreenTerminalOpen = false
        portraitOverlayExplorerOpen -> portraitOverlayExplorerOpen = false
        editorOverlayRightOpen -> editorOverlayRightOpen = false
        effectiveFullscreen && useLandscapeFullscreen && landscapeRightPanelMode != "NONE" -> {
          landscapeRightPanelMode = "NONE"
        }
        effectiveFullscreen && !useLandscapeFullscreen && (state.activePane != CloudPaneTab.EDITOR || rightTab != WorkspaceRightTab.PREVIEW) -> {
          viewModel.selectPane(CloudPaneTab.EDITOR)
          rightTab = WorkspaceRightTab.PREVIEW
        }
        effectiveFullscreen -> setFullscreen(false)
        layoutMode == WorkspaceLayoutMode.PREVIEW_ONLY || layoutMode == WorkspaceLayoutMode.EDITOR_ONLY -> {
          setLayoutMode(WorkspaceLayoutMode.SPLIT_VIEW)
        }
      }
    }

    val renderExplorer: @Composable (onFileOpened: () -> Unit, Modifier) -> Unit = { onFileOpened, expMod ->
      WorkspaceExplorerPane(
        files = ideNodes,
        virtualFolders = state.virtualFolders,
        activeFileId = state.activeTabFileId,
        entryFilePath = state.activeProject?.entry_file.orEmpty(),
        onSelectFile = { node ->
          viewModel.openFile(node)
          rightTab = WorkspaceRightTab.PREVIEW
          onFileOpened()
        },
        onSelectFileAtLine = { node, line ->
          selectFileAtLine(node, line)
          onFileOpened()
        },
        onCreateFile = viewModel::createFile,
        onCreateFolder = viewModel::createVirtualFolder,
        onRenameFile = viewModel::renameFile,
        onDuplicateFile = viewModel::duplicateFile,
        onDeleteFile = viewModel::deleteFile,
        onOpenVersionHistory = viewModel::openVersionHistory,
        onSetEntryFile = viewModel::setEntryFile,
        onOpenSearch = viewModel::openSearchDialog,
        projectEntries = explorerEntries,
        projectMemory = state.projectMemory,
        isSavingMemory = state.isSavingMemory,
        onSaveProjectMemory = viewModel::saveProjectMemory,
        onRenameFolder = viewModel::renameFolder,
        onDeleteFolder = viewModel::deleteFolder,
        onMoveFile = viewModel::moveFile,
        copiedFilePath = state.copiedFilePath,
        onCopyFileToClipboard = viewModel::copyFileToClipboard,
        onPasteCopiedFile = viewModel::pasteCopiedFile,
        modifier = expMod,
      )
    }

    val renderEditor: @Composable (Modifier) -> Unit = { edMod ->
      val activeProj = state.activeProject
      WorkspaceEditorPane(
        openTabs = state.openTabs,
        activeTab = activeTab,
        isSaving = state.isSaving,
        onSelectTab = viewModel::selectEditorTab,
        onCloseTab = { tabId ->
          val target = state.openTabs.firstOrNull { it.fileId == tabId }
          guardDirtyTransition(
            target?.isDirty == true,
            "Tab \"${target?.path.orEmpty()}\" memiliki perubahan belum disimpan.",
          ) { viewModel.closeEditorTab(tabId) }
        },
        onContentChange = viewModel::updateTabContent,
        onSaveFile = { id -> viewModel.saveTab(id, autosave = false) },
        onAskAiWithActiveFile = activeProj?.let { proj -> { path -> onAskAiWithFile(proj.id, path) } },
        controller = editorController,
        autosaveEnabled = state.autosaveEnabled,
        onToggleAutosave = viewModel::toggleAutosave,
        isEntryFile = activeTab != null && activeTab.path == activeProj?.entry_file,
        onSetEntryFile = viewModel::setEntryFile,
        onCopyWholeFile = { tab -> viewModel.notifyToast("${tab.path} disalin ke clipboard.") },
        onDownloadActiveFile = triggerDownloadActiveFile,
        projectFiles = explorerEntries,
        problems = problems,
        onOpenProblemsPanel = openProblemsTab,
        onCloseOtherTabs = { keepId ->
          val otherDirty = state.openTabs.any { it.fileId != keepId && it.isDirty }
          guardDirtyTransition(
            otherDirty,
            "Ada tab lain yang belum disimpan sebelum ditutup.",
          ) { viewModel.closeOtherEditorTabs(keepId) }
        },
        canReopenClosedTab = state.canReopenClosedTab,
        onReopenClosedTab = viewModel::reopenLastClosedTab,
        colorPickerRequested = colorPickerRequested,
        onConsumeColorPickerRequest = { colorPickerRequested = false },
        modifier = edMod,
      )
    }

    val renderProblems: @Composable (Modifier) -> Unit = { prMod ->
      WorkspaceProblemsPane(
        problems = problems,
        activeFilePath = activeTab?.path,
        onNavigateToProblem = { problem ->
          viewModel.openFileByPath(problem.filePath)
          pendingJump = Triple(problem.filePath, problem.line, problem.column)
          if (editorOverlayRightOpen) editorOverlayRightOpen = false
          if (effectiveFullscreen && !useLandscapeFullscreen) {
            viewModel.selectPane(CloudPaneTab.EDITOR)
          }
        },
        modifier = prMod,
      )
    }

    val renderPreview: @Composable (Modifier) -> Unit = { pvMod ->
      WorkspacePreviewPane(
        files = previewEntries,
        entryFilePath = state.activeProject?.entry_file ?: "index.html",
        phpRuntime = state.phpRuntime,
        consoleLogs = state.consoleLogs,
        onSelectEntryFile = viewModel::setEntryFile,
        onRunPhpPreview = viewModel::runPhpPreview,
        onConsoleLog = viewModel::addConsoleLog,
        onClearConsole = viewModel::clearConsoleLogs,
        isFullscreenPreview = layoutMode == WorkspaceLayoutMode.PREVIEW_ONLY,
        onToggleFullscreenPreview = {
          if (layoutMode == WorkspaceLayoutMode.PREVIEW_ONLY) {
            setLayoutMode(WorkspaceLayoutMode.SPLIT_VIEW)
          } else {
            setLayoutMode(WorkspaceLayoutMode.PREVIEW_ONLY)
          }
        },
        modifier = pvMod,
      )
    }

    val renderAgent: @Composable (Modifier) -> Unit = { agMod ->
      AgenticCodingPanel(
        state = state,
        onTaskChange = viewModel::onAgentTaskChange,
        onStartAgent = viewModel::startAgentRun,
        onCancelAgent = viewModel::cancelAgentRun,
        onOpenMemory = viewModel::openMemoryDialog,
        onOpenCheckpoints = viewModel::openCheckpointsDialog,
        modifier = agMod,
      )
    }

    val renderProjectChat: @Composable (Modifier) -> Unit = { chMod ->
      WorkspaceProjectChatPanel(
        projectId = state.activeProject?.id.orEmpty(),
        projectName = state.activeProject?.name.orEmpty(),
        activeFilePath = activeTab?.path ?: state.activeProject?.entry_file.orEmpty(),
        activeFileContent = activeTab?.content.orEmpty(),
        onAskAiFullChat = onAskAiWithFile,
        modifier = chMod,
      )
    }

    if (effectiveFullscreen && state.activeProject != null) {
      val activeProj = state.activeProject
      val portraitTabName =
        when {
          rightTab == WorkspaceRightTab.CHAT && state.activePane == CloudPaneTab.PREVIEW -> "CHAT"
          rightTab == WorkspaceRightTab.PROBLEMS && state.activePane == CloudPaneTab.PREVIEW -> "PROBLEMS"
          state.activePane == CloudPaneTab.PREVIEW -> "PREVIEW"
          state.activePane == CloudPaneTab.AGENT -> "AGENT"
          else -> "EDITOR"
        }
      WorkspaceFullscreenShell(
        projectName = activeProj.name,
        useLandscapeFullscreen = useLandscapeFullscreen,
        hasAgentTab = true,
        activePortraitTab = portraitTabName,
        onSelectPortraitTab = { target ->
          when (target) {
            "PREVIEW" -> {
              rightTab = WorkspaceRightTab.PREVIEW
              viewModel.selectPane(CloudPaneTab.PREVIEW)
            }
            "AGENT" -> {
              rightTab = WorkspaceRightTab.AGENT
              viewModel.selectPane(CloudPaneTab.AGENT)
            }
            "CHAT" -> {
              rightTab = WorkspaceRightTab.CHAT
              viewModel.selectPane(CloudPaneTab.PREVIEW)
            }
            "PROBLEMS" -> {
              rightTab = WorkspaceRightTab.PROBLEMS
              viewModel.selectPane(CloudPaneTab.PREVIEW)
            }
            else -> viewModel.selectPane(CloudPaneTab.EDITOR)
          }
        },
        isFullscreenExplorerOpen = fullscreenExplorerOpen,
        onToggleFullscreenExplorer = { fullscreenExplorerOpen = !fullscreenExplorerOpen },
        onDismissFullscreenExplorer = { fullscreenExplorerOpen = false },
        showLandscapeSideExplorer = showSideExplorer,
        onToggleLandscapeSideExplorer = { showSideExplorer = !showSideExplorer },
        landscapeRightPanelMode = landscapeRightPanelMode,
        onSelectLandscapeRightPanel = { mode -> landscapeRightPanelMode = mode },
        isTerminalOpenPortrait = fullscreenTerminalOpen,
        onToggleTerminalPortrait = { fullscreenTerminalOpen = !fullscreenTerminalOpen },
        onCloseTerminalPortrait = { fullscreenTerminalOpen = false },
        explorerWidthDp = explorerWidthDp,
        onExplorerWidthChange = { explorerWidthDp = it },
        rightPanelWidthDp = rightPanelWidthDp,
        onRightPanelWidthChange = { rightPanelWidthDp = it },
        onExitFullscreen = { setFullscreen(false) },
        projectMenuOpen = fullscreenProjectMenuOpen,
        onProjectMenuOpenChange = { fullscreenProjectMenuOpen = it },
        projectsMenuContent = { closeMenu ->
          state.projects.forEach { proj ->
            DropdownMenuItem(
              text = { Text("${proj.name} (${proj.file_count} file)") },
              onClick = {
                closeMenu()
                val dirtyBeforeSwitch = proj.id != activeProj.id && state.openTabs.any { it.isDirty }
                guardDirtyTransition(
                  dirtyBeforeSwitch,
                  "Ada file belum disimpan sebelum berpindah project.",
                ) { viewModel.selectProject(proj.id) }
              },
            )
          }
          HorizontalDivider(color = ocongColors.borderSubtle)
          DropdownMenuItem(
            text = { Text("Semua Project...") },
            leadingIcon = { Icon(Icons.Filled.Workspaces, contentDescription = null) },
            onClick = {
              closeMenu()
              projectListModalOpen = true
            },
          )
          DropdownMenuItem(
            text = { Text("Buat Project Baru") },
            leadingIcon = { Icon(Icons.Filled.Add, contentDescription = null) },
            enabled = isOnline,
            onClick = {
              closeMenu()
              newName = ""
              newDesc = ""
              newTemplate = "web"
              createDialogOpen = true
            },
          )
        },
        overflowMenuOpen = fullscreenOverflowMenuOpen,
        onOverflowMenuOpenChange = { fullscreenOverflowMenuOpen = it },
        overflowMenuContent = { closeMenu ->
          if (fullscreenBridge?.onBackToChat != null) {
            DropdownMenuItem(
              text = { Text("Kembali ke Chat") },
              onClick = {
                closeMenu()
                fullscreenBridge.onBackToChat.invoke()
              },
            )
          }
          DropdownMenuItem(
            text = { Text("Ubah Nama Project") },
            leadingIcon = { Icon(Icons.Filled.DriveFileRenameOutline, contentDescription = null) },
            enabled = isOnline,
            onClick = {
              closeMenu()
              renameDraft = activeProj.name
              renameDialogOpen = true
            },
          )
          DropdownMenuItem(
            text = { Text("Codebase Intelligence") },
            leadingIcon = { Icon(Icons.Filled.Hub, contentDescription = null) },
            enabled = isOnline,
            onClick = {
              closeMenu()
              viewModel.openIntelDialog()
            },
          )
          DropdownMenuItem(
            text = { Text("Command Palette") },
            leadingIcon = { Icon(Icons.Filled.Terminal, contentDescription = null) },
            onClick = {
              closeMenu()
              viewModel.openCommandPalette()
            },
          )
          DropdownMenuItem(
            text = { Text("Impor ZIP ke Cloud") },
            leadingIcon = { Icon(Icons.Filled.FolderZip, contentDescription = null) },
            enabled = isOnline,
            onClick = {
              closeMenu()
              zipImportLauncher.launch(arrayOf("application/zip", "application/x-zip-compressed"))
            },
          )
          DropdownMenuItem(
            text = { Text("Export Cloud ZIP") },
            leadingIcon = { Icon(Icons.Filled.Download, contentDescription = null) },
            enabled = isOnline,
            onClick = {
              closeMenu()
              exportChoiceOpen = true
            },
          )
          DropdownMenuItem(
            text = { Text("Pengaturan Workspace") },
            leadingIcon = { Icon(Icons.Filled.Tune, contentDescription = null) },
            onClick = {
              closeMenu()
              editorController.settingsDialogVisible = true
            },
            modifier = Modifier.testTag("workspace_settings_menu_item"),
          )
          DropdownMenuItem(
            text = { Text("Hapus Project", color = ocongColors.danger) },
            leadingIcon = { Icon(Icons.Filled.Delete, contentDescription = null, tint = ocongColors.danger) },
            enabled = isOnline,
            onClick = {
              closeMenu()
              deleteDialogOpen = true
            },
          )
        },
        explorerContent = { onCloseOverlay ->
          renderExplorer(onCloseOverlay, Modifier.fillMaxSize())
        },
        editorContent = { renderEditor(Modifier.fillMaxSize()) },
        previewContent = { renderPreview(Modifier.fillMaxSize()) },
        terminalContent = { onClose ->
          WorkspaceTerminalPane(
            consoleLogs = state.consoleLogs,
            projectName = activeProj.name,
            entryFilePath = activeProj.entry_file,
            filePaths = state.files.map { it.path },
            phpRuntime = if (activeProj.entry_file.endsWith(".php", ignoreCase = true)) state.phpRuntime else null,
            onRunPreview = {
              if (activeProj.entry_file.endsWith(".php", ignoreCase = true)) {
                viewModel.runPhpPreview(activeProj.entry_file, state.phpRuntime.method, state.phpRuntime.query, state.phpRuntime.postBody)
              } else {
                if (useLandscapeFullscreen) landscapeRightPanelMode = "PREVIEW"
                else {
                  rightTab = WorkspaceRightTab.PREVIEW
                  viewModel.selectPane(CloudPaneTab.PREVIEW)
                }
              }
            },
            onSelectEntryFile = viewModel::setEntryFile,
            onLogMessage = viewModel::addConsoleLog,
            onClearLogs = viewModel::clearConsoleLogs,
            onClose = onClose,
          )
        },
        agentContent = { renderAgent(Modifier.fillMaxSize()) },
        chatContent = { renderProjectChat(Modifier.fillMaxSize()) },
        problemsContent = { renderProblems(Modifier.fillMaxSize()) },
        problemCount = problems.size,
        onOpenCommandPalette = viewModel::openCommandPalette,
        modifier = Modifier.fillMaxSize(),
      )
    } else {
      Column(modifier = Modifier.fillMaxSize()) {
        // VS Code Web Style Top Toolbar
        WorkspaceIdeToolbar(
          projectName = state.activeProject?.name.orEmpty(),
          hasSelectedProject = state.activeProject != null,
          layoutMode = layoutMode,
          onSelectLayoutMode = setLayoutMode,
          onOpenProjectPicker = { projectListModalOpen = true },
          onNewProject = {
            newName = ""
            newDesc = ""
            newTemplate = "web"
            createDialogOpen = true
          },
          onRenameProject = {
            state.activeProject?.let {
              renameDraft = it.name
              renameDialogOpen = true
            }
          },
          onDeleteProject = { deleteDialogOpen = true },
          onImportZip = {
            zipImportLauncher.launch(arrayOf("application/zip", "application/x-zip-compressed"))
          },
          onExportZip = { exportChoiceOpen = true },
          onLivePreviewClick = {
            rightTab = WorkspaceRightTab.PREVIEW
            val activeProj = state.activeProject
            if (activeProj != null && activeProj.entry_file.endsWith(".php", ignoreCase = true)) {
              viewModel.runPhpPreview(
                activeProj.entry_file,
                state.phpRuntime.method,
                state.phpRuntime.query,
                state.phpRuntime.postBody,
              )
            }
            if (layoutMode == WorkspaceLayoutMode.EDITOR_ONLY) {
              setLayoutMode(WorkspaceLayoutMode.PREVIEW_ONLY)
            } else {
              viewModel.selectPane(CloudPaneTab.PREVIEW)
              if (useLandscapeFullscreen) showLandscapeRightPanel = true
            }
          },
          onOpenWorkspaceSettings = { editorController.settingsDialogVisible = true },
          onOpenCommandPalette = viewModel::openCommandPalette,
          onOpenNavigationDrawer = fullscreenBridge?.onOpenNavigationDrawer,
          onBackToChat = fullscreenBridge?.onBackToChat,
          isBusy = state.isLoadingProjects || state.isLoadingDetail,
          projectPickerTestTag = "cloud_project_list_button",
          extraMenuItems = { closeMenu ->
            HorizontalDivider(color = ocongColors.borderSubtle)
            DropdownMenuItem(
              text = { Text("Codebase Intelligence") },
              leadingIcon = { Icon(Icons.Filled.Hub, contentDescription = null) },
              enabled = state.activeProject != null && isOnline,
              onClick = {
                closeMenu()
                viewModel.openIntelDialog()
              },
            )
            DropdownMenuItem(
              text = { Text("Command Palette") },
              leadingIcon = { Icon(Icons.Filled.Terminal, contentDescription = null) },
              enabled = state.activeProject != null,
              onClick = {
                closeMenu()
                viewModel.openCommandPalette()
              },
            )
            DropdownMenuItem(
              text = { Text("Muat Ulang Cloud") },
              leadingIcon = { Icon(Icons.Filled.Refresh, contentDescription = null) },
              enabled = isOnline,
              onClick = {
                closeMenu()
                viewModel.loadProjects(selectProjectId = state.activeProject?.id)
              },
            )
          },
        )

        if (state.isZipBusy) {
          LinearProgressIndicator(
            modifier = Modifier.fillMaxWidth().testTag("cloud_zip_progress"),
            color = ocongColors.accent,
          )
        }

        if (!isOnline) {
          Surface(color = ocongColors.warningBg, modifier = Modifier.fillMaxWidth()) {
            Text(
              text = "Koneksi offline — Cloud Workspace & Agentic Coding membutuhkan internet. Gunakan Local Project untuk coding offline.",
              style = MaterialTheme.typography.labelSmall,
              color = ocongColors.warning,
              modifier = Modifier.padding(horizontal = 12.dp, vertical = 6.dp),
            )
          }
        } else if (!isProOrAdmin) {
          Surface(
            color = ocongColors.indigoActiveBg,
            modifier = Modifier.fillMaxWidth().testTag("cloud_free_plan_banner"),
          ) {
            Row(
              modifier = Modifier.fillMaxWidth().padding(horizontal = 10.dp, vertical = if (isCompactHeight) 2.dp else 4.dp),
              verticalAlignment = Alignment.CenterVertically,
              horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
              Text(
                text = "Paket Free · Cloud Workspace aktif (PHP Preview & Agentic Coding sesuai kuota Free)",
                style = MaterialTheme.typography.labelSmall,
                color = ocongColors.textPrimary,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
                modifier = Modifier.weight(1f),
              )
              TextButton(
                onClick = onOpenUpgradePro,
                contentPadding = PaddingValues(horizontal = 10.dp, vertical = 0.dp),
                modifier = Modifier.heightIn(min = if (isCompactHeight) 36.dp else 44.dp).testTag("cloud_free_upgrade_button"),
              ) {
                Icon(Icons.Filled.WorkspacePremium, contentDescription = null, tint = ocongColors.proGold, modifier = Modifier.size(15.dp))
                Spacer(modifier = Modifier.width(4.dp))
                Text("Upgrade Pro", style = MaterialTheme.typography.labelSmall, fontWeight = FontWeight.Bold)
              }
            }
          }
        }

        state.upgradePromptMessage?.let { upgradeMsg ->
          Surface(
            color = ocongColors.warningBg,
            modifier = Modifier.fillMaxWidth().testTag("cloud_quota_upgrade_banner"),
          ) {
            Row(
              modifier = Modifier.fillMaxWidth().padding(horizontal = 10.dp, vertical = 6.dp),
              verticalAlignment = Alignment.CenterVertically,
              horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
              Text(
                text = upgradeMsg,
                style = MaterialTheme.typography.labelSmall,
                color = ocongColors.warning,
                modifier = Modifier.weight(1f),
              )
              TextButton(
                onClick = onOpenUpgradePro,
                modifier = Modifier.heightIn(min = 44.dp).testTag("cloud_quota_upgrade_btn"),
              ) {
                Text("Upgrade Pro")
              }
              TextButton(
                onClick = viewModel::dismissUpgradePrompt,
                modifier = Modifier.heightIn(min = 44.dp),
              ) {
                Text("Tutup")
              }
            }
          }
        }

        when {
          state.isLoadingProjects && state.projects.isEmpty() -> {
            Box(modifier = Modifier.weight(1f).fillMaxWidth(), contentAlignment = Alignment.Center) {
              CircularProgressIndicator(color = ocongColors.accent)
            }
          }
          state.activeProject == null && state.errorMessage != null -> {
            Box(modifier = Modifier.weight(1f).fillMaxWidth().padding(20.dp), contentAlignment = Alignment.Center) {
              Surface(
                shape = RoundedCornerShape(16.dp),
                color = ocongColors.bgElevated,
                border = BorderStroke(1.dp, ocongColors.border),
                modifier = Modifier.widthIn(max = 560.dp).fillMaxWidth().testTag("cloud_load_error_card"),
              ) {
                Column(
                  modifier = Modifier.padding(18.dp).verticalScroll(rememberScrollState()),
                  verticalArrangement = Arrangement.spacedBy(10.dp),
                ) {
                  Text(
                    text = "Gagal Memuat Cloud Workspace",
                    style = MaterialTheme.typography.titleMedium,
                    fontWeight = FontWeight.Bold,
                    color = ocongColors.textPrimary,
                  )
                  Text(
                    text = state.errorMessage,
                    style = MaterialTheme.typography.bodySmall,
                    color = ocongColors.textSecondary,
                  )
                  Row(horizontalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.fillMaxWidth()) {
                    Button(
                      onClick = { viewModel.loadProjects() },
                      enabled = isOnline,
                      modifier = Modifier.weight(1f).heightIn(min = 48.dp).testTag("cloud_error_retry_button"),
                    ) { Text("Muat Ulang") }
                    OutlinedButton(
                      onClick = onOpenLocalWorkspace,
                      modifier = Modifier.weight(1f).heightIn(min = 48.dp).testTag("cloud_error_local_button"),
                    ) { Text("Local Project") }
                  }
                  if (!isProOrAdmin) {
                    OutlinedButton(
                      onClick = onOpenUpgradePro,
                      modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp).testTag("cloud_error_upgrade_button"),
                    ) {
                      Icon(Icons.Filled.WorkspacePremium, contentDescription = null, tint = ocongColors.proGold, modifier = Modifier.size(18.dp))
                      Spacer(modifier = Modifier.width(6.dp))
                      Text("Upgrade ke Ocong AI Pro")
                    }
                  }
                }
              }
            }
          }
          state.activeProject == null -> {
            Box(modifier = Modifier.weight(1f).fillMaxWidth().padding(20.dp), contentAlignment = Alignment.Center) {
              Column(horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(10.dp)) {
                Text("Belum Ada Cloud Project", style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold, color = ocongColors.textPrimary)
                Text(
                  text =
                    if (isProOrAdmin) {
                      "Buat cloud project baru untuk mengakses Codebase Intel, PHP Preview, Checkpoints, dan Agentic Coding."
                    } else {
                      "Buat cloud project baru untuk coding HTML/CSS/JS, file explorer, multi-tab editor, dan live preview di cloud."
                    },
                  style = MaterialTheme.typography.bodySmall,
                  color = ocongColors.textSecondary,
                )
                Button(
                  onClick = { createDialogOpen = true },
                  enabled = isOnline,
                  modifier = Modifier.heightIn(min = 48.dp).testTag("cloud_empty_create_button"),
                ) { Text("Buat Cloud Project") }
              }
            }
          }
          else -> {
            BoxWithConstraints(modifier = Modifier.weight(1f).fillMaxWidth()) {
              val bodyWidth = maxWidth
              val paneSpec = rememberAdaptiveLayoutSpec(maxWidth, maxHeight)

              when (layoutMode) {
                WorkspaceLayoutMode.EDITOR_ONLY -> {
                  Box(modifier = Modifier.fillMaxSize().testTag("workspace_editor_only_layout")) {
                    Column(modifier = Modifier.fillMaxSize()) {
                      Row(
                        modifier =
                          Modifier
                            .fillMaxWidth()
                            .background(ocongColors.ideBgHeader)
                            .padding(horizontal = 8.dp, vertical = 3.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                      ) {
                        OutlinedButton(
                          onClick = {
                            portraitOverlayExplorerOpen = !portraitOverlayExplorerOpen
                            editorOverlayRightOpen = false
                          },
                          contentPadding = PaddingValues(horizontal = 10.dp, vertical = 4.dp),
                          modifier = Modifier.heightIn(min = 36.dp).testTag("workspace_overlay_explorer_toggle"),
                        ) {
                          Icon(Icons.Filled.ViewSidebar, contentDescription = null, modifier = Modifier.size(15.dp))
                          Spacer(modifier = Modifier.width(4.dp))
                          Text("Explorer", style = MaterialTheme.typography.labelSmall)
                        }
                        Spacer(modifier = Modifier.weight(1f))
                        OutlinedButton(
                          onClick = {
                            editorOverlayRightOpen = !editorOverlayRightOpen
                            portraitOverlayExplorerOpen = false
                          },
                          contentPadding = PaddingValues(horizontal = 10.dp, vertical = 4.dp),
                          modifier = Modifier.heightIn(min = 36.dp).testTag("workspace_overlay_right_toggle"),
                        ) {
                          Text("Preview / AI / Chat", style = MaterialTheme.typography.labelSmall)
                        }
                      }
                      HorizontalDivider(color = ocongColors.ideBorder)
                      renderEditor(Modifier.weight(1f).fillMaxWidth().testTag("cloud_editor_pane_host"))
                    }

                    if (portraitOverlayExplorerOpen) {
                      OverlayExplorerDrawer(
                        drawerWidth = (bodyWidth * 0.78f).coerceIn(240.dp, 320.dp),
                        onDismiss = { portraitOverlayExplorerOpen = false },
                      ) {
                        renderExplorer({ portraitOverlayExplorerOpen = false }, Modifier.fillMaxSize())
                      }
                    }

                    if (editorOverlayRightOpen) {
                      OverlayRightSheet(
                        panelWidth = (bodyWidth * 0.85f).coerceIn(280.dp, 460.dp),
                        onDismiss = { editorOverlayRightOpen = false },
                      ) {
                        WorkspaceRightPanel(
                          activeTab = rightTab,
                          onSelectTab = { rightTab = it },
                          previewContent = { renderPreview(Modifier.fillMaxSize()) },
                          agentContent = { renderAgent(Modifier.fillMaxSize()) },
                          chatContent = { renderProjectChat(Modifier.fillMaxSize()) },
                          problemsContent = { renderProblems(Modifier.fillMaxSize()) },
                          problemCount = problems.size,
                          previewTabTag = "cloud_tab_preview",
                          agentTabTag = "cloud_tab_agent",
                          modifier = Modifier.fillMaxSize(),
                        )
                      }
                    }
                  }
                }

                WorkspaceLayoutMode.PREVIEW_ONLY -> {
                  Box(modifier = Modifier.fillMaxSize().testTag("workspace_preview_only_layout")) {
                    renderPreview(Modifier.fillMaxSize())
                  }
                }

                WorkspaceLayoutMode.SPLIT_VIEW, WorkspaceLayoutMode.FOCUS_MODE -> {
                  when {
                    // Expanded / Tablet / Wide Desktop (>= 880dp): 3 Resizable Columns (Explorer | Editor | Preview/Agent/Chat)
                    paneSpec.showIdeThreePane -> {
                      val maxExp = (bodyWidth * 0.32f).coerceAtLeast(180.dp)
                      val clampedExp = explorerWidthDp.dp.coerceIn(170.dp, maxExp)
                      val maxRight = (bodyWidth * 0.45f).coerceAtLeast(240.dp)
                      val clampedRight = rightPanelWidthDp.dp.coerceIn(220.dp, maxRight)

                      Row(modifier = Modifier.fillMaxSize().testTag("cloud_three_pane_layout")) {
                        if (showSideExplorer) {
                          renderExplorer({}, Modifier.width(clampedExp).fillMaxHeight().testTag("cloud_side_explorer_pane"))
                          WorkspaceResizableDivider(
                            testTag = "workspace_split_explorer_resize",
                            onDragDeltaDp = { delta ->
                              explorerWidthDp = (explorerWidthDp + delta).coerceIn(170f, maxExp.value)
                            },
                          )
                        }
                        Column(modifier = Modifier.weight(1f).fillMaxHeight()) {
                          Row(
                            modifier = Modifier.fillMaxWidth().background(ocongColors.ideBgHeader).padding(horizontal = 6.dp, vertical = 2.dp),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(6.dp),
                          ) {
                            IconButton(
                              onClick = { showSideExplorer = !showSideExplorer },
                              modifier = Modifier.size(40.dp).testTag("cloud_toggle_explorer_button"),
                            ) {
                              Icon(
                                Icons.Filled.ViewSidebar,
                                contentDescription = if (showSideExplorer) "Sembunyikan Explorer" else "Tampilkan Explorer",
                                tint = if (showSideExplorer) ocongColors.accent else ocongColors.textSecondary,
                              )
                            }
                            Text(
                              text = if (showSideExplorer) "Code Editor" else "Code Editor (Explorer Tersembunyi)",
                              style = MaterialTheme.typography.labelMedium,
                              color = ocongColors.textSecondary,
                            )
                          }
                          HorizontalDivider(color = ocongColors.ideBorder)
                          renderEditor(Modifier.weight(1f).fillMaxWidth().testTag("cloud_editor_pane_host"))
                        }
                        WorkspaceResizableDivider(
                          testTag = "workspace_split_right_resize",
                          onDragDeltaDp = { delta ->
                            rightPanelWidthDp = (rightPanelWidthDp - delta).coerceIn(220f, maxRight.value)
                          },
                        )
                        WorkspaceRightPanel(
                          activeTab = rightTab,
                          onSelectTab = { next ->
                            rightTab = next
                            if (next == WorkspaceRightTab.AGENT) viewModel.selectPane(CloudPaneTab.AGENT)
                            else if (next == WorkspaceRightTab.PREVIEW) viewModel.selectPane(CloudPaneTab.PREVIEW)
                          },
                          previewContent = { renderPreview(Modifier.fillMaxSize()) },
                          agentContent = { renderAgent(Modifier.fillMaxSize()) },
                          chatContent = { renderProjectChat(Modifier.fillMaxSize()) },
                          problemsContent = { renderProblems(Modifier.fillMaxSize()) },
                          problemCount = problems.size,
                          previewTabTag = "cloud_tab_preview",
                          agentTabTag = "cloud_tab_agent",
                          modifier = Modifier.width(clampedRight).fillMaxHeight(),
                        )
                      }
                    }

                    // Phone Landscape (600dp .. 879dp): Resizable Left Explorer + Maximized Center Editor + Toggleable Right Panel
                    paneSpec.showIdeTwoPane -> {
                      val maxExp = (bodyWidth * 0.30f).coerceAtLeast(164.dp)
                      val explorerW = explorerWidthDp.dp.coerceIn(160.dp, maxExp)
                      val activeMainPane =
                        when {
                          showLandscapeRightPanel -> CloudPaneTab.PREVIEW
                          state.activePane == CloudPaneTab.EXPLORER -> CloudPaneTab.EDITOR
                          else -> state.activePane
                        }

                      Column(modifier = Modifier.fillMaxSize().testTag("cloud_two_pane_landscape_layout")) {
                        Row(
                          modifier =
                            Modifier
                              .fillMaxWidth()
                              .background(ocongColors.ideBgHeader)
                              .horizontalScroll(rememberScrollState())
                              .padding(horizontal = 8.dp, vertical = 3.dp),
                          horizontalArrangement = Arrangement.spacedBy(6.dp),
                          verticalAlignment = Alignment.CenterVertically,
                        ) {
                          Surface(
                            onClick = { showSideExplorer = !showSideExplorer },
                            shape = RoundedCornerShape(8.dp),
                            color = if (showSideExplorer) ocongColors.indigoActiveBg else ocongColors.ideBgPanel,
                            border = BorderStroke(1.dp, if (showSideExplorer) ocongColors.accent else ocongColors.ideBorder),
                            modifier = Modifier.heightIn(min = 40.dp).testTag(CloudPaneTab.EXPLORER.tag),
                          ) {
                            Row(
                              modifier = Modifier.padding(horizontal = 10.dp),
                              verticalAlignment = Alignment.CenterVertically,
                              horizontalArrangement = Arrangement.spacedBy(5.dp),
                            ) {
                              Icon(
                                Icons.Filled.ViewSidebar,
                                contentDescription = null,
                                tint = if (showSideExplorer) ocongColors.accent else ocongColors.textSecondary,
                                modifier = Modifier.size(15.dp),
                              )
                              Text(
                                text = "Explorer",
                                style = MaterialTheme.typography.labelSmall,
                                color = if (showSideExplorer) ocongColors.textPrimary else ocongColors.textSecondary,
                              )
                            }
                          }

                          val isEditorSelected = !showLandscapeRightPanel && activeMainPane == CloudPaneTab.EDITOR
                          Surface(
                            onClick = {
                              showLandscapeRightPanel = false
                              viewModel.selectPane(CloudPaneTab.EDITOR)
                            },
                            shape = RoundedCornerShape(8.dp),
                            color = if (isEditorSelected) ocongColors.indigoActiveBg else ocongColors.ideBgPanel,
                            border = BorderStroke(1.dp, if (isEditorSelected) ocongColors.accent else ocongColors.ideBorder),
                            modifier = Modifier.heightIn(min = 40.dp).testTag(CloudPaneTab.EDITOR.tag),
                          ) {
                            Box(contentAlignment = Alignment.Center, modifier = Modifier.padding(horizontal = 12.dp)) {
                              Text(
                                text = "Editor",
                                style = MaterialTheme.typography.labelSmall,
                                fontWeight = if (isEditorSelected) FontWeight.Bold else FontWeight.Medium,
                                color = if (isEditorSelected) ocongColors.textPrimary else ocongColors.textSecondary,
                              )
                            }
                          }

                          listOf(
                            Triple(WorkspaceRightTab.PREVIEW, CloudPaneTab.PREVIEW.tag, "Preview"),
                            Triple(WorkspaceRightTab.AGENT, CloudPaneTab.AGENT.tag, "Agent AI"),
                            Triple(WorkspaceRightTab.CHAT, WorkspaceRightTab.CHAT.tag, "Project Chat"),
                            Triple(
                              WorkspaceRightTab.PROBLEMS,
                              WorkspaceRightTab.PROBLEMS.tag,
                              if (problems.isNotEmpty()) "Problems (${problems.size})" else "Problems",
                            ),
                          ).forEach { (tab, tag, label) ->
                            val isSelected =
                              (showLandscapeRightPanel && rightTab == tab) ||
                                (activeMainPane == CloudPaneTab.PREVIEW && tab == WorkspaceRightTab.PREVIEW && !showLandscapeRightPanel) ||
                                (activeMainPane == CloudPaneTab.AGENT && tab == WorkspaceRightTab.AGENT && !showLandscapeRightPanel)
                            Surface(
                              onClick = {
                                if (showLandscapeRightPanel && rightTab == tab) {
                                  showLandscapeRightPanel = false
                                  viewModel.selectPane(CloudPaneTab.EDITOR)
                                } else {
                                  rightTab = tab
                                  showLandscapeRightPanel = true
                                  viewModel.selectPane(
                                    if (tab == WorkspaceRightTab.AGENT) CloudPaneTab.AGENT else CloudPaneTab.EDITOR,
                                  )
                                }
                              },
                              shape = RoundedCornerShape(8.dp),
                              color = if (isSelected) ocongColors.indigoActiveBg else ocongColors.ideBgPanel,
                              border = BorderStroke(1.dp, if (isSelected) ocongColors.accent else ocongColors.ideBorder),
                              modifier = Modifier.heightIn(min = 40.dp).testTag(tag),
                            ) {
                              Box(contentAlignment = Alignment.Center, modifier = Modifier.padding(horizontal = 10.dp)) {
                                Text(
                                  text = label,
                                  style = MaterialTheme.typography.labelSmall,
                                  fontWeight = if (isSelected) FontWeight.Bold else FontWeight.Medium,
                                  color = if (isSelected) ocongColors.textPrimary else ocongColors.textSecondary,
                                  maxLines = 1,
                                )
                              }
                            }
                          }
                        }
                        HorizontalDivider(color = ocongColors.ideBorder)

                        Row(modifier = Modifier.weight(1f).fillMaxWidth()) {
                          if (showSideExplorer) {
                            renderExplorer(
                              {
                                if (activeMainPane != CloudPaneTab.EDITOR) {
                                  showLandscapeRightPanel = false
                                  viewModel.selectPane(CloudPaneTab.EDITOR)
                                }
                              },
                              Modifier.width(explorerW).fillMaxHeight().testTag("cloud_side_explorer_pane"),
                            )
                            WorkspaceResizableDivider(
                              testTag = "workspace_landscape_explorer_resize",
                              onDragDeltaDp = { delta ->
                                explorerWidthDp = (explorerWidthDp + delta).coerceIn(160f, maxExp.value)
                              },
                            )
                          }

                          renderEditor(
                            Modifier.weight(1f).fillMaxHeight().testTag("cloud_editor_pane_host"),
                          )

                          if (showLandscapeRightPanel) {
                            val sidePreviewW = (bodyWidth * 0.42f).coerceIn(240.dp, 360.dp)
                            VerticalDivider(color = ocongColors.ideBorder)
                            Box(modifier = Modifier.width(sidePreviewW).fillMaxHeight()) {
                              when (rightTab) {
                                WorkspaceRightTab.PREVIEW -> renderPreview(Modifier.fillMaxSize())
                                WorkspaceRightTab.AGENT -> renderAgent(Modifier.fillMaxSize())
                                WorkspaceRightTab.CHAT -> renderProjectChat(Modifier.fillMaxSize())
                                WorkspaceRightTab.PROBLEMS -> renderProblems(Modifier.fillMaxSize())
                              }
                            }
                          }
                        }
                      }
                    }

                    // Phone Portrait (< 600dp): Editor primary, Explorer as Left Overlay Drawer, Preview / Agent / Chat as tabs!
                    else -> {
                      val isRightPaneActive = state.activePane == CloudPaneTab.PREVIEW || state.activePane == CloudPaneTab.AGENT
                      Column(modifier = Modifier.fillMaxSize().testTag("cloud_compact_tab_layout")) {
                        Row(
                          modifier =
                            Modifier
                              .fillMaxWidth()
                              .background(ocongColors.ideBgHeader)
                              .horizontalScroll(rememberScrollState())
                              .padding(horizontal = 8.dp, vertical = if (isCompactHeight) 2.dp else 4.dp),
                          horizontalArrangement = Arrangement.spacedBy(6.dp),
                        ) {
                          // Explorer drawer toggle (overlay from left)
                          Surface(
                            onClick = { portraitOverlayExplorerOpen = !portraitOverlayExplorerOpen },
                            shape = RoundedCornerShape(8.dp),
                            color = if (portraitOverlayExplorerOpen) ocongColors.indigoActiveBg else ocongColors.ideBgPanel,
                            border = BorderStroke(1.dp, if (portraitOverlayExplorerOpen) ocongColors.accent else ocongColors.ideBorder),
                            modifier = Modifier.heightIn(min = 40.dp).testTag(CloudPaneTab.EXPLORER.tag),
                          ) {
                            Row(
                              modifier = Modifier.padding(horizontal = 10.dp),
                              verticalAlignment = Alignment.CenterVertically,
                              horizontalArrangement = Arrangement.spacedBy(4.dp),
                            ) {
                              Icon(Icons.Filled.ViewSidebar, contentDescription = null, modifier = Modifier.size(15.dp), tint = if (portraitOverlayExplorerOpen) ocongColors.accent else ocongColors.textSecondary)
                              Text("Files", style = MaterialTheme.typography.labelMedium, color = ocongColors.textPrimary)
                            }
                          }

                          val editorActive = state.activePane == CloudPaneTab.EDITOR || state.activePane == CloudPaneTab.EXPLORER
                          Surface(
                            onClick = {
                              portraitOverlayExplorerOpen = false
                              viewModel.selectPane(CloudPaneTab.EDITOR)
                            },
                            shape = RoundedCornerShape(8.dp),
                            color = if (editorActive && !portraitOverlayExplorerOpen) ocongColors.indigoActiveBg else ocongColors.ideBgPanel,
                            border = BorderStroke(1.dp, if (editorActive && !portraitOverlayExplorerOpen) ocongColors.accent else ocongColors.ideBorder),
                            modifier = Modifier.heightIn(min = 40.dp).testTag(CloudPaneTab.EDITOR.tag),
                          ) {
                            Box(contentAlignment = Alignment.Center, modifier = Modifier.padding(horizontal = 12.dp)) {
                              Text("Editor", style = MaterialTheme.typography.labelMedium, fontWeight = if (editorActive) FontWeight.Bold else FontWeight.Medium, color = ocongColors.textPrimary)
                            }
                          }

                          val previewSelected = state.activePane == CloudPaneTab.PREVIEW && rightTab == WorkspaceRightTab.PREVIEW
                          Surface(
                            onClick = {
                              portraitOverlayExplorerOpen = false
                              rightTab = WorkspaceRightTab.PREVIEW
                              viewModel.selectPane(CloudPaneTab.PREVIEW)
                            },
                            shape = RoundedCornerShape(8.dp),
                            color = if (previewSelected) ocongColors.indigoActiveBg else ocongColors.ideBgPanel,
                            border = BorderStroke(1.dp, if (previewSelected) ocongColors.accent else ocongColors.ideBorder),
                            modifier = Modifier.heightIn(min = 40.dp).testTag(CloudPaneTab.PREVIEW.tag),
                          ) {
                            Box(contentAlignment = Alignment.Center, modifier = Modifier.padding(horizontal = 10.dp)) {
                              Text("Preview", style = MaterialTheme.typography.labelMedium, fontWeight = if (previewSelected) FontWeight.Bold else FontWeight.Medium, color = ocongColors.textPrimary)
                            }
                          }

                          val agentSelected = state.activePane == CloudPaneTab.AGENT || (isRightPaneActive && rightTab == WorkspaceRightTab.AGENT)
                          Surface(
                            onClick = {
                              portraitOverlayExplorerOpen = false
                              rightTab = WorkspaceRightTab.AGENT
                              viewModel.selectPane(CloudPaneTab.AGENT)
                            },
                            shape = RoundedCornerShape(8.dp),
                            color = if (agentSelected) ocongColors.indigoActiveBg else ocongColors.ideBgPanel,
                            border = BorderStroke(1.dp, if (agentSelected) ocongColors.accent else ocongColors.ideBorder),
                            modifier = Modifier.heightIn(min = 40.dp).testTag(CloudPaneTab.AGENT.tag),
                          ) {
                            Box(contentAlignment = Alignment.Center, modifier = Modifier.padding(horizontal = 10.dp)) {
                              Text("Agent AI", style = MaterialTheme.typography.labelMedium, fontWeight = if (agentSelected) FontWeight.Bold else FontWeight.Medium, color = ocongColors.textPrimary)
                            }
                          }

                          val chatSelected = isRightPaneActive && rightTab == WorkspaceRightTab.CHAT
                          Surface(
                            onClick = {
                              portraitOverlayExplorerOpen = false
                              rightTab = WorkspaceRightTab.CHAT
                              viewModel.selectPane(CloudPaneTab.PREVIEW)
                            },
                            shape = RoundedCornerShape(8.dp),
                            color = if (chatSelected) ocongColors.indigoActiveBg else ocongColors.ideBgPanel,
                            border = BorderStroke(1.dp, if (chatSelected) ocongColors.accent else ocongColors.ideBorder),
                            modifier = Modifier.heightIn(min = 40.dp).testTag(WorkspaceRightTab.CHAT.tag),
                          ) {
                            Box(contentAlignment = Alignment.Center, modifier = Modifier.padding(horizontal = 10.dp)) {
                              Text("Project Chat", style = MaterialTheme.typography.labelMedium, fontWeight = if (chatSelected) FontWeight.Bold else FontWeight.Medium, color = ocongColors.textPrimary)
                            }
                          }

                          val problemsSelected = isRightPaneActive && rightTab == WorkspaceRightTab.PROBLEMS
                          Surface(
                            onClick = {
                              portraitOverlayExplorerOpen = false
                              rightTab = WorkspaceRightTab.PROBLEMS
                              viewModel.selectPane(CloudPaneTab.PREVIEW)
                            },
                            shape = RoundedCornerShape(8.dp),
                            color = if (problemsSelected) ocongColors.indigoActiveBg else ocongColors.ideBgPanel,
                            border = BorderStroke(1.dp, if (problemsSelected) ocongColors.accent else ocongColors.ideBorder),
                            modifier = Modifier.heightIn(min = 40.dp).testTag(WorkspaceRightTab.PROBLEMS.tag),
                          ) {
                            Box(contentAlignment = Alignment.Center, modifier = Modifier.padding(horizontal = 10.dp)) {
                              Text(
                                text = if (problems.isNotEmpty()) "Problems (${problems.size})" else "Problems",
                                style = MaterialTheme.typography.labelMedium,
                                fontWeight = if (problemsSelected) FontWeight.Bold else FontWeight.Medium,
                                color = ocongColors.textPrimary,
                              )
                            }
                          }
                        }
                        HorizontalDivider(color = ocongColors.ideBorder)

                        Box(modifier = Modifier.weight(1f).fillMaxWidth()) {
                          when {
                            state.activePane == CloudPaneTab.AGENT || (isRightPaneActive && rightTab == WorkspaceRightTab.AGENT) ->
                              renderAgent(Modifier.fillMaxSize())
                            isRightPaneActive && rightTab == WorkspaceRightTab.CHAT ->
                              renderProjectChat(Modifier.fillMaxSize())
                            isRightPaneActive && rightTab == WorkspaceRightTab.PROBLEMS ->
                              renderProblems(Modifier.fillMaxSize())
                            state.activePane == CloudPaneTab.PREVIEW ->
                              renderPreview(Modifier.fillMaxSize())
                            else ->
                              renderEditor(Modifier.fillMaxSize().testTag("cloud_editor_pane_host"))
                          }

                          if (portraitOverlayExplorerOpen) {
                            OverlayExplorerDrawer(
                              drawerWidth = (bodyWidth * 0.80f).coerceIn(230.dp, 310.dp),
                              onDismiss = { portraitOverlayExplorerOpen = false },
                            ) {
                              renderExplorer(
                                {
                                  portraitOverlayExplorerOpen = false
                                  viewModel.selectPane(CloudPaneTab.EDITOR)
                                },
                                Modifier.fillMaxSize(),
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
        }
      }
    }

    state.toastMessage?.let { msg ->
      Surface(
        shape = RoundedCornerShape(999.dp),
        color = ocongColors.bgElevated,
        border = BorderStroke(1.dp, ocongColors.border),
        modifier = Modifier.align(Alignment.BottomCenter).padding(16.dp).testTag("cloud_toast_banner"),
      ) {
        Text(msg, style = MaterialTheme.typography.labelMedium, color = ocongColors.textPrimary, modifier = Modifier.padding(horizontal = 16.dp, vertical = 10.dp))
      }
    }
  }

  if (projectListModalOpen) {
    CloudProjectListDialog(
      projects = state.projects,
      activeProjectId = state.activeProject?.id,
      onSelectProject = { id ->
        projectListModalOpen = false
        val dirtyBeforeSwitch = id != state.activeProject?.id && state.openTabs.any { it.isDirty }
        guardDirtyTransition(
          dirtyBeforeSwitch,
          "Ada file belum disimpan sebelum berpindah project.",
        ) { viewModel.selectProject(id) }
      },
      onCreateNew = {
        projectListModalOpen = false
        newName = ""
        newDesc = ""
        newTemplate = "web"
        createDialogOpen = true
      },
      onDismiss = { projectListModalOpen = false },
    )
  }

  if (createDialogOpen) {
    OcongAdaptiveDialog(
      onDismissRequest = { createDialogOpen = false },
      title = "Buat Cloud Project Baru",
      actions = {
        TextButton(onClick = { createDialogOpen = false }, modifier = Modifier.heightIn(min = 48.dp)) { Text("Batal") }
        Button(
          onClick = {
            viewModel.createProject(newName, newDesc, newTemplate)
            createDialogOpen = false
          },
          enabled = newName.isNotBlank(),
          modifier = Modifier.heightIn(min = 48.dp).testTag("cloud_create_confirm_button"),
        ) { Text("Buat") }
      },
    ) {
      Column(
        modifier = Modifier.fillMaxWidth().verticalScroll(rememberScrollState()),
        verticalArrangement = Arrangement.spacedBy(10.dp),
      ) {
        OutlinedTextField(
          value = newName,
          onValueChange = { newName = it },
          label = { Text("Nama Project") },
          placeholder = { OcongPlaceholderText(stringResource(R.string.placeholder_project_name)) },
          singleLine = true,
          modifier = Modifier.fillMaxWidth().testTag("cloud_create_name_input"),
        )
        OutlinedTextField(
          value = newDesc,
          onValueChange = { newDesc = it },
          label = { Text("Deskripsi (opsional)") },
          placeholder = { OcongPlaceholderText(stringResource(R.string.placeholder_project_description)) },
          singleLine = true,
          modifier = Modifier.fillMaxWidth(),
        )
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
          listOf("web" to "Web", "node" to "Node.js", "empty" to "Kosong").forEach { (key, lbl) ->
            OutlinedButton(
              onClick = { newTemplate = key },
              border = BorderStroke(1.dp, if (newTemplate == key) ocongColors.accent else ocongColors.border),
              modifier = Modifier.weight(1f).heightIn(min = 48.dp),
            ) { Text(lbl, maxLines = 1, overflow = TextOverflow.Ellipsis) }
          }
        }
      }
    }
  }

  if (renameDialogOpen && state.activeProject != null) {
    OcongAdaptiveDialog(
      onDismissRequest = { renameDialogOpen = false },
      title = "Ubah Nama Cloud Project",
      actions = {
        TextButton(onClick = { renameDialogOpen = false }, modifier = Modifier.heightIn(min = 48.dp)) { Text("Batal") }
        Button(
          onClick = {
            viewModel.renameProject(state.activeProject.id, renameDraft)
            renameDialogOpen = false
          },
          enabled = renameDraft.isNotBlank(),
          modifier = Modifier.heightIn(min = 48.dp).testTag("cloud_rename_confirm_button"),
        ) { Text("Simpan") }
      },
    ) {
      OutlinedTextField(
        value = renameDraft,
        onValueChange = { renameDraft = it },
        label = { Text("Nama Project Baru") },
        placeholder = { OcongPlaceholderText(stringResource(R.string.placeholder_project_rename)) },
        singleLine = true,
        modifier = Modifier.fillMaxWidth().testTag("cloud_rename_input"),
      )
    }
  }

  if (deleteDialogOpen && state.activeProject != null) {
    OcongAdaptiveDialog(
      onDismissRequest = { deleteDialogOpen = false },
      title = "Hapus Cloud Project?",
      actions = {
        TextButton(onClick = { deleteDialogOpen = false }, modifier = Modifier.heightIn(min = 48.dp)) { Text("Batal") }
        Button(
          onClick = {
            viewModel.deleteProject(state.activeProject.id)
            deleteDialogOpen = false
          },
          colors = ButtonDefaults.buttonColors(containerColor = ocongColors.danger),
          modifier = Modifier.heightIn(min = 48.dp),
        ) { Text("Hapus") }
      },
    ) {
      Text(
        "Project \"${state.activeProject.name}\" akan dihapus permanen dari Cloudflare Worker.",
        color = ocongColors.textSecondary,
      )
    }
  }

  state.pendingProposal?.let { proposal ->
    MultiFileDiffDialog(
      proposal = proposal,
      isApplying = state.isApplyingPatch,
      onApplySelected = viewModel::applySelectedPatches,
      onDismiss = viewModel::dismissPendingProposal,
    )
  }

  state.versionDialogPath?.let { path ->
    WorkspaceVersionHistoryDialog(
      filePath = path,
      versions = state.versions,
      isLoading = state.isLoadingVersions,
      onRestore = viewModel::restoreVersion,
      onDismiss = viewModel::dismissVersionHistory,
    )
  }

  if (state.isSearchDialogVisible) {
    WorkspaceSearchDialog(
      query = state.searchQuery,
      results = state.searchResults,
      isLoading = state.isSearching,
      onQueryChange = viewModel::onSearchQueryChange,
      onSelectFilePath = viewModel::openFileByPath,
      onDismiss = viewModel::dismissSearchDialog,
    )
  }

  if (state.isIntelDialogVisible) {
    ProjectIntelDialog(
      snapshot = state.indexSnapshot,
      onSelectFilePath = viewModel::openFileByPath,
      onDismiss = viewModel::dismissIntelDialog,
    )
  }

  if (state.isMemoryDialogVisible) {
    ProjectMemoryEditorDialog(
      initial = state.projectMemory,
      onSave = viewModel::saveProjectMemory,
      onDismiss = viewModel::dismissMemoryDialog,
    )
  }

  if (state.isCheckpointsDialogVisible) {
    CheckpointsRollbackDialog(
      checkpoints = state.checkpoints,
      onRollback = viewModel::rollbackToCheckpoint,
      onDismiss = viewModel::dismissCheckpointsDialog,
    )
  }

  state.pendingZipImport?.let { pending ->
    ZipImportConfirmDialog(
      report = pending.report,
      onConfirm = { viewModel.confirmPendingZipImport(context) },
      onDismiss = viewModel::dismissPendingZipImport,
      conflictStrategy = state.zipConflictStrategy,
      onConflictStrategyChange = viewModel::setZipConflictStrategy,
    )
  }

  if (state.zipImportProgress.isActive) {
    ZipImportProgressDialog(
      progress = state.zipImportProgress,
      onCancel = viewModel::cancelZipImport,
    )
  }

  if (exportChoiceOpen && state.activeProject != null) {
    ZipExportChoiceDialog(
      projectName = state.activeProject.name,
      onSaveToDevice = launchExportZipSaf,
      onShareSheet = { viewModel.exportZip(context) },
      onDismiss = { exportChoiceOpen = false },
    )
  }

  if (state.isCommandPaletteOpen) {
    val paletteCommands =
      listOf(
        WorkspaceCommandAction(
          id = "cloud_save_active",
          title = "Simpan File Aktif",
          category = "Editor",
          shortcutHint = "Ctrl+S",
          keywords = "save file tab",
        ) { activeTab?.let { viewModel.saveTab(it.fileId, false) } },
        WorkspaceCommandAction(
          id = "cloud_save_all",
          title = "Simpan Semua File",
          category = "Editor",
          keywords = "save all dirty",
        ) { state.openTabs.filter { it.isDirty }.forEach { viewModel.saveTab(it.fileId, false) } },
        WorkspaceCommandAction(
          id = "cloud_toggle_autosave",
          title = if (state.autosaveEnabled) "Matikan Autosave" else "Aktifkan Autosave",
          category = "Editor",
          keywords = "autosave otomatis",
        ) { viewModel.toggleAutosave() },
        WorkspaceCommandAction(
          id = "cloud_run_preview",
          title = "Jalankan Live / PHP Preview",
          category = "Preview",
          shortcutHint = "F5",
          keywords = "run preview php html",
        ) {
          rightTab = WorkspaceRightTab.PREVIEW
          val activeProj = state.activeProject
          if (activeProj != null && activeProj.entry_file.endsWith(".php", ignoreCase = true)) {
            viewModel.runPhpPreview(activeProj.entry_file, state.phpRuntime.method, state.phpRuntime.query, state.phpRuntime.postBody)
          }
          viewModel.selectPane(CloudPaneTab.PREVIEW)
        },
        WorkspaceCommandAction(
          id = "cloud_layout_focus",
          title = "Mode Focus / Fullscreen",
          category = "Tampilan",
          shortcutHint = "F11",
          keywords = "focus fullscreen zen",
        ) { setFullscreen(!effectiveFullscreen) },
        WorkspaceCommandAction(
          id = "cloud_layout_split",
          title = "Mode Split View",
          category = "Tampilan",
          keywords = "split view",
        ) { setLayoutMode(WorkspaceLayoutMode.SPLIT_VIEW) },
        WorkspaceCommandAction(
          id = "cloud_layout_editor",
          title = "Mode Editor Saja",
          category = "Tampilan",
          keywords = "editor only",
        ) { setLayoutMode(WorkspaceLayoutMode.EDITOR_ONLY) },
        WorkspaceCommandAction(
          id = "cloud_layout_preview",
          title = "Mode Preview Saja",
          category = "Tampilan",
          keywords = "preview only",
        ) { setLayoutMode(WorkspaceLayoutMode.PREVIEW_ONLY) },
        WorkspaceCommandAction(
          id = "cloud_toggle_explorer",
          title = "Tampilkan / Sembunyikan Explorer",
          category = "Navigasi",
          keywords = "explorer files sidebar",
        ) { showSideExplorer = !showSideExplorer },
        WorkspaceCommandAction(
          id = "cloud_search",
          title = "Cari Simbol & Kode",
          category = "Navigasi",
          shortcutHint = "Ctrl+Shift+F",
          keywords = "search symbol code",
        ) { viewModel.openSearchDialog() },
        WorkspaceCommandAction(
          id = "cloud_intel",
          title = "Codebase Intelligence",
          category = "Proyek",
          keywords = "index intel graph dependencies",
        ) { viewModel.openIntelDialog() },
        WorkspaceCommandAction(
          id = "cloud_memory",
          title = "Memory Project Cloud",
          category = "Proyek",
          keywords = "memory context",
        ) { viewModel.openMemoryDialog() },
        WorkspaceCommandAction(
          id = "cloud_checkpoints",
          title = "Checkpoints & Rollback",
          category = "Proyek",
          keywords = "checkpoint rollback snapshot",
        ) { viewModel.openCheckpointsDialog() },
        WorkspaceCommandAction(
          id = "cloud_open_agent",
          title = "Buka Agentic Coding",
          category = "AI",
          keywords = "agentic coding ai patch",
        ) {
          rightTab = WorkspaceRightTab.AGENT
          viewModel.selectPane(CloudPaneTab.AGENT)
        },
        WorkspaceCommandAction(
          id = "cloud_open_chat",
          title = "Buka Project Chat",
          category = "AI",
          keywords = "chat ai",
        ) {
          rightTab = WorkspaceRightTab.CHAT
          viewModel.selectPane(CloudPaneTab.PREVIEW)
        },
        WorkspaceCommandAction(
          id = "cloud_import_zip",
          title = "Impor ZIP ke Cloud",
          category = "Arsip",
          keywords = "import zip archive",
        ) { zipImportLauncher.launch(arrayOf("application/zip", "application/x-zip-compressed")) },
        WorkspaceCommandAction(
          id = "cloud_export_zip",
          title = "Ekspor Cloud ZIP",
          category = "Arsip",
          keywords = "export zip saf share",
        ) { exportChoiceOpen = true },
        WorkspaceCommandAction(
          id = "cloud_goto_line",
          title = "Go to Line...",
          category = "Editor",
          shortcutHint = "Ctrl+G",
          keywords = "goto line baris",
        ) { editorController.goToLineDialogVisible = true },
        WorkspaceCommandAction(
          id = "cloud_format_doc",
          title = "Format Dokumen",
          category = "Editor",
          keywords = "format indentasi pretty",
        ) {
          activeTab?.let { tab ->
            val formatted = formatWorkspaceCode(tab.content, tab.language, editorController.settings.tabSize)
            editorController.applyExternalEditWithUndo(tab.fileId, tab.content, formatted)
            viewModel.updateTabContent(tab.fileId, formatted)
          }
        },
        WorkspaceCommandAction(
          id = "cloud_find_replace",
          title = "Cari & Ganti di File",
          category = "Editor",
          shortcutHint = "Ctrl+F",
          keywords = "find replace cari",
        ) { editorController.findVisible = true },
        WorkspaceCommandAction(
          id = "cloud_collapse_folds",
          title = "Lipat Semua Blok",
          category = "Editor",
          keywords = "collapse fold lipat",
        ) {
          activeTab?.let { tab ->
            val regions = detectCodeFoldRegions(tab.content, tab.language)
            editorController.collapseAllFolds(tab.fileId, regions)
          }
        },
        WorkspaceCommandAction(
          id = "cloud_expand_folds",
          title = "Buka Semua Lipatan",
          category = "Editor",
          keywords = "expand unfold",
        ) {
          activeTab?.let { editorController.expandAllFolds(it.fileId) }
        },
        WorkspaceCommandAction(
          id = "cloud_color_picker",
          title = "Pemilih Warna CSS",
          category = "Editor",
          keywords = "color picker hex rgb css",
        ) { colorPickerRequested = true },
        WorkspaceCommandAction(
          id = "cloud_open_problems",
          title = "Buka Panel Problems (${problems.size})",
          category = "Diagnostik",
          keywords = "problems errors warnings diagnostics",
        ) { openProblemsTab() },
        WorkspaceCommandAction(
          id = "cloud_close_other_tabs",
          title = "Tutup Tab Lain",
          category = "Tab",
          keywords = "close other tabs",
        ) {
          activeTab?.let { tab ->
            val otherDirty = state.openTabs.any { it.fileId != tab.fileId && it.isDirty }
            guardDirtyTransition(otherDirty, "Ada tab lain yang belum disimpan.") {
              viewModel.closeOtherEditorTabs(tab.fileId)
            }
          }
        },
        WorkspaceCommandAction(
          id = "cloud_reopen_closed_tab",
          title = "Buka Kembali Tab Ditutup",
          category = "Tab",
          shortcutHint = "Ctrl+Shift+T",
          keywords = "reopen closed tab undo close",
        ) { viewModel.reopenLastClosedTab() },
        WorkspaceCommandAction(
          id = "cloud_reload",
          title = "Muat Ulang Project",
          category = "Proyek",
          keywords = "reload refresh cloud",
        ) { state.activeProject?.let { viewModel.selectProject(it.id) } },
        WorkspaceCommandAction(
          id = "cloud_settings",
          title = "Pengaturan Workspace",
          category = "Editor",
          keywords = "settings font indent",
        ) { editorController.settingsDialogVisible = true },
      )
    CategorizedCommandPaletteDialog(
      commands = paletteCommands,
      onDismiss = viewModel::dismissCommandPalette,
    )
  }

  pendingDirtyAction?.let { action ->
    OcongAdaptiveDialog(
      onDismissRequest = {
        pendingDirtyAction = null
        pendingDirtyLabel = ""
      },
      title = "Perubahan Belum Disimpan",
      modifier = Modifier.testTag("unsaved_changes_dialog"),
      actions = {
        TextButton(
          onClick = {
            pendingDirtyAction = null
            pendingDirtyLabel = ""
          },
          modifier = Modifier.heightIn(min = 48.dp),
        ) { Text("Batal") }
        TextButton(
          onClick = {
            val next = action
            pendingDirtyAction = null
            pendingDirtyLabel = ""
            next()
          },
          modifier = Modifier.heightIn(min = 48.dp).testTag("unsaved_discard_button"),
        ) { Text("Buang Perubahan", color = ocongColors.danger) }
        Button(
          onClick = {
            val next = action
            state.openTabs.filter { it.isDirty }.forEach { viewModel.saveTab(it.fileId, autosave = false) }
            pendingDirtyAction = null
            pendingDirtyLabel = ""
            next()
          },
          modifier = Modifier.heightIn(min = 48.dp).testTag("unsaved_save_continue_button"),
        ) { Text("Simpan & Lanjut") }
      },
    ) {
      Text(
        text = pendingDirtyLabel.ifBlank { "Ada file dengan perubahan yang belum disimpan. Simpan sebelum melanjutkan?" },
        style = MaterialTheme.typography.bodyMedium,
        color = ocongColors.textSecondary,
      )
    }
  }

  if (activeTab == null && editorController.settingsDialogVisible) {
    WorkspaceEditorSettingsDialog(
      settings = editorController.settings,
      onChange = { editorController.settings = it },
      onDismiss = { editorController.settingsDialogVisible = false },
    )
  }
}

@Composable
internal fun OverlayExplorerDrawer(
  drawerWidth: androidx.compose.ui.unit.Dp,
  onDismiss: () -> Unit,
  content: @Composable () -> Unit,
) {
  val ocongColors = LocalOcongColors.current
  Box(modifier = Modifier.fillMaxSize()) {
    Box(
      modifier =
        Modifier
          .fillMaxSize()
          .background(Color.Black.copy(alpha = 0.45f))
          .clickable(
            interactionSource = remember { MutableInteractionSource() },
            indication = null,
            onClick = onDismiss,
          )
          .testTag("workspace_portrait_explorer_scrim"),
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
          .testTag("workspace_portrait_explorer_drawer"),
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
            text = "Explorer",
            style = MaterialTheme.typography.labelLarge,
            fontWeight = FontWeight.Bold,
            color = ocongColors.textPrimary,
          )
          IconButton(onClick = onDismiss, modifier = Modifier.size(44.dp)) {
            Icon(Icons.Filled.Close, contentDescription = "Tutup Explorer", tint = ocongColors.textPrimary)
          }
        }
        HorizontalDivider(color = ocongColors.ideBorder)
        Box(modifier = Modifier.weight(1f).fillMaxWidth()) {
          content()
        }
      }
    }
  }
}

@Composable
internal fun OverlayRightSheet(
  panelWidth: androidx.compose.ui.unit.Dp,
  onDismiss: () -> Unit,
  content: @Composable () -> Unit,
) {
  val ocongColors = LocalOcongColors.current
  Box(modifier = Modifier.fillMaxSize()) {
    Box(
      modifier =
        Modifier
          .fillMaxSize()
          .background(Color.Black.copy(alpha = 0.45f))
          .clickable(
            interactionSource = remember { MutableInteractionSource() },
            indication = null,
            onClick = onDismiss,
          )
          .testTag("workspace_overlay_right_scrim"),
    )
    Surface(
      color = ocongColors.ideBgCanvas,
      border = BorderStroke(1.dp, ocongColors.ideBorder),
      tonalElevation = 8.dp,
      modifier =
        Modifier
          .align(Alignment.CenterEnd)
          .width(panelWidth)
          .fillMaxHeight()
          .testTag("workspace_overlay_right_sheet"),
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
            text = "Workspace Panel",
            style = MaterialTheme.typography.labelLarge,
            fontWeight = FontWeight.Bold,
            color = ocongColors.textPrimary,
          )
          IconButton(onClick = onDismiss, modifier = Modifier.size(44.dp)) {
            Icon(Icons.Filled.Close, contentDescription = "Tutup Panel", tint = ocongColors.textPrimary)
          }
        }
        HorizontalDivider(color = ocongColors.ideBorder)
        Box(modifier = Modifier.weight(1f).fillMaxWidth()) {
          content()
        }
      }
    }
  }
}

@Composable
private fun CloudProjectListDialog(
  projects: List<ProjectDto>,
  activeProjectId: String?,
  onSelectProject: (String) -> Unit,
  onCreateNew: () -> Unit,
  onDismiss: () -> Unit,
) {
  val ocongColors = LocalOcongColors.current
  OcongAdaptiveDialog(
    onDismissRequest = onDismiss,
    title = "Daftar Cloud Project (${projects.size})",
    maxWidthLandscape = 680.dp,
    modifier = Modifier.testTag("cloud_project_list_dialog"),
    actions = {
      OutlinedButton(onClick = onCreateNew, modifier = Modifier.heightIn(min = 48.dp)) {
        Icon(Icons.Filled.Add, contentDescription = null, modifier = Modifier.size(16.dp))
        Spacer(modifier = Modifier.width(6.dp))
        Text("Project Baru")
      }
      TextButton(onClick = onDismiss, modifier = Modifier.heightIn(min = 48.dp)) { Text("Tutup") }
    },
  ) { spec ->
    if (projects.isEmpty()) {
      Text("Belum ada Cloud Project tersedia.", color = ocongColors.textSecondary)
    } else {
      LazyVerticalGrid(
        columns = GridCells.Fixed(if (spec.useTwoColumnForm) 2 else 1),
        verticalArrangement = Arrangement.spacedBy(8.dp),
        horizontalArrangement = Arrangement.spacedBy(8.dp),
        modifier = Modifier.weight(1f, fill = false).fillMaxWidth(),
      ) {
        items(projects, key = { it.id }) { proj ->
          val isCurrent = proj.id == activeProjectId
          Surface(
            onClick = { onSelectProject(proj.id) },
            shape = RoundedCornerShape(12.dp),
            color = if (isCurrent) ocongColors.indigoActiveBg else ocongColors.bgInput,
            border = BorderStroke(1.dp, if (isCurrent) ocongColors.accent else ocongColors.borderSubtle),
            modifier = Modifier.fillMaxWidth().heightIn(min = 64.dp),
          ) {
            Row(
              modifier = Modifier.padding(12.dp),
              verticalAlignment = Alignment.CenterVertically,
              horizontalArrangement = Arrangement.spacedBy(10.dp),
            ) {
              Icon(Icons.Filled.Cloud, contentDescription = null, tint = if (isCurrent) ocongColors.accent else ocongColors.textSecondary)
              Column(modifier = Modifier.weight(1f)) {
                Text(proj.name, fontWeight = FontWeight.Bold, color = ocongColors.textPrimary, maxLines = 1, overflow = TextOverflow.Ellipsis)
                Text("${proj.file_count} file · Entry: ${proj.entry_file}", style = MaterialTheme.typography.labelSmall, color = ocongColors.textSecondary, maxLines = 1, overflow = TextOverflow.Ellipsis)
              }
            }
          }
        }
      }
    }
  }
}

@Composable
private fun CloudWorkspaceLoginGate(
  onOpenLocalWorkspace: () -> Unit,
  modifier: Modifier = Modifier,
) {
  val ocongColors = LocalOcongColors.current
  BoxWithConstraints(
    modifier = modifier.fillMaxSize().background(ocongColors.bgMain).padding(16.dp).testTag("cloud_login_gate"),
    contentAlignment = Alignment.Center,
  ) {
    val isLandscape = maxWidth >= 600.dp && maxWidth > maxHeight
    Surface(
      shape = RoundedCornerShape(18.dp),
      color = ocongColors.bgElevated,
      border = BorderStroke(1.dp, ocongColors.border),
      modifier = Modifier.widthIn(max = if (isLandscape) 640.dp else 520.dp).fillMaxWidth(),
    ) {
      Column(
        modifier = Modifier.padding(20.dp).verticalScroll(rememberScrollState()),
        verticalArrangement = Arrangement.spacedBy(12.dp),
      ) {
        Row(
          verticalAlignment = Alignment.CenterVertically,
          horizontalArrangement = Arrangement.spacedBy(10.dp),
        ) {
          Icon(Icons.Filled.Cloud, contentDescription = null, tint = ocongColors.accent, modifier = Modifier.size(28.dp))
          Text(
            text = "Login Diperlukan untuk Cloud Workspace",
            style = MaterialTheme.typography.titleMedium,
            fontWeight = FontWeight.Bold,
            color = ocongColors.textPrimary,
          )
        }
        Text(
          text = "Masuk ke akun Chat Ocong (Free, Pro, atau Admin) untuk menyimpan project di cloud, atau gunakan Local Project untuk coding gratis secara offline.",
          style = MaterialTheme.typography.bodyMedium,
          color = ocongColors.textSecondary,
        )
        OutlinedButton(
          onClick = onOpenLocalWorkspace,
          modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp).testTag("cloud_gate_local_button"),
        ) {
          Icon(Icons.Filled.FolderOpen, contentDescription = null, modifier = Modifier.size(18.dp))
          Spacer(modifier = Modifier.width(8.dp))
          Text("Gunakan Local Project (Gratis & Offline)")
        }
      }
    }
  }
}
