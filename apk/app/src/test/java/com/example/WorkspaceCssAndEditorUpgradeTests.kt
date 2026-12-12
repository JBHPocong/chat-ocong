package com.example

import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTextReplacement
import androidx.compose.ui.text.TextRange
import androidx.compose.ui.text.input.TextFieldValue
import com.example.core.workspace.WorkspaceFileEntry
import com.example.core.workspace.analyzeWorkspaceDiagnostics
import com.example.ui.theme.ChatOcongTheme
import com.example.ui.workspace.EditorTabState
import com.example.ui.workspace.IdeFileNode
import com.example.ui.workspace.WorkspaceEditorPane
import com.example.ui.workspace.WorkspaceExplorerPane
import com.example.ui.workspace.WorkspaceProblemsPane
import com.example.ui.workspace.ZipConflictStrategy
import com.example.ui.workspace.applySmartEditAssist
import com.example.ui.workspace.buildUniqueCopyPath
import com.example.ui.workspace.formatColorAsHex
import com.example.ui.workspace.formatColorAsRgb
import com.example.ui.workspace.formatWorkspaceCode
import com.example.ui.workspace.parseCssColorTokens
import com.example.ui.workspace.parseCssColorValue
import com.example.ui.workspace.rememberWorkspaceEditorController
import com.example.ui.workspace.resolveZipImportEntries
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
class WorkspaceCssAndEditorUpgradeTests {

  @get:Rule
  val composeRule = createComposeRule()

  @Test
  fun cssColorParser_supportsHexRgbHslNamedAndCrossFileCustomProperties() {
    assertEquals(0xFFFF0000.toInt(), parseCssColorValue("#f00"))
    assertEquals(0x8000FF00.toInt(), parseCssColorValue("rgba(0, 255, 0, 0.5)"))
    assertNotNull(parseCssColorValue("hsla(210, 80%, 50%, 0.75)"))
    assertNotNull(parseCssColorValue("rebeccapurple"))

    val files =
      listOf(
        WorkspaceFileEntry("tokens.css", ":root { --brand-accent: #6366f1; }", "css"),
        WorkspaceFileEntry("app.css", ".card { color: var(--brand-accent); border-color: #10b981; }", "css"),
      )
    val tokens = parseCssColorTokens(files[1].content, "css", files)
    assertTrue(tokens.any { it.rawText == "var(--brand-accent)" && it.colorArgb == 0xFF6366F1.toInt() })
    assertTrue(tokens.any { it.rawText == "#10b981" })

    val formattedHex = formatColorAsHex(0xFFFF5500.toInt())
    assertTrue(formattedHex.equals("#FF5500", ignoreCase = true))
    assertEquals("rgb(255, 85, 0)", formatColorAsRgb(0xFFFF5500.toInt()))
  }

  @Test
  fun smartEditAssist_andFormatter_andRelativeCompletionsWorkCorrectly() {
    // 1. Variable indentSize = 4
    val afterEnter =
      applySmartEditAssist(
        prev = TextFieldValue("if (ok) {", TextRange(9)),
        next = TextFieldValue("if (ok) {\n", TextRange(10)),
        indentSize = 4,
        autoClosePairs = true,
      )
    assertTrue(afterEnter.text.startsWith("if (ok) {\n    "))

    // 2. Backtick auto-pair + smart pair backspace delete
    val afterBacktick =
      applySmartEditAssist(
        prev = TextFieldValue("", TextRange(0)),
        next = TextFieldValue("`", TextRange(1)),
        indentSize = 2,
        autoClosePairs = true,
      )
    assertEquals("``", afterBacktick.text)
    assertEquals(1, afterBacktick.selection.start)

    val afterBackspace =
      applySmartEditAssist(
        prev = TextFieldValue("()", TextRange(1)),
        next = TextFieldValue(")", TextRange(0)),
        indentSize = 2,
        autoClosePairs = true,
      )
    assertEquals("", afterBackspace.text)

    // 3. Formatter for JSON
    val formattedJson = formatWorkspaceCode("""{"b":1,"a":[1,2]}""", "json", tabSize = 4)
    assertTrue(formattedJson.contains("    \"b\": 1"))

    // 4. Relative path & CSS completions
    val filePaths = listOf("index.html", "styles/main.css", "src/utils.js")
    val pathRes = suggestCompletions("import './", 10, "javascript", filePaths)
    assertNotNull(pathRes)
    assertTrue(pathRes!!.items.any { it.insertText.contains("utils.js") })

    val cssRes = suggestCompletions(".x { dis", 8, "css", filePaths)
    assertNotNull(cssRes)
    assertTrue(cssRes!!.items.any { it.label.startsWith("display") })
  }

  @Test
  fun zipConflictResolver_andUniqueCopyPath_handleAllStrategies() {
    val existing = setOf("index.html", "src/app.js")
    val entries =
      listOf(
        WorkspaceFileEntry("index.html", "<h1>Baru</h1>", "html"),
        WorkspaceFileEntry("styles/site.css", "body{}", "css"),
      )

    val skip = resolveZipImportEntries(entries, existing, ZipConflictStrategy.SKIP)
    assertEquals(1, skip.size)
    assertEquals("styles/site.css", skip.first().path)

    val rename = resolveZipImportEntries(entries, existing, ZipConflictStrategy.AUTO_RENAME)
    assertEquals(2, rename.size)
    assertEquals("index_copy.html", rename.first().path)

    val overwrite = resolveZipImportEntries(entries, existing, ZipConflictStrategy.OVERWRITE)
    assertEquals(2, overwrite.size)
    assertEquals("index.html", overwrite.first().path)

    val copy1 = buildUniqueCopyPath("src/app.js", existing)
    assertEquals("src/app_copy.js", copy1)
    val copy2 = buildUniqueCopyPath("src/app.js", existing + "src/app_copy.js")
    assertEquals("src/app_copy2.js", copy2)
  }

  @Test
  fun problemsPanel_cssColorPicker_andEditorTabActions_interactEndToEnd() {
    var jumpedLine = -1
    var closedOthersFor: String? = null
    var reopened = false
    var updatedCss = ""
    val files =
      listOf(
        WorkspaceFileEntry("style.css", ".card {\n  background: #112233;\n  color red;\n}", "css"),
      )
    val problems = analyzeWorkspaceDiagnostics(files)
    assertTrue(problems.isNotEmpty())

    composeRule.setContent {
      ChatOcongTheme(darkTheme = true) {
        val controller = rememberWorkspaceEditorController()
        val tab1 = EditorTabState("f1", "style.css", "css", files[0].content, files[0].content)
        val tab2 = EditorTabState("f2", "index.html", "html", "<h1>Hi</h1>", "<h1>Hi</h1>")
        androidx.compose.foundation.layout.Column(modifier = androidx.compose.ui.Modifier.fillMaxSize()) {
          WorkspaceEditorPane(
            openTabs = listOf(tab1, tab2),
            activeTab = tab1,
            isSaving = false,
            onSelectTab = {},
            onCloseTab = {},
            onContentChange = { _, next -> updatedCss = next },
            onSaveFile = {},
            controller = controller,
            projectFiles = files,
            problems = problems,
            onOpenProblemsPanel = {},
            onCloseOtherTabs = { id -> closedOthersFor = id },
            canReopenClosedTab = true,
            onReopenClosedTab = { reopened = true },
            modifier = androidx.compose.ui.Modifier.weight(1.4f),
          )
          WorkspaceProblemsPane(
            problems = problems,
            activeFilePath = "style.css",
            onNavigateToProblem = { p -> jumpedLine = p.line },
            modifier = androidx.compose.ui.Modifier.weight(1f),
          )
        }
      }
    }

    composeRule.onNodeWithTag("editor_problems_badge").assertIsDisplayed()
    composeRule.onNodeWithTag("workspace_problems_pane").assertIsDisplayed()
    val firstProblem = problems.first()
    composeRule.onNodeWithTag("problem_item_${firstProblem.filePath}_${firstProblem.line}_${firstProblem.column}").performClick()
    assertEquals(firstProblem.line, jumpedLine)

    // Tab actions menu -> Close Others & Reopen Closed
    composeRule.onNodeWithTag("editor_tab_actions_button").performClick()
    composeRule.waitForIdle()
    composeRule.onNodeWithTag("editor_close_other_tabs").performClick()
    assertEquals("f1", closedOthersFor)

    composeRule.onNodeWithTag("editor_tab_actions_button").performClick()
    composeRule.waitForIdle()
    composeRule.onNodeWithTag("editor_reopen_closed_tab").performClick()
    assertTrue(reopened)

    // CSS Color Picker swatch -> edit HEX -> apply
    composeRule.onNodeWithTag("editor_css_color_swatch_0").performClick()
    composeRule.waitForIdle()
    composeRule.onNodeWithTag("css_color_picker_dialog").assertIsDisplayed()
    composeRule.onNodeWithTag("css_color_hex_input").performTextReplacement("#FF00AA")
    composeRule.onNodeWithTag("css_color_apply_button").performClick()
    composeRule.waitForIdle()
    assertTrue(updatedCss.contains("#FF00AA", ignoreCase = true))
  }

  @Test
  fun explorerPane_copyPasteAndMoveFile_dialogsTriggerCallbacks() {
    var copiedNodePath: String? = null
    var pastedTarget: String? = null
    var movedPair: Pair<String, String>? = null
    val files =
      listOf(
        IdeFileNode("f1", "index.html", "html", 20L),
        IdeFileNode("f2", "src/app.js", "javascript", 40L),
      )

    composeRule.setContent {
      ChatOcongTheme(darkTheme = true) {
        WorkspaceExplorerPane(
          files = files,
          virtualFolders = setOf("src", "assets"),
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
          onMoveFile = { node, dest -> movedPair = node.path to dest },
          copiedFilePath = "index.html",
          onCopyFileToClipboard = { node -> copiedNodePath = node.path },
          onPasteCopiedFile = { folder -> pastedTarget = folder },
        )
      }
    }

    // Clipboard banner & paste button displayed when copiedFilePath is non-null
    composeRule.onNodeWithTag("explorer_clipboard_banner").assertIsDisplayed()
    composeRule.onNodeWithTag("explorer_paste_file_button").performClick()
    assertEquals("", pastedTarget)

    // Copy & Move file via menu
    composeRule.onNodeWithTag("explorer_menu_index.html").performClick()
    composeRule.waitForIdle()
    composeRule.onNodeWithTag("explorer_copy_file_index.html").performClick()
    assertEquals("index.html", copiedNodePath)

    composeRule.onNodeWithTag("explorer_menu_index.html").performClick()
    composeRule.waitForIdle()
    composeRule.onNodeWithTag("explorer_move_file_index.html").performClick()
    composeRule.waitForIdle()
    composeRule.onNodeWithTag("explorer_move_file_dialog").assertIsDisplayed()
    composeRule.onNodeWithTag("explorer_move_file_input").performTextReplacement("src/home.html")
    composeRule.onNodeWithTag("explorer_move_file_confirm").performClick()
    assertEquals("index.html" to "src/home.html", movedPair)
  }
}
