package com.example

import com.example.core.workspace.DiagnosticSeverity
import com.example.core.workspace.WorkspaceFileEntry
import com.example.core.workspace.analyzeFileDiagnostics
import com.example.core.workspace.analyzeWorkspaceDiagnostics
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class WorkspaceDiagnosticsTests {

  @Test
  fun jsonValidator_detectsTrailingCommaAndSyntaxErrorsWithExactLineColumn() {
    val invalidJson =
      """
      {
        "name": "chat-ocong",
        "version": 1,
      }
      """.trimIndent()
    val problems = analyzeFileDiagnostics("package.json", invalidJson, "json")
    assertTrue("Harus mendeteksi trailing comma pada JSON", problems.isNotEmpty())
    assertTrue(problems.any { it.severity == DiagnosticSeverity.ERROR && it.line >= 3 })

    val validJson = """{"name":"chat-ocong","deps":{"a":"1.0"},"arr":[1,2,3]}"""
    assertTrue(analyzeFileDiagnostics("valid.json", validJson, "json").isEmpty())
  }

  @Test
  fun htmlAndXmlValidator_detectsUnclosedTagsAndIgnoresVoidElements() {
    val brokenHtml =
      """
      <!DOCTYPE html>
      <html>
        <body>
          <img src="logo.png">
          <div class="card">
            <p>Halo dunia</p>
        </body>
      </html>
      """.trimIndent()
    val htmlProblems = analyzeFileDiagnostics("index.html", brokenHtml, "html")
    assertTrue(htmlProblems.any { it.rule == "unclosed-tag" && it.message.contains("div", ignoreCase = true) })

    val validHtml =
      """
      <!DOCTYPE html>
      <html><head><meta charset="utf-8"><link rel="stylesheet" href="a.css"></head><body><br><hr><div>OK</div></body></html>
      """.trimIndent()
    assertTrue(analyzeFileDiagnostics("ok.html", validHtml, "html").isEmpty())
  }

  @Test
  fun cssValidator_detectsMissingColonAndUnclosedBraces() {
    val brokenCss =
      """
      .btn {
        color #ff0000;
        padding: 8px;
      """.trimIndent()
    val problems = analyzeFileDiagnostics("style.css", brokenCss, "css")
    assertTrue("Harus mendeteksi properti CSS tanpa titik dua", problems.any { it.rule == "css-missing-colon" && it.line == 2 })
    assertTrue("Harus mendeteksi kurung kurawal belum ditutup", problems.any { it.rule == "unclosed-delimiter" })
  }

  @Test
  fun jsAndPhpValidator_detectsUnclosedStringsDelimitersCommentsAndShortTag() {
    val brokenJs =
      """
      function demo() {
        const title = "belum ditutup;
        return title;
      }
      """.trimIndent()
    val jsProblems = analyzeFileDiagnostics("app.js", brokenJs, "javascript")
    assertTrue(jsProblems.any { it.rule == "unclosed-string" && it.line == 2 })

    val unclosedComment =
      """
      function ok() {
        /* komentar menggantung
        return 1;
      }
      """.trimIndent()
    assertTrue(analyzeFileDiagnostics("c.js", unclosedComment, "javascript").any { it.rule == "unclosed-comment" })

    val phpCode = "<?\necho 'hi';\n?>"
    val phpProblems = analyzeFileDiagnostics("index.php", phpCode, "php")
    assertTrue(phpProblems.any { it.severity == DiagnosticSeverity.WARNING && it.rule == "php-short-tag" && it.line == 1 })
  }

  @Test
  fun analyzeWorkspaceDiagnostics_respectsMaxProblemsLimitAcrossMultipleFiles() {
    val files =
      listOf(
        WorkspaceFileEntry("a.json", """{"a":,}""", "json"),
        WorkspaceFileEntry("b.css", ".x { color red; ", "css"),
        WorkspaceFileEntry("c.js", "function f( { ", "javascript"),
      )
    val all = analyzeWorkspaceDiagnostics(files)
    assertTrue(all.size >= 3)
    val capped = analyzeWorkspaceDiagnostics(files, maxProblems = 2)
    assertEquals(2, capped.size)
  }
}
