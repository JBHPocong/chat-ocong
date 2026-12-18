package com.example.ui.home

import android.content.Context
import android.net.Uri
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.consumeWindowInsets
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.systemBars
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.ScrollState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.Chat
import androidx.compose.material.icons.automirrored.filled.Logout
import androidx.compose.material.icons.filled.Cloud
import androidx.compose.material.icons.filled.DarkMode
import androidx.compose.material.icons.filled.FolderOpen
import androidx.compose.material.icons.filled.LightMode
import androidx.compose.material.icons.filled.Menu
import androidx.compose.material.icons.filled.Person
import androidx.compose.material.icons.filled.Shield
import androidx.compose.material.icons.filled.WorkspacePremium
import androidx.compose.material3.DrawerValue
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalDrawerSheet
import androidx.compose.material3.ModalNavigationDrawer
import androidx.compose.material3.NavigationDrawerItem
import androidx.compose.material3.NavigationDrawerItemDefaults
import androidx.compose.material3.NavigationRail
import androidx.compose.material3.NavigationRailItem
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.material3.VerticalDivider
import androidx.compose.material3.rememberDrawerState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.zIndex
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.layout.positionInParent
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import coil.compose.AsyncImage
import com.example.R
import com.example.core.auth.GoogleCredentialHelper
import com.example.core.chat.ExtractedChatProject
import com.example.core.network.ApiConfig
import com.example.core.network.ScheduleDto
import com.example.core.network.UserDto
import com.example.core.update.AppUpdateUiState
import com.example.ui.adaptive.ProvideAdaptiveSpec
import com.example.ui.adaptive.rememberAdaptiveLayoutSpec
import com.example.ui.admin.AdminPortalScreen
import com.example.ui.admin.AdminUiState
import com.example.ui.admin.AdminViewModel
import com.example.ui.auth.AuthUiState
import com.example.ui.auth.AuthViewModel
import com.example.ui.auth.ConnectivityPill
import com.example.ui.billing.BillingQrisUiState
import com.example.ui.billing.PremiumQrisDialog
import com.example.ui.billing.PremiumQrisViewModel
import com.example.ui.chat.ChatScreen
import com.example.ui.chat.ChatSidebarContent
import com.example.ui.chat.ChatUiState
import com.example.ui.chat.ChatViewModel
import com.example.ui.chat.OcongFeatureModal
import com.example.ui.chat.OcongTool
import com.example.ui.settings.SettingsAccountScreen
import com.example.ui.theme.LocalOcongColors
import com.example.ui.update.ShellUpdateBanner
import com.example.ui.workspace.CloudWorkspaceScreen
import com.example.ui.workspace.CloudWorkspaceUiState
import com.example.ui.workspace.CloudWorkspaceViewModel
import com.example.ui.workspace.LocalWorkspaceChatBridge
import com.example.ui.workspace.LocalWorkspaceFullscreenBridge
import com.example.ui.workspace.LocalWorkspaceScreen
import com.example.ui.workspace.LocalWorkspaceUiState
import com.example.ui.workspace.LocalWorkspaceViewModel
import com.example.ui.workspace.WorkspaceChatBridge
import com.example.ui.workspace.WorkspaceFullscreenBridge
import kotlinx.coroutines.launch

enum class ShellSection(
  val label: String,
  val icon: ImageVector,
  val tag: String,
) {
  CHAT("Ocong AI", Icons.AutoMirrored.Filled.Chat, "nav_chat"),
  LOCAL("Local Project", Icons.Filled.FolderOpen, "nav_local"),
  CLOUD("Cloud Workspace", Icons.Filled.Cloud, "nav_cloud"),
  ACCOUNT("Akun", Icons.Filled.Person, "nav_account"),
}

@Composable
fun StageOneShellScreen(
  uiState: AuthUiState,
  authViewModel: AuthViewModel,
  chatUiState: ChatUiState,
  chatViewModel: ChatViewModel,
  billingUiState: BillingQrisUiState,
  billingViewModel: PremiumQrisViewModel,
  adminUiState: AdminUiState,
  adminViewModel: AdminViewModel,
  localUiState: LocalWorkspaceUiState? = null,
  localViewModel: LocalWorkspaceViewModel? = null,
  cloudUiState: CloudWorkspaceUiState? = null,
  cloudViewModel: CloudWorkspaceViewModel? = null,
  onToggleTheme: () -> Unit,
  onLogout: () -> Unit,
  appUpdateState: AppUpdateUiState = AppUpdateUiState(),
  onCheckUpdateManual: () -> Unit = {},
  onUpdateNow: () -> Unit = {},
  onCancelUpdateDownload: () -> Unit = {},
  onOpenUpdateReleaseNotes: () -> Unit = {},
  onDismissOptionalUpdateBanner: () -> Unit = {},
  onAccountSectionOpened: () -> Unit = {},
) {
  val context = LocalContext.current
  val shellScope = rememberCoroutineScope()
  val accountScrollState = rememberScrollState()
  var requestedSection by remember { mutableStateOf<ShellSection?>(null) }
  var accountFeedback by remember { mutableStateOf<Pair<Boolean, String>?>(null) }
  var adminPortalTopPx by remember { mutableStateOf<Int?>(null) }

  StageOneShellContent(
    uiState = uiState,
    chatUiState = chatUiState,
    onNewChat = chatViewModel::startNewChat,
    onSync = chatViewModel::syncConversations,
    onSearchQueryChange = chatViewModel::onSearchQueryChange,
    onSelectArchiveFilter = chatViewModel::setShowArchived,
    onSelectConversation = chatViewModel::selectConversation,
    onRenameConversation = chatViewModel::renameConversation,
    onTogglePinConversation = chatViewModel::togglePinConversation,
    onToggleArchiveConversation = chatViewModel::toggleArchiveConversation,
    onDeleteConversation = chatViewModel::deleteConversation,
    onComposerInputChange = chatViewModel::onComposerInputChange,
    onSelectTool = chatViewModel::selectTool,
    onToggleThinkingMode = chatViewModel::toggleThinkingMode,
    onSendOrStop = chatViewModel::sendMessage,
    onRetryLastFailed = chatViewModel::retryLastFailed,
    onRegenerateMessage = chatViewModel::regenerateMessage,
    onStartEditMessage = chatViewModel::startEditMessage,
    onEditMessageTextChange = chatViewModel::onEditMessageTextChange,
    onSubmitEditedMessage = chatViewModel::submitEditedMessage,
    onCancelEditMessage = chatViewModel::cancelEditMessage,
    onFeedback = chatViewModel::submitFeedback,
    onDeleteMessage = chatViewModel::deleteMessage,
    onOpenDiffViewer = chatViewModel::openDiffViewer,
    onDismissDiffViewer = chatViewModel::dismissDiffViewer,
    onOpenWorkspaceContext = chatViewModel::openWorkspaceContextDialog,
    onDismissWorkspaceContext = chatViewModel::dismissWorkspaceContextDialog,
    onSaveWorkspaceContext = chatViewModel::setWorkspaceContext,
    onClearWorkspaceContext = chatViewModel::clearWorkspaceContext,
    onClearToast = chatViewModel::clearToast,
    onUploadUris = chatViewModel::uploadAttachments,
    onRetryAttachment = chatViewModel::retryUploadAttachment,
    onRemoveAttachment = chatViewModel::removeAttachment,
    onAppendVoiceTranscript = chatViewModel::appendVoiceTranscript,
    onShowChatToast = chatViewModel::showToast,
    onShareConversation = chatViewModel::shareActiveConversation,
    onRevokeShare = chatViewModel::revokeShare,
    onDismissShareDialog = chatViewModel::dismissShareDialog,
    onExportMarkdown = chatViewModel::exportActiveConversationMarkdown,
    onOpenMemoryDialog = chatViewModel::openMemoryDialog,
    onDismissMemoryDialog = chatViewModel::dismissMemoryDialog,
    onAddMemory = chatViewModel::addMemory,
    onDeleteMemory = chatViewModel::deleteMemory,
    onClearAllMemories = chatViewModel::clearAllMemories,
    onOpenFeatureModal = chatViewModel::openFeatureModal,
    onDismissFeatureModal = chatViewModel::dismissFeatureModal,
    onCreateSchedule = chatViewModel::createSchedule,
    onUseSchedule = chatViewModel::useSchedule,
    onDeleteSchedule = chatViewModel::deleteSchedule,
    onApplyStarterPrompt = chatViewModel::applyStarterPrompt,
    onSendWorkspacePrompt = chatViewModel::sendWorkspacePrompt,
    onStopGeneration = chatViewModel::stopGeneration,
    requestedSection = requestedSection,
    onConsumeRequestedSection = { requestedSection = null },
    onOpenInWorkspace = { extracted ->
      val useCloud =
        extracted.template.equals("php", ignoreCase = true) &&
          uiState.currentUser?.isProOrAdmin == true &&
          uiState.isOnline &&
          cloudViewModel != null
      if (useCloud) {
        cloudViewModel?.openProjectFromChat(extracted)
        requestedSection = ShellSection.CLOUD
      } else {
        localViewModel?.openProjectFromChat(extracted)
        requestedSection = ShellSection.LOCAL
      }
    },
    localSlot = { onAskAi, onCloudSynced ->
      if (localUiState != null && localViewModel != null) {
        LocalWorkspaceScreen(
          state = localUiState,
          isOnline = uiState.isOnline,
          isProOrAdmin = uiState.currentUser?.isProOrAdmin == true,
          isLoggedIn = uiState.currentUser != null,
          viewModel = localViewModel,
          onAskAiWithFile = onAskAi,
          onSyncedToCloud = { cloudId ->
            cloudViewModel?.loadProjects(selectProjectId = cloudId)
            onCloudSynced()
          },
        )
      }
    },
    cloudSlot = { onOpenLocal, onAskAi ->
      if (cloudUiState != null && cloudViewModel != null) {
        CloudWorkspaceScreen(
          state = cloudUiState,
          isProOrAdmin = uiState.currentUser?.isProOrAdmin == true,
          isLoggedIn = uiState.currentUser != null,
          isOnline = uiState.isOnline,
          viewModel = cloudViewModel,
          onOpenUpgradePro = { billingViewModel.openCheckout(uiState.currentUser?.plan.equals("pro", ignoreCase = true)) },
          onOpenLocalWorkspace = onOpenLocal,
          onAskAiWithFile = onAskAi,
        )
      }
    },
    accountExtraSlot = {
      SettingsAccountScreen(
        authState = uiState,
        onSetThemeMode = authViewModel::setThemeMode,
        onUpdateFontSize = authViewModel::updateFontSize,
        onUpdateCodeFontSize = authViewModel::updateCodeFontSize,
        onUpdateEnterToSend = authViewModel::updateEnterToSend,
        onUpdateUsername = authViewModel::updateUsername,
        onUpdatePassword = authViewModel::updatePassword,
        onOpenUpgradePro = { billingViewModel.openCheckout(uiState.currentUser?.plan.equals("pro", ignoreCase = true)) },
        onOpenMemory = chatViewModel::openMemoryDialog,
        onExportAllJson = { chatViewModel.exportAllHistoryJson(context) },
        onClearAllHistory = chatViewModel::clearAllConversations,
        onOpenAdminPortal =
          if (uiState.currentUser?.isAdmin == true || uiState.currentUser?.isAdminSession == true) {
            {
              adminViewModel.loadDatabase()
              shellScope.launch {
                accountScrollState.animateScrollTo(adminPortalTopPx ?: accountScrollState.maxValue)
              }
            }
          } else {
            null
          },
        onDeleteAccount = {
          authViewModel.deleteAccount(
            onDeleted = { chatViewModel.clearCacheBeforeAccountDelete() },
            onError = { msg ->
              accountFeedback = true to msg
              chatViewModel.showToast(msg)
              shellScope.launch { accountScrollState.animateScrollTo(0) }
            },
          )
        },
        onLogout = onLogout,
        onUpdateAiLanguage = { mode, code ->
          authViewModel.updateAiLanguage(mode, code) { savedMode, savedCode ->
            chatViewModel.syncAiLanguageMemory(savedMode, savedCode)
          }
        },
        onSelectByokProvider = authViewModel::selectByokProvider,
        onToggleByokEnabled = authViewModel::toggleByokEnabled,
        onSaveByokConfig = authViewModel::saveByokConfig,
        onDeleteByokKey = authViewModel::deleteByokKey,
        onFetchByokModels = authViewModel::fetchByokModels,
        onTestByokConnection = authViewModel::testByokConnection,
        onLinkGoogleAccount = { onResult ->
          if (!uiState.isOnline) {
            onResult(Result.failure(Exception("Tidak ada koneksi internet. Cek jaringan kamu lalu coba lagi.")))
          } else {
            shellScope.launch {
              try {
                val pickResult =
                  GoogleCredentialHelper.requestGoogleIdToken(context, ApiConfig.GOOGLE_WEB_CLIENT_ID)
                authViewModel.linkGoogleFromSettings(pickResult, onResult)
              } catch (e: kotlinx.coroutines.CancellationException) {
                throw e
              } catch (t: Throwable) {
                onResult(Result.failure(Exception(t.message ?: "Gagal menghubungkan akun Google.")))
              }
            }
          }
        },
        isLinkingGoogle = uiState.isLinkingGoogleFromSettings,
        appUpdateState = appUpdateState,
        onCheckUpdateManual = onCheckUpdateManual,
        onUpdateNow = onUpdateNow,
        onCancelUpdateDownload = onCancelUpdateDownload,
        onOpenUpdateReleaseNotes = onOpenUpdateReleaseNotes,
        externalFeedback = accountFeedback,
        onClearExternalFeedback = { accountFeedback = null },
      )

      if (uiState.currentUser?.isAdmin == true || uiState.currentUser?.isAdminSession == true) {
        Box(
          modifier =
            Modifier.fillMaxWidth().onGloballyPositioned { coords ->
              adminPortalTopPx = coords.positionInParent().y.toInt().coerceAtLeast(0)
            },
        ) {
          AdminPortalScreen(
            state = adminUiState,
            currentAdminUserId = uiState.currentUser?.id,
            onLoadDatabase = adminViewModel::loadDatabase,
            onSelectTab = adminViewModel::selectTab,
            onUpdateUserPlan = adminViewModel::updateUserPlan,
            onOpenBlockDialog = adminViewModel::openBlockDialog,
            onDismissBlockDialog = adminViewModel::dismissBlockDialog,
            onConfirmBlockUser = adminViewModel::setUserBlocked,
            onRejectAppeal = adminViewModel::rejectAppeal,
            onApprovePayment = adminViewModel::approvePayment,
            onRejectPayment = adminViewModel::rejectPayment,
            onClearMessages = adminViewModel::clearMessages,
          )
        }
      }
    },
    onToggleTheme = onToggleTheme,
    onLogout = onLogout,
    appUpdateState = appUpdateState,
    onUpdateNow = onUpdateNow,
    onCancelUpdateDownload = onCancelUpdateDownload,
    onOpenUpdateReleaseNotes = onOpenUpdateReleaseNotes,
    onDismissOptionalUpdateBanner = onDismissOptionalUpdateBanner,
    onAccountSectionOpened = onAccountSectionOpened,
    accountScrollState = accountScrollState,
  )

  if (billingUiState.isVisible) {
    PremiumQrisDialog(
      state = billingUiState,
      currentUser = uiState.currentUser,
      onProofChange = billingViewModel::onProofInputChange,
      onSubmitProof = billingViewModel::submitProof,
      onConfirmPayment = billingViewModel::confirmPayment,
      onReloadQr = billingViewModel::loadQr,
      onProActivated = authViewModel::applyProUserLocally,
      onDismiss = billingViewModel::dismiss,
      onCheckStatus = billingViewModel::checkLatestStatus,
    )
  }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun StageOneShellContent(
  uiState: AuthUiState,
  chatUiState: ChatUiState,
  onNewChat: (Boolean) -> Unit,
  onSync: () -> Unit,
  onSearchQueryChange: (String) -> Unit,
  onSelectArchiveFilter: (Boolean) -> Unit,
  onSelectConversation: (com.example.data.repository.ConversationModel) -> Unit,
  onRenameConversation: (com.example.data.repository.ConversationModel, String) -> Unit,
  onTogglePinConversation: (com.example.data.repository.ConversationModel) -> Unit,
  onToggleArchiveConversation: (com.example.data.repository.ConversationModel) -> Unit,
  onDeleteConversation: (com.example.data.repository.ConversationModel) -> Unit,
  onComposerInputChange: (String) -> Unit,
  onSelectTool: (OcongTool) -> Unit,
  onToggleThinkingMode: () -> Unit,
  onSendOrStop: () -> Unit,
  onRetryLastFailed: () -> Unit,
  onRegenerateMessage: (String) -> Unit,
  onStartEditMessage: (com.example.data.repository.ChatMessageModel) -> Unit,
  onEditMessageTextChange: (String) -> Unit,
  onSubmitEditedMessage: () -> Unit,
  onCancelEditMessage: () -> Unit,
  onFeedback: (String, String) -> Unit,
  onDeleteMessage: (String) -> Unit,
  onOpenDiffViewer: (com.example.core.diff.CodeDiffPair) -> Unit,
  onDismissDiffViewer: () -> Unit,
  onOpenWorkspaceContext: () -> Unit,
  onDismissWorkspaceContext: () -> Unit,
  onSaveWorkspaceContext: (String, String) -> Unit,
  onClearWorkspaceContext: () -> Unit,
  onClearToast: () -> Unit,
  onToggleTheme: () -> Unit,
  onLogout: () -> Unit,
  onUploadUris: (Context, List<Uri>) -> Unit = { _, _ -> },
  onRetryAttachment: (String, Context) -> Unit = { _, _ -> },
  onRemoveAttachment: (String) -> Unit = {},
  onAppendVoiceTranscript: (String) -> Unit = {},
  onShowChatToast: (String) -> Unit = {},
  onShareConversation: () -> Unit = {},
  onRevokeShare: () -> Unit = {},
  onDismissShareDialog: () -> Unit = {},
  onExportMarkdown: (Context) -> Unit = {},
  onOpenMemoryDialog: () -> Unit = {},
  onDismissMemoryDialog: () -> Unit = {},
  onAddMemory: (String, String) -> Unit = { _, _ -> },
  onDeleteMemory: (String) -> Unit = {},
  onClearAllMemories: () -> Unit = {},
  onOpenFeatureModal: (OcongFeatureModal) -> Unit = {},
  onDismissFeatureModal: () -> Unit = {},
  onCreateSchedule: (String, OcongTool) -> Unit = { _, _ -> },
  onUseSchedule: (ScheduleDto) -> Unit = {},
  onDeleteSchedule: (String) -> Unit = {},
  onApplyStarterPrompt: (OcongTool, String) -> Unit = { _, _ -> },
  onSendWorkspacePrompt: (projectId: String, filePath: String, prompt: String) -> Unit = { _, _, _ -> },
  onStopGeneration: () -> Unit = {},
  requestedSection: ShellSection? = null,
  onConsumeRequestedSection: () -> Unit = {},
  onOpenInWorkspace: ((ExtractedChatProject) -> Unit)? = null,
  localSlot: (@Composable (onAskAi: (String, String) -> Unit, onCloudSynced: () -> Unit) -> Unit)? = null,
  cloudSlot: (@Composable (onOpenLocal: () -> Unit, onAskAi: (String, String) -> Unit) -> Unit)? = null,
  accountExtraSlot: (@Composable () -> Unit)? = null,
  appUpdateState: AppUpdateUiState = AppUpdateUiState(),
  onUpdateNow: () -> Unit = {},
  onCancelUpdateDownload: () -> Unit = {},
  onOpenUpdateReleaseNotes: () -> Unit = {},
  onDismissOptionalUpdateBanner: () -> Unit = {},
  onAccountSectionOpened: () -> Unit = {},
  accountScrollState: ScrollState = rememberScrollState(),
) {
  val ocongColors = LocalOcongColors.current
  val drawerState = rememberDrawerState(initialValue = DrawerValue.Closed)
  val scope = rememberCoroutineScope()
  var selectedSection by rememberSaveable {
    mutableStateOf(
      if (uiState.isOfflineLocalMode && uiState.currentUser == null) ShellSection.LOCAL
      else ShellSection.CHAT,
    )
  }
  var isWorkspaceFullscreen by rememberSaveable { mutableStateOf(false) }
  LaunchedEffect(requestedSection) {
    if (requestedSection != null) {
      isWorkspaceFullscreen = false
      selectedSection = requestedSection
      onConsumeRequestedSection()
    }
  }
  LaunchedEffect(selectedSection) {
    if (selectedSection == ShellSection.ACCOUNT) {
      onAccountSectionOpened()
    }
  }
  val activeWorkspaceFullscreen =
    isWorkspaceFullscreen && (selectedSection == ShellSection.LOCAL || selectedSection == ShellSection.CLOUD)

  val planBadgeLabel =
    when {
      uiState.currentUser == null && uiState.isOfflineLocalMode -> "LOCAL"
      uiState.currentUser?.isAdminSession == true || uiState.currentUser?.isAdmin == true -> "ADMIN"
      uiState.currentUser?.plan.equals("pro", ignoreCase = true) -> "PRO"
      else -> "FREE"
    }

  val askAiFromWorkspace: (String, String) -> Unit = { projectId, filePath ->
    isWorkspaceFullscreen = false
    onSaveWorkspaceContext(projectId, filePath)
    selectedSection = ShellSection.CHAT
  }

  BackHandler(
    enabled = !activeWorkspaceFullscreen &&
      (drawerState.isOpen || (selectedSection != ShellSection.CHAT && uiState.currentUser != null)),
  ) {
    if (drawerState.isOpen) {
      scope.launch { drawerState.close() }
    } else if (selectedSection != ShellSection.CHAT && uiState.currentUser != null) {
      selectedSection = ShellSection.CHAT
    }
  }

  BoxWithConstraints(
    modifier = Modifier.fillMaxSize().background(ocongColors.bgMain),
  ) {
    val spec = rememberAdaptiveLayoutSpec(maxWidth, maxHeight)
    val useNavRail = spec.useNavigationRail

    val scaffoldContent: @Composable (onOpenPhoneDrawer: (() -> Unit)?) -> Unit = { openPhoneDrawer ->
      Scaffold(
        containerColor = ocongColors.bgMain,
        contentWindowInsets = WindowInsets.systemBars,
        topBar = {
          if (selectedSection != ShellSection.CHAT && !activeWorkspaceFullscreen) {
            if (spec.useCompactTopBar) {
              Surface(color = ocongColors.bgSidebar) {
                Column {
                  Row(
                    modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp).padding(horizontal = 8.dp, vertical = 2.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                  ) {
                    if (!useNavRail && openPhoneDrawer != null) {
                      IconButton(
                        onClick = openPhoneDrawer,
                        modifier = Modifier.size(48.dp).testTag("shell_drawer_button"),
                      ) {
                        Icon(
                          imageVector = Icons.Filled.Menu,
                          contentDescription = "Buka menu navigasi",
                          tint = ocongColors.textPrimary,
                        )
                      }
                    }
                    Text(
                      text = selectedSection.label,
                      style = MaterialTheme.typography.titleSmall,
                      fontWeight = FontWeight.Bold,
                      color = ocongColors.textPrimary,
                      maxLines = 1,
                      overflow = TextOverflow.Ellipsis,
                      modifier = Modifier.weight(1f, fill = false),
                    )
                    PlanChip(user = uiState.currentUser, isOfflineLocalMode = uiState.isOfflineLocalMode)
                    Spacer(modifier = Modifier.weight(1f))
                    ConnectivityPill(isOnline = uiState.isOnline)
                    IconButton(
                      onClick = onToggleTheme,
                      modifier = Modifier.size(48.dp).testTag("shell_theme_toggle_button"),
                    ) {
                      Icon(
                        imageVector =
                          if (uiState.isDarkTheme) Icons.Filled.LightMode else Icons.Filled.DarkMode,
                        contentDescription = "Ubah tema tampilan",
                      )
                    }
                  }
                  HorizontalDivider(color = ocongColors.borderSubtle)
                }
              }
            } else {
              TopAppBar(
                colors =
                  TopAppBarDefaults.topAppBarColors(
                    containerColor = ocongColors.bgSidebar,
                    titleContentColor = ocongColors.textPrimary,
                  ),
                navigationIcon = {
                  if (!useNavRail && openPhoneDrawer != null) {
                    IconButton(
                      onClick = openPhoneDrawer,
                      modifier = Modifier.size(48.dp).testTag("shell_drawer_button"),
                    ) {
                      Icon(
                        imageVector = Icons.Filled.Menu,
                        contentDescription = "Buka menu navigasi",
                        tint = ocongColors.textPrimary,
                      )
                    }
                  }
                },
                title = {
                  Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(10.dp),
                  ) {
                    Text(
                      text = selectedSection.label,
                      style = MaterialTheme.typography.titleMedium,
                      fontWeight = FontWeight.Bold,
                    )
                    PlanChip(user = uiState.currentUser, isOfflineLocalMode = uiState.isOfflineLocalMode)
                  }
                },
                actions = {
                  ConnectivityPill(isOnline = uiState.isOnline)
                  IconButton(
                    onClick = onToggleTheme,
                    modifier = Modifier.size(48.dp).testTag("shell_theme_toggle_button"),
                  ) {
                    Icon(
                      imageVector =
                        if (uiState.isDarkTheme) Icons.Filled.LightMode else Icons.Filled.DarkMode,
                      contentDescription = "Ubah tema tampilan",
                    )
                  }
                },
              )
            }
          }
        },
      ) { innerPadding ->
        Row(
          modifier = Modifier.fillMaxSize().padding(innerPadding).consumeWindowInsets(innerPadding),
        ) {
          if (useNavRail && !activeWorkspaceFullscreen) {
            NavigationRail(
              containerColor = ocongColors.bgSidebar,
              modifier =
                Modifier
                  .zIndex(2f)
                  .width(if (spec.useCompactRail) 68.dp else 80.dp)
                  .fillMaxHeight()
                  .testTag("tablet_navigation_rail"),
            ) {
              Column(
                modifier = Modifier.fillMaxHeight().verticalScroll(rememberScrollState()),
                horizontalAlignment = Alignment.CenterHorizontally,
                verticalArrangement =
                  if (spec.isShortHeight) Arrangement.SpaceEvenly else Arrangement.spacedBy(6.dp),
              ) {
                if (!spec.useCompactRail) {
                  Spacer(modifier = Modifier.height(8.dp))
                }
                ShellSection.entries.forEach { section ->
                  NavigationRailItem(
                    selected = selectedSection == section,
                    onClick = { selectedSection = section },
                    icon = {
                      Box {
                        Icon(section.icon, contentDescription = section.label)
                        if (section == ShellSection.ACCOUNT && appUpdateState.hasUpdateAvailable) {
                          Box(
                            modifier =
                              Modifier
                                .align(Alignment.TopEnd)
                                .size(8.dp)
                                .clip(CircleShape)
                                .background(ocongColors.accent),
                          )
                        }
                      }
                    },
                    label = {
                      Text(
                        text = section.label,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                        fontSize = if (spec.useCompactRail) 10.sp else 11.sp,
                      )
                    },
                    alwaysShowLabel = !spec.isShortHeight,
                    modifier = Modifier.testTag(section.tag),
                  )
                }
              }
            }
            VerticalDivider(color = ocongColors.borderSubtle)
          }

          Column(modifier = Modifier.weight(1f).fillMaxHeight()) {
            if (appUpdateState.shouldShowShellBanner && !activeWorkspaceFullscreen) {
              Box(
                modifier = Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 6.dp),
              ) {
                ShellUpdateBanner(
                  state = appUpdateState,
                  onUpdateNow = onUpdateNow,
                  onCancelDownload = onCancelUpdateDownload,
                  onOpenReleaseNotes = onOpenUpdateReleaseNotes,
                  onDismissOptional = onDismissOptionalUpdateBanner,
                )
              }
            }

            Row(modifier = Modifier.weight(1f).fillMaxWidth()) {
              when (selectedSection) {
            ShellSection.CHAT ->
              ChatScreen(
                uiState = chatUiState,
                onNewChat = onNewChat,
                onSync = onSync,
                onSearchQueryChange = onSearchQueryChange,
                onSelectArchiveFilter = onSelectArchiveFilter,
                onSelectConversation = onSelectConversation,
                onRenameConversation = onRenameConversation,
                onTogglePinConversation = onTogglePinConversation,
                onToggleArchiveConversation = onToggleArchiveConversation,
                onDeleteConversation = onDeleteConversation,
                onComposerInputChange = onComposerInputChange,
                onSelectTool = onSelectTool,
                onToggleThinkingMode = onToggleThinkingMode,
                onSendOrStop = onSendOrStop,
                onRetryLastFailed = onRetryLastFailed,
                onRegenerateMessage = onRegenerateMessage,
                onStartEditMessage = onStartEditMessage,
                onEditMessageTextChange = onEditMessageTextChange,
                onSubmitEditedMessage = onSubmitEditedMessage,
                onCancelEditMessage = onCancelEditMessage,
                onFeedback = onFeedback,
                onDeleteMessage = onDeleteMessage,
                onOpenDiffViewer = onOpenDiffViewer,
                onDismissDiffViewer = onDismissDiffViewer,
                onOpenWorkspaceContext = onOpenWorkspaceContext,
                onDismissWorkspaceContext = onDismissWorkspaceContext,
                onSaveWorkspaceContext = onSaveWorkspaceContext,
                onClearWorkspaceContext = onClearWorkspaceContext,
                onClearToast = onClearToast,
                isOnline = uiState.isOnline,
                planBadgeLabel = planBadgeLabel,
                onToggleTheme = onToggleTheme,
                onOpenExternalDrawer = if (!useNavRail) openPhoneDrawer else null,
                onUploadUris = onUploadUris,
                onRetryAttachment = onRetryAttachment,
                onRemoveAttachment = onRemoveAttachment,
                onAppendVoiceTranscript = onAppendVoiceTranscript,
                onShowToast = onShowChatToast,
                onShareConversation = onShareConversation,
                onRevokeShare = onRevokeShare,
                onDismissShareDialog = onDismissShareDialog,
                onExportMarkdown = onExportMarkdown,
                onOpenMemoryDialog = onOpenMemoryDialog,
                onDismissMemoryDialog = onDismissMemoryDialog,
                onAddMemory = onAddMemory,
                onDeleteMemory = onDeleteMemory,
                onClearAllMemories = onClearAllMemories,
                onOpenFeatureModal = onOpenFeatureModal,
                onDismissFeatureModal = onDismissFeatureModal,
                onCreateSchedule = onCreateSchedule,
                onUseSchedule = onUseSchedule,
                onDeleteSchedule = onDeleteSchedule,
                onApplyStarterPrompt = onApplyStarterPrompt,
                onOpenInWorkspace = onOpenInWorkspace,
                modifier = Modifier.weight(1f).fillMaxHeight(),
              )
            ShellSection.LOCAL ->
              CompositionLocalProvider(
                LocalWorkspaceFullscreenBridge provides
                  WorkspaceFullscreenBridge(
                    isFullscreen = activeWorkspaceFullscreen,
                    onFullscreenChange = { isWorkspaceFullscreen = it },
                    onOpenNavigationDrawer = openPhoneDrawer,
                    onBackToChat = {
                      isWorkspaceFullscreen = false
                      selectedSection = ShellSection.CHAT
                    },
                  ),
                LocalWorkspaceChatBridge provides
                  WorkspaceChatBridge(
                    messages = chatUiState.messages,
                    isStreaming = chatUiState.isStreaming,
                    isOnline = uiState.isOnline,
                    onSendPrompt = onSendWorkspacePrompt,
                    onStopGeneration = onStopGeneration,
                    onOpenFullChat = askAiFromWorkspace,
                  ),
              ) {
                Box(modifier = Modifier.weight(1f).fillMaxHeight()) {
                  if (localSlot != null) {
                    localSlot(
                      askAiFromWorkspace,
                      {
                        isWorkspaceFullscreen = false
                        selectedSection = ShellSection.CLOUD
                      },
                    )
                  }
                }
              }
            ShellSection.CLOUD ->
              CompositionLocalProvider(
                LocalWorkspaceFullscreenBridge provides
                  WorkspaceFullscreenBridge(
                    isFullscreen = activeWorkspaceFullscreen,
                    onFullscreenChange = { isWorkspaceFullscreen = it },
                    onOpenNavigationDrawer = openPhoneDrawer,
                    onBackToChat = {
                      isWorkspaceFullscreen = false
                      selectedSection = ShellSection.CHAT
                    },
                  ),
                LocalWorkspaceChatBridge provides
                  WorkspaceChatBridge(
                    messages = chatUiState.messages,
                    isStreaming = chatUiState.isStreaming,
                    isOnline = uiState.isOnline,
                    onSendPrompt = onSendWorkspacePrompt,
                    onStopGeneration = onStopGeneration,
                    onOpenFullChat = askAiFromWorkspace,
                  ),
              ) {
                Box(modifier = Modifier.weight(1f).fillMaxHeight()) {
                  if (cloudSlot != null) {
                    cloudSlot(
                      {
                        isWorkspaceFullscreen = false
                        selectedSection = ShellSection.LOCAL
                      },
                      askAiFromWorkspace,
                    )
                  }
                }
              }
            ShellSection.ACCOUNT ->
              ProvideAdaptiveSpec(modifier = Modifier.weight(1f).fillMaxHeight()) { accountSpec ->
                if (accountSpec.useTwoColumnCards) {
                  Row(
                    modifier =
                      Modifier
                        .fillMaxSize()
                        .padding(
                          horizontal = if (accountSpec.isShortHeight) 14.dp else 20.dp,
                          vertical = if (accountSpec.isShortHeight) 10.dp else 16.dp,
                        ),
                    horizontalArrangement = Arrangement.spacedBy(16.dp),
                  ) {
                    Column(
                      modifier =
                        Modifier
                          .widthIn(min = 240.dp, max = 296.dp)
                          .fillMaxHeight()
                          .verticalScroll(rememberScrollState()),
                      verticalArrangement = Arrangement.spacedBy(12.dp),
                    ) {
                      UserIdentityCard(
                        user = uiState.currentUser,
                        isOfflineLocalMode = uiState.isOfflineLocalMode,
                        onLogout = onLogout,
                      )
                    }
                    Column(
                      modifier =
                        Modifier
                          .weight(1f)
                          .fillMaxHeight()
                          .verticalScroll(accountScrollState),
                      verticalArrangement = Arrangement.spacedBy(16.dp),
                    ) {
                      accountExtraSlot?.invoke()
                    }
                  }
                } else {
                  Column(
                    modifier =
                      Modifier
                        .fillMaxSize()
                        .verticalScroll(accountScrollState)
                        .padding(if (accountSpec.isShortHeight) 14.dp else 20.dp),
                    horizontalAlignment = Alignment.CenterHorizontally,
                    verticalArrangement = Arrangement.spacedBy(16.dp),
                  ) {
                    Column(
                      modifier = Modifier.widthIn(max = 680.dp).fillMaxWidth(),
                      verticalArrangement = Arrangement.spacedBy(16.dp),
                    ) {
                      UserIdentityCard(
                        user = uiState.currentUser,
                        isOfflineLocalMode = uiState.isOfflineLocalMode,
                        onLogout = onLogout,
                      )
                      accountExtraSlot?.invoke()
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

    if (useNavRail) {
      scaffoldContent(null)
    } else {
      ModalNavigationDrawer(
        drawerState = drawerState,
        gesturesEnabled =
          !activeWorkspaceFullscreen &&
            (selectedSection == ShellSection.CHAT ||
              selectedSection == ShellSection.ACCOUNT ||
              drawerState.isOpen),
        drawerContent = {
          ModalDrawerSheet(
            drawerContainerColor = ocongColors.bgSidebar,
            modifier = Modifier.width(304.dp).testTag("app_navigation_drawer"),
          ) {
            ShellDrawerHeader(
              user = uiState.currentUser,
              isOfflineLocalMode = uiState.isOfflineLocalMode,
              isOnline = uiState.isOnline,
            )

            Column(
              modifier = Modifier.fillMaxWidth().padding(horizontal = 10.dp, vertical = 6.dp),
              verticalArrangement = Arrangement.spacedBy(4.dp),
            ) {
              ShellSection.entries.forEach { section ->
                val active = selectedSection == section
                NavigationDrawerItem(
                  selected = active,
                  onClick = {
                    selectedSection = section
                    scope.launch { drawerState.close() }
                  },
                  icon = { Icon(section.icon, contentDescription = null) },
                  label = {
                    Row(
                      verticalAlignment = Alignment.CenterVertically,
                      horizontalArrangement = Arrangement.spacedBy(8.dp),
                    ) {
                      Text(
                        text = section.label,
                        style = MaterialTheme.typography.labelLarge,
                        fontWeight = if (active) FontWeight.Bold else FontWeight.Medium,
                      )
                      if (section == ShellSection.ACCOUNT && appUpdateState.hasUpdateAvailable) {
                        Surface(
                          shape = RoundedCornerShape(6.dp),
                          color = ocongColors.accent,
                        ) {
                          Text(
                            text = "Update Tersedia",
                            style = MaterialTheme.typography.labelSmall,
                            fontWeight = FontWeight.Bold,
                            color = MaterialTheme.colorScheme.onPrimary,
                            modifier = Modifier.padding(horizontal = 6.dp, vertical = 2.dp),
                          )
                        }
                      }
                    }
                  },
                  shape = RoundedCornerShape(12.dp),
                  colors =
                    NavigationDrawerItemDefaults.colors(
                      selectedContainerColor = ocongColors.indigoActiveBg,
                      selectedIconColor = ocongColors.accent,
                      selectedTextColor = ocongColors.textPrimary,
                      unselectedContainerColor = Color.Transparent,
                      unselectedIconColor = ocongColors.textSecondary,
                      unselectedTextColor = ocongColors.textSecondary,
                    ),
                  modifier = Modifier.heightIn(min = 48.dp).testTag(section.tag),
                )
              }
            }

            if (selectedSection == ShellSection.CHAT) {
              HorizontalDivider(color = ocongColors.borderSubtle, modifier = Modifier.padding(vertical = 4.dp))
              ChatSidebarContent(
                uiState = chatUiState,
                onNewChat = {
                  onNewChat(false)
                  scope.launch { drawerState.close() }
                },
                onToggleTemporary = {
                  onNewChat(!chatUiState.temporaryMode)
                  scope.launch { drawerState.close() }
                },
                onSync = onSync,
                onSearchQueryChange = onSearchQueryChange,
                onSelectArchiveFilter = onSelectArchiveFilter,
                onSelectConversation = { conv ->
                  onSelectConversation(conv)
                  scope.launch { drawerState.close() }
                },
                onRenameConversation = onRenameConversation,
                onTogglePinConversation = onTogglePinConversation,
                onToggleArchiveConversation = onToggleArchiveConversation,
                onDeleteConversation = onDeleteConversation,
                modifier = Modifier.weight(1f),
              )
            }
          }
        },
      ) {
        scaffoldContent { scope.launch { drawerState.open() } }
      }
    }
  }
}

@Composable
private fun ShellDrawerHeader(
  user: UserDto?,
  isOfflineLocalMode: Boolean,
  isOnline: Boolean,
) {
  val ocongColors = LocalOcongColors.current
  Column(
    modifier = Modifier.fillMaxWidth().padding(horizontal = 14.dp, vertical = 12.dp),
    verticalArrangement = Arrangement.spacedBy(8.dp),
  ) {
    Row(
      modifier = Modifier.fillMaxWidth(),
      verticalAlignment = Alignment.CenterVertically,
      horizontalArrangement = Arrangement.SpaceBetween,
    ) {
      Row(
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(10.dp),
      ) {
        Image(
          painter = painterResource(id = R.drawable.ic_ocong_brand_logo),
          contentDescription = stringResource(R.string.cd_app_logo),
          modifier = Modifier.size(36.dp).clip(RoundedCornerShape(10.dp)),
        )
        Column {
          Text(
            text = "Chat Ocong",
            style = MaterialTheme.typography.titleMedium,
            fontWeight = FontWeight.Bold,
            color = ocongColors.textPrimary,
          )
          Text(
            text = user?.email ?: if (isOfflineLocalMode) "Mode Local Offline" else "Belum masuk",
            style = MaterialTheme.typography.labelSmall,
            color = ocongColors.textMuted,
          )
        }
      }
      PlanChip(user = user, isOfflineLocalMode = isOfflineLocalMode)
    }
    ConnectivityPill(isOnline = isOnline)
    HorizontalDivider(color = ocongColors.borderSubtle)
  }
}

@Composable
private fun UserIdentityCard(
  user: UserDto?,
  isOfflineLocalMode: Boolean,
  onLogout: () -> Unit,
) {
  val ocongColors = LocalOcongColors.current
  Surface(
    shape = RoundedCornerShape(16.dp),
    color = ocongColors.bgSidebar,
    border = BorderStroke(1.dp, ocongColors.border),
  ) {
    Column(
      modifier = Modifier.fillMaxWidth().padding(18.dp),
      verticalArrangement = Arrangement.spacedBy(14.dp),
    ) {
      Row(
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(14.dp),
      ) {
        if (!user?.avatarUrl.isNullOrBlank()) {
          AsyncImage(
            model = user!!.avatarUrl,
            contentDescription = "Avatar pengguna",
            contentScale = ContentScale.Crop,
            modifier = Modifier.size(52.dp).clip(CircleShape),
          )
        } else {
          Surface(
            modifier = Modifier.size(52.dp),
            shape = CircleShape,
            color = MaterialTheme.colorScheme.primaryContainer,
          ) {
            Box(contentAlignment = Alignment.Center) {
              Text(
                text = (user?.displayName?.firstOrNull() ?: 'L').uppercaseChar().toString(),
                style = MaterialTheme.typography.titleLarge,
                color = MaterialTheme.colorScheme.onPrimaryContainer,
              )
            }
          }
        }

        Column(modifier = Modifier.weight(1f)) {
          Text(
            text = user?.displayName ?: "Mode Local Offline",
            style = MaterialTheme.typography.titleMedium,
            color = ocongColors.textPrimary,
          )
          Text(
            text = user?.email ?: "Belum terhubung ke akun cloud",
            style = MaterialTheme.typography.bodySmall,
            color = ocongColors.textSecondary,
          )
          if (user != null) {
            Spacer(modifier = Modifier.height(4.dp))
            Text(
              text = "Provider: ${user.authProvider} · ID #${user.id}",
              style = MaterialTheme.typography.labelSmall,
              color = ocongColors.textMuted,
            )
          }
        }
      }

      OutlinedButton(
        onClick = onLogout,
        modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp).testTag("logout_button"),
        shape = RoundedCornerShape(12.dp),
        border = BorderStroke(1.dp, ocongColors.danger.copy(alpha = 0.5f)),
      ) {
        Icon(
          imageVector = Icons.AutoMirrored.Filled.Logout,
          contentDescription = null,
          tint = ocongColors.danger,
          modifier = Modifier.size(18.dp),
        )
        Spacer(modifier = Modifier.width(8.dp))
        Text(
          text = if (user == null && isOfflineLocalMode) "Kembali ke Halaman Login" else "Keluar",
          color = ocongColors.danger,
        )
      }
    }
  }
}

@Composable
private fun PlanChip(
  user: UserDto?,
  isOfflineLocalMode: Boolean,
) {
  val ocongColors = LocalOcongColors.current
  val (label, tint, bg) =
    when {
      user == null && isOfflineLocalMode -> Triple("LOCAL", ocongColors.warning, ocongColors.warningBg)
      user?.isAdminSession == true || user?.isAdmin == true ->
        Triple("ADMIN", ocongColors.accent, MaterialTheme.colorScheme.primaryContainer)
      user?.plan.equals("pro", ignoreCase = true) ->
        Triple("PRO", ocongColors.proGold, ocongColors.warningBg)
      else -> Triple("FREE", ocongColors.textSecondary, ocongColors.bgInput)
    }

  Surface(
    shape = RoundedCornerShape(8.dp),
    color = bg,
  ) {
    Row(
      modifier = Modifier.padding(horizontal = 8.dp, vertical = 4.dp),
      verticalAlignment = Alignment.CenterVertically,
      horizontalArrangement = Arrangement.spacedBy(4.dp),
    ) {
      if (label == "PRO") {
        Icon(
          imageVector = Icons.Filled.WorkspacePremium,
          contentDescription = null,
          tint = tint,
          modifier = Modifier.size(13.dp),
        )
      } else if (label == "ADMIN") {
        Icon(
          imageVector = Icons.Filled.Shield,
          contentDescription = null,
          tint = tint,
          modifier = Modifier.size(13.dp),
        )
      }
      Text(
        text = label,
        style = MaterialTheme.typography.labelSmall,
        fontWeight = FontWeight.Bold,
        color = tint,
      )
    }
  }
}
