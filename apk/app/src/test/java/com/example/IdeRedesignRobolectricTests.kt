package com.example

import android.view.View
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.getBoundsInRoot
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.test.performTextReplacement
import androidx.compose.ui.unit.dp
import androidx.core.graphics.Insets
import androidx.core.view.WindowInsetsCompat
import androidx.room.Room
import androidx.test.core.app.ApplicationProvider
import com.example.core.network.NetworkClient
import com.example.core.network.NetworkMonitor
import com.example.core.network.ProjectDto
import com.example.core.network.ProjectFileDto
import com.example.core.network.ProjectMemoryDto
import com.example.core.workspace.WorkspaceFileEntry
import com.example.data.local.LocalProjectFileStore
import com.example.data.local.db.ChatOcongDatabase
import com.example.data.repository.CloudWorkspaceRepository
import com.example.data.repository.LocalProjectRepository
import com.example.ui.theme.ChatOcongTheme
import com.example.ui.workspace.CloudPaneTab
import com.example.ui.workspace.CloudWorkspaceScreen
import com.example.ui.workspace.CloudWorkspaceUiState
import com.example.ui.workspace.CloudWorkspaceViewModel
import com.example.ui.workspace.EditorTabState
import com.example.ui.workspace.IdeFileNode
import com.example.ui.workspace.LocalPaneTab
import com.example.ui.workspace.LocalWorkspaceScreen
import com.example.ui.workspace.LocalWorkspaceUiState
import com.example.ui.workspace.LocalWorkspaceViewModel
import com.example.ui.workspace.PhpPreviewDiagnostics
import com.example.ui.workspace.PhpPreviewRuntimeState
import com.example.ui.workspace.WorkspaceExplorerPane
import com.example.ui.workspace.computeFoldTransformation
import com.example.ui.workspace.detectCodeFoldRegions
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [36])
class IdeRedesignRobolectricTests {

  @get:Rule
  val composeRule = createComposeRule()

  private fun buildLocalRepo(db: ChatOcongDatabase): LocalProjectRepository {
    val ctx = ApplicationProvider.getApplicationContext<android.app.Application>()
    return LocalProjectRepository(
      dao = db.localProjectDao(),
      fileStore = LocalProjectFileStore(ctx),
      networkClient = NetworkClient(),
      networkMonitor = NetworkMonitor(ctx),
    )
  }

  private fun buildCloudVm(): CloudWorkspaceViewModel {
    return CloudWorkspaceViewModel(
      repository = CloudWorkspaceRepository(NetworkClient()),
    )
  }

  @Test
  fun codeFolding_regionDetectionAndSafeOffsetMapping_neverThrowsAcrossBoundaryOffsets() {
    val jsSample =
      """
      function greet(name) {
        const msg = "Halo " + name;
        if (name.length > 0) {
          return msg;
        }
        return "Anon";
      }

      function idle() {
        return 42;
      }
      """.trimIndent()

    val regions = detectCodeFoldRegions(jsSample, "javascript")
    assertTrue("Harus mendeteksi minimal 2 region lipatan", regions.size >= 2)
    val firstRegion = regions.first()

    val foldResult = computeFoldTransformation(
      text = jsSample,
      foldedStartLines = setOf(firstRegion.startLine),
      regions = regions,
    )
    assertTrue("Teks terlipat harus mengandung indikator ringkasan", foldResult.transformedText.contains("⋯ (+"))
    assertTrue("Teks terlipat harus lebih pendek atau sama dari asli", foldResult.transformedText.length <= jsSample.length)

    var prevMapped = -1
    for (offset in 0..jsSample.length) {
      val mapped = foldResult.offsetMapping.originalToTransformed(offset)
      assertTrue("Mapped $mapped out of bounds", mapped in 0..foldResult.transformedText.length)
      assertTrue("Mapping original->transformed harus monotonik", mapped >= prevMapped)
      prevMapped = mapped
    }

    var prevOrig = -1
    for (tOffset in 0..foldResult.transformedText.length) {
      val orig = foldResult.offsetMapping.transformedToOriginal(tOffset)
      assertTrue("Orig $orig out of bounds", orig in 0..jsSample.length)
      assertTrue("Mapping transformed->original harus monotonik", orig >= prevOrig)
      prevOrig = orig
    }
  }

  @Test
  @Config(qualifiers = "w411dp-h891dp-xxhdpi")
  fun explorerFourTabs_filesSearchSymbolMemory_renderAndInteractCleanly() {
    var jumpedFileLine: Pair<String, Int>? = null
    var savedMemory: ProjectMemoryDto? = null

    val files =
      listOf(
        IdeFileNode("f1", "index.html", "html", 120L),
        IdeFileNode("f2", "src/app.js", "javascript", 180L),
      )
    val entries =
      listOf(
        WorkspaceFileEntry("index.html", "<html><body><h1>App</h1></body></html>", "html"),
        WorkspaceFileEntry("src/app.js", "function greet(user) {\n  return 'Hi ' + user;\n}\n", "javascript"),
      )

    composeRule.setContent {
      ChatOcongTheme(darkTheme = true) {
        WorkspaceExplorerPane(
          files = files,
          virtualFolders = setOf("src"),
          activeFileId = "f2",
          entryFilePath = "index.html",
          onSelectFile = {},
          onCreateFile = {},
          onCreateFolder = {},
          onRenameFile = { _, _ -> },
          onDuplicateFile = { _, _ -> },
          onDeleteFile = {},
          onOpenVersionHistory = {},
          onSetEntryFile = {},
          onOpenSearch = {},
          projectEntries = entries,
          onSelectFileAtLine = { node, line -> jumpedFileLine = node.path to line },
          projectMemory = ProjectMemoryDto(framework = "Vanilla JS", programming_language = "JavaScript"),
          onSaveProjectMemory = { mem -> savedMemory = mem },
        )
      }
    }

    // 1. Files tab active by default
    composeRule.onNodeWithTag("explorer_tab_files").assertIsDisplayed()
    composeRule.onNodeWithTag("explorer_file_src/app.js").assertIsDisplayed()

    // 2. Search tab -> inline codebase search & jump to line
    composeRule.onNodeWithTag("explorer_tab_search").performClick()
    composeRule.waitForIdle()
    composeRule.onNodeWithTag("explorer_search_panel").assertIsDisplayed()
    composeRule.onNodeWithTag("explorer_inline_search_input").performTextInput("greet")
    composeRule.waitForIdle()
    composeRule.onNodeWithTag("explorer_search_match_src/app.js_1").performClick()
    assertEquals("src/app.js" to 1, jumpedFileLine)

    // 3. Symbol tab -> symbol outline & jump to line
    composeRule.onNodeWithTag("explorer_tab_symbol").performClick()
    composeRule.waitForIdle()
    composeRule.onNodeWithTag("explorer_symbol_panel").assertIsDisplayed()
    composeRule.onNodeWithTag("explorer_symbol_item_greet").assertIsDisplayed()

    // 4. Memory tab -> edit framework and save
    composeRule.onNodeWithTag("explorer_tab_memory").performClick()
    composeRule.waitForIdle()
    composeRule.onNodeWithTag("explorer_memory_panel").assertIsDisplayed()
    composeRule.onNodeWithTag("explorer_memory_framework_input").performTextInput(" Vite")
    composeRule.onNodeWithTag("explorer_memory_save_button").performScrollTo().performClick()
    assertTrue("Framework memory harus tersimpan", savedMemory?.framework?.contains("Vite") == true)
  }

  @Test
  @Config(qualifiers = "w1024dp-h720dp-xxhdpi")
  fun tabletLightTheme_allFourLayoutModesRightPanelAndRenameProject() {
    val ctx = ApplicationProvider.getApplicationContext<android.app.Application>()
    val roomExecutor = java.util.concurrent.Executors.newSingleThreadExecutor()
    val db =
      Room.inMemoryDatabaseBuilder(ctx, ChatOcongDatabase::class.java)
        .setQueryExecutor(roomExecutor)
        .setTransactionExecutor(roomExecutor)
        .allowMainThreadQueries()
        .build()
    val repo = buildLocalRepo(db)
    val vm = LocalWorkspaceViewModel(repo)
    val vmStore = androidx.lifecycle.ViewModelStore().apply { put("local", vm) }
    try {
      composeRule.setContent {
        val uiState by vm.uiState.collectAsState()
        ChatOcongTheme(darkTheme = false) {
          LocalWorkspaceScreen(
            state = uiState,
            isOnline = true,
            isProOrAdmin = true,
            isLoggedIn = true,
            viewModel = vm,
            onAskAiWithFile = { _, _ -> },
            onSyncedToCloud = {},
          )
        }
      }
      composeRule.waitUntil(10_000) {
        org.robolectric.shadows.ShadowLooper.idleMainLooper()
        vm.uiState.value.activeProject != null && vm.uiState.value.openTabs.isNotEmpty()
      }
      composeRule.waitForIdle()

      // Split View on Tablet renders 3 columns
      composeRule.onNodeWithTag("local_three_pane_layout").assertIsDisplayed()
      composeRule.onNodeWithTag("local_side_explorer_pane").assertIsDisplayed()
      composeRule.onNodeWithTag("local_editor_pane_host").assertIsDisplayed()
      composeRule.onNodeWithTag("local_preview_pane_host").assertIsDisplayed()

      // Switch Right Panel tab to Project Chat
      composeRule.onNodeWithTag("workspace_right_tab_chat").performClick()
      composeRule.waitForIdle()
      composeRule.onNodeWithTag("workspace_project_chat_panel").assertIsDisplayed()
      composeRule.onNodeWithTag("project_chat_input").assertIsDisplayed()

      // Switch to Editor Only via overflow menu + verify overlays toggle cleanly (dismiss explorer drawer before opening right sheet)
      composeRule.onNodeWithTag("workspace_toolbar_menu_button").performClick()
      composeRule.waitForIdle()
      composeRule.onNodeWithTag("workspace_mode_editor_only").performClick()
      composeRule.waitForIdle()
      composeRule.onNodeWithTag("workspace_editor_only_layout").assertIsDisplayed()
      composeRule.onNodeWithTag("local_three_pane_layout").assertDoesNotExist()
      composeRule.onNodeWithTag("workspace_overlay_explorer_toggle").performClick()
      composeRule.waitForIdle()
      composeRule.onNodeWithTag("workspace_portrait_explorer_drawer").assertIsDisplayed()

      // Dismiss overlay explorer drawer cleanly via scrim before toggling Right Sheet
      composeRule.onNodeWithTag("workspace_portrait_explorer_scrim").performClick()
      composeRule.waitForIdle()
      composeRule.onNodeWithTag("workspace_portrait_explorer_drawer").assertDoesNotExist()

      composeRule.onNodeWithTag("workspace_overlay_right_toggle").performClick()
      composeRule.waitForIdle()
      composeRule.onNodeWithTag("workspace_overlay_right_sheet").assertIsDisplayed()

      // Switch to Preview Only via overflow menu
      composeRule.onNodeWithTag("workspace_toolbar_menu_button").performClick()
      composeRule.waitForIdle()
      composeRule.onNodeWithTag("workspace_mode_preview_only").performClick()
      composeRule.waitForIdle()
      composeRule.onNodeWithTag("workspace_preview_only_layout").assertIsDisplayed()
      composeRule.onNodeWithTag("local_preview_pane_host").assertIsDisplayed()

      // Return to Split View & test Rename Project dialog + real Room persistence
      composeRule.onNodeWithTag("workspace_toolbar_menu_button").performClick()
      composeRule.waitForIdle()
      composeRule.onNodeWithTag("workspace_mode_split_view").performClick()
      composeRule.waitForIdle()
      val originalName = vm.uiState.value.activeProject!!.name
      composeRule.onNodeWithTag("workspace_toolbar_menu_button").performClick()
      composeRule.waitForIdle()
      composeRule.onNodeWithTag("workspace_rename_project_button").performClick()
      composeRule.waitForIdle()
      composeRule.onNodeWithTag("local_rename_input").performTextReplacement("$originalName Pro")
      composeRule.onNodeWithTag("local_rename_confirm_button").performClick()
      composeRule.waitUntil(10_000) {
        org.robolectric.shadows.ShadowLooper.idleMainLooper()
        vm.uiState.value.activeProject?.name == "$originalName Pro"
      }
      assertEquals("$originalName Pro", vm.uiState.value.activeProject?.name)
    } finally {
      vmStore.clear()
      Thread.sleep(60)
      org.robolectric.shadows.ShadowLooper.idleMainLooper()
      db.close()
      roomExecutor.shutdownNow()
    }
  }

  @Test
  @Config(qualifiers = "w360dp-h780dp-xxhdpi")
  fun phonePortrait_neverRendersThreeColumns_andKeepsEditorAndSymbolBarVisibleWithIme() {
    var hostView: View? = null
    val vm = buildCloudVm()
    val proj = ProjectDto("cp_p", 1L, "Portal PHP", "Cloud PHP", "php", "index.php", 2)
    val phpContent = "<?php\nfunction hello() {\n  return 'Hi';\n}\necho hello();\n?>"
    val baseState =
      CloudWorkspaceUiState(
        projects = listOf(proj),
        activeProject = proj,
        files = listOf(
          ProjectFileDto("cf_1", "cp_p", "index.php", phpContent, "php"),
          ProjectFileDto("cf_2", "cp_p", "styles.css", "body { margin: 0; }", "css"),
        ),
        openTabs = listOf(EditorTabState("cf_1", "index.php", "php", phpContent, phpContent)),
        activeTabFileId = "cf_1",
        activePane = CloudPaneTab.EDITOR,
        phpRuntime =
          PhpPreviewRuntimeState(
            entryPath = "index.php",
            renderedHtml = "<h1>PHP Running</h1>",
            executionCount = 1,
            diagnostics = PhpPreviewDiagnostics(httpStatus = 200, requestStatus = "SUCCESS", runtimeName = "cloudflare-php", durationMs = 30L, outputBytes = 18),
          ),
      )

    composeRule.setContent {
      hostView = LocalView.current
      val vmUi by vm.uiState.collectAsState()
      ChatOcongTheme(darkTheme = true) {
        CloudWorkspaceScreen(
          state = baseState.copy(activePane = vmUi.activePane),
          isProOrAdmin = true,
          isLoggedIn = true,
          isOnline = true,
          viewModel = vm,
          onOpenUpgradePro = {},
          onOpenLocalWorkspace = {},
          onAskAiWithFile = { _, _ -> },
        )
      }
    }
    composeRule.waitForIdle()

    // CRITICAL: Portrait NEVER shows 3 horizontal columns simultaneously
    composeRule.onNodeWithTag("cloud_three_pane_layout").assertDoesNotExist()
    composeRule.onNodeWithTag("cloud_compact_tab_layout").assertIsDisplayed()
    composeRule.onNodeWithTag("cloud_editor_pane_host").assertIsDisplayed()

    // Minimal primary toolbar controls always visible; secondary controls neatly inside overflow menu
    composeRule.onNodeWithTag("cloud_project_list_button").assertIsDisplayed()
    composeRule.onNodeWithTag("workspace_live_preview_button").assertIsDisplayed()
    composeRule.onNodeWithTag("workspace_toolbar_menu_button").assertIsDisplayed()
    composeRule.onNodeWithTag("workspace_toolbar_menu_button").performClick()
    composeRule.waitForIdle()
    composeRule.onNodeWithTag("workspace_mode_editor_only").assertIsDisplayed()
    composeRule.onNodeWithTag("workspace_mode_split_view").assertIsDisplayed()
    composeRule.onNodeWithTag("workspace_mode_preview_only").assertIsDisplayed()
    composeRule.onNodeWithTag("workspace_fullscreen_toggle").assertIsDisplayed()
    composeRule.onNodeWithTag("workspace_settings_menu_item").assertIsDisplayed()
    composeRule.onNodeWithTag("workspace_mode_split_view").performClick()
    composeRule.waitForIdle()

    // Editor Toolbar indicators visible
    composeRule.onNodeWithTag("editor_active_filename").assertIsDisplayed()
    composeRule.onNodeWithTag("editor_active_language").assertIsDisplayed()
    composeRule.onNodeWithTag("editor_fold_toggle_button").assertIsDisplayed()

    // Simulate Android Soft Keyboard (IME ~260dp) on Portrait Phone -> Editor & Mobile Symbol Bar stay visible!
    composeRule.runOnUiThread {
      val v = hostView!!
      val imePx = (260 * v.resources.displayMetrics.density).toInt()
      val fakeInsets =
        WindowInsetsCompat.Builder()
          .setInsets(WindowInsetsCompat.Type.ime(), Insets.of(0, 0, 0, imePx))
          .build()
      androidx.core.view.ViewCompat.dispatchApplyWindowInsets(v, fakeInsets)
    }
    composeRule.waitForIdle()
    composeRule.onNodeWithTag("workspace_code_editor_input").assertIsDisplayed()
    composeRule.onNodeWithTag("editor_mobile_symbol_toolbar").assertIsDisplayed()
    composeRule.onNodeWithTag("symbol_key_indent").assertIsDisplayed()

    // Open Explorer left drawer overlay on Portrait
    composeRule.onNodeWithTag("cloud_tab_explorer").performClick()
    composeRule.waitForIdle()
    composeRule.onNodeWithTag("workspace_portrait_explorer_drawer").assertIsDisplayed()
    composeRule.onNodeWithTag("explorer_tab_files").assertIsDisplayed()

    // Switch to Preview tab -> verify Desktop/Mobile/Responsive + Jalankan + Console clear
    composeRule.onNodeWithTag("cloud_tab_preview").performClick()
    composeRule.waitForIdle()
    composeRule.onNodeWithTag("preview_viewport_desktop").assertIsDisplayed()
    composeRule.onNodeWithTag("preview_viewport_mobile").assertIsDisplayed()
    composeRule.onNodeWithTag("preview_viewport_responsive").assertIsDisplayed()
    composeRule.onNodeWithText("Jalankan").assertIsDisplayed()
    composeRule.onNodeWithTag("preview_console_toggle").performClick()
    composeRule.waitForIdle()
    composeRule.onNodeWithTag("preview_clear_console_button").assertIsDisplayed()

    // Switch to Project Chat tab on Portrait
    composeRule.onNodeWithTag("workspace_right_tab_chat").performClick()
    composeRule.waitForIdle()
    composeRule.onNodeWithTag("workspace_project_chat_panel").assertIsDisplayed()
  }

  @Test
  @Config(qualifiers = "w720dp-h360dp-xxhdpi")
  fun phoneLandscape_resizableExplorerAndToggleablePreviewPanelWorkCleanly() = runBlocking {
    val ctx = ApplicationProvider.getApplicationContext<android.app.Application>()
    val db = Room.inMemoryDatabaseBuilder(ctx, ChatOcongDatabase::class.java).allowMainThreadQueries().build()
    try {
      val repo = buildLocalRepo(db)
      val vm = LocalWorkspaceViewModel(repo)
      val vmStore = androidx.lifecycle.ViewModelStore().apply { put("local", vm) }
      try {
        val created = repo.createProject("Landscape IDE", "Mobile Landscape", "web").getOrThrow()
        val proj = db.localProjectDao().getProject(created.id)!!
        val files = db.localProjectDao().listFiles(created.id)
        val firstFile = files.first()
        val state =
          LocalWorkspaceUiState(
            projects = listOf(proj),
            activeProject = proj,
            files = files,
            openTabs =
              listOf(
                EditorTabState(firstFile.id, firstFile.relativePath, firstFile.language, "<h1>Landscape</h1>", "<h1>Landscape</h1>"),
              ),
            activeTabFileId = firstFile.id,
            previewEntries = listOf(WorkspaceFileEntry(firstFile.relativePath, "<h1>Landscape</h1>")),
            activePane = LocalPaneTab.EDITOR,
          )

        composeRule.setContent {
          ChatOcongTheme(darkTheme = true) {
            LocalWorkspaceScreen(
              state = state,
              isOnline = true,
              isProOrAdmin = true,
              isLoggedIn = true,
              viewModel = vm,
              onAskAiWithFile = { _, _ -> },
              onSyncedToCloud = {},
            )
          }
        }
        composeRule.waitForIdle()

        composeRule.onNodeWithTag("local_two_pane_landscape_layout").assertIsDisplayed()
        composeRule.onNodeWithTag("local_side_explorer_pane").assertIsDisplayed()
        composeRule.onNodeWithTag("local_editor_pane_host").assertIsDisplayed()

        // Toggle Live Preview right side panel in Landscape
        composeRule.onNodeWithTag("local_tab_preview").performClick()
        composeRule.waitForIdle()
        composeRule.onNodeWithTag("local_preview_pane_host").assertIsDisplayed()

        // Explorer bounds are sane without squeezing Editor below usable width
        val explorerBounds = composeRule.onNodeWithTag("local_side_explorer_pane").getBoundsInRoot()
        val editorBounds = composeRule.onNodeWithTag("local_editor_pane_host").getBoundsInRoot()
        assertTrue("Editor width harus cukup luas di landscape", (editorBounds.right - editorBounds.left) >= 180.dp)
        assertTrue("Explorer di sisi kiri harus wajar", (explorerBounds.right - explorerBounds.left) in 140.dp..260.dp)
      } finally {
        vmStore.clear()
        Thread.sleep(60)
        org.robolectric.shadows.ShadowLooper.idleMainLooper()
      }
    } finally {
      db.close()
    }
  }
}
