package com.example

import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTextInput
import androidx.test.core.app.ApplicationProvider
import com.example.core.byok.ByokAuthStyle
import com.example.core.byok.ByokCatalog
import com.example.core.byok.ByokClientService
import com.example.core.byok.ByokUrlValidationResult
import com.example.core.byok.ByokUrlValidator
import com.example.core.chat.ChatProjectExtractor
import com.example.core.chat.DeepResearchClassifier
import com.example.core.chat.GroundingSourceTier
import com.example.core.language.AiLanguageCatalog
import com.example.core.network.AgentRunRequest
import com.example.core.network.AgentSseClient
import com.example.core.network.AgentSseEvent
import com.example.core.network.ChatSseClient
import com.example.core.network.GroundingSourceDto
import com.example.core.security.ByokKeyVault
import com.example.core.workspace.CodebaseIntelEngine
import com.example.core.workspace.WorkspaceFileEntry
import com.example.core.workspace.ZipImportPreviewReport
import com.example.ui.theme.ChatOcongTheme
import com.example.ui.workspace.CategorizedCommandPaletteDialog
import com.example.ui.workspace.WorkspaceCommandAction
import com.example.ui.workspace.ZipImportConfirmDialog
import com.example.ui.workspace.executeWorkspaceTerminalCommand
import com.example.ui.workspace.filterCommandPaletteActions
import com.squareup.moshi.Moshi
import com.squareup.moshi.kotlin.reflect.KotlinJsonAdapterFactory
import java.io.ByteArrayOutputStream
import java.util.zip.ZipEntry
import java.util.zip.ZipOutputStream
import okhttp3.OkHttpClient
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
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
class FeatureParityTests {

  @get:Rule
  val composeRule = createComposeRule()

  @Test
  fun byokCatalog_supportsAll13ProvidersAndVaultMasksSecrets() {
    assertEquals(13, ByokCatalog.PROVIDERS.size)
    val expectedIds =
      setOf(
        "openai",
        "gemini",
        "anthropic",
        "openrouter",
        "groq",
        "cerebras",
        "deepseek",
        "moonshot",
        "mistral",
        "together",
        "nvidia",
        "fireworks",
        "custom",
      )
    assertEquals(expectedIds, ByokCatalog.allIds().toSet())

    val ctx = ApplicationProvider.getApplicationContext<android.content.Context>()
    val vault = ByokKeyVault(ctx)
    val secret = "sk-test-secret-1234567890abcd"
    vault.saveApiKey("openai", secret)
    assertTrue(vault.hasApiKey("openai"))
    assertEquals(secret, vault.getApiKey("openai"))
    val masked = vault.getMaskedKey("openai").orEmpty()
    assertTrue(masked.startsWith("sk-t"))
    assertTrue(masked.endsWith("abcd"))
    assertFalse(masked.contains("secret-123456"))

    val redacted = ByokKeyVault.redactSecrets("Error with key $secret on server", listOf(secret))
    assertFalse(redacted.contains(secret))
    assertTrue(redacted.contains("[REDACTED]"))

    vault.deleteApiKey("openai")
    assertFalse(vault.hasApiKey("openai"))
  }

  @Test
  fun byokUrlValidator_rejectsHttpAndPrivateHosts_acceptsPublicHttps() {
    assertTrue(ByokUrlValidator.validateCustomEndpoint("http://api.openai.com/v1") is ByokUrlValidationResult.Invalid)
    assertTrue(ByokUrlValidator.validateCustomEndpoint("https://localhost:8080/v1") is ByokUrlValidationResult.Invalid)
    assertTrue(ByokUrlValidator.validateCustomEndpoint("https://127.0.0.1/v1") is ByokUrlValidationResult.Invalid)
    assertTrue(ByokUrlValidator.validateCustomEndpoint("https://10.0.2.2/v1") is ByokUrlValidationResult.Invalid)
    assertTrue(ByokUrlValidator.validateCustomEndpoint("https://192.168.1.50/v1") is ByokUrlValidationResult.Invalid)
    assertTrue(ByokUrlValidator.validateCustomEndpoint("https://169.254.169.254/latest") is ByokUrlValidationResult.Invalid)
    assertTrue(ByokUrlValidator.validateCustomEndpoint("https://[::1]/v1") is ByokUrlValidationResult.Invalid)
    assertTrue(ByokUrlValidator.validateCustomEndpoint("https://llm.internal/v1") is ByokUrlValidationResult.Invalid)
    assertTrue(ByokUrlValidator.validateCustomEndpoint("https://user:pass@proxy.example.com/v1") is ByokUrlValidationResult.Invalid)

    val valid = ByokUrlValidator.validateCustomEndpoint("https://llm-gateway.example.com/v1/")
    assertTrue(valid is ByokUrlValidationResult.Valid)
    assertEquals("https://llm-gateway.example.com/v1", (valid as ByokUrlValidationResult.Valid).normalizedUrl)
  }

  @Test
  fun byokClientService_parsesOpenAiGeminiAndArrayPayloads() {
    val openAi = ByokClientService.parseModelsPayload(
      """{"data":[{"id":"gpt-4o-mini"},{"id":"gpt-4o"}]}""",
      ByokAuthStyle.BEARER_OPENAI,
    )
    assertEquals(listOf("gpt-4o-mini", "gpt-4o"), openAi)

    val gemini = ByokClientService.parseModelsPayload(
      """{"models":[{"name":"models/gemini-2.5-flash"},{"name":"models/gemini-2.5-pro"}]}""",
      ByokAuthStyle.GOOGLE_GEMINI,
    )
    assertEquals(listOf("gemini-2.5-flash", "gemini-2.5-pro"), gemini)

    val arrayPayload = ByokClientService.parseModelsPayload(
      """[{"id":"deepseek-chat"},{"id":"deepseek-reasoner"}]""",
      ByokAuthStyle.BEARER_OPENAI,
    )
    assertEquals(listOf("deepseek-chat", "deepseek-reasoner"), arrayPayload)
  }

  @Test
  fun multilingualCatalog_has17PlusLanguagesAndPreservationMemoryRule() {
    assertEquals(17, AiLanguageCatalog.SUPPORTED_LANGUAGES.size)
    val autoInstruction = AiLanguageCatalog.buildLanguageMemoryInstruction("auto", "id")
    assertTrue(AiLanguageCatalog.isLanguageMemoryContent(autoInstruction))
    assertTrue(autoInstruction.contains("Always preserve source code"))

    val jpInstruction = AiLanguageCatalog.buildLanguageMemoryInstruction("fixed", "ja")
    assertTrue(jpInstruction.contains("Bahasa Jepang"))
    assertTrue(jpInstruction.contains("Always preserve source code"))
  }

  @Test
  fun deepResearchClassifier_assignsPrimerSekunderAndIndexTiers() {
    val primary =
      DeepResearchClassifier.classify(
        GroundingSourceDto(title = "Android Docs", url = "https://developer.android.com/compose"),
      )
    assertEquals(GroundingSourceTier.PRIMER, primary.tier)
    assertEquals("developer.android.com", primary.host)

    val snippet =
      DeepResearchClassifier.classify(
        GroundingSourceDto(
          title = "Redirect",
          url = "",
          uri = "https://vertexaisearch.cloud.google.com/grounding-api-redirect/xyz",
        ),
      )
    assertEquals(GroundingSourceTier.CUPLIKAN_INDEKS, snippet.tier)

    val secondary =
      DeepResearchClassifier.classify(
        GroundingSourceDto(title = "Blog", url = "https://www.medium.com/@dev/post"),
      )
    assertEquals(GroundingSourceTier.SEKUNDER, secondary.tier)
    assertEquals("medium.com", secondary.host)
  }

  @Test
  fun chatProjectExtractor_extractsMultiFileWebAndPhpProjects() {
    val mdWeb =
      """
      Berikut project web sederhana:
      File `index.html`:
      ```html
      <!doctype html>
      <html><body><h1>Halo</h1><script src="app.js"></script></body></html>
      ```
      File `app.js`:
      ```js
      console.log('ok');
      ```
      """.trimIndent()
    val webProj = ChatProjectExtractor.extract(mdWeb, "Demo App")
    assertNotNull(webProj)
    assertEquals("web", webProj!!.template)
    assertEquals("index.html", webProj.entryFile)
    assertEquals(2, webProj.files.size)

    val mdPhp =
      """
      ```php
      <?php
      echo "Hello SQLite";
      ```
      """.trimIndent()
    val phpProj = ChatProjectExtractor.extract(mdPhp, "PHP Mini")
    assertNotNull(phpProj)
    assertEquals("php", phpProj!!.template)
    assertEquals("index.php", phpProj.entryFile)

    assertNull(ChatProjectExtractor.extract("Hanya penjelasan teks tanpa blok kode."))
  }

  @Test
  fun codebaseIntel_inspectZipArchiveDetectsConflictsAndForbiddenEntries() {
    val baos = ByteArrayOutputStream()
    ZipOutputStream(baos).use { zos ->
      zos.putNextEntry(ZipEntry("index.html"))
      zos.write("<h1>Hi</h1>".toByteArray())
      zos.closeEntry()

      zos.putNextEntry(ZipEntry("src/main.js"))
      zos.write("console.log(1);".toByteArray())
      zos.closeEntry()

      zos.putNextEntry(ZipEntry("../etc/passwd"))
      zos.write("bad".toByteArray())
      zos.closeEntry()

      zos.putNextEntry(ZipEntry("node_modules/pkg/index.js"))
      zos.write("ignored".toByteArray())
      zos.closeEntry()

      zos.putNextEntry(ZipEntry("asset.png"))
      zos.write(byteArrayOf(0x89.toByte(), 0x50, 0x00, 0x4E))
      zos.closeEntry()
    }

    val report = CodebaseIntelEngine.inspectZipArchive(baos.toByteArray(), existingPaths = setOf("index.html"))
    assertEquals(2, report.validEntries.size)
    assertEquals(listOf("index.html"), report.conflictPaths)
    assertEquals(3, report.skippedPaths.size)
    assertTrue(report.skippedPaths.contains("../etc/passwd"))
  }

  @Test
  fun terminalCommand_rejectsBashAndPythonHonestlyWithoutSimulation() {
    val logs = mutableListOf<Pair<String, String>>()
    executeWorkspaceTerminalCommand(
      rawCommand = "python3 main.py",
      projectName = "demo",
      entryFilePath = "index.html",
      filePaths = listOf("index.html", "app.js"),
      onRunPreview = {},
      onSelectEntryFile = {},
      onLogMessage = { lvl, msg -> logs += lvl to msg },
      onClearLogs = {},
    )
    assertTrue(logs.any { it.first == "warn" && it.second.contains("tidak disimulasikan", ignoreCase = true) })

    logs.clear()
    executeWorkspaceTerminalCommand(
      rawCommand = "bash -c ls",
      projectName = "demo",
      entryFilePath = "index.html",
      filePaths = listOf("index.html"),
      onRunPreview = {},
      onSelectEntryFile = {},
      onLogMessage = { lvl, msg -> logs += lvl to msg },
      onClearLogs = {},
    )
    assertTrue(logs.any { it.first == "warn" && it.second.contains("Cloudflare Worker", ignoreCase = true) })
  }

  @Test
  fun commandPaletteFilter_scoresPrefixOverSubstringOverSubsequence() {
    val cmds =
      listOf(
        WorkspaceCommandAction("a", "Ekspor ZIP", "Arsip") {},
        WorkspaceCommandAction("c", "Mode Split View", "Tampilan") {},
        WorkspaceCommandAction("d", "Kelola Simpanan", "Editor") {},
        WorkspaceCommandAction("b", "Simpan File Aktif", "Editor") {},
      )
    val res = filterCommandPaletteActions(cmds, "sim")
    assertEquals(listOf("b", "d", "c"), res.map { it.id })
    assertEquals(4, filterCommandPaletteActions(cmds, "").size)
  }

  @Test
  fun agentProtocol_serializesInstructionAndParsesTypeFallbackAndInfiniteSseTimeout() {
    val moshi = Moshi.Builder().addLast(KotlinJsonAdapterFactory()).build()
    val reqJson = moshi.adapter(AgentRunRequest::class.java).toJson(
      AgentRunRequest(projectId = "p1", task = "Tambahkan form login", activeFilePath = "index.html"),
    )
    assertTrue(reqJson.contains(""""instruction":"Tambahkan form login""""))
    assertFalse(reqJson.contains(""""task":"""))

    val planJson =
      """
      {
        "type": "plan",
        "goalSummary": "Bangun modul auth",
        "plan": [{"file": "auth.php", "action": "create", "description": "Buat endpoint"}],
        "riskNotes": ["Periksa CSRF", "Validasi password"]
      }
      """.trimIndent()
    val parsed = AgentSseClient.parseAgentSseEvent("", planJson)
    assertTrue(parsed is AgentSseEvent.Plan)
    val plan = parsed as AgentSseEvent.Plan
    assertEquals("Bangun modul auth", plan.goalSummary)
    assertTrue(plan.riskNotes.contains("Periksa CSRF"))
    assertTrue(plan.riskNotes.contains("Validasi password"))

    val baseClient = OkHttpClient()
    val agentClient = AgentSseClient(baseClient, moshi)
    val agentField = AgentSseClient::class.java.getDeclaredField("sseClient").apply { isAccessible = true }
    val agentHttp = agentField.get(agentClient) as OkHttpClient
    assertEquals(0, agentHttp.readTimeoutMillis)

    val chatClient = ChatSseClient(baseClient, moshi)
    val chatField = ChatSseClient::class.java.getDeclaredField("streamingClient").apply { isAccessible = true }
    val chatHttp = chatField.get(chatClient) as OkHttpClient
    assertEquals(0, chatHttp.readTimeoutMillis)
  }

  @Test
  fun categorizedCommandPalette_filtersAndTriggersExecution() {
    var executed = false
    var paletteOpen = true
    composeRule.setContent {
      ChatOcongTheme {
        if (paletteOpen) {
          CategorizedCommandPaletteDialog(
            commands =
              listOf(
                WorkspaceCommandAction("cmd_save", "Simpan File Aktif", "Editor", "Ctrl+S") {
                  executed = true
                },
                WorkspaceCommandAction("cmd_preview", "Jalankan Live Preview", "Preview", "F5") {},
              ),
            onDismiss = { paletteOpen = false },
          )
        }
      }
    }

    composeRule.onNodeWithTag("command_palette_input").performTextInput("simpan")
    composeRule.onNodeWithTag("command_palette_item_cmd_save").assertIsDisplayed().performClick()
    assertTrue(executed)
  }

  @Test
  fun zipImportConfirmDialog_showsConflictsAndTriggersConfirm() {
    var confirmedZip = false
    composeRule.setContent {
      ChatOcongTheme {
        ZipImportConfirmDialog(
          report =
            ZipImportPreviewReport(
              validEntries = listOf(WorkspaceFileEntry("index.html", "<h1>Ok</h1>")),
              skippedPaths = listOf("../bad.txt"),
              conflictPaths = listOf("index.html"),
              totalBytes = 1024L,
            ),
          onConfirm = { confirmedZip = true },
          onDismiss = {},
        )
      }
    }
    composeRule.onNodeWithText("Impor (1 file)").assertIsDisplayed()
    composeRule.onNodeWithTag("zip_import_confirm_btn").performClick()
    assertTrue(confirmedZip)
  }
}
