package com.example

import android.content.res.Configuration
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.luminance
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performSemanticsAction
import androidx.compose.ui.test.performTextClearance
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.unit.dp
import com.example.core.network.AdminDatabaseResponse
import com.example.core.network.AdminFilterCountsDto
import com.example.core.network.AdminPaginationDto
import com.example.core.network.AdminStatsDto
import com.example.core.network.BillingPaymentDto
import com.example.core.network.GitHubAccountDto
import com.example.core.network.UserDto
import com.example.core.workspace.WorkspaceFileEntry
import com.example.data.repository.ChatMessageModel
import com.example.ui.admin.AdminPortalScreen
import com.example.ui.admin.AdminUiState
import com.example.ui.auth.AuthScreen
import com.example.ui.auth.AuthTab
import com.example.ui.auth.AuthUiState
import com.example.ui.auth.BlockedScreen
import com.example.ui.auth.BlockedUiState
import com.example.ui.auth.GoogleLinkDialogState
import com.example.ui.billing.BillingQrisUiState
import com.example.ui.billing.PremiumQrisDialog
import com.example.ui.chat.ChatComposerDock
import com.example.ui.chat.ChatSidebarContent
import com.example.ui.chat.ChatUiState
import com.example.ui.chat.MemoryManagerDialog
import com.example.ui.chat.OcongFeatureModal
import com.example.ui.chat.OcongFeatureModalDialog
import com.example.ui.chat.OcongTool
import com.example.ui.chat.UserMessageBubble
import com.example.ui.chat.WorkspaceContextDialog
import com.example.ui.settings.SettingsAccountScreen
import com.example.ui.theme.ChatOcongTheme
import com.example.ui.theme.OcongDarkBgInput
import com.example.ui.theme.OcongDarkTextMuted
import com.example.ui.theme.OcongLightBgInput
import com.example.ui.theme.OcongLightTextMuted
import com.example.ui.theme.resolveEffectiveAppLocale
import com.example.ui.workspace.AgenticCodingPanel
import com.example.ui.workspace.CategorizedCommandPaletteDialog
import com.example.ui.workspace.CloudWorkspaceUiState
import com.example.ui.workspace.EditorTabState
import com.example.ui.workspace.IdeFileNode
import com.example.ui.workspace.PhpPreviewRuntimeState
import com.example.ui.workspace.WorkspaceCommandAction
import com.example.ui.workspace.WorkspaceEditorPane
import com.example.ui.workspace.WorkspaceExplorerPane
import com.example.ui.workspace.WorkspaceExplorerTab
import com.example.ui.workspace.WorkspaceGitHubUiState
import com.example.ui.workspace.WorkspacePreviewPane
import com.example.ui.workspace.WorkspaceProjectChatPanel
import com.example.ui.workspace.WorkspaceTerminalPane
import java.util.Locale
import kotlin.math.max
import kotlin.math.min
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [36], qualifiers = "w411dp-h891dp-xxhdpi")
class PlaceholderStandardizationTests {

  @get:Rule
  val composeRule = createComposeRule()

  private fun contrastRatio(fg: Color, bg: Color): Float {
    val l1 = fg.luminance()
    val l2 = bg.luminance()
    val lighter = max(l1, l2)
    val darker = min(l1, l2)
    return (lighter + 0.05f) / (darker + 0.05f)
  }

  @Test
  fun authScreen_placeholdersAppearWhenFocusedEmpty_disappearOnInput_andReappearWhenCleared() {
    var uiState by mutableStateOf(AuthUiState(selectedTab = AuthTab.LOGIN))
    var submittedEmail: String? = null
    var submittedPassword: String? = null

    composeRule.setContent {
      ChatOcongTheme(darkTheme = true, aiLanguageMode = "fixed", aiLanguageCode = "id") {
        AuthScreen(
          uiState = uiState,
          onSelectTab = { uiState = uiState.copy(selectedTab = it) },
          onToggleAdminMode = { uiState = uiState.copy(isAdminMode = it) },
          onLoginEmailChange = { uiState = uiState.copy(loginEmail = it) },
          onLoginPasswordChange = { uiState = uiState.copy(loginPassword = it) },
          onToggleLoginPasswordVisible = {},
          onSubmitLogin = {
            submittedEmail = uiState.loginEmail
            submittedPassword = uiState.loginPassword
          },
          onRegEmailChange = { uiState = uiState.copy(regEmail = it) },
          onRegPasswordChange = { uiState = uiState.copy(regPassword = it) },
          onRegConfirmChange = { uiState = uiState.copy(regConfirmPassword = it) },
          onRegOtpChange = { uiState = uiState.copy(regOtp = it) },
          onToggleRegPasswordVisible = {},
          onToggleRegConfirmVisible = {},
          onSendOtp = {},
          onSubmitRegister = {},
          onAdminEmailChange = { uiState = uiState.copy(adminEmail = it) },
          onAdminPasswordChange = { uiState = uiState.copy(adminPassword = it) },
          onAdminConfirmChange = { uiState = uiState.copy(adminConfirmPassword = it) },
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
    composeRule.onNodeWithText("Email").assertIsDisplayed()
    composeRule.onNodeWithText("Password").assertIsDisplayed()

    // Focusing empty fields reveals Material 3 placeholders
    composeRule.onNodeWithTag("login_email_input").performClick()
    composeRule.waitForIdle()
    composeRule.onNodeWithText("coder@contoh.com").assertIsDisplayed()

    composeRule.onNodeWithTag("login_password_input").performClick()
    composeRule.waitForIdle()
    composeRule.onNodeWithText("Masukkan password kamu...").assertIsDisplayed()

    // Submitting with empty fields must never send placeholder text
    composeRule.onNodeWithTag("login_submit_button").performClick()
    composeRule.waitForIdle()
    assertEquals("", submittedEmail)
    assertEquals("", submittedPassword)

    // Typing hides placeholder
    composeRule.onNodeWithTag("login_email_input").performTextInput("dev@ocong.id")
    composeRule.onNodeWithTag("login_password_input").performTextInput("rahasia123")
    composeRule.waitForIdle()
    assertTrue(composeRule.onAllNodesWithText("coder@contoh.com").fetchSemanticsNodes().isEmpty())
    assertTrue(composeRule.onAllNodesWithText("Masukkan password kamu...").fetchSemanticsNodes().isEmpty())

    // Clearing restores placeholder when field is empty
    composeRule.onNodeWithTag("login_email_input").performTextClearance()
    composeRule.onNodeWithTag("login_email_input").performClick()
    composeRule.waitForIdle()
    composeRule.onNodeWithText("coder@contoh.com").assertIsDisplayed()

    // Register tab placeholders & permanent labels
    uiState = uiState.copy(selectedTab = AuthTab.REGISTER)
    composeRule.waitForIdle()
    composeRule.onNodeWithText("Gmail / Email").assertIsDisplayed()
    composeRule.onNodeWithText("Kode OTP Gmail (6 digit)").assertIsDisplayed()

    composeRule.onNodeWithTag("reg_email_input").performClick()
    composeRule.waitForIdle()
    composeRule.onNodeWithText("nama@gmail.com").assertIsDisplayed()

    composeRule.onNodeWithTag("reg_otp_input").performClick()
    composeRule.waitForIdle()
    composeRule.onNodeWithText("123456").assertIsDisplayed()

    // Admin setup mode placeholders
    uiState = uiState.copy(isAdminMode = true, adminSetupRequired = true)
    composeRule.waitForIdle()
    composeRule.onNodeWithTag("admin_email_input").performClick()
    composeRule.waitForIdle()
    composeRule.onNodeWithText("admin@contoh.com").assertIsDisplayed()
    composeRule.onNodeWithTag("admin_password_input").performClick()
    composeRule.waitForIdle()
    composeRule.onNodeWithText("Masukkan password admin...").assertIsDisplayed()
  }

  @Test
  fun googleLinkAndWorkspaceContextDialogs_renderPlaceholders() {
    var authState by mutableStateOf(
      AuthUiState(googleLinkDialog = GoogleLinkDialogState(isVisible = true, email = "user@gmail.com")),
    )
    var linkToken by mutableStateOf("")
    var linkPw by mutableStateOf("")

    composeRule.setContent {
      ChatOcongTheme(darkTheme = true, aiLanguageMode = "fixed", aiLanguageCode = "id") {
        AuthScreen(
          uiState = authState.copy(
            googleLinkDialog = authState.googleLinkDialog.copy(linkToken = linkToken, password = linkPw),
          ),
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
          onGoogleLinkTokenChange = { linkToken = it },
          onGoogleLinkPasswordChange = { linkPw = it },
          onSubmitGoogleLink = {},
          onToggleTheme = {},
        )
      }
    }

    composeRule.waitForIdle()
    composeRule.onNodeWithTag("google_link_token_input").performClick()
    composeRule.mainClock.advanceTimeBy(300)
    composeRule.waitForIdle()
    composeRule.onNodeWithText("Tempel token tautan akun...").assertIsDisplayed()

    composeRule.onNodeWithTag("google_link_password_input").performClick()
    composeRule.mainClock.advanceTimeBy(300)
    composeRule.waitForIdle()
    composeRule.onNodeWithText("Masukkan password Chat Ocong...").assertIsDisplayed()

    composeRule.onNodeWithTag("google_link_password_input").performTextInput("secret123")
    composeRule.waitForIdle()
    assertTrue(composeRule.onAllNodesWithText("Masukkan password Chat Ocong...").fetchSemanticsNodes().isEmpty())
  }

  @Test
  fun blockedScreen_placeholdersAppearWhenFocusedEmpty_andDisappearOnInput() {
    var blockedState by mutableStateOf(
      BlockedUiState(email = "", isAppealFormVisible = true, reason = "Spam"),
    )

    composeRule.setContent {
      ChatOcongTheme(darkTheme = false, aiLanguageMode = "fixed", aiLanguageCode = "en") {
        Box(modifier = Modifier.fillMaxSize()) {
          BlockedScreen(
            blockedState = blockedState,
            isOnline = true,
            onEmailChange = { blockedState = blockedState.copy(email = it) },
            onAppealInputChange = { blockedState = blockedState.copy(appealInput = it) },
            onToggleAppealForm = { blockedState = blockedState.copy(isAppealFormVisible = it) },
            onSubmitAppeal = {},
            onRefreshStatus = {},
            onBackToLogin = {},
            onEnterOfflineLocalMode = {},
          )
        }
      }
    }

    composeRule.waitForIdle()
    composeRule.onNodeWithTag("blocked_email_input").performClick()
    composeRule.waitForIdle()
    composeRule.onNodeWithText("name@gmail.com").assertIsDisplayed()

    composeRule.onNodeWithTag("blocked_appeal_input").performClick()
    composeRule.waitForIdle()
    composeRule.onNodeWithText("Explain why your account should be unblocked...").assertIsDisplayed()

    composeRule.onNodeWithTag("blocked_appeal_input").performTextInput("Used by dev team")
    composeRule.waitForIdle()
    assertTrue(composeRule.onAllNodesWithText("Explain why your account should be unblocked...").fetchSemanticsNodes().isEmpty())
  }

  @Test
  fun adminPortalAndBillingQris_renderLocalizedPlaceholders() {
    var adminState by mutableStateOf(
      AdminUiState(
        activeTab = "users",
        blockDialogUserId = 99L,
        blockDialogEmail = "target@ocong.id",
        database =
          AdminDatabaseResponse(
            stats = AdminStatsDto(totalUsers = 1),
            filterCounts = AdminFilterCountsDto(all = 1),
            pagination = AdminPaginationDto(total = 1),
          ),
      ),
    )

    composeRule.setContent {
      ChatOcongTheme(darkTheme = true, aiLanguageMode = "fixed", aiLanguageCode = "en") {
        Box(modifier = Modifier.fillMaxSize().verticalScroll(rememberScrollState())) {
          AdminPortalScreen(
            state = adminState,
            currentAdminUserId = 1L,
            onLoadDatabase = { _, _, _, _ -> },
            onSelectTab = { adminState = adminState.copy(activeTab = it) },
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
    composeRule.onNodeWithText("Search email or username...").assertIsDisplayed()
    composeRule.onNodeWithTag("admin_block_reason_input").performClick()
    composeRule.waitForIdle()
    composeRule.onNodeWithText("e.g. Spam violation or API abuse").assertIsDisplayed()
  }

  @Test
  fun premiumQrisDialog_rendersAndClearsProofPlaceholder() {
    var billingState by mutableStateOf(
      BillingQrisUiState(
        isVisible = true,
        gatewayProvider = "dana_qris",
        gatewayConfigured = true,
        payment = BillingPaymentDto(invoice_code = "INV-100", status = "pending"),
      ),
    )

    composeRule.setContent {
      ChatOcongTheme(darkTheme = true, aiLanguageMode = "fixed", aiLanguageCode = "en") {
        PremiumQrisDialog(
          state = billingState,
          currentUser = UserDto(id = 7L, email = "free@ocong.id", plan = "free"),
          onProofChange = { billingState = billingState.copy(proofInput = it) },
          onSubmitProof = {},
          onConfirmPayment = {},
          onReloadQr = {},
          onProActivated = {},
          onDismiss = {},
        )
      }
    }

    composeRule.waitForIdle()
    composeRule.onNodeWithTag("qris_proof_input").performScrollTo().performClick()
    composeRule.mainClock.advanceTimeBy(250)
    composeRule.waitForIdle()
    composeRule.onNodeWithText("e.g. John Doe / 0812xxxx").assertIsDisplayed()

    composeRule.onNodeWithTag("qris_proof_input").performTextInput("Budi / 08123456")
    composeRule.waitForIdle()
    assertTrue(composeRule.onAllNodesWithText("e.g. John Doe / 0812xxxx").fetchSemanticsNodes().isEmpty())
  }

  @Test
  fun chatComposerAndInlineEdit_showLocalizedPlaceholders() {
    var composerState by mutableStateOf(ChatUiState(ownerUserId = 1L, activeTool = OcongTool.NONE))
    var editingText by mutableStateOf("")

    composeRule.setContent {
      ChatOcongTheme(darkTheme = true, aiLanguageMode = "fixed", aiLanguageCode = "id") {
        Column(modifier = Modifier.fillMaxSize()) {
          ChatComposerDock(
            uiState = composerState,
            isImeVisible = false,
            isVoiceListening = false,
            onComposerInputChange = { composerState = composerState.copy(composerInput = it) },
            onSelectTool = { composerState = composerState.copy(activeTool = it) },
            onToggleThinkingMode = {},
            onRemoveAttachment = {},
            onPickMediaClick = {},
            onPickFileClick = {},
            onOpenCameraClick = {},
            onOpenFeatureModal = {},
            onToggleVoiceInput = {},
            onSendOrStop = {},
          )
          UserMessageBubble(
            message = ChatMessageModel(id = "m1", conversationId = "c1", role = "user", content = "lama"),
            isEditing = true,
            editingText = editingText,
            isStreaming = false,
            onStartEdit = {},
            onEditTextChange = { editingText = it },
            onSubmitEdit = {},
            onCancelEdit = {},
          )
        }
      }
    }

    composeRule.waitForIdle()
    composeRule.onNodeWithText("Tanya Ocong AI").assertIsDisplayed()

    composerState = composerState.copy(activeTool = OcongTool.DEBUG)
    composeRule.waitForIdle()
    composeRule.onNodeWithText("Masukkan kode untuk Debug Error...").assertIsDisplayed()

    composeRule.onNodeWithTag("chat_composer_input").performTextInput("Tolong cek NPE")
    composeRule.waitForIdle()
    assertTrue(composeRule.onAllNodesWithText("Masukkan kode untuk Debug Error...").fetchSemanticsNodes().isEmpty())

    composeRule.onNodeWithTag("chat_composer_input").performTextClearance()
    composeRule.waitForIdle()
    composeRule.onNodeWithText("Masukkan kode untuk Debug Error...").assertIsDisplayed()

    composeRule.onNodeWithText("Perbarui pesan untuk Ocong AI...").assertIsDisplayed()
  }

  @Test
  fun workspaceContextDialog_preservesCleanLabelsAndShowsExamplePlaceholders() {
    composeRule.setContent {
      ChatOcongTheme(darkTheme = true, aiLanguageMode = "fixed", aiLanguageCode = "id") {
        WorkspaceContextDialog(
          initialProjectId = "",
          initialFilePath = "",
          isProOrAdmin = true,
          onSave = { _, _ -> },
          onClear = {},
          onDismiss = {},
        )
      }
    }

    composeRule.waitForIdle()
    composeRule.onNodeWithText("Active File Path").assertIsDisplayed()
    composeRule.onNodeWithTag("workspace_project_id_input").performClick()
    composeRule.mainClock.advanceTimeBy(300)
    composeRule.waitForIdle()
    composeRule.onNodeWithText("Contoh: proj_123abc").assertIsDisplayed()

    composeRule.onNodeWithTag("workspace_file_path_input").performClick()
    composeRule.mainClock.advanceTimeBy(300)
    composeRule.waitForIdle()
    composeRule.onNodeWithText("Contoh: src/app.js").assertIsDisplayed()
  }

  @Test
  fun sidebarMemoryAndScheduledAudit_renderLocalizedPlaceholders() {
    composeRule.setContent {
      ChatOcongTheme(darkTheme = true, aiLanguageMode = "fixed", aiLanguageCode = "en") {
        Box(modifier = Modifier.fillMaxSize()) {
          ChatSidebarContent(
            uiState = ChatUiState(ownerUserId = 1L),
            onNewChat = {},
            onToggleTemporary = {},
            onSync = {},
            onSearchQueryChange = {},
            onSelectArchiveFilter = {},
            onSelectConversation = {},
            onRenameConversation = { _, _ -> },
            onTogglePinConversation = {},
            onToggleArchiveConversation = {},
            onDeleteConversation = {},
          )
          MemoryManagerDialog(
            memories = emptyList(),
            isLoading = false,
            onAddMemory = { _, _ -> },
            onDeleteMemory = {},
            onClearAll = {},
            onDismiss = {},
          )
          OcongFeatureModalDialog(
            modal = OcongFeatureModal.TERJADWAL,
            messages = emptyList(),
            schedules = emptyList(),
            isLoadingSchedules = false,
            onCreateSchedule = { _, _ -> },
            onUseSchedule = {},
            onDeleteSchedule = {},
            onOpenDiffViewer = {},
            onApplyStarterPrompt = { _, _ -> },
            onDismiss = {},
          )
        }
      }
    }

    composeRule.waitForIdle()
    composeRule.onNodeWithText("Search chat history...").assertIsDisplayed()
    composeRule.onNodeWithText("e.g. Use Kotlin Compose + M3").assertIsDisplayed()
    composeRule.onNodeWithText("Audit title (e.g. Security Check)").assertIsDisplayed()
  }

  @Test
  fun settingsAccountScreen_rendersLocalizedPlaceholdersAcrossInputs() {
    val settingsAuth =
      AuthUiState(
        currentUser = UserDto(id = 1L, email = "dev@ocong.id", username = "", plan = "pro", hasPassword = true),
        aiLanguageMode = "fixed",
        aiLanguageCode = "en",
        byokProviderId = "custom",
      )

    composeRule.setContent {
      ChatOcongTheme(darkTheme = true, aiLanguageMode = "fixed", aiLanguageCode = "en") {
        Box(modifier = Modifier.fillMaxSize().verticalScroll(rememberScrollState())) {
          SettingsAccountScreen(
            authState = settingsAuth,
            onSetThemeMode = {},
            onUpdateFontSize = {},
            onUpdateCodeFontSize = {},
            onUpdateEnterToSend = {},
            onUpdateUsername = { _, _ -> },
            onUpdatePassword = { _, _, _ -> },
            onOpenUpgradePro = {},
            onOpenMemory = {},
            onExportAllJson = {},
            onClearAllHistory = {},
            onOpenAdminPortal = null,
            onDeleteAccount = {},
            onLogout = {},
          )
        }
      }
    }

    composeRule.waitForIdle()
    composeRule.onNodeWithTag("settings_username_input").performScrollTo().performClick()
    composeRule.waitForIdle()
    composeRule.onNodeWithText("e.g. ocong_dev").assertIsDisplayed()

    composeRule.onNodeWithTag("settings_current_pw_input").performScrollTo().performClick()
    composeRule.waitForIdle()
    composeRule.onNodeWithText("Enter current password...").assertIsDisplayed()

    composeRule.onNodeWithTag("settings_new_pw_input").performScrollTo().performClick()
    composeRule.waitForIdle()
    composeRule.onNodeWithText("Min. 8 chars, letters & numbers").assertIsDisplayed()

    composeRule.onNodeWithTag("settings_lang_custom_input").performScrollTo().performClick()
    composeRule.waitForIdle()
    composeRule.onNodeWithText("e.g. Minang / Banjares / tr").assertIsDisplayed()

    composeRule.onNodeWithTag("settings_byok_key_input").performScrollTo().performClick()
    composeRule.waitForIdle()
    composeRule.onNodeWithText("Custom endpoint token / API Key...").assertIsDisplayed()

    composeRule.onNodeWithTag("settings_byok_endpoint_input").performScrollTo().performClick()
    composeRule.waitForIdle()
    composeRule.onNodeWithText("https://api.your-domain.com/v1").assertIsDisplayed()
  }

  @Test
  fun workspaceEditorPane_basicTextFieldAndFindReplacePlaceholders() {
    var activeTab by mutableStateOf(
      EditorTabState(
        fileId = "f1",
        path = "main.js",
        language = "javascript",
        content = "",
        savedContent = "",
      ),
    )

    composeRule.setContent {
      ChatOcongTheme(darkTheme = true, aiLanguageMode = "fixed", aiLanguageCode = "id") {
        Box(modifier = Modifier.width(620.dp).height(520.dp)) {
          WorkspaceEditorPane(
            openTabs = listOf(activeTab),
            activeTab = activeTab,
            isSaving = false,
            onSelectTab = {},
            onCloseTab = {},
            onContentChange = { _, next -> activeTab = activeTab.copy(content = next) },
            onSaveFile = {},
          )
        }
      }
    }

    composeRule.waitForIdle()
    composeRule.onNodeWithText("Mulai menulis atau tempel kode di sini...").assertIsDisplayed()

    composeRule.onNodeWithTag("editor_find_toggle").performClick()
    composeRule.waitForIdle()
    composeRule.onNodeWithText("Cari teks di file ini...").assertIsDisplayed()
    composeRule.onNodeWithText("Ganti dengan...").assertIsDisplayed()

    activeTab = activeTab.copy(content = "console.log('hi');")
    composeRule.waitForIdle()
    assertTrue(
      composeRule.onAllNodesWithText("Mulai menulis atau tempel kode di sini...").fetchSemanticsNodes().isEmpty(),
    )

    activeTab = activeTab.copy(content = "")
    composeRule.waitForIdle()
    composeRule.onNodeWithText("Mulai menulis atau tempel kode di sini...").assertIsDisplayed()
  }

  @Test
  fun workspaceTerminalAgentProjectChatPreviewExplorer_renderLocalizedPlaceholders() {
    var agentTask by mutableStateOf("")

    composeRule.setContent {
      ChatOcongTheme(darkTheme = true, aiLanguageMode = "fixed", aiLanguageCode = "en") {
        Column(modifier = Modifier.fillMaxSize().verticalScroll(rememberScrollState())) {
          Box(modifier = Modifier.width(420.dp).height(240.dp)) {
            WorkspaceTerminalPane(
              consoleLogs = emptyList(),
              projectName = "Demo",
              entryFilePath = "index.html",
              filePaths = listOf("index.html"),
              phpRuntime = null,
              onRunPreview = {},
              onSelectEntryFile = {},
              onLogMessage = { _, _ -> },
              onClearLogs = {},
              onClose = {},
            )
          }
          Box(modifier = Modifier.width(480.dp).height(520.dp)) {
            AgenticCodingPanel(
              state = CloudWorkspaceUiState(agentTaskInput = agentTask),
              onTaskChange = { agentTask = it },
              onStartAgent = {},
              onCancelAgent = {},
              onOpenCheckpoints = {},
            )
          }
          Box(modifier = Modifier.width(420.dp).height(300.dp)) {
            WorkspacePreviewPane(
              files = listOf(WorkspaceFileEntry(path = "index.php", content = "<?php echo 'ok';")),
              entryFilePath = "index.php",
              phpRuntime = PhpPreviewRuntimeState(entryPath = "index.php", method = "POST"),
              consoleLogs = emptyList(),
              onSelectEntryFile = {},
              onRunPhpPreview = { _, _, _, _ -> },
              onConsoleLog = { _, _ -> },
              onClearConsole = {},
            )
          }
          Box(modifier = Modifier.width(380.dp).height(420.dp)) {
            WorkspaceExplorerPane(
              files = listOf(IdeFileNode(id = "f1", path = "index.html", language = "html", sizeBytes = 12L)),
              virtualFolders = emptySet(),
              activeFileId = "f1",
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
            )
          }
        }
      }
    }

    composeRule.waitForIdle()
    composeRule.onNodeWithTag("terminal_command_input").performScrollTo()
    composeRule.onNodeWithText("help, files, run, entry <file>, clear").assertIsDisplayed()
    composeRule.onNodeWithTag("terminal_command_input").performTextInput("help")
    composeRule.waitForIdle()
    assertTrue(composeRule.onAllNodesWithText("help, files, run, entry <file>, clear").fetchSemanticsNodes().isEmpty())

    composeRule.onNodeWithTag("agent_task_input").performScrollTo().performClick()
    composeRule.mainClock.advanceTimeBy(250)
    composeRule.waitForIdle()
    composeRule.onNodeWithText("e.g. Add form validation & dark toggle in app.js").assertIsDisplayed()
    composeRule.onNodeWithTag("agent_task_input").performTextInput("Refactor router")
    composeRule.waitForIdle()
    assertTrue(
      composeRule.onAllNodesWithText("e.g. Add form validation & dark toggle in app.js").fetchSemanticsNodes().isEmpty(),
    )

    composeRule.onNodeWithTag("preview_php_query_input").performScrollTo()
    composeRule.onNodeWithText("Query (page=home&id=1)").assertIsDisplayed()
    composeRule.onNodeWithTag("preview_php_post_input").performScrollTo()
    composeRule.onNodeWithText("POST body or JSON (e.g. name=ocong)").assertIsDisplayed()
  }

  @Test
  fun workspaceExplorerPane_rendersLocalizedSearchPlaceholders() {
    composeRule.setContent {
      ChatOcongTheme(darkTheme = true, aiLanguageMode = "fixed", aiLanguageCode = "en") {
        Box(modifier = Modifier.width(380.dp).height(520.dp)) {
          WorkspaceExplorerPane(
            files = listOf(IdeFileNode(id = "f1", path = "index.html", language = "html", sizeBytes = 12L)),
            virtualFolders = emptySet(),
            activeFileId = "f1",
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
          )
        }
      }
    }

    composeRule.waitForIdle()
    composeRule.onNodeWithTag("explorer_tab_search").performClick()
    composeRule.waitForIdle()
    composeRule.onNodeWithTag("explorer_inline_search_input").assertIsDisplayed()
    composeRule.onNodeWithText("Search files, functions, or code...").assertIsDisplayed()
  }

  @Test
  fun workspaceExplorerPane_rendersLocalizedGitHubPlaceholders() {
    composeRule.setContent {
      ChatOcongTheme(darkTheme = true, aiLanguageMode = "fixed", aiLanguageCode = "en") {
        Column(modifier = Modifier.width(380.dp).height(900.dp)) {
          Box(modifier = Modifier.width(380.dp).height(420.dp)) {
            WorkspaceExplorerPane(
              files = listOf(IdeFileNode(id = "f1", path = "index.html", language = "html", sizeBytes = 12L)),
              virtualFolders = emptySet(),
              activeFileId = "f1",
              entryFilePath = "index.html",
              requestedTab = WorkspaceExplorerTab.GITHUB,
              githubState = WorkspaceGitHubUiState(connected = false),
              onSelectFile = {},
              onCreateFile = {},
              onCreateFolder = {},
              onRenameFile = { _, _ -> },
              onDuplicateFile = { _, _ -> },
              onDeleteFile = {},
              onOpenVersionHistory = {},
              onSetEntryFile = {},
              onOpenSearch = {},
            )
          }
          Box(modifier = Modifier.width(380.dp).height(460.dp)) {
            WorkspaceExplorerPane(
              files = listOf(IdeFileNode(id = "f1", path = "index.html", language = "html", sizeBytes = 12L)),
              virtualFolders = emptySet(),
              activeFileId = "f1",
              entryFilePath = "index.html",
              requestedTab = WorkspaceExplorerTab.GITHUB,
              githubState =
                WorkspaceGitHubUiState(
                  connected = true,
                  account = GitHubAccountDto(login = "ocongdev", tokenHint = "ghp_****1234"),
                ),
              onSelectFile = {},
              onCreateFile = {},
              onCreateFolder = {},
              onRenameFile = { _, _ -> },
              onDuplicateFile = { _, _ -> },
              onDeleteFile = {},
              onOpenVersionHistory = {},
              onSetEntryFile = {},
              onOpenSearch = {},
            )
          }
        }
      }
    }

    composeRule.waitForIdle()
    composeRule.onNodeWithTag("explorer_github_pat_input").performScrollTo()
    composeRule.onNodeWithText("Paste GitHub PAT (ghp_... or github_pat_...)").assertIsDisplayed()
    composeRule.onNodeWithTag("explorer_github_repo_filter_input").performScrollTo()
    composeRule.onNodeWithText("Filter GitHub repository name...").assertIsDisplayed()
    composeRule.onNodeWithTag("explorer_github_commit_input").performScrollTo()
    composeRule.onNodeWithText("Commit message (e.g. Update from Chat Ocong)").assertIsDisplayed()
  }

  @Test
  fun commandPalette_rendersLocalizedPlaceholders() {
    composeRule.setContent {
      ChatOcongTheme(darkTheme = true, aiLanguageMode = "fixed", aiLanguageCode = "en") {
        Box(modifier = Modifier.fillMaxSize()) {
          CategorizedCommandPaletteDialog(
            commands = listOf(WorkspaceCommandAction("save", "Simpan", "File") {}),
            onDismiss = {},
          )
        }
      }
    }

    composeRule.waitForIdle()
    composeRule.onNodeWithText("Search commands (save, preview, focus, zip)...").assertIsDisplayed()
  }

  @Test
  fun dynamicLanguageChange_updatesAllPlaceholdersLiveWithoutRestart_andSupportsFallback() {
    var langMode by mutableStateOf("fixed")
    var langCode by mutableStateOf("id")

    composeRule.setContent {
      ChatOcongTheme(
        darkTheme = true,
        aiLanguageMode = langMode,
        aiLanguageCode = langCode,
      ) {
        Column(modifier = Modifier.fillMaxSize()) {
          ChatComposerDock(
            uiState = ChatUiState(ownerUserId = 1L),
            isImeVisible = false,
            isVoiceListening = false,
            onComposerInputChange = {},
            onSelectTool = {},
            onToggleThinkingMode = {},
            onRemoveAttachment = {},
            onPickMediaClick = {},
            onPickFileClick = {},
            onOpenCameraClick = {},
            onOpenFeatureModal = {},
            onToggleVoiceInput = {},
            onSendOrStop = {},
          )
        }
      }
    }

    composeRule.waitForIdle()
    composeRule.onNodeWithText("Tanya Ocong AI").assertIsDisplayed()

    // Switch live to English
    langCode = "en"
    composeRule.waitForIdle()
    composeRule.onNodeWithText("Ask Ocong AI").assertIsDisplayed()

    // Switch live to Japanese
    langCode = "ja"
    composeRule.waitForIdle()
    composeRule.onNodeWithText("Ocong AI に質問する").assertIsDisplayed()

    // Switch live to Javanese
    langCode = "jv"
    composeRule.waitForIdle()
    composeRule.onNodeWithText("Takon Ocong AI").assertIsDisplayed()

    // Switch live to Arabic
    langCode = "ar"
    composeRule.waitForIdle()
    composeRule.onNodeWithText("اسأل Ocong AI").assertIsDisplayed()

    // Custom/unmapped code resolves safely back to Indonesian default
    langCode = "minang custom"
    composeRule.waitForIdle()
    composeRule.onNodeWithText("Tanya Ocong AI").assertIsDisplayed()

    // Verify locale resolver contract for auto & custom tags
    val baseConfig = Configuration().apply { setLocale(Locale.JAPAN) }
    assertEquals("ja", resolveEffectiveAppLocale("auto", "id", baseConfig).language)
    assertEquals("jv", resolveEffectiveAppLocale("fixed", "jv", baseConfig).language)
    assertEquals("id", resolveEffectiveAppLocale("fixed", "unknown language", baseConfig).language)
  }

  @Test
  fun workspaceProjectChatPanel_rendersLocalizedTargetPlaceholders() {
    var langCode by mutableStateOf("id")
    var activeFilePath by mutableStateOf("")

    composeRule.setContent {
      ChatOcongTheme(darkTheme = true, aiLanguageMode = "fixed", aiLanguageCode = langCode) {
        Box(modifier = Modifier.width(420.dp).height(420.dp)) {
          WorkspaceProjectChatPanel(
            projectId = "proj-1",
            projectName = "Demo",
            activeFilePath = activeFilePath,
            activeFileContent = "",
          )
        }
      }
    }

    composeRule.waitForIdle()
    composeRule.onNodeWithText("Tanya AI tentang project ini...").assertIsDisplayed()

    activeFilePath = "src/main.js"
    composeRule.waitForIdle()
    composeRule.onNodeWithText("Tanya AI tentang src/main.js...").assertIsDisplayed()

    langCode = "en"
    activeFilePath = ""
    composeRule.waitForIdle()
    composeRule.onNodeWithText("Ask AI about this project...").assertIsDisplayed()

    activeFilePath = "src/main.js"
    composeRule.waitForIdle()
    composeRule.onNodeWithText("Ask AI about src/main.js...").assertIsDisplayed()
  }

  @Test
  fun placeholderColors_maintainReadableContrastInDarkAndLightThemes() {
    val darkContrast = contrastRatio(OcongDarkTextMuted, OcongDarkBgInput)
    val lightContrast = contrastRatio(OcongLightTextMuted, OcongLightBgInput)
    assertTrue("Dark placeholder contrast too low: $darkContrast", darkContrast >= 3.0f)
    assertTrue("Light placeholder contrast too low: $lightContrast", lightContrast >= 3.5f)
  }
}
