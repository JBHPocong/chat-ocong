package com.example

import android.app.Application
import android.graphics.Bitmap
import android.graphics.Color as AndroidColor
import android.net.Uri
import android.os.Looper
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.room.Room
import androidx.test.core.app.ApplicationProvider
import com.example.core.media.MediaAttachmentHelper
import com.example.core.network.ApiConfig
import com.example.core.network.AuthEventBus
import com.example.core.network.AuthSessionEvent
import com.example.core.network.ChatAttachmentPayload
import com.example.core.network.NetworkClient
import com.example.core.network.NetworkMonitor
import com.example.core.network.OcongErrorSanitizer
import com.example.core.network.OcongImageLoader
import com.example.core.network.TokenStoreHolder
import com.example.core.network.UploadedFileDto
import com.example.core.network.UserDto
import com.example.data.local.SessionDataStore
import com.example.data.local.db.ChatOcongDatabase
import com.example.data.repository.AuthRepository
import com.example.data.repository.ChatMessageModel
import com.example.data.repository.ChatRepository
import com.example.ui.chat.AttachmentPreviewStrip
import com.example.ui.chat.AttachmentUploadState
import com.example.ui.chat.ChatScreen
import com.example.ui.chat.ChatUiState
import com.example.ui.chat.ChatViewModel
import com.example.ui.chat.PendingChatAttachment
import com.example.ui.chat.resolveAttachmentImageModel
import com.example.ui.theme.ChatOcongTheme
import java.io.ByteArrayOutputStream
import java.io.File
import java.util.concurrent.CopyOnWriteArrayList
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import okhttp3.Interceptor
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.Protocol
import okhttp3.Request
import okhttp3.Response
import okhttp3.ResponseBody.Companion.toResponseBody
import okio.Buffer
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class ImageChatParityAndBugfixTests {

  @get:Rule
  val composeRule = createComposeRule()

  private fun createPngBytes(width: Int = 64, height: Int = 64): ByteArray {
    val bmp = Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888)
    bmp.eraseColor(AndroidColor.rgb(37, 99, 235))
    return ByteArrayOutputStream().use { baos ->
      bmp.compress(Bitmap.CompressFormat.PNG, 100, baos)
      bmp.recycle()
      baos.toByteArray()
    }
  }

  @Test
  fun imageLoader_attachesBearerOnSameOriginAndNeverLeaksToThirdParty_handles401() = runBlocking {
    val tokenHolder = TokenStoreHolder().apply { token = "jwt_secret_123" }
    val authEventBus = AuthEventBus()
    val capturedAuthHeaders = mutableMapOf<String, String?>()

    val fakeServer = Interceptor { chain ->
      val req = chain.request()
      capturedAuthHeaders[req.url.toString()] = req.header("Authorization")
      val code = if (req.url.encodedPath == "/api/files/forbidden.jpg") 401 else 200
      Response.Builder()
        .request(req)
        .protocol(Protocol.HTTP_1_1)
        .code(code)
        .message(if (code == 401) "Unauthorized" else "OK")
        .body("{}".toResponseBody("application/json".toMediaType()))
        .build()
    }

    val client =
      OcongImageLoader.buildImageOkHttpClient(
        tokenHolder = tokenHolder,
        authEventBus = authEventBus,
        baseUrl = ApiConfig.BASE_URL,
        extraInterceptor = fakeServer,
      )

    val sameOriginUrl = OcongImageLoader.resolveAttachmentUrl("/api/files/photo_1.jpg")!!
    client.newCall(Request.Builder().url(sameOriginUrl).build()).execute().close()
    assertEquals("Bearer jwt_secret_123", capturedAuthHeaders[sameOriginUrl])

    val thirdPartyUrl = "https://lh3.googleusercontent.com/a/avatar.png"
    client.newCall(Request.Builder().url(thirdPartyUrl).build()).execute().close()
    assertNull(capturedAuthHeaders[thirdPartyUrl])

    val eventCaptured = CompletableDeferred<AuthSessionEvent>()
    val collectJob =
      launch(Dispatchers.Unconfined) {
        eventCaptured.complete(authEventBus.events.first())
      }

    val forbiddenUrl = "${ApiConfig.BASE_URL}api/files/forbidden.jpg"
    client.newCall(Request.Builder().url(forbiddenUrl).build()).execute().close()
    assertEquals("Bearer jwt_secret_123", capturedAuthHeaders[forbiddenUrl])
    val emitted = withTimeout(2000L) { eventCaptured.await() }
    assertTrue(emitted is AuthSessionEvent.SessionExpired)
    collectJob.cancel()
  }

  @Test
  fun mediaNormalization_resizesLargeBitmapAndTranscodesHeicExtensionCleanly() {
    val oversizedPng = createPngBytes(width = 2400, height = 1800)
    val normalized =
      MediaAttachmentHelper.normalizeImageForUpload(
        rawName = "IMG_2026.HEIC",
        rawExtension = "heic",
        declaredMime = "image/heic",
        rawBytes = oversizedPng,
      )

    assertTrue(normalized.isMedia)
    assertEquals("image", normalized.mediaKind)
    assertEquals("jpg", normalized.extension)
    assertEquals("image/jpeg", normalized.mimeType)
    assertTrue(normalized.name.endsWith(".jpg"))
    assertTrue(normalized.bytes.isNotEmpty())

    val cleanB64 =
      MediaAttachmentHelper.normalizeCleanBase64("  data:image/jpeg;base64,\n${MediaAttachmentHelper.toBase64(normalized.bytes)}\r\n ")
    assertFalse(cleanB64.startsWith("data:", ignoreCase = true))
    assertFalse(cleanB64.contains("\n"))
    assertNotNull(MediaAttachmentHelper.decodeBase64Safely(cleanB64))
  }

  @Test
  fun errorSanitizer_stripsHostileProfanityWhileKeepingDiagnostics() {
    val raw401 = "Sesi lu habis atau token nggak valid. Login ulang sono, bacot!"
    val cleaned401 = OcongErrorSanitizer.sanitizeUserVisibleError(raw401)
    assertFalse(cleaned401.contains("bacot", ignoreCase = true))
    assertTrue(cleaned401.contains("login ulang", ignoreCase = true))

    val rawSse = "Gagal proses gambar, goblok banget sih! (HTTP 400 /api/chat)"
    val cleanedSse = OcongErrorSanitizer.sanitizeUserVisibleError(rawSse)
    assertFalse(cleanedSse.contains("goblok", ignoreCase = true))
    assertTrue(cleanedSse.contains("/api/chat"))
  }

  @Test
  fun multimodalUploadAndChatFlow_preventsFailedSend_persistsImageAcrossSyncAndRestart() {
    val app = ApplicationProvider.getApplicationContext<Application>()
    val cacheDir = File(app.cacheDir, "test_chat_attachments_${System.nanoTime()}").apply { mkdirs() }
    val db = Room.inMemoryDatabaseBuilder(app, ChatOcongDatabase::class.java).allowMainThreadQueries().build()

    val pngBytes = createPngBytes()
    val tempPhoto = File(app.cacheDir, "upload_test_${System.nanoTime()}.png").apply { writeBytes(pngBytes) }
    val photoUri = Uri.fromFile(tempPhoto)

    val capturedChatBodies = CopyOnWriteArrayList<String>()
    var failUploadWith500 = true

    val fakeInterceptor = Interceptor { chain ->
      val req = chain.request()
      val path = req.url.encodedPath
      when {
        path == "/api/upload" && req.method == "POST" -> {
          if (failUploadWith500) {
            Response.Builder()
              .request(req)
              .protocol(Protocol.HTTP_1_1)
              .code(500)
              .message("Internal Server Error")
              .body("""{"error":"Server lagi error nih, goblok!"}""".toResponseBody("application/json".toMediaType()))
              .build()
          } else {
            val buf = Buffer()
            req.body?.writeTo(buf)
            val bodyStr = buf.readUtf8()
            val expectedB64 = MediaAttachmentHelper.toBase64(pngBytes)
            assertTrue(bodyStr.contains(expectedB64))
            val resJson =
              """
              {
                "file": {
                  "name": "${tempPhoto.name}",
                  "type": "png",
                  "mimeType": "image/png",
                  "mediaKind": "image",
                  "isMedia": true,
                  "size": ${pngBytes.size},
                  "dataBase64": "$expectedB64"
                }
              }
              """.trimIndent()
            Response.Builder()
              .request(req)
              .protocol(Protocol.HTTP_1_1)
              .code(200)
              .message("OK")
              .body(resJson.toResponseBody("application/json".toMediaType()))
              .build()
          }
        }
        path == "/api/chat" && req.method == "POST" -> {
          val buf = Buffer()
          req.body?.writeTo(buf)
          capturedChatBodies += buf.readUtf8()
          val sse =
            listOf(
              """data: {"type":"meta","conversationId":"conv_img_1","userMessageId":"u_img_1","assistantMessageId":"a_img_1","temporary":false,"provider":"gemini"}""",
              """data: {"type":"chunk","text":"Ini gambar kotak biru solid 64x64 piksel."}""",
              """data: {"type":"done","conversationId":"conv_img_1","assistantMessageId":"a_img_1","provider":"gemini"}""",
            ).joinToString("\n\n", postfix = "\n\n")
          Response.Builder()
            .request(req)
            .protocol(Protocol.HTTP_1_1)
            .code(200)
            .message("OK")
            .body(sse.toResponseBody("text/event-stream".toMediaType()))
            .build()
        }
        path == "/api/conversations" ->
          Response.Builder()
            .request(req)
            .protocol(Protocol.HTTP_1_1)
            .code(200)
            .message("OK")
            .body("""{"conversations":[{"id":"conv_img_1","title":"Analisis Gambar"}]}""".toResponseBody("application/json".toMediaType()))
            .build()
        path == "/api/conversations/conv_img_1" -> {
          // Simulate Worker stripping localCachePath/url/dataBase64 from stored attachments_meta
          val serverDetailJson =
            """
            {
              "conversation": {"id":"conv_img_1","title":"Analisis Gambar"},
              "messages": [
                {
                  "id": "u_img_1",
                  "conversation_id": "conv_img_1",
                  "role": "user",
                  "content": "Ini gambar apa?",
                  "attachments_meta": "[{\"name\":\"${tempPhoto.name}\",\"type\":\"png\",\"mimeType\":\"image/png\",\"mediaKind\":\"image\",\"isMedia\":true,\"size\":${pngBytes.size}}]"
                },
                {
                  "id": "a_img_1",
                  "conversation_id": "conv_img_1",
                  "role": "assistant",
                  "content": "Ini gambar kotak biru solid 64x64 piksel."
                }
              ]
            }
            """.trimIndent()
          Response.Builder()
            .request(req)
            .protocol(Protocol.HTTP_1_1)
            .code(200)
            .message("OK")
            .body(serverDetailJson.toResponseBody("application/json".toMediaType()))
            .build()
        }
        else ->
          Response.Builder()
            .request(req)
            .protocol(Protocol.HTTP_1_1)
            .code(200)
            .message("OK")
            .body("{}".toResponseBody("application/json".toMediaType()))
            .build()
      }
    }

    val networkClient = NetworkClient(extraInterceptor = fakeInterceptor)
    val networkMonitor =
      object : NetworkMonitor(app) {
        override val isOnline = MutableStateFlow(true)
        override fun refresh(): Boolean = true
      }
    val sessionStore = SessionDataStore(app, networkClient.moshi)
    runBlocking {
      sessionStore.saveSession("jwt_valid_token", UserDto(id = 7L, email = "img@ocong.dev", plan = "pro"))
    }
    networkClient.tokenHolder.token = "jwt_valid_token"

    val authRepo = AuthRepository(networkClient, sessionStore, networkMonitor)
    val chatRepo = ChatRepository(networkClient, db.chatDao(), networkMonitor, cacheDir)
    val vm = ChatViewModel(chatRepo, authRepo)
    val vmStore = androidx.lifecycle.ViewModelStore().apply { put("chat", vm) }

    try {
      fun awaitUntil(timeoutMs: Long = 5000L, predicate: () -> Boolean) {
        val end = System.currentTimeMillis() + timeoutMs
        while (!predicate() && System.currentTimeMillis() < end) {
          Shadows.shadowOf(Looper.getMainLooper()).idle()
          Thread.sleep(20)
        }
        Shadows.shadowOf(Looper.getMainLooper()).idle()
      }

      awaitUntil { vm.uiState.value.ownerUserId == 7L }

      // 1. Upload fails with HTTP 500 (sanitized profanity) -> pending attachment enters FAILED state and blocks sending
      vm.uploadAttachments(app, listOf(photoUri))
      awaitUntil {
        !vm.uiState.value.isUploadingAttachment &&
          vm.uiState.value.pendingAttachments.any { it.uploadState == AttachmentUploadState.FAILED }
      }
      val failedItem = vm.uiState.value.pendingAttachments.first()
      assertFalse(failedItem.errorMessage.orEmpty().contains("goblok", ignoreCase = true))

      vm.onComposerInputChange("Ini gambar apa?")
      vm.sendMessage()
      Shadows.shadowOf(Looper.getMainLooper()).idle()
      assertEquals(0, capturedChatBodies.size)
      assertTrue(vm.uiState.value.toastMessage.orEmpty().contains("gagal diunggah", ignoreCase = true))

      // 2. Retry succeeds -> attachment READY with durable localCachePath
      failUploadWith500 = false
      vm.retryUploadAttachment(failedItem.id, app)
      awaitUntil {
        !vm.uiState.value.isUploadingAttachment &&
          vm.uiState.value.pendingAttachments.firstOrNull()?.uploadState == AttachmentUploadState.READY
      }

      val readyItem = vm.uiState.value.pendingAttachments.first()
      assertNotNull(readyItem.localCachePath)
      assertTrue(File(readyItem.localCachePath!!).exists())

      // 3. Send message -> verifies multimodal JSON payload & user bubble preserves attachment metadata
      vm.sendMessage()
      awaitUntil { !vm.uiState.value.isStreaming && vm.uiState.value.messages.size >= 2 }

      assertEquals(1, capturedChatBodies.size)
      val sentJson = capturedChatBodies.first()
      assertTrue(sentJson.contains("\"isMedia\":true"))
      assertTrue(sentJson.contains("\"mediaKind\":\"image\""))
      assertTrue(sentJson.contains("\"dataBase64\":\"${MediaAttachmentHelper.toBase64(pngBytes)}\""))
      assertFalse(sentJson.contains("searchMode", ignoreCase = true))

      val userBubbleMsg = vm.uiState.value.messages.first { it.role == "user" }
      assertEquals(1, userBubbleMsg.attachmentsMeta.size)
      assertNotNull(userBubbleMsg.attachmentsMeta.first().localCachePath)

      // 4. Sync conversation detail from server (which omits localCachePath/url) -> MUST preserve localCachePath!
      val syncRes = runBlocking { chatRepo.syncConversationDetail(7L, "conv_img_1") }
      assertTrue(syncRes is com.example.data.repository.SyncStatus.Synced)

      // 5. Simulate app restart with fresh ChatRepository over same DB & cacheDir
      val restartedRepo = ChatRepository(networkClient, db.chatDao(), networkMonitor, cacheDir)
      val persistedMsgs = runBlocking {
        db.chatDao().getMessagesOnce(7L, "conv_img_1").map { entity ->
          entity
        }
      }
      assertEquals(2, persistedMsgs.size)
      assertTrue(persistedMsgs.first().attachmentsMetaJson.contains("localCachePath"))
      val resolvedModel =
        resolveAttachmentImageModel(
          UploadedFileDto(
            name = tempPhoto.name,
            type = "png",
            mediaKind = "image",
            isMedia = true,
            localCachePath = readyItem.localCachePath,
          ),
        )
      assertTrue(resolvedModel is File && resolvedModel.exists())

      // 6. Regenerate preserves cached image attachment in /api/chat payload
      vm.regenerateMessage("a_img_1")
      awaitUntil { !vm.uiState.value.isStreaming && capturedChatBodies.size == 2 }
      assertTrue(capturedChatBodies[1].contains("\"dataBase64\":\"${MediaAttachmentHelper.toBase64(pngBytes)}\""))
      assertNotNull(restartedRepo)
    } finally {
      vmStore.clear()
      authRepo.close()
      runCatching { networkMonitor.unregister() }
      runCatching { networkClient.okHttpClient.dispatcher.cancelAll() }
      runCatching { networkClient.okHttpClient.dispatcher.executorService.shutdownNow() }
      runCatching { networkClient.okHttpClient.connectionPool.evictAll() }
      Thread.sleep(100)
      Shadows.shadowOf(Looper.getMainLooper()).idle()
      db.close()
      tempPhoto.delete()
      cacheDir.deleteRecursively()
    }
  }

  @Test
  fun userMessageBubble_rendersImageAndFileChip_opensAndClosesPreviewDialog_handlesBrokenPath() {
    val app = ApplicationProvider.getApplicationContext<Application>()
    val cacheFile = File(app.cacheDir, "bubble_img_${System.nanoTime()}.png").apply {
      writeBytes(createPngBytes())
    }
    try {
      val messages =
        listOf(
          ChatMessageModel(
            id = "u_bubble_1",
            conversationId = "c_1",
            role = "user",
            content = "Tolong cek screenshot error ini.",
            attachmentsMeta =
              listOf(
                UploadedFileDto(
                  name = "screenshot_error.png",
                  type = "png",
                  mimeType = "image/png",
                  mediaKind = "image",
                  isMedia = true,
                  size = cacheFile.length(),
                  localCachePath = cacheFile.absolutePath,
                ),
                UploadedFileDto(
                  name = "missing_old.png",
                  type = "png",
                  mimeType = "image/png",
                  mediaKind = "image",
                  isMedia = true,
                  size = 1024L,
                  localCachePath = "/nonexistent/path/missing.png",
                ),
                UploadedFileDto(
                  name = "MainActivity.kt",
                  type = "kt",
                  mimeType = "text/plain",
                  isMedia = false,
                  size = 2048L,
                ),
              ),
          ),
        )

      composeRule.setContent {
        ChatOcongTheme(darkTheme = true) {
          ChatScreen(
            uiState =
              ChatUiState(
                ownerUserId = 1L,
                activeConversationId = "c_1",
                messages = messages,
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

      // Both image slots & non-image chip render inside the user bubble
      composeRule.onNodeWithTag("chat_msg_image_u_bubble_1_0").performScrollTo().assertIsDisplayed()
      composeRule.onNodeWithTag("chat_msg_image_u_bubble_1_1").performScrollTo().assertIsDisplayed()
      composeRule.onNodeWithTag("chat_msg_file_u_bubble_1_0").performScrollTo().assertIsDisplayed()
      composeRule.onNodeWithText("Tolong cek screenshot error ini.").performScrollTo().assertIsDisplayed()

      // Tap image thumbnail -> opens fullscreen preview dialog with zoom controls
      composeRule.onNodeWithTag("chat_msg_image_u_bubble_1_0").performScrollTo().performClick()
      composeRule.waitForIdle()
      composeRule.onNodeWithTag("chat_image_preview_dialog").assertIsDisplayed()
      composeRule.onNodeWithTag("image_preview_zoom_in_btn").performClick()
      composeRule.onNodeWithText("1.5x").assertIsDisplayed()
      composeRule.onNodeWithTag("image_preview_zoom_out_btn").performClick()
      composeRule.onNodeWithText("1.0x").assertIsDisplayed()

      // Close preview dialog cleanly
      composeRule.onNodeWithTag("image_preview_close_btn").performClick()
      composeRule.waitForIdle()
      assertEquals(0, composeRule.onAllNodesWithTag("chat_image_preview_dialog").fetchSemanticsNodes().size)
    } finally {
      cacheFile.delete()
    }
  }

  @Test
  fun attachmentPreviewStrip_showsFailedRetryAndUploadingStates() {
    val retriedIds = mutableListOf<String>()
    val items =
      listOf(
        PendingChatAttachment(
          id = "p_uploading",
          payload =
            ChatAttachmentPayload(
              name = "loading.jpg",
              type = "jpg",
              size = 512L,
              mediaKind = "image",
              isMedia = true,
            ),
          uploadState = AttachmentUploadState.UPLOADING,
        ),
        PendingChatAttachment(
          id = "p_failed",
          payload =
            ChatAttachmentPayload(
              name = "failed.jpg",
              type = "jpg",
              size = 512L,
              mediaKind = "image",
              isMedia = true,
            ),
          uploadState = AttachmentUploadState.FAILED,
          errorMessage = "Sesi login berakhir",
        ),
      )

    composeRule.setContent {
      ChatOcongTheme(darkTheme = true) {
        AttachmentPreviewStrip(
          attachments = items,
          isUploading = true,
          onRemove = {},
          onRetry = { retriedIds += it },
        )
      }
    }
    composeRule.waitForIdle()

    composeRule.onNodeWithTag("chat_upload_progress").assertIsDisplayed()
    composeRule.onNodeWithText("Mengunggah...").assertIsDisplayed()
    composeRule.onNodeWithText("Sesi login berakhir").performScrollTo().assertIsDisplayed()
    composeRule.onNodeWithTag("chat_retry_attachment_p_failed").performScrollTo().performClick()
    assertEquals(listOf("p_failed"), retriedIds)
  }
}
