package com.example.ui.workspace

import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.horizontalScroll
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
import androidx.compose.material.icons.filled.AutoAwesome
import androidx.compose.material.icons.filled.CloudUpload
import androidx.compose.material.icons.filled.Delete
import androidx.compose.material.icons.filled.Download
import androidx.compose.material.icons.filled.DriveFileRenameOutline
import androidx.compose.material.icons.filled.FolderOpen
import androidx.compose.material.icons.filled.FolderZip
import androidx.compose.material.icons.filled.Sync
import androidx.compose.material.icons.filled.Terminal
import androidx.compose.material.icons.filled.Tune
import androidx.compose.material.icons.filled.ViewSidebar
import androidx.compose.material.icons.filled.Warning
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
import com.example.core.workspace.analyzeWorkspaceDiagnostics
import com.example.data.local.db.LocalProjectEntity
import com.example.ui.adaptive.OcongAdaptiveDialog
import com.example.ui.adaptive.rememberAdaptiveLayoutSpec
import com.example.ui.theme.LocalOcongColors
import com.example.ui.theme.OcongPlaceholderText
import kotlinx.coroutines.delay

@Composable
fun LocalWorkspaceScreen(
  state: LocalWorkspaceUiState,
  isOnline: Boolean,
  isProOrAdmin: Boolean,
  isLoggedIn: Boolean,
  viewModel: LocalWorkspaceViewModel,
  onAskAiWithFile: (projectId: String, filePath: String) -> Unit,
  onSyncedToCloud: (cloudProjectId: String) -> Unit,
  modifier: Modifier = Modifier,
  isFullscreen: Boolean? = null,
  onFullscreenChange: ((Boolean) -> Unit)? = null,
) {
  val ocongColors = LocalOcongColors.current
  val context = LocalContext.current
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
  var deleteProjectDialogOpen by remember { mutableStateOf(false) }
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

  val zipPickerLauncher =
    rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()) { uri ->
      if (uri != null) {
        viewModel.prepareImportZip(uri)
      }
    }

  val safOpenFolderLauncher =
    rememberLauncherForActivityResult(ActivityResultContracts.OpenDocumentTree()) { uri ->
      if (uri != null) {
        viewModel.openSafFolderAsProject(uri)
      }
    }

  val safRelinkLauncher =
    rememberLauncherForActivityResult(ActivityResultContracts.OpenDocumentTree()) { uri ->
      if (uri != null) {
        viewModel.relinkSafFolder(uri)
      }
    }

  val safExportFolderLauncher =
    rememberLauncherForActivityResult(ActivityResultContracts.OpenDocumentTree()) { uri ->
      if (uri != null) {
        viewModel.exportActiveProjectToSafTree(uri)
      }
    }

  var exportChoiceOpen by remember { mutableStateOf(false) }
  val exportZipSafLauncher =
    rememberLauncherForActivityResult(ActivityResultContracts.CreateDocument("application/zip")) { uri ->
      if (uri != null) {
        viewModel.exportZipToUri(uri)
      }
    }
  val launchExportZipSaf: () -> Unit = {
    val safeName =
      (state.activeProject?.name ?: "project")
        .replace(Regex("[^a-zA-Z0-9_-]"), "_")
        .ifBlank { "project" }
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
          path = f.relativePath,
          language = f.language,
          sizeBytes = f.sizeBytes,
          dirty = f.id in dirtyIds || f.dirty,
        )
      }
    }
  val activeTab = state.openTabs.firstOrNull { it.fileId == state.activeTabFileId }
  val problems =
    remember(state.previewEntries) {
      analyzeWorkspaceDiagnostics(state.previewEntries)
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
        viewModel.selectPane(LocalPaneTab.PREVIEW)
      }
      layoutMode == WorkspaceLayoutMode.EDITOR_ONLY -> editorOverlayRightOpen = true
      layoutMode == WorkspaceLayoutMode.PREVIEW_ONLY -> setLayoutMode(WorkspaceLayoutMode.SPLIT_VIEW)
      else -> {
        showLandscapeRightPanel = true
        viewModel.selectPane(LocalPaneTab.PREVIEW)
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
        .testTag("local_workspace_screen"),
  ) {
    val spec = rememberAdaptiveLayoutSpec(maxWidth, maxHeight)
    val isCompactHeight = spec.isShortHeight
    val useLandscapeFullscreen = maxWidth >= 600.dp && maxWidth > maxHeight

    val hasAnyDialog =
      projectListModalOpen ||
        createDialogOpen ||
        renameDialogOpen ||
        deleteProjectDialogOpen ||
        state.versionDialogPath != null ||
        state.isSearchDialogVisible ||
        state.isMemoryDialogVisible ||
        state.isCommandPaletteOpen ||
        state.pendingZipImport != null ||
        state.zipImportProgress.isActive ||
        exportChoiceOpen ||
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
          (!effectiveFullscreen && useLandscapeFullscreen && showLandscapeRightPanel) ||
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
        deleteProjectDialogOpen -> deleteProjectDialogOpen = false
        state.zipImportProgress.isActive -> viewModel.cancelZipImport()
        state.pendingZipImport != null -> viewModel.dismissPendingZipImport()
        exportChoiceOpen -> exportChoiceOpen = false
        state.isCommandPaletteOpen -> viewModel.dismissCommandPalette()
        state.isMemoryDialogVisible -> viewModel.dismissMemoryDialog()
        state.versionDialogPath != null -> viewModel.dismissVersionHistory()
        state.isSearchDialogVisible -> viewModel.dismissSearchDialog()
        fullscreenProjectMenuOpen -> fullscreenProjectMenuOpen = false
        fullscreenOverflowMenuOpen -> fullscreenOverflowMenuOpen = false
        fullscreenExplorerOpen -> fullscreenExplorerOpen = false
        fullscreenTerminalOpen -> fullscreenTerminalOpen = false
        portraitOverlayExplorerOpen -> portraitOverlayExplorerOpen = false
        editorOverlayRightOpen -> editorOverlayRightOpen = false
        effectiveFullscreen && useLandscapeFullscreen && landscapeRightPanelMode != "NONE" -> {
          landscapeRightPanelMode = "NONE"
        }
        effectiveFullscreen && !useLandscapeFullscreen && (state.activePane != LocalPaneTab.EDITOR || rightTab != WorkspaceRightTab.PREVIEW) -> {
          viewModel.selectPane(LocalPaneTab.EDITOR)
          rightTab = WorkspaceRightTab.PREVIEW
        }
        effectiveFullscreen -> setFullscreen(false)
        !effectiveFullscreen && useLandscapeFullscreen && showLandscapeRightPanel -> {
          showLandscapeRightPanel = false
        }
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
        entryFilePath = state.activeProject?.entryFile.orEmpty(),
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
        projectEntries = state.previewEntries,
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
        isEntryFile = activeTab != null && activeTab.path == activeProj?.entryFile,
        onSetEntryFile = viewModel::setEntryFile,
        onCopyWholeFile = { tab -> viewModel.notifyToast("${tab.path} disalin ke clipboard.") },
        onDownloadActiveFile = triggerDownloadActiveFile,
        projectFiles = state.previewEntries,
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
            viewModel.selectPane(LocalPaneTab.EDITOR)
          }
        },
        modifier = prMod,
      )
    }

    val renderPreview: @Composable (Modifier) -> Unit = { pvMod ->
      WorkspacePreviewPane(
        files = state.previewEntries,
        entryFilePath = state.activeProject?.entryFile ?: "index.html",
        phpRuntime = null,
        consoleLogs = state.consoleLogs,
        onSelectEntryFile = viewModel::setEntryFile,
        onRunPhpPreview = null,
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

    val renderLocalAgentPanel: @Composable (Modifier) -> Unit = { agMod ->
      LocalAgenticInfoPanel(
        isLoggedIn = isLoggedIn,
        isOnline = isOnline,
        isSyncingCloud = state.isSyncingCloud,
        onSyncToCloud = { viewModel.pushActiveProjectToCloud(onSyncedToCloud) },
        onSwitchToChat = { rightTab = WorkspaceRightTab.CHAT },
        modifier = agMod,
      )
    }

    val renderProjectChat: @Composable (Modifier) -> Unit = { chMod ->
      WorkspaceProjectChatPanel(
        projectId = state.activeProject?.id.orEmpty(),
        projectName = state.activeProject?.name.orEmpty(),
        activeFilePath = activeTab?.path ?: state.activeProject?.entryFile.orEmpty(),
        activeFileContent = activeTab?.content.orEmpty(),
        onAskAiFullChat = onAskAiWithFile,
        modifier = chMod,
      )
    }

    if (effectiveFullscreen && state.activeProject != null) {
      val activeProj = state.activeProject
      val portraitTabName =
        when {
          state.activePane == LocalPaneTab.PREVIEW && rightTab == WorkspaceRightTab.CHAT -> "CHAT"
          state.activePane == LocalPaneTab.PREVIEW && rightTab == WorkspaceRightTab.AGENT -> "AGENT"
          state.activePane == LocalPaneTab.PREVIEW && rightTab == WorkspaceRightTab.PROBLEMS -> "PROBLEMS"
          state.activePane == LocalPaneTab.PREVIEW -> "PREVIEW"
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
              viewModel.selectPane(LocalPaneTab.PREVIEW)
            }
            "AGENT" -> {
              rightTab = WorkspaceRightTab.AGENT
              viewModel.selectPane(LocalPaneTab.PREVIEW)
            }
            "CHAT" -> {
              rightTab = WorkspaceRightTab.CHAT
              viewModel.selectPane(LocalPaneTab.PREVIEW)
            }
            "PROBLEMS" -> {
              rightTab = WorkspaceRightTab.PROBLEMS
              viewModel.selectPane(LocalPaneTab.PREVIEW)
            }
            else -> viewModel.selectPane(LocalPaneTab.EDITOR)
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
              text = { Text("${proj.name} (${proj.storageMode})") },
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
            onClick = {
              closeMenu()
              renameDraft = activeProj.name
              renameDialogOpen = true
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
            text = { Text("Impor ZIP") },
            leadingIcon = { Icon(Icons.Filled.FolderZip, contentDescription = null) },
            onClick = {
              closeMenu()
              zipPickerLauncher.launch(arrayOf("application/zip", "application/x-zip-compressed"))
            },
          )
          DropdownMenuItem(
            text = { Text("Export ZIP") },
            leadingIcon = { Icon(Icons.Filled.Download, contentDescription = null) },
            onClick = {
              closeMenu()
              exportChoiceOpen = true
            },
          )
          DropdownMenuItem(
            text = { Text("Buka Folder Perangkat (SAF)") },
            leadingIcon = { Icon(Icons.Filled.FolderOpen, contentDescription = null) },
            onClick = {
              closeMenu()
              safOpenFolderLauncher.launch(null)
            },
          )
          DropdownMenuItem(
            text = { Text("Ekspor ke Folder (SAF)") },
            leadingIcon = { Icon(Icons.Filled.FolderOpen, contentDescription = null) },
            onClick = {
              closeMenu()
              safExportFolderLauncher.launch(null)
            },
          )
          if (activeProj.storageMode == "SAF") {
            DropdownMenuItem(
              text = { Text("Sinkronkan dari Folder SAF") },
              leadingIcon = { Icon(Icons.Filled.Sync, contentDescription = null) },
              enabled = !state.isSafBusy,
              onClick = {
                closeMenu()
                viewModel.syncActiveProjectFromSaf()
              },
            )
          }
          if (isLoggedIn && isOnline) {
            DropdownMenuItem(
              text = { Text("Sinkronkan ke Cloud") },
              leadingIcon = { Icon(Icons.Filled.CloudUpload, contentDescription = null, tint = ocongColors.emerald) },
              enabled = !state.isSyncingCloud,
              onClick = {
                closeMenu()
                viewModel.pushActiveProjectToCloud(onSyncedToCloud)
              },
            )
          }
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
            onClick = {
              closeMenu()
              deleteProjectDialogOpen = true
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
            entryFilePath = activeProj.entryFile,
            filePaths = state.files.map { it.relativePath },
            phpRuntime = null,
            onRunPreview = {
              if (useLandscapeFullscreen) landscapeRightPanelMode = "PREVIEW"
              else {
                rightTab = WorkspaceRightTab.PREVIEW
                viewModel.selectPane(LocalPaneTab.PREVIEW)
              }
            },
            onSelectEntryFile = viewModel::setEntryFile,
            onLogMessage = viewModel::addConsoleLog,
            onClearLogs = viewModel::clearConsoleLogs,
            onClose = onClose,
          )
        },
        agentContent = { renderLocalAgentPanel(Modifier.fillMaxSize()) },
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
          onDeleteProject = { deleteProjectDialogOpen = true },
          onImportZip = {
            zipPickerLauncher.launch(arrayOf("application/zip", "application/x-zip-compressed"))
          },
          onExportZip = { exportChoiceOpen = true },
          onLivePreviewClick = {
            rightTab = WorkspaceRightTab.PREVIEW
            if (layoutMode == WorkspaceLayoutMode.EDITOR_ONLY) {
              setLayoutMode(WorkspaceLayoutMode.PREVIEW_ONLY)
            } else {
              viewModel.selectPane(LocalPaneTab.PREVIEW)
              if (useLandscapeFullscreen) showLandscapeRightPanel = true
            }
          },
          onOpenWorkspaceSettings = { editorController.settingsDialogVisible = true },
          onOpenCommandPalette = viewModel::openCommandPalette,
          onOpenNavigationDrawer = fullscreenBridge?.onOpenNavigationDrawer,
          onBackToChat = fullscreenBridge?.onBackToChat,
          isBusy = state.isSaving || state.isSyncingCloud || state.isZipBusy || state.isSafBusy,
          projectPickerTestTag = "local_project_list_button",
          extraMenuItems = { closeMenu ->
            HorizontalDivider(color = ocongColors.borderSubtle)
            DropdownMenuItem(
              text = { Text("Buka Folder Perangkat (SAF)") },
              leadingIcon = { Icon(Icons.Filled.FolderOpen, contentDescription = null) },
              onClick = {
                closeMenu()
                safOpenFolderLauncher.launch(null)
              },
            )
            if (state.activeProject != null) {
              DropdownMenuItem(
                text = { Text("Ekspor ke Folder (SAF)") },
                leadingIcon = { Icon(Icons.Filled.FolderOpen, contentDescription = null) },
                onClick = {
                  closeMenu()
                  safExportFolderLauncher.launch(null)
                },
              )
              if (state.activeProject.storageMode == "SAF") {
                DropdownMenuItem(
                  text = { Text("Sinkronkan dari Folder SAF") },
                  leadingIcon = { Icon(Icons.Filled.Sync, contentDescription = null) },
                  enabled = !state.isSafBusy,
                  onClick = {
                    closeMenu()
                    viewModel.syncActiveProjectFromSaf()
                  },
                )
              }
            }
            if (isLoggedIn && isOnline && state.activeProject != null) {
              DropdownMenuItem(
                text = { Text("Sinkronkan ke Cloud") },
                leadingIcon = { Icon(Icons.Filled.CloudUpload, contentDescription = null, tint = ocongColors.emerald) },
                enabled = !state.isSyncingCloud,
                onClick = {
                  closeMenu()
                  viewModel.pushActiveProjectToCloud(onSyncedToCloud)
                },
              )
            }
          },
        )

        if (state.isZipBusy || state.isSafBusy) {
          LinearProgressIndicator(
            modifier = Modifier.fillMaxWidth().testTag("local_workspace_progress"),
            color = ocongColors.accent,
          )
        }

        if (state.safPermissionMissing && state.activeProject?.storageMode == "SAF") {
          Surface(
            color = ocongColors.warningBg,
            modifier = Modifier.fillMaxWidth().testTag("saf_permission_missing_banner"),
          ) {
            Row(
              modifier = Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 6.dp),
              verticalAlignment = Alignment.CenterVertically,
              horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
              Icon(Icons.Filled.Warning, contentDescription = null, tint = ocongColors.warning, modifier = Modifier.size(18.dp))
              Text(
                text = "Izin akses folder SAF tidak tersedia atau dicabut oleh sistem. Pulihkan akses folder agar sinkronisasi langsung bekerja kembali.",
                style = MaterialTheme.typography.labelSmall,
                color = ocongColors.warning,
                modifier = Modifier.weight(1f),
              )
              Button(
                onClick = { safRelinkLauncher.launch(null) },
                contentPadding = PaddingValues(horizontal = 12.dp, vertical = 4.dp),
                modifier = Modifier.heightIn(min = 40.dp).testTag("saf_relink_button"),
              ) {
                Text("Pulihkan Akses Folder", style = MaterialTheme.typography.labelSmall)
              }
            }
          }
        }

        if (state.activeProject == null) {
          LocalProjectDirectoryEmptyOrGrid(
            projects = state.projects,
            isTwoColumn = spec.useTwoColumnForm,
            onSelectProject = viewModel::selectProject,
            onCreateProject = {
              newName = ""
              newDesc = ""
              newTemplate = "web"
              createDialogOpen = true
            },
            onOpenSafFolder = { safOpenFolderLauncher.launch(null) },
            modifier = Modifier.weight(1f).fillMaxWidth(),
          )
        } else {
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
                    renderEditor(Modifier.weight(1f).fillMaxWidth().testTag("local_editor_pane_host"))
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
                        previewContent = { renderPreview(Modifier.fillMaxSize().testTag("local_preview_pane_host")) },
                        agentContent = { renderLocalAgentPanel(Modifier.fillMaxSize()) },
                        chatContent = { renderProjectChat(Modifier.fillMaxSize()) },
                        problemsContent = { renderProblems(Modifier.fillMaxSize()) },
                        problemCount = problems.size,
                        modifier = Modifier.fillMaxSize(),
                      )
                    }
                  }
                }
              }

              WorkspaceLayoutMode.PREVIEW_ONLY -> {
                Box(modifier = Modifier.fillMaxSize().testTag("workspace_preview_only_layout")) {
                  renderPreview(Modifier.fillMaxSize().testTag("local_preview_pane_host"))
                }
              }

              WorkspaceLayoutMode.SPLIT_VIEW, WorkspaceLayoutMode.FOCUS_MODE -> {
                when {
                  // Expanded / Tablet (>= 880dp): 3 Resizable Columns (Explorer | Editor | Live Preview / Agent / Chat)
                  paneSpec.showIdeThreePane -> {
                    val maxExp = (bodyWidth * 0.32f).coerceAtLeast(180.dp)
                    val clampedExp = explorerWidthDp.dp.coerceIn(170.dp, maxExp)
                    val maxRight = (bodyWidth * 0.45f).coerceAtLeast(240.dp)
                    val clampedRight = rightPanelWidthDp.dp.coerceIn(220.dp, maxRight)

                    Row(modifier = Modifier.fillMaxSize().testTag("local_three_pane_layout")) {
                      if (showSideExplorer) {
                        renderExplorer({}, Modifier.width(clampedExp).fillMaxHeight().testTag("local_side_explorer_pane"))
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
                            modifier = Modifier.size(40.dp).testTag("local_toggle_explorer_button"),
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
                        renderEditor(Modifier.weight(1f).fillMaxWidth().testTag("local_editor_pane_host"))
                      }
                      WorkspaceResizableDivider(
                        testTag = "workspace_split_right_resize",
                        onDragDeltaDp = { delta ->
                          rightPanelWidthDp = (rightPanelWidthDp - delta).coerceIn(220f, maxRight.value)
                        },
                      )
                      WorkspaceRightPanel(
                        activeTab = rightTab,
                        onSelectTab = { rightTab = it },
                        previewContent = { renderPreview(Modifier.fillMaxSize().testTag("local_preview_pane_host")) },
                        agentContent = { renderLocalAgentPanel(Modifier.fillMaxSize()) },
                        chatContent = { renderProjectChat(Modifier.fillMaxSize()) },
                        problemsContent = { renderProblems(Modifier.fillMaxSize()) },
                        problemCount = problems.size,
                        modifier = Modifier.width(clampedRight).fillMaxHeight(),
                      )
                    }
                  }

                  // Phone Landscape (600dp .. 879dp): Resizable Left Explorer + Maximized Center Editor + Toggleable Side Right Panel
                  paneSpec.showIdeTwoPane -> {
                    val maxExp = (bodyWidth * 0.30f).coerceAtLeast(164.dp)
                    val explorerW = explorerWidthDp.dp.coerceIn(160.dp, maxExp)

                    Column(modifier = Modifier.fillMaxSize().testTag("local_two_pane_landscape_layout")) {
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
                          modifier = Modifier.heightIn(min = 40.dp).testTag(LocalPaneTab.EXPLORER.tag),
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

                        val isEditorSelected = !showLandscapeRightPanel && state.activePane != LocalPaneTab.PREVIEW
                        Surface(
                          onClick = {
                            showLandscapeRightPanel = false
                            viewModel.selectPane(LocalPaneTab.EDITOR)
                          },
                          shape = RoundedCornerShape(8.dp),
                          color = if (isEditorSelected) ocongColors.indigoActiveBg else ocongColors.ideBgPanel,
                          border = BorderStroke(1.dp, if (isEditorSelected) ocongColors.accent else ocongColors.ideBorder),
                          modifier = Modifier.heightIn(min = 40.dp).testTag(LocalPaneTab.EDITOR.tag),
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
                          Triple(WorkspaceRightTab.PREVIEW, LocalPaneTab.PREVIEW.tag, "Preview"),
                          Triple(WorkspaceRightTab.AGENT, "local_tab_agent", "Agent AI"),
                          Triple(WorkspaceRightTab.CHAT, WorkspaceRightTab.CHAT.tag, "Project Chat"),
                          Triple(
                            WorkspaceRightTab.PROBLEMS,
                            WorkspaceRightTab.PROBLEMS.tag,
                            if (problems.isNotEmpty()) "Problems (${problems.size})" else "Problems",
                          ),
                        ).forEach { (tab, tag, label) ->
                          val isSelected = showLandscapeRightPanel && rightTab == tab
                          Surface(
                            onClick = {
                              if (showLandscapeRightPanel && rightTab == tab) {
                                showLandscapeRightPanel = false
                                viewModel.selectPane(LocalPaneTab.EDITOR)
                              } else {
                                rightTab = tab
                                showLandscapeRightPanel = true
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
                              if (state.activePane != LocalPaneTab.EDITOR) {
                                viewModel.selectPane(LocalPaneTab.EDITOR)
                              }
                            },
                            Modifier.width(explorerW).fillMaxHeight().testTag("local_side_explorer_pane"),
                          )
                          WorkspaceResizableDivider(
                            testTag = "workspace_landscape_explorer_resize",
                            onDragDeltaDp = { delta ->
                              explorerWidthDp = (explorerWidthDp + delta).coerceIn(160f, maxExp.value)
                            },
                          )
                        }

                        renderEditor(Modifier.weight(1f).fillMaxHeight().testTag("local_editor_pane_host"))

                        if (showLandscapeRightPanel) {
                          val sidePreviewW = (bodyWidth * 0.42f).coerceIn(240.dp, 360.dp)
                          VerticalDivider(color = ocongColors.ideBorder)
                          Box(modifier = Modifier.width(sidePreviewW).fillMaxHeight()) {
                            when (rightTab) {
                              WorkspaceRightTab.PREVIEW -> renderPreview(Modifier.fillMaxSize().testTag("local_preview_pane_host"))
                              WorkspaceRightTab.AGENT -> renderLocalAgentPanel(Modifier.fillMaxSize())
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
                    val isRightActive = state.activePane == LocalPaneTab.PREVIEW
                    Column(modifier = Modifier.fillMaxSize().testTag("local_compact_tab_layout")) {
                      Row(
                        modifier =
                          Modifier
                            .fillMaxWidth()
                            .background(ocongColors.ideBgHeader)
                            .horizontalScroll(rememberScrollState())
                            .padding(horizontal = 8.dp, vertical = if (isCompactHeight) 2.dp else 4.dp),
                        horizontalArrangement = Arrangement.spacedBy(6.dp),
                      ) {
                        Surface(
                          onClick = { portraitOverlayExplorerOpen = !portraitOverlayExplorerOpen },
                          shape = RoundedCornerShape(8.dp),
                          color = if (portraitOverlayExplorerOpen) ocongColors.indigoActiveBg else ocongColors.ideBgPanel,
                          border = BorderStroke(1.dp, if (portraitOverlayExplorerOpen) ocongColors.accent else ocongColors.ideBorder),
                          modifier = Modifier.heightIn(min = 40.dp).testTag(LocalPaneTab.EXPLORER.tag),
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

                        val editorSelected = !isRightActive && !portraitOverlayExplorerOpen
                        Surface(
                          onClick = {
                            portraitOverlayExplorerOpen = false
                            viewModel.selectPane(LocalPaneTab.EDITOR)
                          },
                          shape = RoundedCornerShape(8.dp),
                          color = if (editorSelected) ocongColors.indigoActiveBg else ocongColors.ideBgPanel,
                          border = BorderStroke(1.dp, if (editorSelected) ocongColors.accent else ocongColors.ideBorder),
                          modifier = Modifier.heightIn(min = 40.dp).testTag(LocalPaneTab.EDITOR.tag),
                        ) {
                          Box(contentAlignment = Alignment.Center, modifier = Modifier.padding(horizontal = 12.dp)) {
                            Text("Editor", style = MaterialTheme.typography.labelMedium, fontWeight = if (editorSelected) FontWeight.Bold else FontWeight.Medium, color = ocongColors.textPrimary)
                          }
                        }

                        val previewSelected = isRightActive && rightTab == WorkspaceRightTab.PREVIEW
                        Surface(
                          onClick = {
                            portraitOverlayExplorerOpen = false
                            rightTab = WorkspaceRightTab.PREVIEW
                            viewModel.selectPane(LocalPaneTab.PREVIEW)
                          },
                          shape = RoundedCornerShape(8.dp),
                          color = if (previewSelected) ocongColors.indigoActiveBg else ocongColors.ideBgPanel,
                          border = BorderStroke(1.dp, if (previewSelected) ocongColors.accent else ocongColors.ideBorder),
                          modifier = Modifier.heightIn(min = 40.dp).testTag(LocalPaneTab.PREVIEW.tag),
                        ) {
                          Box(contentAlignment = Alignment.Center, modifier = Modifier.padding(horizontal = 10.dp)) {
                            Text("Preview", style = MaterialTheme.typography.labelMedium, fontWeight = if (previewSelected) FontWeight.Bold else FontWeight.Medium, color = ocongColors.textPrimary)
                          }
                        }

                        val agentSelected = isRightActive && rightTab == WorkspaceRightTab.AGENT
                        Surface(
                          onClick = {
                            portraitOverlayExplorerOpen = false
                            rightTab = WorkspaceRightTab.AGENT
                            viewModel.selectPane(LocalPaneTab.PREVIEW)
                          },
                          shape = RoundedCornerShape(8.dp),
                          color = if (agentSelected) ocongColors.indigoActiveBg else ocongColors.ideBgPanel,
                          border = BorderStroke(1.dp, if (agentSelected) ocongColors.accent else ocongColors.ideBorder),
                          modifier = Modifier.heightIn(min = 40.dp).testTag("local_tab_agent"),
                        ) {
                          Box(contentAlignment = Alignment.Center, modifier = Modifier.padding(horizontal = 10.dp)) {
                            Text("Agent AI", style = MaterialTheme.typography.labelMedium, fontWeight = if (agentSelected) FontWeight.Bold else FontWeight.Medium, color = ocongColors.textPrimary)
                          }
                        }

                        val chatSelected = isRightActive && rightTab == WorkspaceRightTab.CHAT
                        Surface(
                          onClick = {
                            portraitOverlayExplorerOpen = false
                            rightTab = WorkspaceRightTab.CHAT
                            viewModel.selectPane(LocalPaneTab.PREVIEW)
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

                        val problemsSelected = isRightActive && rightTab == WorkspaceRightTab.PROBLEMS
                        Surface(
                          onClick = {
                            portraitOverlayExplorerOpen = false
                            rightTab = WorkspaceRightTab.PROBLEMS
                            viewModel.selectPane(LocalPaneTab.PREVIEW)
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
                          isRightActive && rightTab == WorkspaceRightTab.AGENT -> renderLocalAgentPanel(Modifier.fillMaxSize())
                          isRightActive && rightTab == WorkspaceRightTab.CHAT -> renderProjectChat(Modifier.fillMaxSize())
                          isRightActive && rightTab == WorkspaceRightTab.PROBLEMS -> renderProblems(Modifier.fillMaxSize())
                          isRightActive -> renderPreview(Modifier.fillMaxSize().testTag("local_preview_pane_host"))
                          else -> renderEditor(Modifier.fillMaxSize().testTag("local_editor_pane_host"))
                        }

                        if (portraitOverlayExplorerOpen) {
                          OverlayExplorerDrawer(
                            drawerWidth = (bodyWidth * 0.80f).coerceIn(230.dp, 310.dp),
                            onDismiss = { portraitOverlayExplorerOpen = false },
                          ) {
                            renderExplorer(
                              {
                                portraitOverlayExplorerOpen = false
                                viewModel.selectPane(LocalPaneTab.EDITOR)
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

    state.toastMessage?.let { msg ->
      Surface(
        shape = RoundedCornerShape(999.dp),
        color = ocongColors.bgElevated,
        border = BorderStroke(1.dp, ocongColors.border),
        modifier = Modifier.align(Alignment.BottomCenter).padding(16.dp).testTag("local_toast_banner"),
      ) {
        Text(msg, style = MaterialTheme.typography.labelMedium, color = ocongColors.textPrimary, modifier = Modifier.padding(horizontal = 16.dp, vertical = 10.dp))
      }
    }
  }

  if (projectListModalOpen) {
    LocalProjectListDialog(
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
      onOpenSafFolder = {
        projectListModalOpen = false
        safOpenFolderLauncher.launch(null)
      },
      onDismiss = { projectListModalOpen = false },
    )
  }

  if (createDialogOpen) {
    OcongAdaptiveDialog(
      onDismissRequest = { createDialogOpen = false },
      title = "Buat Project Lokal Baru",
      actions = {
        TextButton(onClick = { createDialogOpen = false }, modifier = Modifier.heightIn(min = 48.dp)) { Text("Batal") }
        Button(
          onClick = {
            viewModel.createProject(newName, newDesc, newTemplate)
            createDialogOpen = false
          },
          enabled = newName.isNotBlank(),
          modifier = Modifier.heightIn(min = 48.dp).testTag("local_create_confirm_button"),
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
          modifier = Modifier.fillMaxWidth().testTag("local_create_name_input"),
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
          listOf("web" to "Web HTML", "node" to "Node.js", "empty" to "Kosong").forEach { (key, lbl) ->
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
      title = "Ubah Nama Project Lokal",
      actions = {
        TextButton(onClick = { renameDialogOpen = false }, modifier = Modifier.heightIn(min = 48.dp)) { Text("Batal") }
        Button(
          onClick = {
            viewModel.renameProject(state.activeProject.id, renameDraft)
            renameDialogOpen = false
          },
          enabled = renameDraft.isNotBlank(),
          modifier = Modifier.heightIn(min = 48.dp).testTag("local_rename_confirm_button"),
        ) { Text("Simpan") }
      },
    ) {
      OutlinedTextField(
        value = renameDraft,
        onValueChange = { renameDraft = it },
        label = { Text("Nama Project Baru") },
        placeholder = { OcongPlaceholderText(stringResource(R.string.placeholder_project_rename)) },
        singleLine = true,
        modifier = Modifier.fillMaxWidth().testTag("local_rename_input"),
      )
    }
  }

  if (deleteProjectDialogOpen && state.activeProject != null) {
    OcongAdaptiveDialog(
      onDismissRequest = { deleteProjectDialogOpen = false },
      title = "Hapus Project Lokal?",
      actions = {
        TextButton(onClick = { deleteProjectDialogOpen = false }, modifier = Modifier.heightIn(min = 48.dp)) { Text("Batal") }
        Button(
          onClick = {
            viewModel.deleteProject(state.activeProject.id)
            deleteProjectDialogOpen = false
          },
          colors = ButtonDefaults.buttonColors(containerColor = ocongColors.danger),
          modifier = Modifier.heightIn(min = 48.dp),
        ) { Text("Hapus") }
      },
    ) {
      Text(
        "Semua file di \"${state.activeProject.name}\" pada perangkat akan dihapus permanen.",
        color = ocongColors.textSecondary,
      )
    }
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
      isLoading = false,
      onQueryChange = viewModel::onSearchQueryChange,
      onSelectFilePath = viewModel::openFileByPath,
      onDismiss = viewModel::dismissSearchDialog,
    )
  }

  state.pendingZipImport?.let { pending ->
    ZipImportConfirmDialog(
      report = pending.report,
      onConfirm = viewModel::confirmPendingZipImport,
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
      onShareSheet = { viewModel.exportZip() },
      onDismiss = { exportChoiceOpen = false },
    )
  }

  if (state.isMemoryDialogVisible) {
    ProjectMemoryEditorDialog(
      initial = state.projectMemory,
      onSave = { updated ->
        viewModel.saveProjectMemory(updated)
        viewModel.dismissMemoryDialog()
      },
      onDismiss = viewModel::dismissMemoryDialog,
    )
  }

  if (state.isCommandPaletteOpen) {
    val paletteCommands =
      buildList {
        add(
          WorkspaceCommandAction(
            id = "local_save_active",
            title = "Simpan File Aktif",
            category = "Editor",
            shortcutHint = "Ctrl+S",
            keywords = "save tab file",
          ) { activeTab?.let { viewModel.saveTab(it.fileId, false) } },
        )
        add(
          WorkspaceCommandAction(
            id = "local_save_all",
            title = "Simpan Semua File",
            category = "Editor",
            keywords = "save all dirty",
          ) { state.openTabs.filter { it.isDirty }.forEach { viewModel.saveTab(it.fileId, false) } },
        )
        add(
          WorkspaceCommandAction(
            id = "local_toggle_autosave",
            title = if (state.autosaveEnabled) "Matikan Autosave" else "Aktifkan Autosave",
            category = "Editor",
            keywords = "autosave otomatis",
          ) { viewModel.toggleAutosave() },
        )
        add(
          WorkspaceCommandAction(
            id = "local_run_preview",
            title = "Jalankan Live Preview",
            category = "Preview",
            shortcutHint = "F5",
            keywords = "run web preview",
          ) {
            rightTab = WorkspaceRightTab.PREVIEW
            if (layoutMode == WorkspaceLayoutMode.EDITOR_ONLY) {
              setLayoutMode(WorkspaceLayoutMode.PREVIEW_ONLY)
            } else {
              viewModel.selectPane(LocalPaneTab.PREVIEW)
              showLandscapeRightPanel = true
            }
          },
        )
        add(
          WorkspaceCommandAction(
            id = "local_layout_focus",
            title = "Mode Focus / Fullscreen",
            category = "Tampilan",
            shortcutHint = "F11",
            keywords = "focus fullscreen zen",
          ) { setFullscreen(!effectiveFullscreen) },
        )
        add(
          WorkspaceCommandAction(
            id = "local_layout_split",
            title = "Mode Split View",
            category = "Tampilan",
            keywords = "split layout",
          ) { setLayoutMode(WorkspaceLayoutMode.SPLIT_VIEW) },
        )
        add(
          WorkspaceCommandAction(
            id = "local_layout_editor",
            title = "Mode Editor Saja",
            category = "Tampilan",
            keywords = "editor only",
          ) { setLayoutMode(WorkspaceLayoutMode.EDITOR_ONLY) },
        )
        add(
          WorkspaceCommandAction(
            id = "local_layout_preview",
            title = "Mode Preview Saja",
            category = "Tampilan",
            keywords = "preview only",
          ) { setLayoutMode(WorkspaceLayoutMode.PREVIEW_ONLY) },
        )
        add(
          WorkspaceCommandAction(
            id = "local_toggle_explorer",
            title = "Tampilkan / Sembunyikan Explorer",
            category = "Navigasi",
            keywords = "explorer files sidebar",
          ) { showSideExplorer = !showSideExplorer },
        )
        add(
          WorkspaceCommandAction(
            id = "local_search",
            title = "Cari Simbol & Kode",
            category = "Navigasi",
            shortcutHint = "Ctrl+Shift+F",
            keywords = "search symbol code",
          ) { viewModel.openSearchDialog() },
        )
        add(
          WorkspaceCommandAction(
            id = "local_memory",
            title = "Memory Project",
            category = "Proyek",
            keywords = "memory context",
          ) { viewModel.openMemoryDialog() },
        )
        add(
          WorkspaceCommandAction(
            id = "local_open_agent",
            title = "Buka Panel Agent / Sync",
            category = "AI",
            keywords = "agent sync",
          ) {
            rightTab = WorkspaceRightTab.AGENT
            viewModel.selectPane(LocalPaneTab.PREVIEW)
          },
        )
        add(
          WorkspaceCommandAction(
            id = "local_open_chat",
            title = "Buka Project Chat",
            category = "AI",
            keywords = "chat ai",
          ) {
            rightTab = WorkspaceRightTab.CHAT
            viewModel.selectPane(LocalPaneTab.PREVIEW)
          },
        )
        add(
          WorkspaceCommandAction(
            id = "local_import_zip",
            title = "Impor Arsip ZIP",
            category = "Arsip",
            keywords = "import zip archive",
          ) { zipPickerLauncher.launch(arrayOf("application/zip", "application/x-zip-compressed")) },
        )
        add(
          WorkspaceCommandAction(
            id = "local_export_zip",
            title = "Ekspor Project ke ZIP",
            category = "Arsip",
            keywords = "export zip saf share",
          ) { exportChoiceOpen = true },
        )
        if (isLoggedIn && isOnline) {
          add(
            WorkspaceCommandAction(
              id = "local_sync_cloud",
              title = "Sinkronkan ke Cloud Workspace",
              category = "Cloud",
              keywords = "upload cloud sync",
            ) { viewModel.pushActiveProjectToCloud(onSyncedToCloud) },
          )
        }
        add(
          WorkspaceCommandAction(
            id = "local_goto_line",
            title = "Go to Line...",
            category = "Editor",
            shortcutHint = "Ctrl+G",
            keywords = "goto line baris",
          ) { editorController.goToLineDialogVisible = true },
        )
        add(
          WorkspaceCommandAction(
            id = "local_format_doc",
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
        )
        add(
          WorkspaceCommandAction(
            id = "local_find_replace",
            title = "Cari & Ganti di File",
            category = "Editor",
            shortcutHint = "Ctrl+F",
            keywords = "find replace cari",
          ) { editorController.findVisible = true },
        )
        add(
          WorkspaceCommandAction(
            id = "local_collapse_folds",
            title = "Lipat Semua Blok",
            category = "Editor",
            keywords = "collapse fold lipat",
          ) {
            activeTab?.let { tab ->
              val regions = detectCodeFoldRegions(tab.content, tab.language)
              editorController.collapseAllFolds(tab.fileId, regions)
            }
          },
        )
        add(
          WorkspaceCommandAction(
            id = "local_expand_folds",
            title = "Buka Semua Lipatan",
            category = "Editor",
            keywords = "expand unfold",
          ) { activeTab?.let { editorController.expandAllFolds(it.fileId) } },
        )
        add(
          WorkspaceCommandAction(
            id = "local_color_picker",
            title = "Pemilih Warna CSS",
            category = "Editor",
            keywords = "color picker hex rgb css",
          ) { colorPickerRequested = true },
        )
        add(
          WorkspaceCommandAction(
            id = "local_open_problems",
            title = "Buka Panel Problems (${problems.size})",
            category = "Diagnostik",
            keywords = "problems errors warnings diagnostics",
          ) { openProblemsTab() },
        )
        add(
          WorkspaceCommandAction(
            id = "local_close_other_tabs",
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
        )
        add(
          WorkspaceCommandAction(
            id = "local_reopen_closed_tab",
            title = "Buka Kembali Tab Ditutup",
            category = "Tab",
            shortcutHint = "Ctrl+Shift+T",
            keywords = "reopen closed tab undo close",
          ) { viewModel.reopenLastClosedTab() },
        )
        add(
          WorkspaceCommandAction(
            id = "local_open_saf",
            title = "Buka Folder Perangkat (SAF)",
            category = "Penyimpanan",
            keywords = "saf folder device storage open tree",
          ) { safOpenFolderLauncher.launch(null) },
        )
        add(
          WorkspaceCommandAction(
            id = "local_export_saf",
            title = "Ekspor ke Folder Perangkat (SAF)",
            category = "Penyimpanan",
            keywords = "export saf folder tree",
          ) { safExportFolderLauncher.launch(null) },
        )
        if (state.activeProject?.storageMode == "SAF") {
          add(
            WorkspaceCommandAction(
              id = "local_sync_saf",
              title = "Sinkronkan dari Folder SAF",
              category = "Penyimpanan",
              keywords = "sync saf reload tree",
            ) { viewModel.syncActiveProjectFromSaf() },
          )
        }
        add(
          WorkspaceCommandAction(
            id = "local_settings",
            title = "Pengaturan Workspace",
            category = "Editor",
            keywords = "settings font indent",
          ) { editorController.settingsDialogVisible = true },
        )
      }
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
private fun LocalAgenticInfoPanel(
  isLoggedIn: Boolean,
  isOnline: Boolean,
  isSyncingCloud: Boolean,
  onSyncToCloud: () -> Unit,
  onSwitchToChat: () -> Unit,
  modifier: Modifier = Modifier,
) {
  val ocongColors = LocalOcongColors.current
  Column(
    modifier = modifier.fillMaxSize().background(ocongColors.ideBgCanvas).padding(16.dp).verticalScroll(rememberScrollState()),
    verticalArrangement = Arrangement.spacedBy(12.dp),
  ) {
    Surface(
      shape = RoundedCornerShape(14.dp),
      color = ocongColors.ideBgPanel,
      border = BorderStroke(1.dp, ocongColors.ideBorder),
      modifier = Modifier.fillMaxWidth(),
    ) {
      Column(modifier = Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
          Icon(Icons.Filled.AutoAwesome, contentDescription = null, tint = ocongColors.accent)
          Text("Agentic Coding (Cloud Sync)", style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.Bold, color = ocongColors.textPrimary)
        }
        Text(
          text = "Agentic Coding multi-file SSE berjalan melalui Cloud Workspace. Sinkronkan project lokal ini ke Cloud untuk memakai AI patch multi-file & checkpoints, atau gunakan Project Chat untuk konsultasi kode langsung.",
          style = MaterialTheme.typography.bodySmall,
          color = ocongColors.textSecondary,
        )
        if (isLoggedIn && isOnline) {
          Button(
            onClick = onSyncToCloud,
            enabled = !isSyncingCloud,
            modifier = Modifier.fillMaxWidth().heightIn(min = 46.dp).testTag("local_agent_sync_cloud_button"),
          ) {
            if (isSyncingCloud) {
              CircularProgressIndicator(modifier = Modifier.size(16.dp), strokeWidth = 2.dp)
              Spacer(modifier = Modifier.width(6.dp))
              Text("Menyinkronkan...")
            } else {
              Icon(Icons.Filled.CloudUpload, contentDescription = null, modifier = Modifier.size(16.dp))
              Spacer(modifier = Modifier.width(6.dp))
              Text("Sinkronkan ke Cloud Workspace")
            }
          }
        }
        OutlinedButton(
          onClick = onSwitchToChat,
          modifier = Modifier.fillMaxWidth().heightIn(min = 46.dp),
        ) {
          Text("Buka Project Chat")
        }
      }
    }
  }
}

@Composable
private fun LocalProjectDirectoryEmptyOrGrid(
  projects: List<LocalProjectEntity>,
  isTwoColumn: Boolean,
  onSelectProject: (String) -> Unit,
  onCreateProject: () -> Unit,
  onOpenSafFolder: () -> Unit,
  modifier: Modifier = Modifier,
) {
  val ocongColors = LocalOcongColors.current
  if (projects.isEmpty()) {
    Box(modifier = modifier.padding(20.dp), contentAlignment = Alignment.Center) {
      Column(horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Text("Belum Ada Project Lokal", style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold, color = ocongColors.textPrimary)
        Text("Buat project HTML/CSS/JS offline atau buka folder langsung dari penyimpanan perangkat (SAF).", style = MaterialTheme.typography.bodySmall, color = ocongColors.textSecondary)
        Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
          Button(onClick = onCreateProject, modifier = Modifier.heightIn(min = 48.dp)) {
            Icon(Icons.Filled.Add, contentDescription = null)
            Spacer(modifier = Modifier.width(6.dp))
            Text("Buat Project Lokal")
          }
          OutlinedButton(
            onClick = onOpenSafFolder,
            modifier = Modifier.heightIn(min = 48.dp).testTag("local_open_saf_folder_button"),
          ) {
            Icon(Icons.Filled.FolderOpen, contentDescription = null)
            Spacer(modifier = Modifier.width(6.dp))
            Text("Buka Folder (SAF)")
          }
        }
      }
    }
  } else {
    Column(modifier = modifier) {
      Row(
        modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 10.dp),
        horizontalArrangement = Arrangement.spacedBy(8.dp),
        verticalAlignment = Alignment.CenterVertically,
      ) {
        Text("Project Lokal (${projects.size})", style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.Bold, color = ocongColors.textPrimary, modifier = Modifier.weight(1f))
        OutlinedButton(
          onClick = onOpenSafFolder,
          contentPadding = PaddingValues(horizontal = 12.dp, vertical = 6.dp),
          modifier = Modifier.heightIn(min = 40.dp).testTag("local_open_saf_folder_button"),
        ) {
          Icon(Icons.Filled.FolderOpen, contentDescription = null, modifier = Modifier.size(16.dp))
          Spacer(modifier = Modifier.width(6.dp))
          Text("Buka Folder (SAF)", style = MaterialTheme.typography.labelSmall)
        }
        Button(
          onClick = onCreateProject,
          contentPadding = PaddingValues(horizontal = 12.dp, vertical = 6.dp),
          modifier = Modifier.heightIn(min = 40.dp),
        ) {
          Icon(Icons.Filled.Add, contentDescription = null, modifier = Modifier.size(16.dp))
          Spacer(modifier = Modifier.width(4.dp))
          Text("Baru", style = MaterialTheme.typography.labelSmall)
        }
      }
      LazyVerticalGrid(
        columns = GridCells.Fixed(if (isTwoColumn) 2 else 1),
        contentPadding = PaddingValues(horizontal = 16.dp, vertical = 8.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp),
        horizontalArrangement = Arrangement.spacedBy(10.dp),
        modifier = Modifier.weight(1f).fillMaxWidth(),
      ) {
        items(projects, key = { it.id }) { project ->
          val isSaf = project.storageMode == "SAF"
          Surface(
            onClick = { onSelectProject(project.id) },
            shape = RoundedCornerShape(14.dp),
            color = ocongColors.bgElevated,
            border = BorderStroke(1.dp, ocongColors.border),
            modifier = Modifier.fillMaxWidth(),
          ) {
            Row(
              modifier = Modifier.padding(14.dp),
              verticalAlignment = Alignment.CenterVertically,
              horizontalArrangement = Arrangement.spacedBy(10.dp),
            ) {
              Icon(Icons.Filled.FolderOpen, contentDescription = null, tint = if (isSaf) ocongColors.emerald else ocongColors.accent)
              Column(modifier = Modifier.weight(1f)) {
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                  Text(project.name, style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.Bold, color = ocongColors.textPrimary, modifier = Modifier.weight(1f, fill = false))
                  Surface(
                    shape = RoundedCornerShape(6.dp),
                    color = if (isSaf) ocongColors.emerald.copy(alpha = 0.18f) else ocongColors.indigoActiveBg,
                  ) {
                    Text(
                      text = if (isSaf) "SAF" else "INTERNAL",
                      style = MaterialTheme.typography.labelSmall,
                      color = if (isSaf) ocongColors.emerald else ocongColors.accent,
                      fontWeight = FontWeight.Bold,
                      modifier = Modifier.padding(horizontal = 6.dp, vertical = 1.dp),
                    )
                  }
                }
                Text("${project.template.uppercase()} · ${project.entryFile}", style = MaterialTheme.typography.labelSmall, color = ocongColors.textSecondary)
              }
            }
          }
        }
      }
    }
  }
}

@Composable
private fun LocalProjectListDialog(
  projects: List<LocalProjectEntity>,
  activeProjectId: String?,
  onSelectProject: (String) -> Unit,
  onCreateNew: () -> Unit,
  onOpenSafFolder: () -> Unit,
  onDismiss: () -> Unit,
) {
  val ocongColors = LocalOcongColors.current
  OcongAdaptiveDialog(
    onDismissRequest = onDismiss,
    title = "Daftar Project Lokal (${projects.size})",
    maxWidthLandscape = 680.dp,
    modifier = Modifier.testTag("local_project_list_dialog"),
    actions = {
      OutlinedButton(
        onClick = onOpenSafFolder,
        modifier = Modifier.heightIn(min = 48.dp).testTag("local_dialog_open_saf_button"),
      ) {
        Icon(Icons.Filled.FolderOpen, contentDescription = null, modifier = Modifier.size(16.dp))
        Spacer(modifier = Modifier.width(6.dp))
        Text("Folder SAF")
      }
      OutlinedButton(onClick = onCreateNew, modifier = Modifier.heightIn(min = 48.dp)) {
        Icon(Icons.Filled.Add, contentDescription = null, modifier = Modifier.size(16.dp))
        Spacer(modifier = Modifier.width(6.dp))
        Text("Project Baru")
      }
      TextButton(onClick = onDismiss, modifier = Modifier.heightIn(min = 48.dp)) { Text("Tutup") }
    },
  ) { spec ->
    if (projects.isEmpty()) {
      Text("Belum ada project lokal tersimpan di perangkat.", color = ocongColors.textSecondary)
    } else {
      LazyVerticalGrid(
        columns = GridCells.Fixed(if (spec.useTwoColumnForm) 2 else 1),
        verticalArrangement = Arrangement.spacedBy(8.dp),
        horizontalArrangement = Arrangement.spacedBy(8.dp),
        modifier = Modifier.weight(1f, fill = false).fillMaxWidth(),
      ) {
        items(projects, key = { it.id }) { proj ->
          val isCurrent = proj.id == activeProjectId
          val isSaf = proj.storageMode == "SAF"
          Surface(
            onClick = { onSelectProject(proj.id) },
            shape = RoundedCornerShape(12.dp),
            color = if (isCurrent) ocongColors.indigoActiveBg else ocongColors.bgInput,
            border = BorderStroke(1.dp, if (isCurrent) ocongColors.accent else ocongColors.borderSubtle),
            modifier = Modifier.fillMaxWidth().heightIn(min = 64.dp),
          ) {
            Column(modifier = Modifier.padding(12.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
              Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                Text(proj.name, fontWeight = FontWeight.Bold, color = ocongColors.textPrimary, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f))
                Surface(
                  shape = RoundedCornerShape(6.dp),
                  color = if (isSaf) ocongColors.emerald.copy(alpha = 0.18f) else ocongColors.bgElevated,
                ) {
                  Text(
                    text = if (isSaf) "SAF" else "INTERNAL",
                    style = MaterialTheme.typography.labelSmall,
                    color = if (isSaf) ocongColors.emerald else ocongColors.textSecondary,
                    fontWeight = FontWeight.SemiBold,
                    modifier = Modifier.padding(horizontal = 6.dp, vertical = 1.dp),
                  )
                }
              }
              Text("${proj.template.uppercase()} · Entry: ${proj.entryFile}", style = MaterialTheme.typography.labelSmall, color = ocongColors.textSecondary, maxLines = 1, overflow = TextOverflow.Ellipsis)
              if (proj.description.isNotBlank()) {
                Text(proj.description, style = MaterialTheme.typography.bodySmall, color = ocongColors.textMuted, maxLines = 1, overflow = TextOverflow.Ellipsis)
              }
            }
          }
        }
      }
    }
  }
}
