package com.example

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.net.Uri
import android.os.Looper
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performKeyInput
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.test.pressKey
import androidx.compose.ui.test.requestFocus
import androidx.room.Room
import androidx.test.core.app.ApplicationProvider
import com.example.core.media.ClipboardPasteHelper
import com.example.core.media.DocumentContentExtractor
import com.example.core.media.MediaAttachmentHelper
import com.example.core.media.ReadAttachmentFile
import com.example.core.network.ChatAttachmentPayload
import com.example.core.network.NetworkClient
import com.example.core.network.NetworkMonitor
import com.example.core.network.UploadedFileDto
import com.example.core.workspace.CodebaseIntelEngine
import com.example.core.workspace.WorkspaceFileEntry
import com.example.core.workspace.ZipImportPreviewReport
import com.example.data.local.LocalProjectFileStore
import com.example.data.local.db.ChatOcongDatabase
import com.example.data.repository.ChatMessageModel
import com.example.data.repository.ChatRepository
import com.example.data.repository.CloudWorkspaceRepository
import com.example.data.repository.LocalProjectRepository
import com.example.ui.chat.AttachmentPreviewStrip
import com.example.ui.chat.AttachmentUploadState
import com.example.ui.chat.ChatComposerDock
import com.example.ui.chat.ChatUiState
import com.example.ui.chat.PendingChatAttachment
import com.example.ui.chat.UserMessageBubble
import com.example.ui.theme.ChatOcongTheme
import com.example.ui.workspace.CloudWorkspaceViewModel
import com.example.ui.workspace.IdeFileNode
import com.example.ui.workspace.LocalWorkspaceViewModel
import com.example.ui.workspace.WorkspaceExplorerPane
import com.example.ui.workspace.ZipConflictStrategy
import com.example.ui.workspace.ZipImportConfirmDialog
import com.example.ui.workspace.ZipImportProgressDialog
import com.example.ui.workspace.ZipImportProgressState
import com.example.ui.workspace.formatByteCount
import java.io.ByteArrayInputStream
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.FileOutputStream
import java.util.zip.ZipEntry
import java.util.zip.ZipOutputStream
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.test.runTest
import okhttp3.Interceptor
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.Protocol
import okhttp3.Response
import okhttp3.ResponseBody.Companion.toResponseBody
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [36], qualifiers = "w411dp-h891dp-xxhdpi")
class HotfixClipboardDocsFolderZipTests {

  @get:Rule
  val composeRule = createComposeRule()

  private fun fakeNetworkMonitor(context: Context, online: Boolean): NetworkMonitor =
    object : NetworkMonitor(context) {
      override fun refresh(): Boolean = online
    }

  private fun mockJsonClient(handler: (okhttp3.Request) -> Pair<Int, String>): NetworkClient {
    val interceptor = Interceptor { chain ->
      val req = chain.request()
      val (code, body) = handler(req)
      Response.Builder()
        .request(req)
        .protocol(Protocol.HTTP_1_1)
        .code(code)
        .message(if (code in 200..299) "OK" else "Error")
        .body(body.toResponseBody("application/json".toMediaType()))
        .build()
    }
    return NetworkClient(baseUrl = "https://mock.ocong.test/", extraInterceptor = interceptor)
  }

  private fun buildMinimalDocxBytes(paragraphText: String, tableCellText: String): ByteArray {
    val xml =
      """
      <?xml version="1.0" encoding="UTF-8" standalone="yes"?>
      <w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
        <w:body>
          <w:p><w:r><w:t>$paragraphText</w:t></w:r></w:p>
          <w:tbl><w:tr><w:tc><w:p><w:r><w:t>$tableCellText</w:t></w:r></w:p></w:tc></w:tr></w:tbl>
        </w:body>
      </w:document>
      """.trimIndent()
    return ByteArrayOutputStream().apply {
      ZipOutputStream(this).use { zos ->
        zos.putNextEntry(ZipEntry("word/document.xml"))
        zos.write(xml.toByteArray(Charsets.UTF_8))
        zos.closeEntry()
      }
    }.toByteArray()
  }

  private fun buildMinimalXlsxBytes(sheetName: String, sharedLabel: String, numberVal: String): ByteArray {
    val workbookXml =
      """
      <?xml version="1.0" encoding="UTF-8" standalone="yes"?>
      <workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
        <sheets><sheet name="$sheetName" sheetId="1" r:id="rId1"/></sheets>
      </workbook>
      """.trimIndent()
    val sharedXml =
      """
      <?xml version="1.0" encoding="UTF-8" standalone="yes"?>
      <sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
        <si><t>$sharedLabel</t></si>
      </sst>
      """.trimIndent()
    val sheetXml =
      """
      <?xml version="1.0" encoding="UTF-8" standalone="yes"?>
      <worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
        <sheetData>
          <row r="1">
            <c r="A1" t="s"><v>0</v></c>
            <c r="B1"><v>$numberVal</v></c>
          </row>
        </sheetData>
      </worksheet>
      """.trimIndent()
    return ByteArrayOutputStream().apply {
      ZipOutputStream(this).use { zos ->
        zos.putNextEntry(ZipEntry("xl/workbook.xml"))
        zos.write(workbookXml.toByteArray(Charsets.UTF_8))
        zos.closeEntry()
        zos.putNextEntry(ZipEntry("xl/sharedStrings.xml"))
        zos.write(sharedXml.toByteArray(Charsets.UTF_8))
        zos.closeEntry()
        zos.putNextEntry(ZipEntry("xl/worksheets/sheet1.xml"))
        zos.write(sheetXml.toByteArray(Charsets.UTF_8))
        zos.closeEntry()
      }
    }.toByteArray()
  }

  private fun buildMinimalPptxBytes(slideText: String, notesText: String): ByteArray {
    val slideXml =
      """
      <?xml version="1.0" encoding="UTF-8" standalone="yes"?>
      <p:sld xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">
        <p:cSld><p:spTree><p:sp><p:txBody><a:p><a:r><a:t>$slideText</a:t></a:r></a:p></p:txBody></p:sp></p:spTree></p:cSld>
      </p:sld>
      """.trimIndent()
    val notesXml =
      """
      <?xml version="1.0" encoding="UTF-8" standalone="yes"?>
      <p:notes xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">
        <p:cSld><p:spTree><p:sp><p:txBody><a:p><a:r><a:t>$notesText</a:t></a:r></a:p></p:txBody></p:sp></p:spTree></p:cSld>
      </p:notes>
      """.trimIndent()
    return ByteArrayOutputStream().apply {
      ZipOutputStream(this).use { zos ->
        zos.putNextEntry(ZipEntry("ppt/slides/slide1.xml"))
        zos.write(slideXml.toByteArray(Charsets.UTF_8))
        zos.closeEntry()
        zos.putNextEntry(ZipEntry("ppt/notesSlides/notesSlide1.xml"))
        zos.write(notesXml.toByteArray(Charsets.UTF_8))
        zos.closeEntry()
      }
    }.toByteArray()
  }

  // -------------------- 1. CLIPBOARD PASTE TESTS --------------------

  @Test
  fun clipboardPasteHelper_handlesMultiItemClipAndNeverLeaksContentUriText() {
    val imgUri = Uri.parse("content://media/external/images/101")
    val screenshotUri = Uri.parse("content://screenshots/shot_1.png")
    val zipUri = Uri.parse("content://downloads/project.zip")
    val pdfUri = Uri.parse("content://docs/laporan.pdf")
    val docxUri = Uri.parse("content://docs/catatan.docx")

    val clip = ClipData.newPlainText("text", "Baris pertama")
    clip.addItem(ClipData.Item(null, null, imgUri))
    // Item containing URI plus echoed content:// text must NOT leak URI text into composer
    clip.addItem(ClipData.Item(screenshotUri.toString(), null, screenshotUri))
    // Duplicate URI should be deduplicated
    clip.addItem(ClipData.Item(imgUri))
    clip.addItem(ClipData.Item(zipUri))
    clip.addItem(ClipData.Item(pdfUri))
    clip.addItem(ClipData.Item(docxUri))
    // Empty item increments ignoredCount
    clip.addItem(ClipData.Item(null, null, null))

    val result = ClipboardPasteHelper.inspectClipData(clip)
    assertEquals("Baris pertama", result.pastedText)
    assertEquals(listOf(imgUri, screenshotUri, zipUri, pdfUri, docxUri), result.attachmentUris)
    assertEquals(1, result.ignoredCount)
    assertTrue(result.hasAnySupportedContent)
  }

  @OptIn(ExperimentalTestApi::class)
  @Test
  fun chatComposerDock_ctrlVPasteTextDoesNotDuplicateOrAutoSendAndTriggersUriCallback() {
    val context = ApplicationProvider.getApplicationContext<Context>()
    val cm = context.getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
    val attachedUri = Uri.parse("content://sample.provider/screenshot.png")
    val clip = ClipData.newPlainText("mixed", "dunia")
    clip.addItem(ClipData.Item(attachedUri))
    cm.setPrimaryClip(clip)

    var composerState by mutableStateOf("Halo ")
    var sendCalls = 0
    val pastedUris = mutableListOf<Uri>()

    composeRule.setContent {
      ChatOcongTheme(darkTheme = true) {
        ChatComposerDock(
          uiState = ChatUiState(ownerUserId = 1L, composerInput = composerState),
          isImeVisible = false,
          isVoiceListening = false,
          onComposerInputChange = { composerState = it },
          onSelectTool = {},
          onToggleThinkingMode = {},
          onRemoveAttachment = {},
          onPickMediaClick = {},
          onPickFileClick = {},
          onOpenCameraClick = {},
          onOpenFeatureModal = {},
          onToggleVoiceInput = {},
          onSendOrStop = { sendCalls += 1 },
          onPasteUris = { uris -> pastedUris += uris },
        )
      }
    }

    composeRule.onNodeWithTag("chat_composer_input").requestFocus()
    composeRule.waitForIdle()
    composeRule.onNodeWithTag("chat_composer_input").performKeyInput {
      keyDown(Key.CtrlLeft)
      pressKey(Key.V)
      keyUp(Key.CtrlLeft)
    }
    composeRule.waitForIdle()

    // No duplicate paste (must not become "Halo duniadunia"), no auto-send, and URI callback + primary clip retain URI
    assertEquals("Halo dunia", composerState)
    assertEquals(0, sendCalls)
    assertEquals(listOf(attachedUri), pastedUris)
    val clipResult = ClipboardPasteHelper.readPrimaryClip(context)
    assertEquals(listOf(attachedUri), clipResult.attachmentUris)
  }

  // -------------------- 2. DOCUMENT UPLOAD TESTS --------------------

  @Test
  fun documentContentExtractor_extractsDocxXlsxPptxAndRejectsLegacyOffice() {
    val docxBytes = buildMinimalDocxBytes("Ringkasan Proyek Ocong", "Status Lulus")
    val docxText =
      DocumentContentExtractor.extractOoxmlText(
        ByteArrayInputStream(docxBytes),
        "docx",
        "proposal.docx",
      ).getOrThrow()
    assertTrue(docxText.contains("DOKUMEN WORD: proposal.docx"))
    assertTrue(docxText.contains("Ringkasan Proyek Ocong"))
    assertTrue(docxText.contains("Status Lulus"))

    val xlsxBytes = buildMinimalXlsxBytes("Penjualan", "Produk A", "42500")
    val xlsxText =
      DocumentContentExtractor.extractOoxmlText(
        ByteArrayInputStream(xlsxBytes),
        "xlsx",
        "rekap.xlsx",
      ).getOrThrow()
    assertTrue(xlsxText.contains("=== Penjualan ==="))
    assertTrue(xlsxText.contains("Produk A\t42500"))

    val pptxBytes = buildMinimalPptxBytes("Arsitektur Android", "Jelaskan streaming ZIP")
    val pptxText =
      DocumentContentExtractor.extractOoxmlText(
        ByteArrayInputStream(pptxBytes),
        "pptx",
        "deck.pptx",
      ).getOrThrow()
    assertTrue(pptxText.contains("=== SLIDE 1 ==="))
    assertTrue(pptxText.contains("Arsitektur Android"))
    assertTrue(pptxText.contains("[Catatan Pembicara]: Jelaskan streaming ZIP"))

    for (legacyExt in listOf("doc", "xls", "ppt")) {
      val res = DocumentContentExtractor.extractOoxmlText(ByteArrayInputStream(byteArrayOf(1, 2, 3)), legacyExt)
      assertTrue(res.isFailure)
      assertTrue(res.exceptionOrNull()?.message?.contains("Office biner lama", ignoreCase = true) == true)
    }
  }

  @Test
  fun mediaAttachmentHelper_and_chatRepository_handleDocumentsAndPdfOnlineOffline() = runTest {
    val context = ApplicationProvider.getApplicationContext<Context>()
    val tmpDir = File(context.cacheDir, "doc_tests_${System.nanoTime()}").apply { mkdirs() }
    val db =
      Room.inMemoryDatabaseBuilder(context, ChatOcongDatabase::class.java)
        .allowMainThreadQueries()
        .build()

    try {
      val txtFile = File(tmpDir, "notes.txt").apply { writeText("Catatan plain text") }
      val mdFile = File(tmpDir, "readme.md").apply { writeText("# Judul Markdown") }
      val csvFile = File(tmpDir, "data.csv").apply { writeText("nama,nilai\nAndi,95") }
      val docxFile = File(tmpDir, "spec.docx").apply { writeBytes(buildMinimalDocxBytes("Dokumen Spesifikasi", "Tabel 1")) }
      val pdfFile = File(tmpDir, "laporan.pdf").apply { writeBytes("%PDF-1.4\n1 0 obj\n<<>>\nendobj".toByteArray()) }

      val txtRead = MediaAttachmentHelper.readUriForUpload(context, Uri.fromFile(txtFile)).getOrThrow()
      assertEquals("txt", txtRead.extension)
      assertEquals("Catatan plain text", txtRead.bytes.toString(Charsets.UTF_8))
      assertEquals("Catatan plain text", MediaAttachmentHelper.buildLocalFallbackPayload(txtRead).content)

      val mdRead = MediaAttachmentHelper.readUriForUpload(context, Uri.fromFile(mdFile)).getOrThrow()
      assertEquals("md", mdRead.extension)
      assertTrue(mdRead.bytes.toString(Charsets.UTF_8).contains("Judul Markdown"))

      // Unsupported document extensions fail cleanly in MediaAttachmentHelper
      assertTrue(MediaAttachmentHelper.readUriForUpload(context, Uri.fromFile(csvFile)).isFailure)
      assertTrue(MediaAttachmentHelper.readUriForUpload(context, Uri.fromFile(docxFile)).isFailure)
      assertTrue(MediaAttachmentHelper.readUriForUpload(context, Uri.fromFile(pdfFile)).isFailure)

      // OOXML document text extraction works directly via DocumentContentExtractor
      val extractedDocx =
        docxFile.inputStream().use { input ->
          DocumentContentExtractor.extractOoxmlText(input, "docx", "spec.docx").getOrThrow()
        }
      assertTrue(extractedDocx.contains("Dokumen Spesifikasi"))

      // Offline ChatRepository upload fails honestly
      val offlineRepo = ChatRepository(NetworkClient(), db.chatDao(), fakeNetworkMonitor(context, online = false))
      val offlineRes = offlineRepo.uploadAttachment(txtRead, null)
      assertTrue(offlineRes.isFailure)
      assertTrue(offlineRes.exceptionOrNull()?.message?.contains("internet", ignoreCase = true) == true)

      // Online ChatRepository with mocked /api/upload returning parsed file metadata
      val okClient =
        mockJsonClient {
          200 to """{"file":{"name":"notes.txt","type":"txt","size":18,"fileCount":1,"content":"Isi file hasil server"}}"""
        }
      val onlineOkRepo = ChatRepository(okClient, db.chatDao(), fakeNetworkMonitor(context, online = true))
      val okRes = onlineOkRepo.uploadAttachment(txtRead, "conv_1").getOrThrow()
      assertEquals("Isi file hasil server", okRes.first.content)
      assertEquals(1, okRes.second)

      // Online ChatRepository where server returns null file metadata -> fails honestly
      val missingFileClient =
        mockJsonClient {
          200 to """{"file":null}"""
        }
      val missingFileRepo = ChatRepository(missingFileClient, db.chatDao(), fakeNetworkMonitor(context, online = true))
      val missingFileRes = missingFileRepo.uploadAttachment(txtRead, "conv_1")
      assertTrue(missingFileRes.isFailure)
    } finally {
      tmpDir.deleteRecursively()
      db.close()
    }
  }

  @Test
  fun chatUiComponents_renderAttachmentStatusAndSentMessageChips() {
    var removedId: String? = null
    val attachments =
      listOf(
        PendingChatAttachment(
          id = "a1",
          payload = ChatAttachmentPayload(name = "draft.docx", type = "docx", size = 2048L),
          uploadState = AttachmentUploadState.UPLOADING,
        ),
        PendingChatAttachment(
          id = "a2",
          payload = ChatAttachmentPayload(name = "valid.csv", type = "csv", size = 512L),
          uploadState = AttachmentUploadState.READY,
        ),
        PendingChatAttachment(
          id = "a3",
          payload = ChatAttachmentPayload(name = "rusak.pdf", type = "pdf", size = 1024L),
          uploadState = AttachmentUploadState.FAILED,
          errorMessage = "Butuh internet",
        ),
      )

    composeRule.setContent {
      ChatOcongTheme(darkTheme = true) {
        androidx.compose.foundation.layout.Column {
          AttachmentPreviewStrip(
            attachments = attachments,
            isUploading = true,
            onRemove = { removedId = it },
          )
          UserMessageBubble(
            message =
              ChatMessageModel(
                id = "m1",
                conversationId = "c1",
                role = "user",
                content = "Tolong ringkas file ini",
                attachmentsMeta =
                  listOf(
                    UploadedFileDto(name = "laporan.pdf", type = "pdf", size = 4096L),
                    UploadedFileDto(name = "rekap.xlsx", type = "xlsx", size = 2048L),
                  ),
              ),
            isEditing = false,
            editingText = "",
            isStreaming = false,
            onStartEdit = {},
            onEditTextChange = {},
            onSubmitEdit = {},
            onCancelEdit = {},
          )
        }
      }
    }
    composeRule.waitForIdle()

    composeRule.onNodeWithTag("chat_upload_progress").assertIsDisplayed()
    composeRule.onNodeWithTag("chat_attachment_card_a1").assertIsDisplayed()
    composeRule.onNodeWithText("Mengunggah...").assertIsDisplayed()
    composeRule.onNodeWithTag("chat_attachment_card_a3").performScrollTo()
    composeRule.onNodeWithText("Butuh internet").assertIsDisplayed()
    composeRule.onNodeWithTag("chat_msg_file_m1_0").assertIsDisplayed()
    composeRule.onNodeWithText("laporan.pdf").assertIsDisplayed()
    composeRule.onNodeWithText("rekap.xlsx").assertIsDisplayed()

    composeRule.onNodeWithTag("chat_attachment_card_a1").performScrollTo()
    composeRule.onNodeWithTag("chat_remove_attachment_a1").performClick()
    assertEquals("a1", removedId)
  }

  // -------------------- 3. FOLDER DELETE TESTS --------------------

  @Test
  fun localProjectFileStore_and_repository_deleteFolderRecursivelyAndRejectTraversal() = runTest {
    val context = ApplicationProvider.getApplicationContext<Context>()
    val db =
      Room.inMemoryDatabaseBuilder(context, ChatOcongDatabase::class.java)
        .allowMainThreadQueries()
        .build()
    val fileStore = LocalProjectFileStore(context)
    val repo = LocalProjectRepository(db.localProjectDao(), fileStore, NetworkClient(), fakeNetworkMonitor(context, false))

    try {
      val proj =
        repo.createProjectWithEntries(
          name = "Folder Delete Test",
          description = "",
          template = "empty",
          entryFile = "src/features/auth.js",
          entries =
            listOf(
              WorkspaceFileEntry("src/features/auth.js", "export const ok = true;"),
              WorkspaceFileEntry("src/features/login.js", "export const login = () => {};"),
              WorkspaceFileEntry("src/utils.js", "export const x = 1;"),
              WorkspaceFileEntry("index.html", "<h1>Root</h1>"),
            ),
        ).getOrThrow()

      // Traversal must be rejected
      val traversalRes = runCatching { fileStore.deleteFolder(proj.id, "../outside") }
      assertTrue(traversalRes.isFailure)

      val deletedIds = repo.deleteFolder(proj.id, "src").getOrThrow()
      assertEquals(3, deletedIds.size)

      val remainingFiles = db.localProjectDao().listFiles(proj.id)
      assertEquals(listOf("index.html"), remainingFiles.map { it.relativePath })
      assertEquals("", fileStore.readFile(proj.id, "src/features/auth.js"))

      val updatedProject = db.localProjectDao().getProject(proj.id)!!
      assertEquals("index.html", updatedProject.entryFile)

      repo.deleteProject(proj.id).getOrThrow()
    } finally {
      db.close()
    }
  }

  @Test
  fun workspaceExplorerPane_showsRecursiveFolderDeleteCountsDirtyWarningAndTriggersConfirm() {
    var deletedFolder: String? = null
    val files =
      listOf(
        IdeFileNode("f1", "src/app.js", "javascript", 20L, dirty = true),
        IdeFileNode("f2", "src/nested/helper.js", "javascript", 30L, dirty = false),
        IdeFileNode("f3", "index.html", "html", 40L, dirty = false),
      )

    composeRule.setContent {
      ChatOcongTheme(darkTheme = true) {
        WorkspaceExplorerPane(
          files = files,
          virtualFolders = setOf("src/empty_sub"),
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
          onDeleteFolder = { deletedFolder = it },
        )
      }
    }
    composeRule.waitForIdle()

    composeRule.onNodeWithTag("explorer_folder_menu_src").performClick()
    composeRule.waitForIdle()
    composeRule.onNodeWithText("Hapus Folder").performClick()
    composeRule.waitForIdle()

    composeRule.onNodeWithTag("explorer_delete_folder_dialog").assertIsDisplayed()
    composeRule.onNodeWithText("2 file dan 2 subfolder di dalam \"src/\" akan dihapus permanen beserta seluruh isinya.").assertIsDisplayed()
    composeRule.onNodeWithTag("explorer_delete_folder_dirty_warning").assertIsDisplayed()

    composeRule.onNodeWithTag("explorer_delete_folder_confirm").performClick()
    assertEquals("src", deletedFolder)
  }

  @Test
  fun cloudWorkspaceViewModel_deleteFolder_handlesPartialFailureAndReassignsEntryFile() {
    val deleteFailIds = mutableSetOf("f_err")
    val patchedEntries = mutableListOf<String>()

    val client =
      mockJsonClient { req ->
        val path = req.url.encodedPath
        when {
          req.method == "GET" && path == "/api/projects" ->
            200 to
              """{"projects":[{"id":"p1","name":"CloudTest","description":"","template":"web","entry_file":"src/main.js","file_count":3,"created_at":"","updated_at":""}]}"""
          req.method == "GET" && path == "/api/projects/p1" ->
            200 to
              """{"project":{"id":"p1","name":"CloudTest","description":"","template":"web","entry_file":"src/main.js","file_count":3,"created_at":"","updated_at":""},"files":[
                {"id":"f_ok","path":"src/main.js","content":"console.log(1)","language":"javascript","size_bytes":14,"created_at":"","updated_at":""},
                {"id":"f_err","path":"src/locked.js","content":"// lock","language":"javascript","size_bytes":7,"created_at":"","updated_at":""},
                {"id":"f_root","path":"index.html","content":"<h1>Hi</h1>","language":"html","size_bytes":11,"created_at":"","updated_at":""}
              ]}"""
          req.method == "GET" && path == "/api/projects/p1/memory" -> 200 to """{"memory":{}}"""
          req.method == "GET" && path == "/api/projects/p1/agent/runs" -> 200 to """{"runs":[]}"""
          req.method == "DELETE" && path == "/api/projects/p1/files/f_ok" -> 200 to """{"ok":true}"""
          req.method == "DELETE" && path == "/api/projects/p1/files/f_err" ->
            if ("f_err" in deleteFailIds) 500 to """{"error":"Locked by server"}""" else 200 to """{"ok":true}"""
          req.method == "PATCH" && path == "/api/projects/p1" -> {
            patchedEntries += "index.html"
            200 to
              """{"project":{"id":"p1","name":"CloudTest","description":"","template":"web","entry_file":"index.html","file_count":1,"created_at":"","updated_at":""},"files":[]}"""
          }
          else -> 200 to """{}"""
        }
      }

    val vmStore = androidx.lifecycle.ViewModelStore()
    val vm = CloudWorkspaceViewModel(CloudWorkspaceRepository(client)).also { vmStore.put("hotfix_cloud", it) }
    try {
      vm.onUserSessionChanged(userId = 1L, isProOrAdmin = true)
      // Pump MainLooper + wait for OkHttp IO callbacks
      val deadline = System.currentTimeMillis() + 5000
      while (vm.uiState.value.files.size < 3 && System.currentTimeMillis() < deadline) {
        Shadows.shadowOf(Looper.getMainLooper()).idle()
        Thread.sleep(15)
      }
      Shadows.shadowOf(Looper.getMainLooper()).idle()
      assertEquals(3, vm.uiState.value.files.size)

      // Partial failure: f_ok deletes, f_err fails -> folder & entry_file must remain until all deleted
      vm.deleteFolder("src")
      val deadline2 = System.currentTimeMillis() + 5000
      while (vm.uiState.value.files.size != 2 && System.currentTimeMillis() < deadline2) {
        Shadows.shadowOf(Looper.getMainLooper()).idle()
        Thread.sleep(15)
      }
      Shadows.shadowOf(Looper.getMainLooper()).idle()
      assertEquals(listOf("f_err", "f_root"), vm.uiState.value.files.map { it.id })
      assertTrue(vm.uiState.value.toastMessage?.contains("gagal dihapus", ignoreCase = true) == true)

      // Now allow f_err delete -> folder completes deletion and reassigns entry_file to index.html
      deleteFailIds.clear()
      vm.deleteFolder("src")
      val deadline3 = System.currentTimeMillis() + 5000
      while (vm.uiState.value.activeProject?.entry_file != "index.html" && System.currentTimeMillis() < deadline3) {
        Shadows.shadowOf(Looper.getMainLooper()).idle()
        Thread.sleep(15)
      }
      Shadows.shadowOf(Looper.getMainLooper()).idle()
      assertEquals(listOf("f_root"), vm.uiState.value.files.map { it.id })
      assertTrue(patchedEntries.contains("index.html"))
    } finally {
      vmStore.clear()
      runCatching { client.okHttpClient.dispatcher.cancelAll() }
      runCatching { client.okHttpClient.dispatcher.executorService.shutdownNow() }
      runCatching { client.okHttpClient.connectionPool.evictAll() }
    }
  }

  // -------------------- 4. LARGE ZIP STREAMING & UI TESTS --------------------

  @Test
  fun codebaseIntelEngine_streamsLargeMultiEntryZipWithCancellationZipSlipAndBombGuards() = runTest {
    val context = ApplicationProvider.getApplicationContext<Context>()
    val tmpZip = File(context.cacheDir, "large_multi_${System.nanoTime()}.zip")
    try {
      // Write > 6 MB compressed / 200 files (> old 5 MB & 120 file limit) directly to disk
      ZipOutputStream(FileOutputStream(tmpZip)).use { zos ->
        val block = "const row = 'ChatOcongStreamingZipTestLine_0123456789ABCDEF';\n".repeat(450)
        for (i in 1..200) {
          zos.putNextEntry(ZipEntry("module_${i % 10}/file_$i.js"))
          zos.write("// File $i\n$block".toByteArray(Charsets.UTF_8))
          zos.closeEntry()
        }
        zos.putNextEntry(ZipEntry("../evil.txt"))
        zos.write("bad".toByteArray())
        zos.closeEntry()
        zos.putNextEntry(ZipEntry("node_modules/pkg/index.js"))
        zos.write("ignored".toByteArray())
        zos.closeEntry()
      }

      val report =
        tmpZip.inputStream().use { input ->
          CodebaseIntelEngine.inspectZipStream(
            inputStream = input,
            totalArchiveBytes = tmpZip.length(),
            existingPaths = setOf("module_1/file_1.js"),
          )
        }
      assertEquals(200, report.totalValidCount)
      assertEquals(1, report.totalConflictCount)
      assertEquals(2, report.totalSkippedCount)
      assertTrue(report.validEntries.size <= 120)

      // Streaming extract all 200 files cleanly
      var writtenFiles = 0
      val summary =
        tmpZip.inputStream().use { input ->
          CodebaseIntelEngine.extractZipStream(
            inputStream = input,
            totalArchiveBytes = tmpZip.length(),
            resolveTargetPath = { it },
            onWriteEntry = { _, entryStream, _ ->
              val buf = ByteArray(16 * 1024)
              var size = 0L
              while (true) {
                val n = entryStream.read(buf)
                if (n < 0) break
                size += n
              }
              writtenFiles += 1
              size
            },
          )
        }
      assertEquals(200, summary.totalImportedCount)
      assertEquals(200, writtenFiles)
      assertEquals(2, summary.totalSkippedCount)

      // Mid-stream cancellation test
      var countBeforeCancel = 0
      val cancelResult =
        runCatching {
          tmpZip.inputStream().use { input ->
            CodebaseIntelEngine.extractZipStream(
              inputStream = input,
              resolveTargetPath = { it },
              onWriteEntry = { _, _, _ ->
                countBeforeCancel += 1
                5L
              },
              checkCancelled = {
                if (countBeforeCancel >= 3) throw CancellationException("User cancelled")
              },
            )
          }
        }
      assertTrue(cancelResult.exceptionOrNull() is CancellationException)
      assertEquals(3, countBeforeCancel)

      // Corrupt non-PK header must fail clearly
      val corruptRes =
        runCatching {
          CodebaseIntelEngine.inspectZipStream(ByteArrayInputStream("NOT_A_ZIP".toByteArray()))
        }
      assertTrue(corruptRes.isFailure)

      // ZIP bomb test (>50 MB decompressed at >100x compression ratio)
      val bombZip =
        ByteArrayOutputStream().apply {
          ZipOutputStream(this).use { zos ->
            zos.putNextEntry(ZipEntry("bomb.txt"))
            val zeros = ByteArray(1024 * 1024) { 'A'.code.toByte() }
            repeat(55) { zos.write(zeros) }
            zos.closeEntry()
          }
        }.toByteArray()
      val bombRes =
        runCatching {
          CodebaseIntelEngine.extractZipStream(
            inputStream = ByteArrayInputStream(bombZip),
            totalArchiveBytes = bombZip.size.toLong(),
            maxExtractedTotalBytes = CodebaseIntelEngine.MAX_STREAM_EXTRACTED_TOTAL_BYTES,
            maxSingleFileBytes = 100L * 1024L * 1024L,
            resolveTargetPath = { it },
            onWriteEntry = { _, stream, _ ->
              val buf = ByteArray(64 * 1024)
              var sum = 0L
              while (true) {
                val n = stream.read(buf)
                if (n < 0) break
                sum += n
              }
              sum
            },
          )
        }
      assertTrue(bombRes.isFailure)
      assertTrue(bombRes.exceptionOrNull()?.message?.contains("ZIP bomb", ignoreCase = true) == true)
    } finally {
      tmpZip.delete()
    }
  }

  @Test
  fun localProjectRepository_and_cloudRepository_streamZipWithConflictStrategiesAndCloudLimit() = runTest {
    val context = ApplicationProvider.getApplicationContext<Context>()
    val db =
      Room.inMemoryDatabaseBuilder(context, ChatOcongDatabase::class.java)
        .allowMainThreadQueries()
        .build()
    val fileStore = LocalProjectFileStore(context)
    val localRepo = LocalProjectRepository(db.localProjectDao(), fileStore, NetworkClient(), fakeNetworkMonitor(context, false))
    val cloudRepo = CloudWorkspaceRepository(NetworkClient())
    val oversizedZip = File(context.cacheDir, "too_big_cloud_${System.nanoTime()}.zip")

    try {
      val proj =
        localRepo.createProjectWithEntries(
          name = "Zip Conflict Test",
          description = "",
          template = "empty",
          entryFile = "index.html",
          entries = listOf(WorkspaceFileEntry("index.html", "<h1>Old</h1>")),
        ).getOrThrow()

      val zipBytes =
        CodebaseIntelEngine.buildZipBytes(
          listOf(
            WorkspaceFileEntry("index.html", "<h1>New</h1>"),
            WorkspaceFileEntry("app.js", "console.log('ok');"),
          ),
        )

      // SKIP keeps existing index.html, adds app.js
      val skipSummary =
        localRepo.importZipStream(
          projectId = proj.id,
          inputStream = ByteArrayInputStream(zipBytes),
          archiveSizeBytes = zipBytes.size.toLong(),
          strategy = ZipConflictStrategy.SKIP,
        ).getOrThrow()
      assertEquals(1, skipSummary.totalImportedCount)
      assertEquals(1, skipSummary.totalSkippedCount)
      assertEquals("<h1>Old</h1>", localRepo.readFileContent(proj.id, "index.html"))
      assertEquals("console.log('ok');", localRepo.readFileContent(proj.id, "app.js"))

      // AUTO_RENAME creates index_copy.html
      val renameSummary =
        localRepo.importZipStream(
          projectId = proj.id,
          inputStream = ByteArrayInputStream(zipBytes),
          archiveSizeBytes = zipBytes.size.toLong(),
          strategy = ZipConflictStrategy.AUTO_RENAME,
        ).getOrThrow()
      assertEquals(2, renameSummary.totalImportedCount)
      assertEquals("<h1>New</h1>", localRepo.readFileContent(proj.id, "index_copy.html"))

      // Cloud Worker >12 MB ZIP limit rejected honestly
      oversizedZip.writeBytes(ByteArray(13 * 1024 * 1024))
      val cloudTooBig =
        cloudRepo.importZipStreaming(
          context = context,
          projectId = "p1",
          uri = Uri.fromFile(oversizedZip),
          existingPaths = emptySet(),
        )
      assertTrue(cloudTooBig.isFailure)
      val errMsg = cloudTooBig.exceptionOrNull()?.message.orEmpty()
      assertTrue(errMsg.contains("12 MB", ignoreCase = true))
      assertTrue(errMsg.contains("Local Project", ignoreCase = true))

      localRepo.deleteProject(proj.id).getOrThrow()
    } finally {
      oversizedZip.delete()
      db.close()
    }
  }

  @Test
  fun zipImportDialogs_renderProgressBytesAndCancelButton() {
    var cancelled = false
    assertEquals("512.0 MB", formatByteCount(512L * 1024L * 1024L))
    assertEquals("1.00 GB", formatByteCount(1024L * 1024L * 1024L))

    composeRule.setContent {
      ChatOcongTheme(darkTheme = true) {
        ZipImportProgressDialog(
          progress =
            ZipImportProgressState(
              isActive = true,
              phase = "Mengekstrak arsip ZIP...",
              bytesProcessed = 512L * 1024L * 1024L,
              totalBytes = 1024L * 1024L * 1024L,
              filesProcessed = 340,
              currentEntryName = "src/components/App.tsx",
            ),
          onCancel = { cancelled = true },
        )
      }
    }
    composeRule.waitForIdle()

    composeRule.onNodeWithTag("zip_import_progress_dialog").assertIsDisplayed()
    composeRule.onNodeWithText("512.0 MB / 1.00 GB (50%)").assertIsDisplayed()
    composeRule.onNodeWithText("340 file diproses").assertIsDisplayed()
    composeRule.onNodeWithTag("zip_import_cancel_btn").performClick()
    assertTrue(cancelled)
  }
}
