package com.example

import android.Manifest
import android.app.Application
import android.provider.MediaStore
import android.view.View
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.width
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.getBoundsInRoot
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performScrollToIndex
import androidx.compose.ui.unit.dp
import androidx.core.graphics.Insets
import androidx.core.view.WindowInsetsCompat
import androidx.room.Room
import androidx.test.core.app.ApplicationProvider
import com.example.core.diff.CodeDiffPair
import com.example.core.media.MediaAttachmentHelper
import com.example.core.network.ApiConfig
import com.example.core.network.GroundingSourceDto
import com.example.core.network.NetworkClient
import com.example.core.network.NetworkMonitor
import com.example.core.network.UserDto
import com.example.data.local.SessionDataStore
import com.example.data.local.db.ChatOcongDatabase
import com.example.data.repository.AuthRepository
import com.example.data.repository.ChatMessageModel
import com.example.data.repository.ChatRepository
import com.example.data.repository.ConversationModel
import com.example.ui.chat.ChatScreen
import com.example.ui.chat.ChatUiState
import com.example.ui.chat.ChatViewModel
import com.example.ui.chat.OcongTool
import com.example.ui.chat.buildImplicitCameraIntent
import com.example.ui.diff.DiffViewerDialog
import com.example.ui.theme.ChatOcongTheme
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.runBlocking
import okhttp3.Interceptor
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.Protocol
import okhttp3.Response
import okhttp3.ResponseBody.Companion.toResponseBody
import okio.Buffer
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [36], qualifiers = "w411dp-h891dp-xxhdpi")
class ChatScreenRobolectricTest {

  @get:Rule
  val composeRule = createComposeRule()

  @Before
  fun resetFileProviderCacheBefore() {
    clearFileProviderCache()
  }

  @After
  fun resetFileProviderCacheAfter() {
    clearFileProviderCache()
  }

  private fun clearFileProviderCache() {
    runCatching {
      androidx.core.content.FileProvider::class.java.declaredFields
        .filter {
          java.lang.reflect.Modifier.isStatic(it.modifiers) &&
            MutableMap::class.java.isAssignableFrom(it.type)
        }
        .forEach { field ->
          field.isAccessible = true
          (field.get(null) as? MutableMap<*, *>)?.clear()
        }
    }
  }

  @Test
  fun chatScreen_unauthenticatedOfflineShowsNotice() {
    composeRule.setContent {
      ChatOcongTheme(darkTheme = true) {
        TestChatScreen(uiState = ChatUiState(ownerUserId = null))
      }
    }
    composeRule.waitForIdle()
    composeRule.onNodeWithTag("chat_unauthenticated_notice").assertIsDisplayed()
  }

  @Test
  fun chatScreen_authenticatedShowsToolsMessagesAndDiffAction() {
    var diffOpened = false
    var thinkingToggled = false

    val messages =
      listOf(
        ChatMessageModel(
          id = "u_1",
          conversationId = "c_1",
          role = "user",
          content = "Perbaiki bug:\n```kotlin\nval a = 1\n```",
          toolUsed = "debug",
        ),
        ChatMessageModel(
          id = "a_1",
          conversationId = "c_1",
          role = "assistant",
          content = "### 🛠️ Perbaikan\n```kotlin\nval a = 2\n```\n### 📝 Perubahan\n- Ubah ke 2",
          originalCode = "val a = 1",
          fixedCode = "val a = 2",
          toolUsed = "debug",
        ),
      )

    composeRule.setContent {
      ChatOcongTheme(darkTheme = true) {
        TestChatScreen(
          uiState =
            ChatUiState(
              ownerUserId = 1L,
              isProOrAdmin = true,
              activeConversationId = "c_1",
              activeConversationTitle = "Fix Kotlin Bug",
              activeTool = OcongTool.DEBUG,
              messages = messages,
              chatError = "Contoh error koneksi",
            ),
          onToggleThinkingMode = { thinkingToggled = true },
          onOpenDiffViewer = { diffOpened = true },
        )
      }
    }
    composeRule.waitForIdle()

    composeRule.onNodeWithTag("chat_msg_ai_a_1").assertIsDisplayed()
    composeRule.onNodeWithTag("chat_error_banner").assertIsDisplayed()
    composeRule.onNodeWithTag("chat_thinking_toggle").performClick()
    composeRule.onNodeWithTag("chat_diff_btn_a_1").performScrollTo().assertIsDisplayed().performClick()
    composeRule.onNodeWithTag("copy_code_button_1").performScrollTo().assertIsDisplayed()
    composeRule.onNodeWithTag("chat_messages_list").performScrollToIndex(0)
    composeRule.waitForIdle()
    composeRule.onNodeWithTag("chat_msg_user_u_1").assertIsDisplayed()

    assertTrue(thinkingToggled)
    assertTrue(diffOpened)
  }

  @Test
  fun chatScreen_keyboardOpenKeepsMessagesAndComposerPositionedProperly() {
    val messages =
      (1..8).flatMap { i ->
        listOf(
          ChatMessageModel(
            id = "u_$i",
            conversationId = "c_ime",
            role = "user",
            content = "Pertanyaan coding nomor $i tentang Compose WindowInsets",
          ),
          ChatMessageModel(
            id = "a_$i",
            conversationId = "c_ime",
            role = "assistant",
            content = "Jawaban Ocong AI nomor $i dengan penjelasan jelas.",
          ),
        )
      }

    var hostView: View? = null
    var imePx = 0

    composeRule.setContent {
      hostView = LocalView.current
      imePx = with(LocalDensity.current) { 300.dp.roundToPx() }
      ChatOcongTheme(darkTheme = true) {
        TestChatScreen(
          uiState =
            ChatUiState(
              ownerUserId = 1L,
              isProOrAdmin = true,
              activeConversationId = "c_ime",
              activeConversationTitle = "Uji Keyboard IME",
              messages = messages,
              composerInput = "Lanjut cek IME",
            ),
        )
      }
    }
    composeRule.waitForIdle()

    // Dispatch simulated Android IME WindowInsets (300dp keyboard height on 411x891dp phone)
    composeRule.runOnUiThread {
      val v = hostView!!
      val insets =
        WindowInsetsCompat.Builder()
          .setInsets(WindowInsetsCompat.Type.ime(), Insets.of(0, 0, 0, imePx))
          .build()
          .toWindowInsets()!!
      v.dispatchApplyWindowInsets(insets)
    }
    composeRule.waitForIdle()

    val listBounds = composeRule.onNodeWithTag("chat_messages_list").getBoundsInRoot()
    val composerBounds = composeRule.onNodeWithTag("chat_composer_card").getBoundsInRoot()
    val listHeightDp = (listBounds.bottom - listBounds.top).value
    val composerHeightDp = (composerBounds.bottom - composerBounds.top).value

    assertTrue("Area percakapan tidak boleh menghilang/kosong saat keyboard terbuka (height=$listHeightDp)", listHeightDp > 200f)
    assertTrue("Composer harus terlihat utuh di atas keyboard (height=$composerHeightDp)", composerHeightDp > 60f)
    assertTrue("Composer harus berada tepat di bawah area pesan", composerBounds.top >= listBounds.bottom - 2.dp)
    assertTrue("Composer harus terangkat di atas area IME (bottom=${composerBounds.bottom.value})", composerBounds.bottom <= 600.dp)

    composeRule.onNodeWithTag("chat_messages_list").assertIsDisplayed()
    composeRule.onNodeWithTag("chat_msg_ai_a_8").assertIsDisplayed()
    composeRule.onNodeWithTag("chat_composer_input").assertIsDisplayed()
    composeRule.onNodeWithTag("chat_send_stop_button").assertIsDisplayed()
  }

  @Test
  fun chatScreen_keyboardOpenPreservesUserScrollWhenViewingHistory() {
    val messages =
      (1..12).flatMap { i ->
        listOf(
          ChatMessageModel(
            id = "u_$i",
            conversationId = "c_scroll",
            role = "user",
            content = "Pesan lama ke-$i untuk verifikasi posisi scroll",
          ),
          ChatMessageModel(
            id = "a_$i",
            conversationId = "c_scroll",
            role = "assistant",
            content = "Balasan lama ke-$i yang cukup panjang supaya list bisa digulir.",
          ),
        )
      }

    var viewportHeight by mutableStateOf(891.dp)

    composeRule.setContent {
      ChatOcongTheme(darkTheme = true) {
        Box(modifier = Modifier.width(411.dp).height(viewportHeight)) {
          TestChatScreen(
            uiState =
              ChatUiState(
                ownerUserId = 1L,
                isProOrAdmin = false,
                activeConversationId = "c_scroll",
                activeConversationTitle = "Riwayat Panjang",
                messages = messages,
              ),
          )
        }
      }
    }
    composeRule.waitForIdle()

    // User scrolls up to inspect oldest message
    composeRule.onNodeWithTag("chat_messages_list").performScrollToIndex(0)
    composeRule.waitForIdle()
    composeRule.onNodeWithTag("chat_msg_user_u_1").assertIsDisplayed()

    // Keyboard opens (shrinks viewport height)
    viewportHeight = 520.dp
    composeRule.waitForIdle()

    // First message stays visible and composer remains reachable
    composeRule.onNodeWithTag("chat_msg_user_u_1").assertIsDisplayed()
    composeRule.onNodeWithTag("chat_composer_card").assertIsDisplayed()
  }

  @Test
  @Config(qualifiers = "w1000dp-h800dp-xxhdpi")
  fun chatScreen_lightThemeAndTabletPersistentSidebarAndMultilineInput() {
    val conversations =
      listOf(
        ConversationModel(
          id = "conv_1",
          ownerUserId = 1L,
          title = "Refactor Auth Flow",
          archived = false,
          pinned = true,
          projectName = "ChatOcong",
          projectId = "proj_1",
          shareToken = null,
          createdAt = "2026-11-29T00:00:00Z",
          updatedAt = "2026-11-29T00:00:00Z",
        ),
      )

    composeRule.setContent {
      ChatOcongTheme(darkTheme = false) {
        TestChatScreen(
          uiState =
            ChatUiState(
              ownerUserId = 1L,
              isDarkTheme = false,
              isProOrAdmin = true,
              conversations = conversations,
              composerInput = "Baris 1\nBaris 2\nBaris 3",
            ),
        )
      }
    }
    composeRule.waitForIdle()

    composeRule.onNodeWithTag("chat_new_button").assertIsDisplayed()
    composeRule.onNodeWithTag("chat_history_list").assertIsDisplayed()
    composeRule.onNodeWithTag("chat_empty_state").assertIsDisplayed()
    composeRule.onNodeWithText("Apa agenda coding hari ini?").assertIsDisplayed()
    composeRule.onNodeWithTag("chat_composer_input").assertIsDisplayed()
  }

  @Test
  fun chatScreen_streamingShowsThinkingBadgeAndCodeBlockCopy() {
    val messages =
      listOf(
        ChatMessageModel(
          id = "u_s",
          conversationId = "c_s",
          role = "user",
          content = "Cek kode ini",
        ),
        ChatMessageModel(
          id = "a_done",
          conversationId = "c_s",
          role = "assistant",
          content = "```kotlin\nfun ok() = 1\nfun two() = 2\n```",
        ),
        ChatMessageModel(
          id = "a_stream",
          conversationId = "c_s",
          role = "assistant",
          content = "",
          streaming = true,
        ),
      )

    composeRule.mainClock.autoAdvance = false
    try {
      composeRule.setContent {
        ChatOcongTheme(darkTheme = true) {
          TestChatScreen(
            uiState =
              ChatUiState(
                ownerUserId = 1L,
                isProOrAdmin = true,
                activeConversationId = "c_s",
                isStreaming = true,
                streamingStatusLabel = "Ocong AI sedang menganalisis mendalam...",
                messages = messages,
              ),
          )
        }
      }
      composeRule.mainClock.advanceTimeBy(150L)

      composeRule.onNodeWithText("Ocong AI sedang menganalisis mendalam...").assertIsDisplayed()
      composeRule.onNodeWithTag("copy_code_button_0").performScrollTo().assertIsDisplayed()
      composeRule.onNodeWithTag("chat_send_stop_button").assertIsDisplayed()
    } finally {
      composeRule.mainClock.autoAdvance = true
    }
  }

  @Test
  fun diffViewerDialog_switchesTabsAndShowsChanges() {
    val pair =
      CodeDiffPair(
        original = "val x = 1",
        fixed = "val x = 2",
        language = "kotlin",
        markdown = "",
        changelogMarkdown = "- Nilai x diperbarui menjadi 2",
      )

    composeRule.setContent {
      ChatOcongTheme(darkTheme = true) {
        DiffViewerDialog(
          diffPair = pair,
          isDarkTheme = true,
          onDismiss = {},
        )
      }
    }
    composeRule.waitForIdle()

    composeRule.onNodeWithTag("diff_tab_unified").assertIsDisplayed()
    composeRule.onNodeWithTag("diff_tab_before_after").performClick()
    composeRule.waitForIdle()
    composeRule.onNodeWithText("BEFORE (Kode Asli)").assertIsDisplayed()
    composeRule.onNodeWithText("AFTER (Perbaikan Ocong AI)").assertIsDisplayed()

    composeRule.onNodeWithTag("diff_tab_changelog").performClick()
    composeRule.waitForIdle()
    composeRule.onNodeWithText("Nilai x diperbarui menjadi 2", substring = true).assertIsDisplayed()
  }

  @Test
  fun stageOneShell_usesNavigationDrawerInsteadOfBottomBarAndHandlesIme() {
    var hostView: View? = null
    var imePx = 0
    val messages =
      (1..6).flatMap { i ->
        listOf(
          ChatMessageModel(id = "su_$i", conversationId = "sc_1", role = "user", content = "Pesan $i"),
          ChatMessageModel(id = "sa_$i", conversationId = "sc_1", role = "assistant", content = "Balasan $i"),
        )
      }

    composeRule.setContent {
      hostView = LocalView.current
      imePx = with(LocalDensity.current) { 300.dp.roundToPx() }
      ChatOcongTheme(darkTheme = true) {
        com.example.ui.home.StageOneShellContent(
          uiState = com.example.ui.auth.AuthUiState(isOnline = true),
          chatUiState = ChatUiState(ownerUserId = 1L, activeConversationId = "sc_1", messages = messages),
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

    // Bottom Navigation Bar is completely removed; header drawer button is visible
    composeRule.onNodeWithTag("chat_drawer_button").assertIsDisplayed()

    // Open Navigation Drawer from header button -> all 4 main destinations appear inside drawer
    composeRule.onNodeWithTag("chat_drawer_button").performClick()
    composeRule.waitForIdle()
    composeRule.onNodeWithTag("nav_chat").assertIsDisplayed()
    composeRule.onNodeWithTag("nav_local").assertIsDisplayed()
    composeRule.onNodeWithTag("nav_cloud").assertIsDisplayed()
    composeRule.onNodeWithTag("nav_account").assertIsDisplayed()

    // Tap "Akun" in drawer -> switches to Account screen & shows shell topbar drawer menu button
    composeRule.onNodeWithTag("nav_account").performClick()
    composeRule.waitForIdle()
    composeRule.onNodeWithTag("shell_drawer_button").assertIsDisplayed()
    composeRule.onNodeWithTag("logout_button").assertIsDisplayed()

    // Switch back to Ocong AI via drawer and test IME keyboard behavior
    composeRule.onNodeWithTag("shell_drawer_button").performClick()
    composeRule.waitForIdle()
    composeRule.onNodeWithTag("nav_chat").performClick()
    composeRule.waitForIdle()

    // Open IME (300dp)
    composeRule.runOnUiThread {
      val insets =
        WindowInsetsCompat.Builder()
          .setInsets(WindowInsetsCompat.Type.ime(), Insets.of(0, 0, 0, imePx))
          .build()
          .toWindowInsets()!!
      hostView!!.dispatchApplyWindowInsets(insets)
    }
    composeRule.waitForIdle()

    val listBounds = composeRule.onNodeWithTag("chat_messages_list").getBoundsInRoot()
    val composerBounds = composeRule.onNodeWithTag("chat_composer_card").getBoundsInRoot()
    assertTrue((listBounds.bottom - listBounds.top).value > 250f)
    assertTrue(composerBounds.bottom <= 600.dp)
    composeRule.onNodeWithTag("chat_msg_ai_sa_6").assertIsDisplayed()
    composeRule.onNodeWithTag("chat_composer_card").assertIsDisplayed()
  }

  @Test
  fun chatScreen_cameraActionHandlesMissingPermissionOrMissingCameraWithoutCrashing() {
    val toastMessages = mutableListOf<String>()
    composeRule.setContent {
      ChatOcongTheme(darkTheme = true) {
        ChatScreen(
          uiState = ChatUiState(ownerUserId = 1L, isProOrAdmin = true),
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
          onShowToast = { toastMessages.add(it) },
        )
      }
    }
    composeRule.waitForIdle()

    composeRule.onNodeWithTag("chat_tools_menu_button").performClick()
    composeRule.waitForIdle()
    composeRule.onNodeWithText("Ambil Foto / Video Kamera").performClick()
    composeRule.waitForIdle()
    composeRule.onNodeWithTag("camera_take_photo_btn").assertIsDisplayed()
    composeRule.onNodeWithTag("camera_take_video_btn").assertIsDisplayed()

    // Triggering photo capture without granted CAMERA permission/camera app must not throw or crash
    composeRule.onNodeWithTag("camera_take_photo_btn").performClick()
    composeRule.waitForIdle()
    composeRule.onNodeWithTag("camera_take_photo_btn").assertDoesNotExist()
  }

  @Test
  fun chatScreen_grantedCameraPermissionOpensCameraXDirectly() {
    val app = ApplicationProvider.getApplicationContext<Application>()
    Shadows.shadowOf(app).grantPermissions(Manifest.permission.CAMERA)

    composeRule.setContent {
      ChatOcongTheme(darkTheme = true) {
        TestChatScreen(uiState = ChatUiState(ownerUserId = 1L, isProOrAdmin = true))
      }
    }
    composeRule.waitForIdle()

    composeRule.onNodeWithTag("chat_tools_menu_button").performClick()
    composeRule.waitForIdle()
    composeRule.onNodeWithText("Ambil Foto / Video Kamera").performClick()
    composeRule.waitForIdle()
    composeRule.onNodeWithTag("camera_external_intent_btn").assertIsDisplayed()

    composeRule.onNodeWithTag("camera_take_photo_btn").performClick()
    composeRule.waitForIdle()

    composeRule.onNodeWithTag("camerax_capture_dialog").assertIsDisplayed()
    composeRule.onNodeWithTag("camerax_shutter_button").assertIsDisplayed()
    composeRule.onNodeWithTag("camerax_mode_photo").assertIsDisplayed()
    composeRule.onNodeWithTag("camerax_mode_video").assertIsDisplayed()

    composeRule.onNodeWithTag("camerax_close_button").performClick()
    composeRule.waitForIdle()
    composeRule.onNodeWithTag("camerax_capture_dialog").assertDoesNotExist()
  }

  @Test
  fun chatScreen_externalCameraMissingAutomaticallyFallsBackToCameraX() {
    val app = ApplicationProvider.getApplicationContext<Application>()
    Shadows.shadowOf(app).grantPermissions(Manifest.permission.CAMERA)
    val toastMessages = mutableListOf<String>()

    composeRule.setContent {
      ChatOcongTheme(darkTheme = true) {
        ChatScreen(
          uiState = ChatUiState(ownerUserId = 1L, isProOrAdmin = true),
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
          onShowToast = { toastMessages.add(it) },
        )
      }
    }
    composeRule.waitForIdle()

    composeRule.onNodeWithTag("chat_tools_menu_button").performClick()
    composeRule.waitForIdle()
    composeRule.onNodeWithText("Ambil Foto / Video Kamera").performClick()
    composeRule.waitForIdle()

    // In Robolectric default PackageManager, no external camera handler is registered;
    // selecting external camera must fall back automatically to CameraX without crashing.
    composeRule.onNodeWithTag("camera_external_intent_btn").performClick()
    composeRule.waitForIdle()

    assertTrue(toastMessages.any { it.contains("CameraX", ignoreCase = true) })
    composeRule.onNodeWithTag("camerax_capture_dialog").assertIsDisplayed()
  }

  @Test
  fun cameraIntent_isPureImplicitWithoutHardcodedPackage_andTempFileReadsForChatAttachment() {
    val photoIntent = buildImplicitCameraIntent(isVideo = false)
    assertEquals(MediaStore.ACTION_IMAGE_CAPTURE, photoIntent.action)
    assertNull(photoIntent.`package`)

    val videoIntent = buildImplicitCameraIntent(isVideo = true)
    assertEquals(MediaStore.ACTION_VIDEO_CAPTURE, videoIntent.action)
    assertNull(videoIntent.`package`)

    val app = ApplicationProvider.getApplicationContext<Application>()
    val tempPhoto = MediaAttachmentHelper.createTempCaptureFile(app, isVideo = false)
    try {
      tempPhoto.writeBytes(byteArrayOf(0xFF.toByte(), 0xD8.toByte(), 0xFF.toByte(), 0xE0.toByte()))
      val uri = MediaAttachmentHelper.getUriForTempFile(app, tempPhoto)
      val read = runBlocking { MediaAttachmentHelper.readUriForUpload(app, uri).getOrThrow() }
      assertTrue(read.isMedia)
      assertEquals("image", read.mediaKind)
      assertEquals("jpg", read.extension)
      assertEquals(4, read.bytes.size)
    } finally {
      tempPhoto.delete()
    }
  }

  @Test
  fun chatScreen_noManualSearchToggleExistsAndAutomaticSourcesRenderCorrectly() {
    val messages =
      listOf(
        ChatMessageModel(
          id = "u_latest",
          conversationId = "c_auto",
          role = "user",
          content = "Apa rilis terbaru Android?",
        ),
        ChatMessageModel(
          id = "a_latest",
          conversationId = "c_auto",
          role = "assistant",
          content = "Android versi terbaru menghadirkan peningkatan performa dan keamanan.",
          sources =
            listOf(
              GroundingSourceDto(title = "Android Developers Blog", url = "https://android-developers.googleblog.com"),
              GroundingSourceDto(title = "Kotlin Docs", url = "", uri = "https://kotlinlang.org"),
            ),
          queries = listOf("android latest release 2026"),
        ),
      )

    composeRule.setContent {
      ChatOcongTheme(darkTheme = true) {
        TestChatScreen(
          uiState =
            ChatUiState(
              ownerUserId = 1L,
              isProOrAdmin = true,
              activeConversationId = "c_auto",
              messages = messages,
            ),
        )
      }
    }
    composeRule.waitForIdle()

    // Manual RAG/Search ON/OFF toggle must NOT exist anywhere in UI
    assertEquals(0, composeRule.onAllNodesWithTag("chat_search_toggle").fetchSemanticsNodes().size)
    assertEquals(0, composeRule.onAllNodesWithText("Cari Google").fetchSemanticsNodes().size)
    assertEquals(0, composeRule.onAllNodesWithText("Cari (Pro)").fetchSemanticsNodes().size)
    composeRule.onNodeWithTag("chat_thinking_toggle").assertIsDisplayed()

    // Compact collapsible sources bar starts collapsed by default (no query dump pills)
    composeRule.onNodeWithTag("chat_sources_box_a_latest").performScrollTo().assertIsDisplayed()
    composeRule.onNodeWithText("Sumber Referensi (2)").assertIsDisplayed()
    composeRule.onNodeWithTag("chat_sources_toggle_a_latest").assertIsDisplayed()
    composeRule.onNodeWithText("Lihat sumber").assertIsDisplayed()
    assertEquals(0, composeRule.onAllNodesWithTag("chat_sources_queries_a_latest").fetchSemanticsNodes().size)
    assertEquals(0, composeRule.onAllNodesWithTag("chat_source_chip_a_latest_0").fetchSemanticsNodes().size)
    assertEquals(0, composeRule.onAllNodesWithTag("chat_source_chip_a_latest_1").fetchSemanticsNodes().size)

    // Clicking toggle expands compact source rows
    composeRule.onNodeWithTag("chat_sources_toggle_a_latest").performClick()
    composeRule.waitForIdle()
    composeRule.onNodeWithText("Sembunyikan").assertIsDisplayed()
    composeRule.onNodeWithTag("chat_source_chip_a_latest_0").assertIsDisplayed()
    composeRule.onNodeWithTag("chat_source_chip_a_latest_1").assertIsDisplayed()

    // Clicking again collapses the list cleanly
    composeRule.onNodeWithTag("chat_sources_toggle_a_latest").performClick()
    composeRule.waitForIdle()
    composeRule.onNodeWithText("Lihat sumber").assertIsDisplayed()
    assertEquals(0, composeRule.onAllNodesWithTag("chat_source_chip_a_latest_0").fetchSemanticsNodes().size)
  }

  @Test
  fun chatScreen_autoExpandsSourcesWhenRequestedByUser() {
    val messages =
      listOf(
        ChatMessageModel(
          id = "u_req",
          conversationId = "c_auto",
          role = "user",
          content = "Kasih link sumbernya.",
        ),
        ChatMessageModel(
          id = "a_req",
          conversationId = "c_auto",
          role = "assistant",
          content = "Berikut daftar sumber terverifikasi yang digunakan.",
          autoExpandSources = true,
          sources =
            listOf(
              GroundingSourceDto(
                title = "Xiaomi Mi A1 Specs",
                url = "https://www.gsmarena.com/xiaomi_mi_a1-8776.php",
                domain = "gsmarena.com",
              ),
            ),
        ),
      )

    composeRule.setContent {
      ChatOcongTheme(darkTheme = true) {
        TestChatScreen(
          uiState =
            ChatUiState(
              ownerUserId = 1L,
              isProOrAdmin = true,
              activeConversationId = "c_auto",
              messages = messages,
            ),
        )
      }
    }
    composeRule.waitForIdle()

    composeRule.onNodeWithTag("chat_sources_box_a_req").performScrollTo().assertIsDisplayed()
    composeRule.onNodeWithText("Sumber Referensi (1)").assertIsDisplayed()
    composeRule.onNodeWithText("Sembunyikan").assertIsDisplayed()
    composeRule.onNodeWithTag("chat_source_chip_a_req_0").assertIsDisplayed()
  }

  @Test
  fun chatViewModel_sendsWithoutSearchModeFlagAndHandlesGeneralCodingAndWebRetrievalStreams() {
    val app = ApplicationProvider.getApplicationContext<Application>()
    val capturedBodies = mutableListOf<String>()
    val capturedUrls = mutableListOf<String>()
    val db = Room.inMemoryDatabaseBuilder(app, ChatOcongDatabase::class.java).allowMainThreadQueries().build()

    val sseInterceptor = Interceptor { chain ->
      val req = chain.request()
      val path = req.url.encodedPath
      if (path.endsWith("/api/chat") && req.method == "POST") {
        capturedUrls += req.url.toString()
        val buf = Buffer()
        req.body?.writeTo(buf)
        val rawJson = buf.readUtf8()
        capturedBodies += rawJson

        val sseBody =
          when {
            rawJson.contains("Kasih link sumbernya", ignoreCase = true) ->
              listOf(
                """data: {"type":"meta","conversationId":"conv_auto_1","userMessageId":"u_4","assistantMessageId":"a_4","temporary":false,"provider":"gemini","autoExpandSources":true}""",
                """data: {"type":"sources","sources":[{"title":"BMKG Resmi","url":"https://bmkg.go.id"}],"queries":[]}""",
                """data: {"type":"chunk","text":"Ini link sumbernya: https://bmkg.go.id"}""",
                """data: {"type":"done","conversationId":"conv_auto_1","assistantMessageId":"a_4","sources":[{"title":"BMKG Resmi","url":"https://bmkg.go.id"}],"queries":[],"autoExpandSources":true,"provider":"gemini"}""",
              ).joinToString("\n\n", postfix = "\n\n")
            rawJson.contains("Berita terbaru", ignoreCase = true) ->
              listOf(
                """data: {"type":"meta","conversationId":"conv_auto_1","userMessageId":"u_3","assistantMessageId":"a_3","temporary":false,"provider":"gemini"}""",
                """data: {"type":"status","text":"Mencari informasi terbaru di internet..."}""",
                """data: {"type":"sources","sources":[{"title":"BMKG Resmi","url":"https://bmkg.go.id"}],"queries":["berita cuaca terbaru"]}""",
                """data: {"type":"chunk","text":"Berikut ringkasan informasi terbaru hari ini."}""",
                """data: {"type":"done","conversationId":"conv_auto_1","assistantMessageId":"a_3","sources":[{"title":"BMKG Resmi","url":"https://bmkg.go.id"}],"queries":["berita cuaca terbaru"],"provider":"gemini"}""",
              ).joinToString("\n\n", postfix = "\n\n")
            rawJson.contains("fungsi faktorial", ignoreCase = true) ->
              listOf(
                """data: {"type":"meta","conversationId":"conv_auto_1","userMessageId":"u_2","assistantMessageId":"a_2","temporary":false,"provider":"gemini"}""",
                """data: {"type":"chunk","text":"```kotlin\nfun fact(n: Int): Int = if (n <= 1) 1 else n * fact(n - 1)\n```"}""",
                """data: {"type":"done","conversationId":"conv_auto_1","assistantMessageId":"a_2","provider":"gemini"}""",
              ).joinToString("\n\n", postfix = "\n\n")
            else ->
              listOf(
                """data: {"type":"meta","conversationId":"conv_auto_1","userMessageId":"u_1","assistantMessageId":"a_1","temporary":false,"provider":"gemini"}""",
                """data: {"type":"chunk","text":"Halo! Ada yang bisa Ocong bantu?"}""",
                """data: {"type":"done","conversationId":"conv_auto_1","assistantMessageId":"a_1","provider":"gemini"}""",
              ).joinToString("\n\n", postfix = "\n\n")
          }

        Response.Builder()
          .request(req)
          .protocol(Protocol.HTTP_1_1)
          .code(200)
          .message("OK")
          .body(sseBody.toResponseBody("text/event-stream".toMediaType()))
          .build()
      } else {
        Response.Builder()
          .request(req)
          .protocol(Protocol.HTTP_1_1)
          .code(200)
          .message("OK")
          .body("""{"conversations":[]}""".toResponseBody("application/json".toMediaType()))
          .build()
      }
    }

    val networkClient = NetworkClient(extraInterceptor = sseInterceptor)
    val networkMonitor =
      object : NetworkMonitor(app) {
        override val isOnline = MutableStateFlow(true)
        override fun refresh(): Boolean = true
      }
    val sessionStore = SessionDataStore(app, networkClient.moshi)
    val authRepo = AuthRepository(networkClient, sessionStore, networkMonitor)
    val chatRepo = ChatRepository(networkClient, db.chatDao(), networkMonitor)

    runBlocking {
      sessionStore.saveSession("jwt_test_token", UserDto(id = 42L, email = "test@ocong.dev", plan = "pro"))
    }
    networkClient.tokenHolder.token = "jwt_test_token"

    val vm = ChatViewModel(chatRepo, authRepo)
    val vmStore = androidx.lifecycle.ViewModelStore().apply { put("chat", vm) }

    try {
      // Wait for AuthRepository sessionFlow collection in ChatViewModel
      val deadline = System.currentTimeMillis() + 5000L
      while (vm.uiState.value.ownerUserId != 42L && System.currentTimeMillis() < deadline) {
        Shadows.shadowOf(android.os.Looper.getMainLooper()).idle()
        Thread.sleep(20)
      }
      assertEquals(42L, vm.uiState.value.ownerUserId)

      fun sendAndWait(prompt: String) {
        vm.onComposerInputChange(prompt)
        vm.sendMessage()
        val end = System.currentTimeMillis() + 5000L
        while (vm.uiState.value.isStreaming && System.currentTimeMillis() < end) {
          Shadows.shadowOf(android.os.Looper.getMainLooper()).idle()
          Thread.sleep(20)
        }
        Shadows.shadowOf(android.os.Looper.getMainLooper()).idle()
        assertFalse(vm.uiState.value.isStreaming)
      }

      // 1. Pertanyaan biasa
      sendAndWait("Halo apa kabar?")
      assertTrue(vm.uiState.value.messages.last().content.contains("Halo!"))
      assertTrue(vm.uiState.value.messages.last().sources.isEmpty())

      // 2. Pertanyaan coding
      sendAndWait("Buatkan fungsi faktorial di Kotlin")
      assertTrue(vm.uiState.value.messages.last().content.contains("fun fact"))
      assertTrue(vm.uiState.value.messages.last().sources.isEmpty())

      // 3. Permintaan informasi terbaru (backend automatically triggers web search)
      sendAndWait("Berita terbaru cuaca hari ini")
      val latestReply = vm.uiState.value.messages.last()
      assertTrue(latestReply.content.contains("informasi terbaru"))
      assertEquals(1, latestReply.sources.size)
      assertEquals("BMKG Resmi", latestReply.sources.first().title)
      assertEquals(listOf("berita cuaca terbaru"), latestReply.queries)
      assertFalse(latestReply.autoExpandSources)

      // 4. Follow-up permintaan link sumber (autoExpandSources = true, reuses saved sources)
      sendAndWait("Kasih link sumbernya.")
      val followUpReply = vm.uiState.value.messages.last()
      assertEquals(1, followUpReply.sources.size)
      assertEquals("BMKG Resmi", followUpReply.sources.first().title)
      assertTrue(followUpReply.autoExpandSources)

      // Verify exact website chat endpoint used & NO manual searchMode/rag flags sent
      assertEquals(4, capturedUrls.size)
      assertTrue(capturedUrls.all { it == "${ApiConfig.BASE_URL}api/chat" })
      assertTrue(capturedBodies.none { it.contains("searchMode", ignoreCase = true) })
      assertTrue(capturedBodies.none { it.contains("useSearch", ignoreCase = true) })
      assertTrue(capturedBodies.none { it.contains("\"rag\"", ignoreCase = true) })
    } finally {
      vmStore.clear()
      authRepo.close()
      runCatching { networkMonitor.unregister() }
      runCatching { networkClient.okHttpClient.dispatcher.cancelAll() }
      runCatching { networkClient.okHttpClient.dispatcher.executorService.shutdownNow() }
      runCatching { networkClient.okHttpClient.connectionPool.evictAll() }
      Thread.sleep(120)
      Shadows.shadowOf(android.os.Looper.getMainLooper()).idle()
      db.close()
    }
  }
}

@androidx.compose.runtime.Composable
private fun TestChatScreen(
  uiState: ChatUiState,
  onToggleThinkingMode: () -> Unit = {},
  onOpenDiffViewer: (CodeDiffPair) -> Unit = {},
) {
  ChatScreen(
    uiState = uiState,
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
    onToggleThinkingMode = onToggleThinkingMode,
    onSendOrStop = {},
    onRetryLastFailed = {},
    onRegenerateMessage = {},
    onStartEditMessage = {},
    onEditMessageTextChange = {},
    onSubmitEditedMessage = {},
    onCancelEditMessage = {},
    onFeedback = { _, _ -> },
    onDeleteMessage = {},
    onOpenDiffViewer = onOpenDiffViewer,
    onDismissDiffViewer = {},
    onOpenWorkspaceContext = {},
    onDismissWorkspaceContext = {},
    onSaveWorkspaceContext = { _, _ -> },
    onClearWorkspaceContext = {},
    onClearToast = {},
    modifier = Modifier.fillMaxSize(),
  )
}
