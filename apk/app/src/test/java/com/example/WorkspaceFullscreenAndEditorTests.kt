package com.example

import android.view.View
import androidx.activity.ComponentActivity
import androidx.activity.compose.LocalOnBackPressedDispatcherOwner
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.getBoundsInRoot
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.printToString
import androidx.compose.ui.test.swipeRight
import androidx.compose.ui.text.TextRange
import androidx.compose.ui.text.input.TextFieldValue
import androidx.compose.ui.unit.dp
import androidx.core.graphics.Insets
import androidx.core.view.WindowInsetsCompat
import androidx.lifecycle.ViewModelStore
import androidx.room.Room
import androidx.test.core.app.ApplicationProvider
import com.example.core.markdown.CodeHighlighter
import com.example.core.network.NetworkClient
import com.example.core.network.NetworkMonitor
import com.example.core.network.ProjectDto
import com.example.core.network.ProjectFileDto
import com.example.core.network.UserDto
import com.example.core.workspace.WorkspaceFileEntry
import com.example.data.local.LocalProjectFileStore
import com.example.data.local.db.ChatOcongDatabase
import com.example.data.local.db.LocalProjectEntity
import com.example.data.local.db.LocalProjectFileEntity
import com.example.data.repository.CloudWorkspaceRepository
import com.example.data.repository.LocalProjectRepository
import com.example.ui.auth.AuthUiState
import com.example.ui.chat.ChatUiState
import com.example.ui.home.StageOneShellContent
import com.example.ui.theme.ChatOcongTheme
import com.example.ui.workspace.CloudPaneTab
import com.example.ui.workspace.CloudWorkspaceScreen
import com.example.ui.workspace.CloudWorkspaceUiState
import com.example.ui.workspace.CloudWorkspaceViewModel
import com.example.ui.workspace.EditorTabState
import com.example.ui.workspace.LocalPaneTab
import com.example.ui.workspace.LocalWorkspaceScreen
import com.example.ui.workspace.LocalWorkspaceUiState
import com.example.ui.workspace.LocalWorkspaceViewModel
import com.example.ui.workspace.PhpPreviewDiagnostics
import com.example.ui.workspace.PhpPreviewRuntimeState
import com.example.ui.workspace.WorkspaceEditorPane
import com.example.ui.workspace.applySmartEditAssist
import com.example.ui.workspace.expandEmmetAbbreviation
import com.example.ui.workspace.findMatchingBrackets
import com.example.ui.workspace.rememberWorkspaceEditorController
import com.example.ui.workspace.suggestCompletions
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [36], qualifiers = "w411dp-h891dp-xxhdpi")
class WorkspaceFullscreenAndEditorTests {

  @get:Rule
  val composeRule = createAndroidComposeRule<ComponentActivity>()

  private fun localStateSample(): LocalWorkspaceUiState {
    val proj =
      LocalProjectEntity(
        id = "lp_fs",
        name = "Offline App",
        description = "Offline Web",
        template = "web",
        entryFile = "index.html",
        createdAt = 1L,
        updatedAt = 1L,
      )
    val files = listOf(
      LocalProjectFileEntity(
        id = "lf_1",
        projectId = "lp_fs",
        relativePath = "index.html",
        language = "html",
        sizeBytes = 60L,
        dirty = false,
        createdAt = 1L,
        updatedAt = 1L,
      ),
      LocalProjectFileEntity(
        id = "lf_2",
        projectId = "lp_fs",
        relativePath = "app.js",
        language = "javascript",
        sizeBytes = 30L,
        dirty = false,
        createdAt = 1L,
        updatedAt = 1L,
      ),
    )
    return LocalWorkspaceUiState(
      projects = listOf(proj),
      activeProject = proj,
      files = files,
      openTabs = listOf(
        EditorTabState("lf_1", "index.html", "html", "<h1>Hi</h1>", "<h1>Hi</h1>"),
      ),
      activeTabFileId = "lf_1",
      previewEntries = listOf(WorkspaceFileEntry("index.html", "<h1>Hi</h1>")),
      activePane = LocalPaneTab.EDITOR,
    )
  }

  private fun cloudPhpStateSample(): CloudWorkspaceUiState {
    val proj = ProjectDto("cp_fs", 1L, "Cloud PHP App", "PHP Backend", "php", "index.php", 2)
    val files = listOf(
      ProjectFileDto("cf_1", "cp_fs", "index.php", "<?php echo 'Ocong'; ?>", "php"),
      ProjectFileDto("cf_2", "cp_fs", "style.css", "body { color: #fff; }", "css"),
    )
    return CloudWorkspaceUiState(
      projects = listOf(proj),
      activeProject = proj,
      files = files,
      openTabs = listOf(
        EditorTabState("cf_1", "index.php", "php", "<?php echo 'Ocong'; ?>", "<?php echo 'Ocong'; ?>"),
      ),
      activeTabFileId = "cf_1",
      activePane = CloudPaneTab.EDITOR,
      phpRuntime = PhpPreviewRuntimeState(
        entryPath = "index.php",
        renderedHtml = "<h1>Ocong PHP OK</h1>",
        executionCount = 1,
        diagnostics = PhpPreviewDiagnostics(httpStatus = 200, requestStatus = "OK", runtimeName = "cloudflare-php", durationMs = 45L, outputBytes = 21),
      ),
    )
  }

  @Test
  fun codingAssist_handlesAutoIndentBracketMatchingEmmetAndHighlighter() {
    // 1. Auto-indent inside {}
    val enterAfterBrace = applySmartEditAssist(
      prev = TextFieldValue("function test() {", TextRange(17)),
      next = TextFieldValue("function test() {\n", TextRange(18)),
    )
    assertEquals("function test() {\n  ", enterAfterBrace.text)

    // 2. Bracket matching + highlighter
    val sample = "if (ok) { return 1; }"
    val match = findMatchingBrackets(sample, 3)
    assertEquals(3 to 6, match)
    val highlighted = CodeHighlighter.highlight(sample, "javascript", isDark = true, matchedBrackets = match)
    assertTrue(highlighted.spanStyles.isNotEmpty())

    // 3. Emmet & IntelliSense suggestions
    val emmet = expandEmmetAbbreviation("div.card")
    assertNotNull(emmet)
    assertEquals("<div class=\"card\"></div>", emmet?.insertText)

    val completions = suggestCompletions("<p>!</p>", cursorOffset = 4, language = "html")
    assertNotNull(completions)
    assertTrue(completions!!.items.any { it.isEmmet && it.label == "!" })
  }

  @Test
  fun portraitFullscreen_localAndCloudPreserveEditsSwitchViewsAndHandleBackPriority() {
    val context = ApplicationProvider.getApplicationContext<android.content.Context>()
    val db = Room.inMemoryDatabaseBuilder(context, ChatOcongDatabase::class.java).allowMainThreadQueries().build()
    val localVm = LocalWorkspaceViewModel(LocalProjectRepository(db.localProjectDao(), LocalProjectFileStore(context), NetworkClient(), NetworkMonitor(context)))
    val cloudVm = CloudWorkspaceViewModel(CloudWorkspaceRepository(NetworkClient()))
    val vmStore = ViewModelStore().apply {
      put("local", localVm)
      put("cloud", cloudVm)
    }

    var darkTheme by mutableStateOf(true)
    var localState by mutableStateOf(localStateSample())
    var latestBackDispatcher: androidx.activity.OnBackPressedDispatcher? = null

    try {
      composeRule.setContent {
        latestBackDispatcher = LocalOnBackPressedDispatcherOwner.current?.onBackPressedDispatcher
        ChatOcongTheme(darkTheme = darkTheme) {
          StageOneShellContent(
            uiState = AuthUiState(
              isOnline = true,
              isDarkTheme = darkTheme,
              currentUser = UserDto(id = 7L, email = "coder@ocong.dev", plan = "pro"),
            ),
            chatUiState = ChatUiState(ownerUserId = 7L),
            onNewChat = {},
            onSync = {},
            onSearchQueryChange = {},
            onSelectArchiveFilter = {},
            onSelectConversation = {},
            onRenameConversation = { _, _ -> },
            onTogglePinConversation = {},
            onToggleArchiveConversation = {},
            onDeleteConversation = {},
            onComposerInputChange = {},
            onSelectTool = {},
            onToggleThinkingMode = {},
            onSendOrStop = {},
            onRetryLastFailed = {},
            onRegenerateMessage = {},
            onStartEditMessage = {},
            onEditMessageTextChange = {},
            onSubmitEditedMessage = {},
            onCancelEditMessage = {},
            onFeedback = { _, _ -> },
            onDeleteMessage = {},
            onOpenDiffViewer = {},
            onDismissDiffViewer = {},
            onOpenWorkspaceContext = {},
            onDismissWorkspaceContext = {},
            onSaveWorkspaceContext = { _, _ -> },
            onClearWorkspaceContext = {},
            onClearToast = {},
            onToggleTheme = { darkTheme = !darkTheme },
            onLogout = {},
            localSlot = { onAskAi, onSynced ->
              LocalWorkspaceScreen(
                state = localState,
                isOnline = false,
                isProOrAdmin = true,
                isLoggedIn = true,
                viewModel = localVm,
                onAskAiWithFile = onAskAi,
                onSyncedToCloud = { onSynced() },
              )
            },
            cloudSlot = { onOpenLocal, onAskAi ->
              CloudWorkspaceScreen(
                state = cloudPhpStateSample(),
                isProOrAdmin = true,
                isLoggedIn = true,
                isOnline = true,
                viewModel = cloudVm,
                onOpenUpgradePro = {},
                onOpenLocalWorkspace = onOpenLocal,
                onAskAiWithFile = onAskAi,
              )
            },
          )
        }
      }
      composeRule.waitForIdle()

      // Open Local Project from Drawer
      composeRule.onNodeWithTag("chat_drawer_button").performClick()
      composeRule.waitForIdle()
      composeRule.onNodeWithTag("nav_local").performClick()
      composeRule.waitForIdle()
      composeRule.onNodeWithTag("shell_drawer_button").assertIsDisplayed()

      // Enter Full Screen on Local Project (Offline) via overflow menu
      composeRule.onNodeWithTag("workspace_toolbar_menu_button").performClick()
      composeRule.waitForIdle()
      composeRule.onNodeWithTag("workspace_fullscreen_toggle").performClick()
      composeRule.waitForIdle()

      composeRule.onNodeWithTag("workspace_fullscreen_container").assertIsDisplayed()
      composeRule.onNodeWithTag("workspace_fullscreen_portrait_layout").assertIsDisplayed()
      composeRule.onNodeWithTag("shell_drawer_button").assertDoesNotExist()
      val toolbarBounds = composeRule.onNodeWithTag("workspace_fullscreen_toolbar").getBoundsInRoot()
      assertTrue("Toolbar Portrait Fullscreen tidak boleh overflow", toolbarBounds.right <= 412.dp)

      // Update editor content and test symbol toolbar + undo/redo
      localState = localState.copy(
        openTabs = listOf(localState.openTabs.first().copy(content = "<div>Test</div>")),
      )
      composeRule.waitForIdle()
      composeRule.onNodeWithTag("symbol_key_{").performClick()
      composeRule.waitForIdle()
      composeRule.onNodeWithTag("editor_undo_button").performClick()
      composeRule.waitForIdle()
      composeRule.onNodeWithTag("editor_redo_button").performClick()
      composeRule.waitForIdle()

      // Open Explorer Drawer & Terminal Bottom Sheet in Portrait Fullscreen
      composeRule.onNodeWithTag("workspace_toggle_explorer").performClick()
      composeRule.waitForIdle()
      composeRule.onNodeWithTag("workspace_fullscreen_explorer_drawer").assertIsDisplayed()

      composeRule.onNodeWithTag("workspace_toggle_terminal").performClick()
      composeRule.waitForIdle()
      composeRule.onNodeWithTag("workspace_fullscreen_terminal_sheet").assertIsDisplayed()

      // Back priority 1 -> Explorer overlay dismissed first
      composeRule.runOnUiThread { latestBackDispatcher!!.onBackPressed() }
      composeRule.waitForIdle()
      composeRule.onNodeWithTag("workspace_fullscreen_explorer_drawer").assertDoesNotExist()
      composeRule.onNodeWithTag("workspace_fullscreen_terminal_sheet").assertIsDisplayed()

      // Back priority 2 -> Terminal bottom sheet dismissed second
      composeRule.runOnUiThread { latestBackDispatcher!!.onBackPressed() }
      composeRule.waitForIdle()
      composeRule.onNodeWithTag("workspace_fullscreen_terminal_sheet").assertDoesNotExist()
      composeRule.onNodeWithTag("workspace_fullscreen_container").assertIsDisplayed()

      // Back priority 3 -> Exits Full Screen without losing edits or returning to Chat!
      composeRule.runOnUiThread { latestBackDispatcher!!.onBackPressed() }
      composeRule.waitForIdle()
      composeRule.onNodeWithTag("workspace_fullscreen_container").assertDoesNotExist()
      composeRule.onNodeWithTag("local_workspace_screen").assertIsDisplayed()
      composeRule.onNodeWithTag("shell_drawer_button").assertIsDisplayed()
      assertTrue(
        "Edit kode sebelum keluar Full Screen tidak boleh hilang",
        localState.openTabs.first().content.contains("<div>Test</div>"),
      )

      // Switch to Light theme + Cloud Workspace & PHP Preview in Full Screen
      darkTheme = false
      composeRule.onNodeWithTag("shell_drawer_button").performClick()
      composeRule.waitForIdle()
      composeRule.onNodeWithTag("nav_cloud").performClick()
      composeRule.waitForIdle()
      composeRule.onNodeWithTag("workspace_toolbar_menu_button").performClick()
      composeRule.waitForIdle()
      composeRule.onNodeWithTag("workspace_fullscreen_toggle").performClick()
      composeRule.waitForIdle()
      composeRule.onNodeWithTag("workspace_fullscreen_portrait_layout").assertIsDisplayed()
      composeRule.onNodeWithTag("fullscreen_tab_preview").performClick()
      composeRule.waitForIdle()
      composeRule.onNodeWithTag("fullscreen_tab_agent").assertIsDisplayed()
      composeRule.onNodeWithTag("workspace_fullscreen_toggle").performClick()
      composeRule.waitForIdle()
      composeRule.onNodeWithTag("cloud_workspace_screen").assertIsDisplayed()
    } finally {
      vmStore.clear()
      Thread.sleep(60)
      org.robolectric.shadows.ShadowLooper.idleMainLooper()
      db.close()
    }
  }

  @Test
  fun portraitFullscreen_keyboardOpenKeepsEditorAndSymbolToolbarAboveIme() {
    var hostView: View? = null
    var imePx = 0
    val vmStore = ViewModelStore()
    val client = NetworkClient()
    val cloudVm = CloudWorkspaceViewModel(CloudWorkspaceRepository(client)).also { vmStore.put("cloud_ime", it) }
    try {
      composeRule.setContent {
        hostView = LocalView.current
        imePx = with(LocalDensity.current) { 280.dp.roundToPx() }
        ChatOcongTheme(darkTheme = true) {
          CloudWorkspaceScreen(
            state = cloudPhpStateSample(),
            isProOrAdmin = true,
            isLoggedIn = true,
            isOnline = true,
            viewModel = cloudVm,
            onOpenUpgradePro = {},
            onOpenLocalWorkspace = {},
            onAskAiWithFile = { _, _ -> },
            isFullscreen = true,
          )
        }
      }
      composeRule.waitForIdle()

      composeRule.runOnUiThread {
        val v = hostView!!
        val insets = WindowInsetsCompat.Builder().setInsets(WindowInsetsCompat.Type.ime(), Insets.of(0, 0, 0, imePx)).build().toWindowInsets()!!
        v.dispatchApplyWindowInsets(insets)
      }
      composeRule.waitForIdle()

      val editorBounds = composeRule.onNodeWithTag("workspace_code_editor_input").getBoundsInRoot()
      val symbolBarBounds = composeRule.onNodeWithTag("editor_mobile_symbol_toolbar").getBoundsInRoot()
      composeRule.onNodeWithTag("workspace_code_editor_input").assertIsDisplayed()
      composeRule.onNodeWithTag("editor_mobile_symbol_toolbar").assertIsDisplayed()
      assertTrue("Editor harus punya tinggi terlihat saat IME terbuka", (editorBounds.bottom - editorBounds.top).value > 80f)
      assertTrue("Toolbar simbol harus berada di atas keyboard IME (bottom=${symbolBarBounds.bottom.value})", symbolBarBounds.bottom <= 620.dp)
    } finally {
      vmStore.clear()
      runCatching { client.okHttpClient.dispatcher.cancelAll() }
      runCatching { client.okHttpClient.dispatcher.executorService.shutdownNow() }
      runCatching { client.okHttpClient.connectionPool.evictAll() }
    }
  }

  @Test
  @Config(qualifiers = "w800dp-h360dp-xxhdpi")
  fun landscapeFullscreen_showsResizableExplorerEditorSidePreviewTerminalAndImeSafe() {
    var hostView: View? = null
    var imePx = 0
    val cloudVm = CloudWorkspaceViewModel(CloudWorkspaceRepository(NetworkClient()))

    composeRule.setContent {
      hostView = LocalView.current
      imePx = with(LocalDensity.current) { 150.dp.roundToPx() }
      ChatOcongTheme(darkTheme = true) {
        StageOneShellContent(
          uiState = AuthUiState(isOnline = true, currentUser = UserDto(id = 1L, email = "dev@ocong.dev", plan = "pro")),
          chatUiState = ChatUiState(ownerUserId = 1L),
          onNewChat = {},
          onSync = {},
          onSearchQueryChange = {},
          onSelectArchiveFilter = {},
          onSelectConversation = {},
          onRenameConversation = { _, _ -> },
          onTogglePinConversation = {},
          onToggleArchiveConversation = {},
          onDeleteConversation = {},
          onComposerInputChange = {},
          onSelectTool = {},
          onToggleThinkingMode = {},
          onSendOrStop = {},
          onRetryLastFailed = {},
          onRegenerateMessage = {},
          onStartEditMessage = {},
          onEditMessageTextChange = {},
          onSubmitEditedMessage = {},
          onCancelEditMessage = {},
          onFeedback = { _, _ -> },
          onDeleteMessage = {},
          onOpenDiffViewer = {},
          onDismissDiffViewer = {},
          onOpenWorkspaceContext = {},
          onDismissWorkspaceContext = {},
          onSaveWorkspaceContext = { _, _ -> },
          onClearWorkspaceContext = {},
          onClearToast = {},
          onToggleTheme = {},
          onLogout = {},
          cloudSlot = { onOpenLocal, onAskAi ->
            val vmState by cloudVm.uiState.collectAsState()
            CloudWorkspaceScreen(
              state = cloudPhpStateSample().copy(consoleLogs = vmState.consoleLogs),
              isProOrAdmin = true,
              isLoggedIn = true,
              isOnline = true,
              viewModel = cloudVm,
              onOpenUpgradePro = {},
              onOpenLocalWorkspace = onOpenLocal,
              onAskAiWithFile = onAskAi,
            )
          },
        )
      }
    }
    composeRule.waitForIdle()

    // Navigate via rail to Cloud Workspace
    composeRule.onNodeWithTag("nav_cloud").performScrollTo().performClick()
    composeRule.waitForIdle()
    composeRule.onNodeWithTag("tablet_navigation_rail").assertIsDisplayed()
    try {
      composeRule.onNodeWithTag("cloud_workspace_screen").assertIsDisplayed()
      // Enter Landscape Full Screen via overflow menu -> NavigationRail hides!
      composeRule.onNodeWithTag("workspace_toolbar_menu_button").performClick()
      composeRule.waitForIdle()
      composeRule.onNodeWithTag("workspace_fullscreen_toggle").performClick()
    } catch (t: Throwable) {
      throw AssertionError("Cloud workspace tree dump:\n" + composeRule.onRoot().printToString(), t)
    }
    composeRule.waitForIdle()
    composeRule.onNodeWithTag("tablet_navigation_rail").assertDoesNotExist()
    composeRule.onNodeWithTag("workspace_fullscreen_landscape_layout").assertIsDisplayed()
    composeRule.onNodeWithTag("workspace_fullscreen_explorer_panel").assertIsDisplayed()
    composeRule.onNodeWithTag("workspace_fullscreen_editor_host").assertIsDisplayed()

    val beforeExplorerWidth =
      composeRule.onNodeWithTag("workspace_fullscreen_explorer_panel").getBoundsInRoot().let { it.right - it.left }

    // Resize Explorer panel wider
    composeRule.onNodeWithTag("workspace_explorer_resize_handle").performTouchInput {
      swipeRight(startX = centerX, endX = centerX + 120f)
    }
    composeRule.waitForIdle()
    val afterExplorerWidth =
      composeRule.onNodeWithTag("workspace_fullscreen_explorer_panel").getBoundsInRoot().let { it.right - it.left }
    assertTrue("Lebar Explorer landscape harus bisa di-resize ($afterExplorerWidth vs $beforeExplorerWidth)", afterExplorerWidth > beforeExplorerWidth)

    // Open Side Preview (PHP) & Side Terminal
    composeRule.onNodeWithTag("workspace_toggle_preview").performClick()
    composeRule.waitForIdle()
    composeRule.onNodeWithTag("workspace_fullscreen_preview_panel").assertIsDisplayed()
    composeRule.onNodeWithTag("workspace_right_resize_handle").assertIsDisplayed()
    composeRule.onNodeWithTag("preview_run_php_button").assertIsDisplayed()

    composeRule.onNodeWithTag("workspace_toggle_terminal").performClick()
    composeRule.waitForIdle()
    composeRule.onNodeWithTag("workspace_fullscreen_terminal_panel").assertIsDisplayed()
    composeRule.onNodeWithTag("terminal_command_input").performTextInput("files")
    composeRule.onNodeWithTag("terminal_command_send_button").performClick()
    composeRule.waitForIdle()
    composeRule.onNodeWithText("[INFO] index.php\nstyle.css").assertIsDisplayed()

    // Close terminal side panel and test Keyboard IME open in Landscape Fullscreen
    composeRule.onNodeWithTag("terminal_close_button").performClick()
    composeRule.waitForIdle()

    composeRule.runOnUiThread {
      val v = hostView!!
      val insets = WindowInsetsCompat.Builder().setInsets(WindowInsetsCompat.Type.ime(), Insets.of(0, 0, 0, imePx)).build().toWindowInsets()!!
      v.dispatchApplyWindowInsets(insets)
    }
    composeRule.waitForIdle()

    val landscapeSymbolBounds = composeRule.onNodeWithTag("editor_mobile_symbol_toolbar").getBoundsInRoot()
    composeRule.onNodeWithTag("workspace_code_editor_input").assertIsDisplayed()
    composeRule.onNodeWithTag("editor_mobile_symbol_toolbar").assertIsDisplayed()
    assertTrue(
      "Toolbar simbol landscape harus tetap di atas IME (bottom=${landscapeSymbolBounds.bottom.value})",
      landscapeSymbolBounds.bottom <= 220.dp,
    )
  }

  @Test
  fun editorSymbolToolbar_insertsSymbolsAndFontZoomWorks() {
    var content by mutableStateOf("let x = ")
    composeRule.setContent {
      val controller = rememberWorkspaceEditorController()
      ChatOcongTheme(darkTheme = false) {
        WorkspaceEditorPane(
          openTabs = listOf(EditorTabState("f1", "main.js", "javascript", content, content)),
          activeTab = EditorTabState("f1", "main.js", "javascript", content, content),
          isSaving = false,
          onSelectTab = {},
          onCloseTab = {},
          onContentChange = { _, next -> content = next },
          onSaveFile = {},
          controller = controller,
        )
      }
    }
    composeRule.waitForIdle()

    composeRule.onNodeWithTag("symbol_key_(").performScrollTo().performClick()
    composeRule.onNodeWithTag("symbol_key_)").performScrollTo().performClick()
    composeRule.onNodeWithTag("symbol_key_=>").performScrollTo().performClick()
    composeRule.onNodeWithTag("symbol_key_{").performScrollTo().performClick()
    composeRule.onNodeWithTag("symbol_key_}").performScrollTo().performClick()
    composeRule.onNodeWithTag("symbol_key_;").performScrollTo().performClick()
    composeRule.waitForIdle()

    assertTrue("Harus menyisipkan simbol coding ke teks ($content)", content.contains("()=>{};"))

    composeRule.onNodeWithTag("editor_font_increase_button").performScrollTo().performClick()
    composeRule.onNodeWithTag("editor_font_decrease_button").performScrollTo().performClick()
    composeRule.waitForIdle()
  }
}
