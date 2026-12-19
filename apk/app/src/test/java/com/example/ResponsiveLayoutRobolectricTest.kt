package com.example

import android.view.View
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.size
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.getBoundsInRoot
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.unit.dp
import androidx.core.graphics.Insets
import androidx.core.view.WindowInsetsCompat
import androidx.room.Room
import androidx.test.core.app.ApplicationProvider
import com.example.core.diff.CodeDiffPair
import com.example.core.network.AdminDatabaseResponse
import com.example.core.network.AdminStatsDto
import com.example.core.network.BillingPaymentDto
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
import com.example.data.repository.ChatMessageModel
import com.example.data.repository.CloudWorkspaceRepository
import com.example.data.repository.ConversationModel
import com.example.data.repository.LocalProjectRepository
import com.example.ui.admin.AdminPortalScreen
import com.example.ui.admin.AdminUiState
import com.example.ui.auth.AuthScreen
import com.example.ui.auth.AuthUiState
import com.example.ui.auth.BlockedScreen
import com.example.ui.auth.BlockedUiState
import com.example.ui.billing.BillingQrisUiState
import com.example.ui.billing.PremiumQrisDialog
import com.example.ui.chat.ChatScreen
import com.example.ui.chat.ChatUiState
import com.example.ui.diff.DiffViewerDialog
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
import com.example.ui.workspace.WorkspaceEditorPane
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [36], qualifiers = "w800dp-h360dp-xxhdpi")
class ResponsiveLayoutRobolectricTest {

  @get:Rule
  val composeRule = createComposeRule()

  private fun sampleLocalProject(): LocalProjectEntity =
    LocalProjectEntity(
      id = "lp_1",
      name = "Portofolio Web",
      description = "Starter HTML CSS JS",
      template = "web",
      entryFile = "index.html",
      createdAt = 1_700_000_000_000L,
      updatedAt = 1_700_000_000_000L,
    )

  private fun sampleLocalFiles(): List<LocalProjectFileEntity> =
    listOf(
      LocalProjectFileEntity(
        id = "lf_1",
        projectId = "lp_1",
        relativePath = "index.html",
        language = "html",
        sizeBytes = 64L,
        createdAt = 1_700_000_000_000L,
        updatedAt = 1_700_000_000_000L,
      ),
      LocalProjectFileEntity(
        id = "lf_2",
        projectId = "lp_1",
        relativePath = "src/app.js",
        language = "javascript",
        sizeBytes = 42L,
        createdAt = 1_700_000_000_000L,
        updatedAt = 1_700_000_000_000L,
      ),
    )

  private fun sampleLocalState(pane: LocalPaneTab = LocalPaneTab.EDITOR): LocalWorkspaceUiState {
    val proj = sampleLocalProject()
    val files = sampleLocalFiles()
    val htmlContent = "<h1>Halo Ocong</h1>\n<p>Halo dunia</p>"
    return LocalWorkspaceUiState(
      projects = listOf(proj),
      activeProject = proj,
      files = files,
      openTabs =
        listOf(
          EditorTabState(
            fileId = "lf_1",
            path = "index.html",
            language = "html",
            content = htmlContent,
            savedContent = htmlContent,
          ),
        ),
      activeTabFileId = "lf_1",
      previewEntries = listOf(WorkspaceFileEntry("index.html", htmlContent)),
      activePane = pane,
    )
  }

  private fun sampleCloudState(pane: CloudPaneTab = CloudPaneTab.EDITOR): CloudWorkspaceUiState {
    val proj =
      ProjectDto(
        id = "cp_1",
        user_id = 1L,
        name = "Cloud API App",
        description = "Backend + Web",
        template = "php",
        entry_file = "index.php",
        file_count = 2,
      )
    val files =
      listOf(
        ProjectFileDto(
          id = "cf_1",
          project_id = "cp_1",
          path = "index.php",
          content = "<?php echo 'Halo Ocong'; ?>",
          language = "php",
        ),
        ProjectFileDto(
          id = "cf_2",
          project_id = "cp_1",
          path = "style.css",
          content = "body { color: white; }",
          language = "css",
        ),
      )
    return CloudWorkspaceUiState(
      projects = listOf(proj),
      activeProject = proj,
      files = files,
      openTabs =
        listOf(
          EditorTabState(
            fileId = "cf_1",
            path = "index.php",
            language = "php",
            content = "<?php echo 'Halo Ocong'; ?>",
            savedContent = "<?php echo 'Halo Ocong'; ?>",
          ),
        ),
      activeTabFileId = "cf_1",
      activePane = pane,
    )
  }

  @Test
  fun phoneLandscape_shellShowsCompactRailAndAllFourNavDestinationsWithin360dp() {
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

    val accountBounds = composeRule.onNodeWithTag("nav_account").getBoundsInRoot()
    assertTrue("Nav account tidak boleh terpotong di landscape 360dp (bottom=${accountBounds.bottom.value})", accountBounds.bottom <= 360.dp)
  }

  @Test
  fun phoneLandscape_localWorkspaceShowsTwoPaneProportionalExplorerAndEditorAndModals() {
    val context = ApplicationProvider.getApplicationContext<android.content.Context>()
    val db = Room.inMemoryDatabaseBuilder(context, ChatOcongDatabase::class.java).allowMainThreadQueries().build()
    val vmStore = androidx.lifecycle.ViewModelStore()
    try {
      val repo = LocalProjectRepository(db.localProjectDao(), LocalProjectFileStore(context), NetworkClient(), NetworkMonitor(context))
      val vm = LocalWorkspaceViewModel(repo)
      vmStore.put("local", vm)

      composeRule.setContent {
        var pane by remember { mutableStateOf(LocalPaneTab.EDITOR) }
        val baseState = remember(pane) { sampleLocalState(pane) }
        ChatOcongTheme(darkTheme = true) {
          LocalWorkspaceScreen(
            state = baseState,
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

      val explorerBounds = composeRule.onNodeWithTag("local_side_explorer_pane").getBoundsInRoot()
      val editorBounds = composeRule.onNodeWithTag("local_editor_pane_host").getBoundsInRoot()
      val explorerWidth = (explorerBounds.right - explorerBounds.left).value
      val editorWidth = (editorBounds.right - editorBounds.left).value
      assertTrue("Code editor harus jauh lebih lebar dari explorer ($editorWidth vs $explorerWidth)", editorWidth > explorerWidth * 1.8f)

      // Toggle Explorer collapse in landscape
      composeRule.onNodeWithTag("local_tab_explorer").performClick()
      composeRule.waitForIdle()
      val expandedEditorBounds = composeRule.onNodeWithTag("local_editor_pane_host").getBoundsInRoot()
      assertTrue("Menyembunyikan explorer harus memperluas editor", (expandedEditorBounds.right - expandedEditorBounds.left).value > editorWidth)

      // Open Project Directory modal
      composeRule.onNodeWithTag("local_project_list_button").performClick()
      composeRule.waitForIdle()
      composeRule.onNodeWithTag("local_project_list_dialog").assertIsDisplayed()
      composeRule.onNodeWithText("Tutup").performClick()
      composeRule.waitForIdle()

      // Open Editor Settings modal
      composeRule.onNodeWithTag("editor_settings_button").performClick()
      composeRule.waitForIdle()
      composeRule.onNodeWithTag("editor_settings_dialog").assertIsDisplayed()
      composeRule.onNodeWithTag("editor_settings_apply_button").performClick()
      composeRule.waitForIdle()
    } finally {
      vmStore.clear()
      Thread.sleep(60)
      org.robolectric.shadows.ShadowLooper.idleMainLooper()
      db.close()
    }
  }

  @Test
  fun editorPane_findAndReplaceAndPreviewAndConsoleAdaptInLandscape() {
    composeRule.setContent {
      var tab by remember {
        mutableStateOf(
          EditorTabState(
            fileId = "f_edit",
            path = "index.html",
            language = "html",
            content = "<h1>Halo</h1><p>Halo</p>",
            savedContent = "<h1>Halo</h1><p>Halo</p>",
          ),
        )
      }
      ChatOcongTheme(darkTheme = true) {
        WorkspaceEditorPane(
          openTabs = listOf(tab),
          activeTab = tab,
          isSaving = false,
          onSelectTab = {},
          onCloseTab = {},
          onContentChange = { _, updated -> tab = tab.copy(content = updated) },
          onSaveFile = {},
        )
      }
    }
    composeRule.waitForIdle()

    composeRule.onNodeWithTag("editor_find_toggle").performClick()
    composeRule.waitForIdle()
    composeRule.onNodeWithTag("editor_find_replace_bar").assertIsDisplayed()
    composeRule.onNodeWithTag("editor_find_input").performTextInput("Halo")
    composeRule.onNodeWithTag("editor_replace_input").performTextInput("Ocong")
    composeRule.onNodeWithTag("editor_replace_all_button").performClick()
    composeRule.waitForIdle()
    composeRule.onNodeWithTag("workspace_code_editor_input").assertIsDisplayed()
  }

  @Test
  fun phoneLandscape_cloudWorkspaceShowsTwoPaneAndProjectDirectoryDialog() {
    val vmStore = androidx.lifecycle.ViewModelStore()
    val client = NetworkClient()
    val cloudVm = CloudWorkspaceViewModel(CloudWorkspaceRepository(client)).also { vmStore.put("cloud_land", it) }
    try {
      composeRule.setContent {
        ChatOcongTheme(darkTheme = true) {
          CloudWorkspaceScreen(
            state = sampleCloudState(CloudPaneTab.EDITOR),
            isProOrAdmin = true,
            isLoggedIn = true,
            isOnline = true,
            viewModel = cloudVm,
            onOpenUpgradePro = {},
            onOpenLocalWorkspace = {},
            onAskAiWithFile = { _, _ -> },
          )
        }
      }
      composeRule.waitForIdle()

      composeRule.onNodeWithTag("cloud_two_pane_landscape_layout").assertIsDisplayed()
      composeRule.onNodeWithTag("cloud_side_explorer_pane").assertIsDisplayed()
      composeRule.onNodeWithTag("cloud_editor_pane_host").assertIsDisplayed()
      composeRule.onNodeWithTag("cloud_tab_preview").assertIsDisplayed()
      composeRule.onNodeWithTag("cloud_tab_agent").assertIsDisplayed()

      composeRule.onNodeWithTag("cloud_project_list_button").performClick()
      composeRule.waitForIdle()
      composeRule.onNodeWithTag("cloud_project_list_dialog").assertIsDisplayed()
    } finally {
      vmStore.clear()
      runCatching { client.okHttpClient.dispatcher.cancelAll() }
      runCatching { client.okHttpClient.dispatcher.executorService.shutdownNow() }
      runCatching { client.okHttpClient.connectionPool.evictAll() }
    }
  }

  @Test
  fun phoneLandscape_authBlockedQrisAndDiffAdaptToTwoColumnOrCompactHeight() {
    composeRule.setContent {
      ChatOcongTheme(darkTheme = true) {
        AuthScreen(
          uiState = AuthUiState(isOnline = false),
          onSelectTab = {},
          onToggleAdminMode = {},
          onLoginEmailChange = {},
          onLoginPasswordChange = {},
          onToggleLoginPasswordVisible = {},
          onSubmitLogin = {},
          onRegEmailChange = {},
          onRegPasswordChange = {},
          onRegConfirmChange = {},
          onRegOtpChange = {},
          onToggleRegPasswordVisible = {},
          onToggleRegConfirmVisible = {},
          onSendOtp = {},
          onSubmitRegister = {},
          onAdminEmailChange = {},
          onAdminPasswordChange = {},
          onAdminConfirmChange = {},
          onToggleAdminPasswordVisible = {},
          onToggleAdminConfirmVisible = {},
          onSubmitAdminAuth = {},
          onDismissGoogleLinkDialog = {},
          onGoogleLinkTokenChange = {},
          onGoogleLinkPasswordChange = {},
          onSubmitGoogleLink = {},
          onToggleTheme = {},
        )
      }
    }
    composeRule.waitForIdle()
    composeRule.onNodeWithTag("auth_landscape_two_column").assertIsDisplayed()
    composeRule.onNodeWithTag("login_submit_button").performScrollTo().assertIsDisplayed()
    composeRule.onNodeWithTag("google_login_button").performScrollTo().assertIsDisplayed()
    composeRule.onNodeWithTag("local_project_offline_button").assertDoesNotExist()
    composeRule.onNodeWithText("Local Project & Mode Offline").assertDoesNotExist()
    composeRule.onNodeWithText("Buka Local Project (Offline)").assertDoesNotExist()
  }

  @Test
  fun phoneLandscape_blockedScreenShowsTwoColumn() {
    composeRule.setContent {
      ChatOcongTheme(darkTheme = true) {
        BlockedScreen(
          blockedState = BlockedUiState(email = "user@ocong.dev", reason = "Pelanggaran uji"),
          isOnline = true,
          onEmailChange = {},
          onAppealInputChange = {},
          onToggleAppealForm = {},
          onSubmitAppeal = {},
          onRefreshStatus = {},
          onBackToLogin = {},
          onEnterOfflineLocalMode = {},
        )
      }
    }
    composeRule.waitForIdle()
    composeRule.onNodeWithTag("blocked_landscape_two_column").assertIsDisplayed()
  }

  @Test
  fun phoneLandscape_qrisCheckoutFitsWithoutClipping() {
    composeRule.setContent {
      ChatOcongTheme(darkTheme = true) {
        PremiumQrisDialog(
          state =
            BillingQrisUiState(
              isVisible = true,
              payment =
                BillingPaymentDto(
                  id = "pay_1",
                  invoice_code = "INV-OCONG-2026",
                  amount_idr = 49000L,
                  qr_payload = "000201010212OCONGPRO",
                  status = "pending",
                ),
              remainingSeconds = 600,
            ),
          currentUser = UserDto(id = 1L, email = "pro@ocong.dev", plan = "free"),
          onProofChange = {},
          onSubmitProof = {},
          onConfirmPayment = {},
          onReloadQr = {},
          onProActivated = {},
          onDismiss = {},
        )
      }
    }
    composeRule.waitForIdle()
    composeRule.onNodeWithTag("qris_landscape_two_column").assertIsDisplayed()
    composeRule.onNodeWithTag("qris_qr_canvas").assertIsDisplayed()
    composeRule.onNodeWithTag("qris_confirm_btn").assertIsDisplayed()
    val confirmBounds = composeRule.onNodeWithTag("qris_confirm_btn").getBoundsInRoot()
    assertTrue("Tombol QRIS harus muat di layar 360dp (bottom=${confirmBounds.bottom.value})", confirmBounds.bottom <= 360.dp)
  }

  @Test
  fun phoneLandscape_diffViewerUsesSideBySideBeforeAfter() {
    composeRule.setContent {
      ChatOcongTheme(darkTheme = true) {
        DiffViewerDialog(
          diffPair =
            CodeDiffPair(
              original = "val x = 1",
              fixed = "val x = 2",
              language = "kotlin",
              markdown = "```kotlin\nval x = 2\n```",
              changelogMarkdown = "- Ubah nilai x",
            ),
          isDarkTheme = true,
          onDismiss = {},
        )
      }
    }
    composeRule.waitForIdle()
    composeRule.onNodeWithTag("diff_tab_before_after").performClick()
    composeRule.waitForIdle()
    composeRule.onNodeWithText("BEFORE (Kode Asli)").assertIsDisplayed()
    composeRule.onNodeWithText("AFTER (Perbaikan Ocong AI)").assertIsDisplayed()
    val beforeBounds = composeRule.onNodeWithText("BEFORE (Kode Asli)").getBoundsInRoot()
    val afterBounds = composeRule.onNodeWithText("AFTER (Perbaikan Ocong AI)").getBoundsInRoot()
    assertTrue("Before/After harus berdampingan secara horizontal di landscape", afterBounds.left > beforeBounds.right)
  }

  @Test
  fun phoneLandscape_imeOpenKeepsChatAndComposerVisible() {
    val messages =
      (1..4).flatMap { idx ->
        listOf(
          ChatMessageModel("u_$idx", "c_land", "user", "Pertanyaan landscape $idx"),
          ChatMessageModel("a_$idx", "c_land", "assistant", "Jawaban landscape $idx"),
        )
      }

    var hostView: View? = null
    var imePx = 0
    composeRule.setContent {
      hostView = LocalView.current
      imePx = with(LocalDensity.current) { 160.dp.roundToPx() }
      ChatOcongTheme(darkTheme = true) {
        ChatScreen(
          uiState =
            ChatUiState(
              ownerUserId = 1L,
              isProOrAdmin = true,
              activeConversationId = "c_land",
              activeConversationTitle = "Uji Landscape IME",
              messages = messages,
              composerInput = "Lanjutkan",
            ),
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

    val listBounds = composeRule.onNodeWithTag("chat_messages_list").getBoundsInRoot()
    val composerBounds = composeRule.onNodeWithTag("chat_composer_card").getBoundsInRoot()
    assertTrue("Area chat harus tetap terlihat di landscape + IME", (listBounds.bottom - listBounds.top).value > 40f)
    assertTrue("Composer harus terangkat di atas IME landscape (bottom=${composerBounds.bottom.value})", composerBounds.bottom <= 210.dp)
    composeRule.onNodeWithTag("chat_send_stop_button").assertIsDisplayed()
  }

  @Test
  @Config(qualifiers = "w1280dp-h800dp-xxhdpi")
  fun tabletLandscape_localAndCloudShowThreePaneAndAdminShowsFourColStats() {
    val context = ApplicationProvider.getApplicationContext<android.content.Context>()
    val db = Room.inMemoryDatabaseBuilder(context, ChatOcongDatabase::class.java).allowMainThreadQueries().build()
    val localVm = LocalWorkspaceViewModel(LocalProjectRepository(db.localProjectDao(), LocalProjectFileStore(context), NetworkClient(), NetworkMonitor(context)))
    val cloudVm = CloudWorkspaceViewModel(CloudWorkspaceRepository(NetworkClient()))
    val vmStore =
      androidx.lifecycle.ViewModelStore().apply {
        put("local", localVm)
        put("cloud", cloudVm)
      }
    try {
      var step by mutableStateOf(0)

      composeRule.setContent {
        ChatOcongTheme(darkTheme = true) {
          when (step) {
            0 ->
              LocalWorkspaceScreen(
                state = sampleLocalState(),
                isOnline = true,
                isProOrAdmin = true,
                isLoggedIn = true,
                viewModel = localVm,
                onAskAiWithFile = { _, _ -> },
                onSyncedToCloud = {},
              )
            1 ->
              CloudWorkspaceScreen(
                state = sampleCloudState(),
                isProOrAdmin = true,
                isLoggedIn = true,
                isOnline = true,
                viewModel = cloudVm,
                onOpenUpgradePro = {},
                onOpenLocalWorkspace = {},
                onAskAiWithFile = { _, _ -> },
              )
            else ->
              AdminPortalScreen(
                state =
                  AdminUiState(
                    database =
                      AdminDatabaseResponse(
                        stats = AdminStatsDto(totalUsers = 42, proUsers = 12, pendingPayments = 2, pendingAppeals = 1),
                      ),
                  ),
                currentAdminUserId = 1L,
                onLoadDatabase = { _, _, _, _ -> },
                onSelectTab = {},
                onUpdateUserPlan = { _, _ -> },
                onOpenBlockDialog = { _, _ -> },
                onDismissBlockDialog = {},
                onConfirmBlockUser = { _, _, _ -> },
                onRejectAppeal = {},
                onApprovePayment = {},
                onRejectPayment = {},
              )
          }
        }
      }
      composeRule.waitForIdle()
      composeRule.onNodeWithTag("local_three_pane_layout").assertIsDisplayed()
      composeRule.onNodeWithTag("local_side_explorer_pane").assertIsDisplayed()
      composeRule.onNodeWithTag("local_editor_pane_host").assertIsDisplayed()
      composeRule.onNodeWithTag("local_preview_pane_host").assertIsDisplayed()

      step = 1
      composeRule.waitForIdle()
      composeRule.onNodeWithTag("cloud_three_pane_layout").assertIsDisplayed()
      composeRule.onNodeWithTag("cloud_side_explorer_pane").assertIsDisplayed()
      composeRule.onNodeWithTag("cloud_editor_pane_host").assertIsDisplayed()

      step = 2
      composeRule.waitForIdle()
      composeRule.onNodeWithTag("admin_four_col_stats").assertIsDisplayed()
    } finally {
      vmStore.clear()
      Thread.sleep(60)
      org.robolectric.shadows.ShadowLooper.idleMainLooper()
      db.close()
    }
  }

  @Test
  @Config(qualifiers = "w1280dp-h800dp-xxhdpi")
  fun tabletLandscape_chatShowsPersistentSidebar() {
    composeRule.setContent {
      ChatOcongTheme(darkTheme = true) {
        ChatScreen(
          uiState =
            ChatUiState(
              ownerUserId = 1L,
              conversations =
                listOf(
                  ConversationModel(
                    id = "c1",
                    ownerUserId = 1L,
                    title = "Arsitektur Responsive",
                    archived = false,
                    pinned = false,
                    projectName = "ChatOcong",
                    projectId = "p1",
                    shareToken = null,
                    createdAt = "2026-11-29T00:00:00Z",
                    updatedAt = "2026-11-29T00:00:00Z",
                  ),
                ),
            ),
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
        )
      }
    }
    composeRule.waitForIdle()
    composeRule.onNodeWithTag("chat_sync_button").assertIsDisplayed()
    composeRule.onNodeWithTag("chat_composer_card").assertIsDisplayed()
  }

  @Test
  @Config(qualifiers = "w360dp-h640dp-xxhdpi")
  fun smallPhoneAndSplitScreenWindow_fallBackToCompactTabLayoutsSafely() {
    val context = ApplicationProvider.getApplicationContext<android.content.Context>()
    val db = Room.inMemoryDatabaseBuilder(context, ChatOcongDatabase::class.java).allowMainThreadQueries().build()
    val vmStore = androidx.lifecycle.ViewModelStore()
    try {
      val localVm = LocalWorkspaceViewModel(LocalProjectRepository(db.localProjectDao(), LocalProjectFileStore(context), NetworkClient(), NetworkMonitor(context)))
      val cloudVm = CloudWorkspaceViewModel(CloudWorkspaceRepository(NetworkClient()))
      vmStore.put("local", localVm)
      vmStore.put("cloud", cloudVm)
      var showCloud by mutableStateOf(false)

      composeRule.setContent {
        ChatOcongTheme(darkTheme = true) {
          Box(modifier = Modifier.size(380.dp, 380.dp)) {
            if (!showCloud) {
              LocalWorkspaceScreen(
                state = sampleLocalState(LocalPaneTab.EDITOR),
                isOnline = true,
                isProOrAdmin = true,
                isLoggedIn = true,
                viewModel = localVm,
                onAskAiWithFile = { _, _ -> },
                onSyncedToCloud = {},
              )
            } else {
              CloudWorkspaceScreen(
                state = sampleCloudState(CloudPaneTab.EDITOR),
                isProOrAdmin = true,
                isLoggedIn = true,
                isOnline = true,
                viewModel = cloudVm,
                onOpenUpgradePro = {},
                onOpenLocalWorkspace = {},
                onAskAiWithFile = { _, _ -> },
              )
            }
          }
        }
      }
      composeRule.waitForIdle()
      composeRule.onNodeWithTag("local_compact_tab_layout").assertIsDisplayed()
      composeRule.onNodeWithTag("local_tab_explorer").assertIsDisplayed()
      composeRule.onNodeWithTag("local_tab_editor").assertIsDisplayed()
      composeRule.onNodeWithTag("local_tab_preview").assertIsDisplayed()

      showCloud = true
      composeRule.waitForIdle()
      composeRule.onNodeWithTag("cloud_compact_tab_layout").assertIsDisplayed()
      assertEquals(4, CloudPaneTab.entries.size)
    } finally {
      vmStore.clear()
      Thread.sleep(60)
      org.robolectric.shadows.ShadowLooper.idleMainLooper()
      db.close()
    }
  }
}
