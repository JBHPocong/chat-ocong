package com.example

import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.room.Room
import androidx.test.core.app.ApplicationProvider
import com.example.core.network.AgentSseClient
import com.example.core.network.AgentSseEvent
import com.example.core.network.NetworkClient
import com.example.core.network.NetworkMonitor
import com.example.core.preview.PreviewBundler
import com.example.core.workspace.CodebaseIntelEngine
import com.example.core.workspace.WorkspaceFileEntry
import com.example.data.local.LocalProjectFileStore
import com.example.data.local.db.ChatOcongDatabase
import com.example.data.repository.CloudWorkspaceRepository
import com.example.data.repository.LocalProjectRepository
import com.example.ui.auth.AuthUiState
import com.example.ui.chat.ChatUiState
import com.example.ui.home.StageOneShellContent
import com.example.ui.theme.ChatOcongTheme
import com.example.ui.workspace.CloudWorkspaceScreen
import com.example.ui.workspace.CloudWorkspaceUiState
import com.example.ui.workspace.CloudWorkspaceViewModel
import com.example.ui.workspace.LocalWorkspaceScreen
import com.example.ui.workspace.LocalWorkspaceUiState
import com.example.ui.workspace.LocalWorkspaceViewModel
import com.example.ui.workspace.buildFolderTreeOrder
import com.example.ui.workspace.IdeFileNode
import com.example.ui.workspace.TreeRowItem
import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [36], qualifiers = "w411dp-h891dp-xxhdpi")
class WorkspaceEnginesAndLocalTest {

  @get:Rule
  val composeRule = createComposeRule()

  @Test
  fun codebaseIntel_normalizesPathsExtractsSymbolsAndRoundTripsZip() {
    assertNull(CodebaseIntelEngine.normalizeProjectPath("../secret.txt"))
    assertNull(CodebaseIntelEngine.normalizeProjectPath("/etc/passwd"))
    assertNull(CodebaseIntelEngine.normalizeProjectPath("node_modules/pkg/index.js"))
    assertEquals("src/app.js", CodebaseIntelEngine.normalizeProjectPath("src//app.js"))

    val entries =
      listOf(
        WorkspaceFileEntry("src/utils.js", "export function formatName(n) { return n.trim(); }"),
        WorkspaceFileEntry("src/main.js", "import { formatName } from './utils.js';\nclass AppRunner {}"),
        WorkspaceFileEntry("package.json", """{"dependencies":{"lodash":"^4.17.21"}}"""),
      )

    val index = CodebaseIntelEngine.buildProjectIndex(entries)
    assertEquals(3, index.totalFiles)
    assertTrue(index.symbols.any { it.name == "formatName" && it.kind == "function" })
    assertTrue(index.symbols.any { it.name == "AppRunner" && it.kind == "class" })
    assertTrue(index.dependencies.any { it.name == "lodash" })

    val zipBytes = CodebaseIntelEngine.buildZipBytes(entries)
    val (unpacked, _) = CodebaseIntelEngine.extractSafeZipEntries(zipBytes)
    assertEquals(3, unpacked.size)
    assertTrue(unpacked.any { it.path == "src/main.js" && it.content.contains("AppRunner") })
  }

  @Test
  fun previewBundler_inlinesRelativeCssAndJsAndInjectsConsoleBridge() {
    val files =
      listOf(
        WorkspaceFileEntry("index.html", "<html><head><link rel=\"stylesheet\" href=\"style.css\"></head><body><script src=\"app.js\"></script></body></html>"),
        WorkspaceFileEntry("style.css", "body { color: red; }"),
        WorkspaceFileEntry("app.js", "console.log('ready');"),
      )
    val html = PreviewBundler.bundleStaticHtml("index.html", files)
    assertTrue(html.contains("<style data-ocong-src=\"style.css\">"))
    assertTrue(html.contains("body { color: red; }"))
    assertTrue(html.contains("<script data-ocong-src=\"app.js\">"))
    assertTrue(html.contains("OcongConsoleBridge"))
  }

  @Test
  fun agentSseParser_parsesStepAndPatchReadyEvents() {
    val stepEv =
      AgentSseClient.parseAgentSseEvent(
        "step",
        """{"step":3,"title":"Menyusun Rencana","status":"running","iterations":1,"maxIterations":10}""",
      )
    assertTrue(stepEv is AgentSseEvent.Step)
    assertEquals(3, (stepEv as AgentSseEvent.Step).step)

    val patchEv =
      AgentSseClient.parseAgentSseEvent(
        "patch_ready",
        """{"runId":"run_99","summary":"Perbaiki bug login","warnings":[],"patches":[{"action":"modify","path":"src/auth.js","beforeContent":"a=1","afterContent":"a=2","reason":"Fix"}]}""",
      )
    assertTrue(patchEv is AgentSseEvent.PatchReady)
    val ready = patchEv as AgentSseEvent.PatchReady
    assertEquals("run_99", ready.runId)
    assertEquals(1, ready.patches.size)
    assertEquals("src/auth.js", ready.patches.first().path)
    assertEquals("a=2", ready.patches.first().afterContent)
  }

  @Test
  fun localProjectRepository_persistsToRoomAndFileSystemWithVersioning() = runTest {
    val context = ApplicationProvider.getApplicationContext<android.content.Context>()
    val db =
      Room.inMemoryDatabaseBuilder(context, ChatOcongDatabase::class.java)
        .allowMainThreadQueries()
        .build()
    try {
      val localMonitor = NetworkMonitor(context)
      val localClient = NetworkClient()
      try {
        val repo =
          LocalProjectRepository(
            dao = db.localProjectDao(),
            fileStore = LocalProjectFileStore(context),
            networkClient = localClient,
            networkMonitor = localMonitor,
          )
        val project = repo.createProject("Tes Lokal", "Desc", "web").getOrThrow()
        val files = db.localProjectDao().listFiles(project.id)
        assertTrue(files.any { it.relativePath == "index.html" })

        val indexFile = files.first { it.relativePath == "index.html" }
        repo.saveFileContent(project.id, indexFile.id, "<h1>Diubah</h1>", recordVersion = true).getOrThrow()
        val content = repo.readFileContent(project.id, "index.html")
        assertEquals("<h1>Diubah</h1>", content)

        val versions = repo.listVersions(project.id, "index.html")
        assertTrue(versions.size >= 2)
        val oldest = versions.last()
        val restored = repo.restoreVersion(project.id, oldest.id).getOrThrow()
        assertTrue(restored.content.contains("Tes Lokal"))

        repo.deleteProject(project.id).getOrThrow()
        assertNotNull(db.localProjectDao())
      } finally {
        runCatching { localMonitor.unregister() }
        runCatching { localClient.okHttpClient.dispatcher.cancelAll() }
        runCatching { localClient.okHttpClient.dispatcher.executorService.shutdownNow() }
        runCatching { localClient.okHttpClient.connectionPool.evictAll() }
      }
    } finally {
      db.close()
    }
  }

  @Test
  fun folderTreeBuilder_sortsFoldersAndFilesHierarchically() {
    val rows =
      buildFolderTreeOrder(
        files =
          listOf(
            IdeFileNode("1", "src/ui/Button.kt", "kotlin", 10),
            IdeFileNode("2", "README.md", "markdown", 20),
          ),
        virtualFolders = setOf("assets"),
      )
    assertTrue(rows.first() is TreeRowItem.FolderRow)
    assertEquals("assets", rows.first().name)
    assertTrue(rows.last() is TreeRowItem.FileRow)
    assertEquals("README.md", rows.last().name)
  }

  @Test
  fun cloudWorkspaceScreen_allowsFreeUserAndTriggersUpgradePro() {
    var upgradeClicked = false
    val vm = CloudWorkspaceViewModel(CloudWorkspaceRepository(NetworkClient()))

    composeRule.setContent {
      ChatOcongTheme(darkTheme = true) {
        CloudWorkspaceScreen(
          state = CloudWorkspaceUiState(),
          isProOrAdmin = false,
          isLoggedIn = true,
          isOnline = true,
          viewModel = vm,
          onOpenUpgradePro = { upgradeClicked = true },
          onOpenLocalWorkspace = {},
          onAskAiWithFile = { _, _ -> },
        )
      }
    }
    composeRule.waitForIdle()

    composeRule.onNodeWithTag("cloud_workspace_screen").assertIsDisplayed()
    composeRule.onNodeWithTag("cloud_free_plan_banner").assertIsDisplayed()
    composeRule.onNodeWithTag("cloud_empty_create_button").assertIsDisplayed()
    composeRule.onNodeWithTag("cloud_free_upgrade_button").performClick()
    assertTrue(upgradeClicked)
  }

  @Test
  fun cloudWorkspaceScreen_showsLoginGateForGuestAndNavigatesToLocal() {
    var localClicked = false
    val vm = CloudWorkspaceViewModel(CloudWorkspaceRepository(NetworkClient()))

    composeRule.setContent {
      ChatOcongTheme(darkTheme = true) {
        CloudWorkspaceScreen(
          state = CloudWorkspaceUiState(),
          isProOrAdmin = false,
          isLoggedIn = false,
          isOnline = true,
          viewModel = vm,
          onOpenUpgradePro = {},
          onOpenLocalWorkspace = { localClicked = true },
          onAskAiWithFile = { _, _ -> },
        )
      }
    }
    composeRule.waitForIdle()

    composeRule.onNodeWithTag("cloud_login_gate").assertIsDisplayed()
    composeRule.onNodeWithTag("cloud_gate_local_button").performClick()
    assertTrue(localClicked)
  }

  @Test
  fun shellDrawer_navigatesToLocalAndCloudWorkspaceWithoutBottomBar() {
    val context = ApplicationProvider.getApplicationContext<android.content.Context>()
    val roomExecutor = java.util.concurrent.Executors.newSingleThreadExecutor()
    val db =
      Room.inMemoryDatabaseBuilder(context, ChatOcongDatabase::class.java)
        .setQueryExecutor(roomExecutor)
        .setTransactionExecutor(roomExecutor)
        .allowMainThreadQueries()
        .build()
    try {
      val localMonitor = NetworkMonitor(context)
      val localClient = NetworkClient()
      val cloudClient = NetworkClient()
      val localRepo =
        LocalProjectRepository(
          dao = db.localProjectDao(),
          fileStore = LocalProjectFileStore(context),
          networkClient = localClient,
          networkMonitor = localMonitor,
        )
      val localVm = LocalWorkspaceViewModel(localRepo)
      val cloudVm = CloudWorkspaceViewModel(CloudWorkspaceRepository(cloudClient))
      val vmStore =
        androidx.lifecycle.ViewModelStore().apply {
          put("local", localVm)
          put("cloud", cloudVm)
        }
      try {

      composeRule.setContent {
        ChatOcongTheme(darkTheme = true) {
          StageOneShellContent(
            uiState = AuthUiState(isOnline = true),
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
            localSlot = { onAskAi, onCloudSynced ->
              LocalWorkspaceScreen(
                state = LocalWorkspaceUiState(),
                isOnline = true,
                isProOrAdmin = false,
                isLoggedIn = true,
                viewModel = localVm,
                onAskAiWithFile = onAskAi,
                onSyncedToCloud = { onCloudSynced() },
              )
            },
            cloudSlot = { onOpenLocal, onAskAi ->
              CloudWorkspaceScreen(
                state = CloudWorkspaceUiState(),
                isProOrAdmin = false,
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

      composeRule.onNodeWithTag("chat_drawer_button").performClick()
      composeRule.waitForIdle()
      composeRule.onNodeWithTag("nav_local").performClick()
      composeRule.waitForIdle()
      composeRule.onNodeWithTag("local_workspace_screen").assertIsDisplayed()

      composeRule.onNodeWithTag("shell_drawer_button").performClick()
      composeRule.waitForIdle()
      composeRule.onNodeWithTag("nav_cloud").performClick()
      composeRule.waitForIdle()
      composeRule.onNodeWithTag("cloud_workspace_screen").assertIsDisplayed()
      composeRule.onNodeWithTag("cloud_free_plan_banner").assertIsDisplayed()
      } finally {
        vmStore.clear()
        runCatching { localMonitor.unregister() }
        listOf(localClient, cloudClient).forEach { c ->
          runCatching { c.okHttpClient.dispatcher.cancelAll() }
          runCatching { c.okHttpClient.dispatcher.executorService.shutdownNow() }
          runCatching { c.okHttpClient.connectionPool.evictAll() }
        }
        roomExecutor.shutdown()
        if (!roomExecutor.awaitTermination(2, java.util.concurrent.TimeUnit.SECONDS)) {
          roomExecutor.shutdownNow()
        }
      }
    } finally {
      db.close()
    }
  }

  @Test
  @Config(qualifiers = "w1000dp-h800dp-xxhdpi")
  fun tabletShell_showsAdaptiveNavigationRail() {
    composeRule.setContent {
      ChatOcongTheme(darkTheme = true) {
        StageOneShellContent(
          uiState = AuthUiState(isOnline = true),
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
        )
      }
    }
    composeRule.waitForIdle()

    composeRule.onNodeWithTag("tablet_navigation_rail").assertIsDisplayed()
    composeRule.onNodeWithTag("nav_chat").assertIsDisplayed()
    composeRule.onNodeWithTag("nav_local").assertIsDisplayed()
    composeRule.onNodeWithTag("nav_cloud").assertIsDisplayed()
    composeRule.onNodeWithTag("nav_account").assertIsDisplayed()
    composeRule.onNodeWithTag("nav_local").performClick()
    composeRule.waitForIdle()
    composeRule.onNodeWithTag("shell_theme_toggle_button").assertIsDisplayed()
  }
}
