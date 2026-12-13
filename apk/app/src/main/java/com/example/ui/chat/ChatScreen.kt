package com.example.ui.chat

import android.Manifest
import android.app.Activity
import android.content.ClipData
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.provider.MediaStore
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContract
import androidx.activity.result.contract.ActivityResultContracts
import androidx.core.content.ContextCompat
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.foundation.BorderStroke
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.ime
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.isImeVisible
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.ArrowDownward
import androidx.compose.material.icons.filled.AutoAwesome
import androidx.compose.material.icons.filled.DarkMode
import androidx.compose.material.icons.filled.Difference
import androidx.compose.material.icons.filled.Download
import androidx.compose.material.icons.filled.ErrorOutline
import androidx.compose.material.icons.filled.FolderOpen
import androidx.compose.material.icons.filled.LightMode
import androidx.compose.material.icons.filled.Menu
import androidx.compose.material.icons.filled.MoreVert
import androidx.compose.material.icons.filled.Psychology
import androidx.compose.material.icons.filled.Share
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.DrawerValue
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalDrawerSheet
import androidx.compose.material3.ModalNavigationDrawer
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.SmallFloatingActionButton
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.VerticalDivider
import androidx.compose.material3.rememberDrawerState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.example.core.chat.ExtractedChatProject
import com.example.core.diff.CodeDiffPair
import com.example.core.media.MediaAttachmentHelper
import com.example.core.media.rememberVoiceInputController
import com.example.core.network.ScheduleDto
import com.example.core.network.UploadedFileDto
import com.example.data.repository.ChatMessageModel
import com.example.data.repository.ConversationModel
import com.example.ui.adaptive.rememberAdaptiveLayoutSpec
import com.example.ui.diff.DiffViewerDialog
import com.example.ui.theme.LocalOcongColors
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.launch

@Composable
fun ChatScreen(
  uiState: ChatUiState,
  onNewChat: (Boolean) -> Unit,
  onSync: () -> Unit,
  onSearchQueryChange: (String) -> Unit,
  onSelectArchiveFilter: (Boolean) -> Unit,
  onSelectConversation: (ConversationModel) -> Unit,
  onRenameConversation: (ConversationModel, String) -> Unit,
  onTogglePinConversation: (ConversationModel) -> Unit,
  onToggleArchiveConversation: (ConversationModel) -> Unit,
  onDeleteConversation: (ConversationModel) -> Unit,
  onComposerInputChange: (String) -> Unit,
  onSelectTool: (OcongTool) -> Unit,
  onToggleThinkingMode: () -> Unit,
  onSendOrStop: () -> Unit,
  onRetryLastFailed: () -> Unit,
  onRegenerateMessage: (String) -> Unit,
  onStartEditMessage: (ChatMessageModel) -> Unit,
  onEditMessageTextChange: (String) -> Unit,
  onSubmitEditedMessage: () -> Unit,
  onCancelEditMessage: () -> Unit,
  onFeedback: (String, String) -> Unit,
  onDeleteMessage: (String) -> Unit,
  onOpenDiffViewer: (CodeDiffPair) -> Unit,
  onDismissDiffViewer: () -> Unit,
  onOpenWorkspaceContext: () -> Unit,
  onDismissWorkspaceContext: () -> Unit,
  onSaveWorkspaceContext: (String, String) -> Unit,
  onClearWorkspaceContext: () -> Unit,
  onClearToast: () -> Unit,
  modifier: Modifier = Modifier,
  isOnline: Boolean = uiState.isOnline,
  planBadgeLabel: String? = null,
  onToggleTheme: (() -> Unit)? = null,
  onOpenExternalDrawer: (() -> Unit)? = null,
  onUploadUris: (Context, List<Uri>) -> Unit = { _, _ -> },
  onRemoveAttachment: (String) -> Unit = {},
  onAppendVoiceTranscript: (String) -> Unit = {},
  onShowToast: (String) -> Unit = {},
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
  onOpenInWorkspace: ((ExtractedChatProject) -> Unit)? = null,
  onRetryAttachment: (String, Context) -> Unit = { _, _ -> },
) {
  val ocongColors = LocalOcongColors.current
  val context = LocalContext.current
  val drawerState = rememberDrawerState(initialValue = DrawerValue.Closed)
  val scope = rememberCoroutineScope()

  var cameraChoiceOpen by remember { mutableStateOf(false) }
  var previewingAttachment by remember { mutableStateOf<UploadedFileDto?>(null) }
  var activeCameraXKind by rememberSaveable { mutableStateOf<String?>(null) }
  var pendingCameraUriString by rememberSaveable { mutableStateOf<String?>(null) }
  var pendingCameraAction by rememberSaveable { mutableStateOf<String?>(null) }

  val mediaPicker =
    rememberLauncherForActivityResult(ActivityResultContracts.PickMultipleVisualMedia(4)) { uris ->
      if (uris.isNotEmpty()) onUploadUris(context, uris)
    }

  val filePicker =
    rememberLauncherForActivityResult(ActivityResultContracts.OpenMultipleDocuments()) { uris ->
      if (uris.isNotEmpty()) onUploadUris(context, uris)
    }

  val takePictureContract =
    remember {
      object : ActivityResultContract<Uri, Boolean>() {
        override fun createIntent(context: Context, input: Uri): Intent =
          buildImplicitCameraIntent(isVideo = false).apply {
            putExtra(MediaStore.EXTRA_OUTPUT, input)
            addFlags(Intent.FLAG_GRANT_WRITE_URI_PERMISSION or Intent.FLAG_GRANT_READ_URI_PERMISSION)
            clipData = ClipData.newRawUri("capture_photo", input)
          }

        override fun parseResult(resultCode: Int, intent: Intent?): Boolean =
          resultCode == Activity.RESULT_OK
      }
    }

  val captureVideoContract =
    remember {
      object : ActivityResultContract<Uri, Boolean>() {
        override fun createIntent(context: Context, input: Uri): Intent =
          buildImplicitCameraIntent(isVideo = true).apply {
            putExtra(MediaStore.EXTRA_OUTPUT, input)
            addFlags(Intent.FLAG_GRANT_WRITE_URI_PERMISSION or Intent.FLAG_GRANT_READ_URI_PERMISSION)
            clipData = ClipData.newRawUri("capture_video", input)
          }

        override fun parseResult(resultCode: Int, intent: Intent?): Boolean =
          resultCode == Activity.RESULT_OK
      }
    }

  val takePictureLauncher =
    rememberLauncherForActivityResult(takePictureContract) { ok ->
      val uri = pendingCameraUriString?.let(Uri::parse)
      pendingCameraUriString = null
      if (ok && uri != null && MediaAttachmentHelper.hasNonEmptyContent(context, uri)) {
        onUploadUris(context, listOf(uri))
      } else {
        if (uri != null) MediaAttachmentHelper.deleteTempUriQuietly(context, uri)
        if (ok) {
          onShowToast("Kamera sistem tidak mengembalikan hasil. Beralih ke CameraX...")
          activeCameraXKind = CameraCaptureKind.PHOTO.name
        }
      }
    }

  val captureVideoLauncher =
    rememberLauncherForActivityResult(captureVideoContract) { ok ->
      val uri = pendingCameraUriString?.let(Uri::parse)
      pendingCameraUriString = null
      if (ok && uri != null && MediaAttachmentHelper.hasNonEmptyContent(context, uri)) {
        onUploadUris(context, listOf(uri))
      } else {
        if (uri != null) MediaAttachmentHelper.deleteTempUriQuietly(context, uri)
        if (ok) {
          onShowToast("Kamera sistem tidak mengembalikan video. Beralih ke CameraX...")
          activeCameraXKind = CameraCaptureKind.VIDEO.name
        }
      }
    }

  fun launchExternalCameraWithFallback(isVideo: Boolean) {
    val resolved = resolveExternalCameraActivity(context, isVideo)
    if (resolved == null) {
      onShowToast("Aplikasi kamera sistem tidak ditemukan. Membuka CameraX...")
      activeCameraXKind = if (isVideo) CameraCaptureKind.VIDEO.name else CameraCaptureKind.PHOTO.name
      return
    }
    runCatching {
      val uri = MediaAttachmentHelper.createTempCameraUri(context, isVideo = isVideo)
      pendingCameraUriString = uri.toString()
      if (isVideo) {
        captureVideoLauncher.launch(uri)
      } else {
        takePictureLauncher.launch(uri)
      }
    }.onFailure {
      pendingCameraUriString?.let { MediaAttachmentHelper.deleteTempUriQuietly(context, Uri.parse(it)) }
      pendingCameraUriString = null
      onShowToast("Kamera sistem gagal dibuka. Beralih ke CameraX...")
      activeCameraXKind = if (isVideo) CameraCaptureKind.VIDEO.name else CameraCaptureKind.PHOTO.name
    }
  }

  fun executePendingCameraAction(action: String) {
    when (action) {
      "CAMERAX_PHOTO" -> activeCameraXKind = CameraCaptureKind.PHOTO.name
      "CAMERAX_VIDEO" -> activeCameraXKind = CameraCaptureKind.VIDEO.name
      "EXTERNAL_PHOTO" -> launchExternalCameraWithFallback(isVideo = false)
      "EXTERNAL_VIDEO" -> launchExternalCameraWithFallback(isVideo = true)
    }
  }

  val cameraPermissionsLauncher =
    rememberLauncherForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) { results ->
      val action = pendingCameraAction
      pendingCameraAction = null
      val cameraGranted =
        results[Manifest.permission.CAMERA] == true ||
          ContextCompat.checkSelfPermission(context, Manifest.permission.CAMERA) ==
          PackageManager.PERMISSION_GRANTED
      if (cameraGranted && action != null) {
        executePendingCameraAction(action)
      } else if (!cameraGranted) {
        onShowToast("Izin kamera ditolak. Aktifkan izin Kamera untuk mengambil foto atau video.")
      }
    }

  fun requestAndLaunchCameraAction(action: String, requireAudioIfVideo: Boolean = false) {
    val hasCamera =
      ContextCompat.checkSelfPermission(context, Manifest.permission.CAMERA) ==
        PackageManager.PERMISSION_GRANTED
    val needsAudio =
      requireAudioIfVideo &&
        ContextCompat.checkSelfPermission(context, Manifest.permission.RECORD_AUDIO) !=
        PackageManager.PERMISSION_GRANTED

    if (hasCamera && !needsAudio) {
      executePendingCameraAction(action)
    } else {
      pendingCameraAction = action
      val perms =
        if (requireAudioIfVideo && needsAudio) {
          arrayOf(Manifest.permission.CAMERA, Manifest.permission.RECORD_AUDIO)
        } else {
          arrayOf(Manifest.permission.CAMERA)
        }
      cameraPermissionsLauncher.launch(perms)
    }
  }

  val voiceState =
    rememberVoiceInputController(
      onTranscriptResult = onAppendVoiceTranscript,
      onStatusMessage = onShowToast,
    )

  LaunchedEffect(uiState.toastMessage) {
    if (uiState.toastMessage != null) {
      delay(2600)
      onClearToast()
    }
  }

  var isCompactHeight by remember { mutableStateOf(false) }

  val paneContent: @Composable (showMenuBtn: Boolean, openMenuAction: () -> Unit, paneModifier: Modifier) -> Unit =
    { showMenuBtn, openMenuAction, paneModifier ->
      ChatConversationPane(
        uiState = uiState,
        showDrawerButton = showMenuBtn,
        isCompactHeight = isCompactHeight,
        isVoiceListening = voiceState.isListening,
        onOpenDrawer = openMenuAction,
        onComposerInputChange = onComposerInputChange,
        onSelectTool = onSelectTool,
        onToggleThinkingMode = onToggleThinkingMode,
        onRemoveAttachment = onRemoveAttachment,
        onPickMediaClick = {
          mediaPicker.launch(PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageAndVideo))
        },
        onPickFileClick = { filePicker.launch(arrayOf("*/*")) },
        onOpenCameraClick = { cameraChoiceOpen = true },
        onOpenFeatureModal = onOpenFeatureModal,
        onToggleVoiceInput = voiceState.toggleListening,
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
        onOpenWorkspaceContext = onOpenWorkspaceContext,
        onShareConversation = onShareConversation,
        onExportMarkdown = { onExportMarkdown(context) },
        onOpenMemoryDialog = onOpenMemoryDialog,
        isOnline = isOnline,
        planBadgeLabel = planBadgeLabel,
        onToggleTheme = onToggleTheme,
        onOpenInWorkspace = onOpenInWorkspace,
        onPreviewImage = { previewingAttachment = it },
        onRetryAttachment = { attId -> onRetryAttachment(attId, context) },
        onPreviewPendingAttachment = { pending ->
          val p = pending.payload
          previewingAttachment =
            UploadedFileDto(
              id = p.id,
              name = p.name,
              type = p.type,
              mimeType = p.mimeType,
              mediaKind = p.mediaKind,
              isMedia = p.isMedia,
              size = p.size,
              url = p.url,
              localCachePath = pending.localCachePath,
              dataBase64 = p.dataBase64,
            )
        },
        onPasteUris = { uris ->
          if (uris.isNotEmpty()) onUploadUris(context, uris)
        },
        modifier = paneModifier,
      )
    }

  BoxWithConstraints(
    modifier = modifier.fillMaxSize().clipToBounds().background(ocongColors.bgMain).imePadding(),
  ) {
    val spec = rememberAdaptiveLayoutSpec(maxWidth, maxHeight)
    isCompactHeight = spec.isShortHeight
    val usePersistentSidebar = spec.showPersistentChatSidebar
    val persistentSidebarWidth = if (maxWidth < 980.dp) 248.dp else 280.dp

    when {
      usePersistentSidebar -> {
        Row(modifier = Modifier.fillMaxSize()) {
          ChatSidebarContent(
            uiState = uiState,
            onNewChat = { onNewChat(false) },
            onToggleTemporary = { onNewChat(!uiState.temporaryMode) },
            onSync = onSync,
            onSearchQueryChange = onSearchQueryChange,
            onSelectArchiveFilter = onSelectArchiveFilter,
            onSelectConversation = onSelectConversation,
            onRenameConversation = onRenameConversation,
            onTogglePinConversation = onTogglePinConversation,
            onToggleArchiveConversation = onToggleArchiveConversation,
            onDeleteConversation = onDeleteConversation,
            modifier = Modifier.width(persistentSidebarWidth),
          )
          VerticalDivider(color = ocongColors.borderSubtle)
          paneContent(false, {}, Modifier.weight(1f).fillMaxHeight())
        }
      }
      onOpenExternalDrawer != null -> {
        // Phone mode inside StageOneShellScreen's unified Navigation Drawer (no nested drawer)
        paneContent(true, onOpenExternalDrawer, Modifier.fillMaxSize())
      }
      else -> {
        // Standalone or Medium tablet (where NavigationRail is on the left): local drawer for Chat History
        ModalNavigationDrawer(
          drawerState = drawerState,
          drawerContent = {
            if (!drawerState.isClosed || drawerState.targetValue == DrawerValue.Open || drawerState.isAnimationRunning) {
              ModalDrawerSheet(
                drawerContainerColor = ocongColors.bgSidebar,
                modifier = Modifier.width(296.dp),
              ) {
                ChatSidebarContent(
                  uiState = uiState,
                  onNewChat = {
                    onNewChat(false)
                    scope.launch { drawerState.close() }
                  },
                  onToggleTemporary = {
                    onNewChat(!uiState.temporaryMode)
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
                )
              }
            }
          },
        ) {
          paneContent(true, { scope.launch { drawerState.open() } }, Modifier.fillMaxSize())
        }
      }
    }
  }

  val activePair = uiState.activeDiffPair
  if (uiState.isDiffDialogVisible && activePair != null) {
    DiffViewerDialog(
      diffPair = activePair,
      isDarkTheme = uiState.isDarkTheme,
      onDismiss = onDismissDiffViewer,
    )
  }

  if (uiState.isWorkspaceContextDialogVisible) {
    WorkspaceContextDialog(
      initialProjectId = uiState.activeProjectId,
      initialFilePath = uiState.activeFilePath,
      isProOrAdmin = uiState.isProOrAdmin,
      onSave = onSaveWorkspaceContext,
      onClear = onClearWorkspaceContext,
      onDismiss = onDismissWorkspaceContext,
    )
  }

  if (cameraChoiceOpen) {
    CameraCaptureModeDialog(
      onCapturePhoto = { requestAndLaunchCameraAction("CAMERAX_PHOTO") },
      onCaptureVideo = { requestAndLaunchCameraAction("CAMERAX_VIDEO", requireAudioIfVideo = true) },
      onCaptureExternal = { requestAndLaunchCameraAction("EXTERNAL_PHOTO") },
      onDismiss = { cameraChoiceOpen = false },
    )
  }

  activeCameraXKind?.let { kindName ->
    val kind =
      if (kindName == CameraCaptureKind.VIDEO.name) CameraCaptureKind.VIDEO
      else CameraCaptureKind.PHOTO
    CameraXCaptureDialog(
      initialKind = kind,
      canLaunchExternalCamera =
        resolveExternalCameraActivity(context, isVideo = kind == CameraCaptureKind.VIDEO) != null,
      onSwitchToExternalCamera = { requestedKind ->
        activeCameraXKind = null
        val action = if (requestedKind == CameraCaptureKind.VIDEO) "EXTERNAL_VIDEO" else "EXTERNAL_PHOTO"
        requestAndLaunchCameraAction(action)
      },
      onMediaCaptured = { uri ->
        activeCameraXKind = null
        onUploadUris(context, listOf(uri))
      },
      onError = { msg -> onShowToast(msg) },
      onDismiss = { activeCameraXKind = null },
    )
  }

  val shareUrl = uiState.shareUrl
  if (uiState.isShareDialogVisible && !shareUrl.isNullOrBlank()) {
    ShareConversationDialog(
      shareUrl = shareUrl,
      onRevokeShare = onRevokeShare,
      onDismiss = onDismissShareDialog,
    )
  }

  if (uiState.isMemoryDialogVisible) {
    MemoryManagerDialog(
      memories = uiState.memories,
      isLoading = uiState.isLoadingMemories,
      onAddMemory = onAddMemory,
      onDeleteMemory = onDeleteMemory,
      onClearAll = onClearAllMemories,
      onDismiss = onDismissMemoryDialog,
    )
  }

  uiState.activeFeatureModal?.let { modal ->
    OcongFeatureModalDialog(
      modal = modal,
      messages = uiState.messages,
      schedules = uiState.schedules,
      isLoadingSchedules = uiState.isLoadingSchedules,
      onCreateSchedule = onCreateSchedule,
      onUseSchedule = onUseSchedule,
      onDeleteSchedule = onDeleteSchedule,
      onOpenDiffViewer = onOpenDiffViewer,
      onApplyStarterPrompt = onApplyStarterPrompt,
      onDismiss = onDismissFeatureModal,
      onPreviewImage = { previewingAttachment = it },
    )
  }

  previewingAttachment?.let { target ->
    ChatImagePreviewDialog(
      attachment = target,
      onDismiss = { previewingAttachment = null },
    )
  }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun ChatConversationPane(
  uiState: ChatUiState,
  showDrawerButton: Boolean,
  isCompactHeight: Boolean,
  isVoiceListening: Boolean,
  onOpenDrawer: () -> Unit,
  onComposerInputChange: (String) -> Unit,
  onSelectTool: (OcongTool) -> Unit,
  onToggleThinkingMode: () -> Unit,
  onRemoveAttachment: (String) -> Unit,
  onPickMediaClick: () -> Unit,
  onPickFileClick: () -> Unit,
  onOpenCameraClick: () -> Unit,
  onOpenFeatureModal: (OcongFeatureModal) -> Unit,
  onToggleVoiceInput: () -> Unit,
  onSendOrStop: () -> Unit,
  onRetryLastFailed: () -> Unit,
  onRegenerateMessage: (String) -> Unit,
  onStartEditMessage: (ChatMessageModel) -> Unit,
  onEditMessageTextChange: (String) -> Unit,
  onSubmitEditedMessage: () -> Unit,
  onCancelEditMessage: () -> Unit,
  onFeedback: (String, String) -> Unit,
  onDeleteMessage: (String) -> Unit,
  onOpenDiffViewer: (CodeDiffPair) -> Unit,
  onOpenWorkspaceContext: () -> Unit,
  onShareConversation: () -> Unit,
  onExportMarkdown: () -> Unit,
  onOpenMemoryDialog: () -> Unit,
  isOnline: Boolean,
  planBadgeLabel: String?,
  onToggleTheme: (() -> Unit)?,
  onOpenInWorkspace: ((ExtractedChatProject) -> Unit)? = null,
  onPreviewImage: ((UploadedFileDto) -> Unit)? = null,
  onRetryAttachment: (String) -> Unit = {},
  onPreviewPendingAttachment: ((PendingChatAttachment) -> Unit)? = null,
  onPasteUris: (List<Uri>) -> Unit = {},
  modifier: Modifier = Modifier,
) {
  val ocongColors = LocalOcongColors.current
  val listState = rememberLazyListState()
  val scope = rememberCoroutineScope()
  val density = LocalDensity.current
  val imeBottomPx = WindowInsets.ime.getBottom(density)
  val isImeVisible = WindowInsets.isImeVisible || imeBottomPx > 0
  var overflowOpen by remember { mutableStateOf(false) }

  val isNearBottom by remember {
    derivedStateOf {
      val layout = listState.layoutInfo
      val total = layout.totalItemsCount
      if (total == 0) true
      else {
        val lastVisible = layout.visibleItemsInfo.lastOrNull()?.index ?: 0
        lastVisible >= total - 2
      }
    }
  }

  var stickToBottom by remember { mutableStateOf(true) }
  LaunchedEffect(listState) {
    snapshotFlow { listState.isScrollInProgress to isNearBottom }
      .distinctUntilChanged()
      .collect { (scrolling, nearBottom) ->
        if (scrolling || nearBottom) {
          stickToBottom = nearBottom
        }
      }
  }

  val lastContentLen = uiState.messages.lastOrNull()?.content?.length ?: 0
  LaunchedEffect(uiState.messages.size, lastContentLen) {
    if (uiState.messages.isNotEmpty() && stickToBottom) {
      androidx.compose.runtime.withFrameNanos { }
      listState.scrollToItem(uiState.messages.size)
    }
  }

  LaunchedEffect(imeBottomPx) {
    if (imeBottomPx > 0 && uiState.messages.isNotEmpty() && stickToBottom) {
      androidx.compose.runtime.withFrameNanos { }
      listState.scrollToItem(uiState.messages.size)
    }
  }

  Column(modifier = modifier.fillMaxSize()) {
    Surface(color = ocongColors.bgMain) {
      Column {
        Row(
          modifier =
            Modifier
              .fillMaxWidth()
              .heightIn(min = if (isCompactHeight) 48.dp else 52.dp)
              .padding(horizontal = 8.dp, vertical = if (isCompactHeight) 2.dp else 4.dp),
          verticalAlignment = Alignment.CenterVertically,
          horizontalArrangement = Arrangement.spacedBy(4.dp),
        ) {
          if (showDrawerButton) {
            IconButton(
              onClick = onOpenDrawer,
              modifier = Modifier.size(48.dp).testTag("chat_drawer_button"),
            ) {
              Icon(
                imageVector = Icons.Filled.Menu,
                contentDescription = "Buka menu navigasi dan riwayat percakapan",
                tint = ocongColors.textPrimary,
              )
            }
          }

          Column(modifier = Modifier.weight(1f).padding(start = if (showDrawerButton) 0.dp else 8.dp)) {
            Row(
              verticalAlignment = Alignment.CenterVertically,
              horizontalArrangement = Arrangement.spacedBy(6.dp),
            ) {
              Text(
                text = uiState.activeConversationTitle,
                style = MaterialTheme.typography.titleSmall,
                fontWeight = FontWeight.SemiBold,
                color = ocongColors.textPrimary,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
                modifier = Modifier.weight(1f, fill = false),
              )
              if (uiState.temporaryMode) {
                Text(
                  text = "Obrolan Sementara",
                  style = MaterialTheme.typography.labelSmall,
                  color = ocongColors.textMuted,
                  maxLines = 1,
                )
              } else if (!planBadgeLabel.isNullOrBlank()) {
                Surface(
                  shape = RoundedCornerShape(6.dp),
                  color = if (planBadgeLabel == "PRO" || planBadgeLabel == "ADMIN") ocongColors.indigoActiveBg else ocongColors.bgInput,
                ) {
                  Text(
                    text = planBadgeLabel,
                    style = MaterialTheme.typography.labelSmall,
                    fontWeight = FontWeight.Bold,
                    color = if (planBadgeLabel == "PRO") ocongColors.proGold else if (planBadgeLabel == "ADMIN") ocongColors.accent else ocongColors.textSecondary,
                    modifier = Modifier.padding(horizontal = 6.dp, vertical = 2.dp),
                  )
                }
              }
            }
            if (!isOnline || uiState.activeProjectId.isNotBlank() || uiState.activeFilePath.isNotBlank()) {
              Text(
                text =
                  buildList {
                    if (!isOnline) add("Offline")
                    if (uiState.activeProjectId.isNotBlank()) add("Project: ${uiState.activeProjectId}")
                    if (uiState.activeFilePath.isNotBlank()) add(uiState.activeFilePath)
                  }.joinToString(" · "),
                style = MaterialTheme.typography.labelSmall,
                color = if (!isOnline) ocongColors.warning else ocongColors.accent,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
              )
            }
          }

          Surface(
            onClick = onOpenWorkspaceContext,
            modifier = Modifier.heightIn(min = 48.dp).testTag("chat_workspace_context_button"),
            shape = RoundedCornerShape(8.dp),
            color =
              if (uiState.activeProjectId.isNotBlank() || uiState.activeFilePath.isNotBlank()) {
                ocongColors.indigoActiveBg
              } else {
                ocongColors.bgMain
              },
            border = BorderStroke(1.dp, ocongColors.borderSubtle),
          ) {
            Row(
              modifier = Modifier.padding(horizontal = 10.dp, vertical = 6.dp),
              verticalAlignment = Alignment.CenterVertically,
              horizontalArrangement = Arrangement.spacedBy(5.dp),
            ) {
              Icon(
                imageVector = Icons.Filled.FolderOpen,
                contentDescription = "Atur konteks project",
                tint = ocongColors.textSecondary,
                modifier = Modifier.size(15.dp),
              )
              Text(
                text = "Konteks",
                style = MaterialTheme.typography.labelSmall,
                color = ocongColors.textSecondary,
              )
            }
          }

          if (uiState.activeDiffPair != null) {
            IconButton(
              onClick = { onOpenDiffViewer(uiState.activeDiffPair) },
              modifier = Modifier.size(48.dp).testTag("chat_open_diff_button"),
            ) {
              Icon(
                imageVector = Icons.Filled.Difference,
                contentDescription = "Buka Diff Viewer",
                tint = ocongColors.accent,
              )
            }
          }

          Box {
            IconButton(
              onClick = { overflowOpen = true },
              modifier = Modifier.size(48.dp).testTag("chat_header_more_button"),
            ) {
              Icon(
                imageVector = Icons.Filled.MoreVert,
                contentDescription = "Opsi chat lanjutan",
                tint = ocongColors.textSecondary,
              )
            }
            DropdownMenu(expanded = overflowOpen, onDismissRequest = { overflowOpen = false }) {
              if (uiState.activeConversationId != null && !uiState.temporaryMode) {
                DropdownMenuItem(
                  text = { Text("Bagikan Percakapan") },
                  leadingIcon = { Icon(Icons.Filled.Share, contentDescription = null) },
                  onClick = {
                    overflowOpen = false
                    onShareConversation()
                  },
                )
              }
              if (uiState.messages.isNotEmpty()) {
                DropdownMenuItem(
                  text = { Text("Export Markdown (.md)") },
                  leadingIcon = { Icon(Icons.Filled.Download, contentDescription = null) },
                  onClick = {
                    overflowOpen = false
                    onExportMarkdown()
                  },
                )
              }
              if (uiState.ownerUserId != null) {
                DropdownMenuItem(
                  text = { Text("Memory Ocong AI") },
                  leadingIcon = { Icon(Icons.Filled.Psychology, contentDescription = null) },
                  onClick = {
                    overflowOpen = false
                    onOpenMemoryDialog()
                  },
                )
              }
              if (onToggleTheme != null) {
                DropdownMenuItem(
                  text = { Text(if (uiState.isDarkTheme) "Mode Terang" else "Mode Gelap") },
                  leadingIcon = {
                    Icon(
                      imageVector = if (uiState.isDarkTheme) Icons.Filled.LightMode else Icons.Filled.DarkMode,
                      contentDescription = null,
                    )
                  },
                  onClick = {
                    overflowOpen = false
                    onToggleTheme()
                  },
                )
              }
            }
          }
        }
        HorizontalDivider(color = ocongColors.borderSubtle)
      }
    }

    Box(
      modifier = Modifier.weight(1f).fillMaxWidth(),
      contentAlignment = Alignment.Center,
    ) {
      when {
        uiState.ownerUserId == null -> OfflineUnauthenticatedNotice()
        uiState.isLoadingDetail && uiState.messages.isEmpty() -> {
          Column(
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(10.dp),
          ) {
            CircularProgressIndicator(color = ocongColors.accent)
            Text("Memuat percakapan...", style = MaterialTheme.typography.bodySmall, color = ocongColors.textSecondary)
          }
        }
        uiState.messages.isEmpty() -> {
          ChatEmptyState(
            isProOrAdmin = uiState.isProOrAdmin,
            temporaryMode = uiState.temporaryMode,
            isCompactHeight = isCompactHeight,
            onPickToolPrompt = { tool, starter ->
              onSelectTool(tool)
              onComposerInputChange(starter)
            },
          )
        }
        else -> {
          LazyColumn(
            state = listState,
            modifier = Modifier.widthIn(max = 820.dp).fillMaxSize().testTag("chat_messages_list"),
            contentPadding =
              PaddingValues(
                horizontal = if (isCompactHeight) 12.dp else 16.dp,
                vertical = if (isCompactHeight) 8.dp else 14.dp,
              ),
            verticalArrangement = Arrangement.spacedBy(if (isCompactHeight) 10.dp else 18.dp),
          ) {
            itemsIndexed(
              items = uiState.messages,
              key = { idx, msg -> "${msg.id}_$idx" },
            ) { index, msg ->
              if (msg.role == "user") {
                UserMessageBubble(
                  message = msg,
                  isEditing = uiState.editingMessageId == msg.id,
                  editingText = uiState.editingMessageText,
                  isStreaming = uiState.isStreaming,
                  onStartEdit = { onStartEditMessage(msg) },
                  onEditTextChange = onEditMessageTextChange,
                  onSubmitEdit = onSubmitEditedMessage,
                  onCancelEdit = onCancelEditMessage,
                  onPreviewImage = onPreviewImage,
                )
              } else {
                AssistantMessageCard(
                  message = msg,
                  messageIndex = index,
                  allMessages = uiState.messages,
                  isDarkTheme = uiState.isDarkTheme,
                  streamingStatusLabel = uiState.streamingStatusLabel,
                  isAnyStreaming = uiState.isStreaming,
                  onRegenerate = { onRegenerateMessage(msg.id) },
                  onFeedback = { rating -> onFeedback(msg.id, rating) },
                  onDeleteMessage = { onDeleteMessage(msg.id) },
                  onOpenDiff = onOpenDiffViewer,
                  onOpenInWorkspace = onOpenInWorkspace,
                )
              }
            }
            item(key = "bottom_anchor") { Spacer(modifier = Modifier.height(2.dp)) }
          }

          if (!isNearBottom && uiState.messages.isNotEmpty()) {
            SmallFloatingActionButton(
              onClick = {
                stickToBottom = true
                scope.launch { listState.animateScrollToItem(uiState.messages.size) }
              },
              containerColor = ocongColors.bgElevated,
              contentColor = ocongColors.textPrimary,
              modifier = Modifier.align(Alignment.BottomEnd).padding(14.dp).size(48.dp).testTag("chat_scroll_bottom_button"),
            ) {
              Icon(Icons.Filled.ArrowDownward, contentDescription = "Gulir ke pesan terbaru")
            }
          }
        }
      }

      androidx.compose.animation.AnimatedVisibility(
        visible = uiState.toastMessage != null,
        modifier = Modifier.align(Alignment.BottomCenter).padding(bottom = 12.dp),
      ) {
        Surface(
          shape = RoundedCornerShape(999.dp),
          color = ocongColors.bgElevated,
          border = BorderStroke(1.dp, ocongColors.border),
          tonalElevation = 4.dp,
          modifier = Modifier.testTag("chat_toast_banner"),
        ) {
          Text(
            text = uiState.toastMessage.orEmpty(),
            style = MaterialTheme.typography.labelMedium,
            color = ocongColors.textPrimary,
            modifier = Modifier.padding(horizontal = 16.dp, vertical = 10.dp),
          )
        }
      }
    }

    AnimatedVisibility(visible = uiState.chatError != null) {
      Surface(
        color = ocongColors.dangerBg,
        border = BorderStroke(1.dp, ocongColors.danger),
        modifier = Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 6.dp).testTag("chat_error_banner"),
        shape = RoundedCornerShape(12.dp),
      ) {
        Row(
          modifier = Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 8.dp),
          verticalAlignment = Alignment.CenterVertically,
          horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
          Icon(Icons.Filled.ErrorOutline, contentDescription = null, tint = ocongColors.danger)
          Text(
            text = uiState.chatError.orEmpty(),
            style = MaterialTheme.typography.bodySmall,
            color = ocongColors.textPrimary,
            modifier = Modifier.weight(1f),
          )
          if (uiState.lastFailedRequest != null && !uiState.isStreaming) {
            TextButton(
              onClick = onRetryLastFailed,
              modifier = Modifier.heightIn(min = 48.dp).testTag("chat_retry_button"),
            ) {
              Text("Coba Lagi", color = ocongColors.danger, fontWeight = FontWeight.Bold)
            }
          }
        }
      }
    }

    ChatComposerDock(
      uiState = uiState,
      isImeVisible = isImeVisible,
      isVoiceListening = isVoiceListening,
      onComposerInputChange = onComposerInputChange,
      onSelectTool = onSelectTool,
      onToggleThinkingMode = onToggleThinkingMode,
      onRemoveAttachment = onRemoveAttachment,
      onPickMediaClick = onPickMediaClick,
      onPickFileClick = onPickFileClick,
      onOpenCameraClick = onOpenCameraClick,
      onOpenFeatureModal = onOpenFeatureModal,
      onToggleVoiceInput = onToggleVoiceInput,
      onSendOrStop = onSendOrStop,
      isCompactHeight = isCompactHeight,
      onRetryAttachment = onRetryAttachment,
      onPreviewPendingAttachment = onPreviewPendingAttachment,
      onPasteUris = onPasteUris,
    )
  }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun ChatEmptyState(
  isProOrAdmin: Boolean,
  temporaryMode: Boolean,
  isCompactHeight: Boolean,
  onPickToolPrompt: (OcongTool, String) -> Unit,
) {
  val ocongColors = LocalOcongColors.current
  Column(
    modifier =
      Modifier
        .widthIn(max = if (isCompactHeight) 680.dp else 560.dp)
        .verticalScroll(rememberScrollState())
        .padding(horizontal = if (isCompactHeight) 16.dp else 24.dp, vertical = if (isCompactHeight) 10.dp else 24.dp)
        .testTag("chat_empty_state"),
    horizontalAlignment = Alignment.CenterHorizontally,
    verticalArrangement = Arrangement.spacedBy(if (isCompactHeight) 8.dp else 12.dp),
  ) {
    if (isCompactHeight) {
      Row(
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(10.dp),
      ) {
        Surface(
          shape = CircleShape,
          color = ocongColors.indigoActiveBg,
          border = BorderStroke(1.dp, ocongColors.indigoActiveBorder),
          modifier = Modifier.size(36.dp),
        ) {
          Box(contentAlignment = Alignment.Center) {
            Icon(Icons.Filled.AutoAwesome, contentDescription = null, tint = ocongColors.accent, modifier = Modifier.size(18.dp))
          }
        }
        Text(
          text = if (temporaryMode) "Obrolan Sementara (Incognito)" else "Apa agenda coding hari ini?",
          style = MaterialTheme.typography.titleMedium,
          fontWeight = FontWeight.Bold,
          color = ocongColors.textPrimary,
        )
      }
    } else {
      Surface(
        shape = CircleShape,
        color = ocongColors.indigoActiveBg,
        border = BorderStroke(1.dp, ocongColors.indigoActiveBorder),
        modifier = Modifier.size(52.dp),
      ) {
        Box(contentAlignment = Alignment.Center) {
          Icon(Icons.Filled.AutoAwesome, contentDescription = null, tint = ocongColors.accent, modifier = Modifier.size(26.dp))
        }
      }
      Text(
        text = if (temporaryMode) "Obrolan Sementara (Incognito)" else "Apa agenda coding hari ini?",
        style = MaterialTheme.typography.titleLarge,
        fontWeight = FontWeight.Bold,
        color = ocongColors.textPrimary,
        textAlign = TextAlign.Center,
      )
    }
    Text(
      text =
        when {
          temporaryMode -> "Percakapan tidak disimpan ke server atau cache lokal setelah selesai."
          isProOrAdmin -> "Ocong AI Pro siap bantu bikin fitur dari nol, debug, review, dan riset referensi."
          else -> "Ocong AI siap benerin kode lu, tapi jangan minta dibuatin dari nol (Gratis)."
        },
      style = if (isCompactHeight) MaterialTheme.typography.bodySmall else MaterialTheme.typography.bodyMedium,
      color = ocongColors.textSecondary,
      textAlign = TextAlign.Center,
    )

    FlowRow(
      horizontalArrangement = Arrangement.spacedBy(if (isCompactHeight) 6.dp else 8.dp, Alignment.CenterHorizontally),
      verticalArrangement = Arrangement.spacedBy(if (isCompactHeight) 6.dp else 8.dp),
      modifier = Modifier.padding(top = 2.dp),
    ) {
      val starters =
        listOf(
          Triple(OcongTool.DEBUG, "Debug Error", "Bantu debug error ini:\n"),
          Triple(OcongTool.REVIEW, "Review Kode", "Tolong review kode ini:\n"),
          Triple(OcongTool.OPTIMIZE, "Optimasi Kode", "Optimasi performa kode ini:\n"),
          Triple(OcongTool.EXPLAIN, "Jelasin Stack Trace", "Jelaskan maksud stack trace ini:\n"),
          Triple(OcongTool.ANALYZE, "Analisis Kode", "Analisis arsitektur kode ini:\n"),
        )
      starters.forEach { (tool, title, starter) ->
        OutlinedButton(
          onClick = { onPickToolPrompt(tool, starter) },
          modifier = Modifier.heightIn(min = 48.dp).testTag("chat_starter_${tool.apiKey}"),
          shape = RoundedCornerShape(10.dp),
          border = BorderStroke(1.dp, ocongColors.border),
        ) {
          Text(title, color = ocongColors.textPrimary)
        }
      }
    }
  }
}

@Composable
private fun OfflineUnauthenticatedNotice() {
  val ocongColors = LocalOcongColors.current
  Surface(
    shape = RoundedCornerShape(16.dp),
    color = ocongColors.bgElevated,
    border = BorderStroke(1.dp, ocongColors.border),
    modifier = Modifier.widthIn(max = 520.dp).padding(24.dp).testTag("chat_unauthenticated_notice"),
  ) {
    Column(modifier = Modifier.padding(20.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
      Text(
        text = "Mode Local Offline Aktif",
        style = MaterialTheme.typography.titleMedium,
        fontWeight = FontWeight.Bold,
        color = ocongColors.textPrimary,
      )
      Text(
        text = "Kamu masuk tanpa login akun cloud. Untuk mengirim prompt ke Ocong AI dan menyinkronkan riwayat percakapan, buka menu Akun di Navigation Drawer lalu masuk ke akun Chat Ocong.",
        style = MaterialTheme.typography.bodyMedium,
        color = ocongColors.textSecondary,
      )
    }
  }
}
