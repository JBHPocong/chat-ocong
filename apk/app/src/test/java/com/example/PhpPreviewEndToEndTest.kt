package com.example

import android.os.Looper
import android.webkit.WebView
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import com.example.core.network.NetworkClient
import com.example.core.network.TokenStoreHolder
import com.example.core.preview.PreviewBundler
import com.example.core.workspace.WorkspaceFileEntry
import com.example.data.repository.CloudWorkspaceRepository
import com.example.ui.theme.ChatOcongTheme
import com.example.ui.workspace.CloudPaneTab
import com.example.ui.workspace.CloudWorkspaceViewModel
import com.example.ui.workspace.PhpPreviewDiagnostics
import com.example.ui.workspace.PhpPreviewRuntimeState
import com.example.ui.workspace.WorkspacePreviewPane
import java.net.SocketTimeoutException
import java.net.URLDecoder
import java.util.concurrent.CopyOnWriteArrayList
import kotlinx.coroutines.delay
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import okhttp3.Interceptor
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.Protocol
import okhttp3.Response
import okhttp3.ResponseBody.Companion.toResponseBody
import okio.Buffer
import org.json.JSONArray
import org.json.JSONObject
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
class PhpPreviewEndToEndTest {

  @get:Rule
  val composeRule = createComposeRule()

  private data class HttpCall(
    val method: String,
    val path: String,
    val body: String,
    val authHeader: String?,
  )

  private class PhpRunnerSimulatorInterceptor(
    private val customHandler: ((HttpCall) -> Pair<Int, String>)? = null,
  ) : Interceptor {
    val calls = CopyOnWriteArrayList<HttpCall>()
    var savedFiles =
      mutableMapOf(
        "index.php" to
          """
          <?php
          include 'includes/header.php';
          ${'$'}mode = ${'$'}_GET['mode'] ?? 'default';
          echo '<main class="card"><h1>Halo Chat Ocong PHP</h1><p>Mode: ' . htmlspecialchars(${'$'}mode) . '</p></main>';
          ?>
          <link rel="stylesheet" href="styles.css">
          <script defer src="app.js"></script>
          <img src="assets/logo.svg" alt="Logo">
          """.trimIndent(),
        "includes/header.php" to "<header class=\"top-bar\">Ocong Header Saved</header>",
        "styles.css" to ".card { background: #1e293b; color: #f8fafc; padding: 16px; }",
        "app.js" to "console.log('php-app-ready');",
        "assets/logo.svg" to "<svg xmlns=\"http://www.w3.org/2000/svg\" width=\"24\" height=\"24\"><circle cx=\"12\" cy=\"12\" r=\"10\"/></svg>",
      )

    override fun intercept(chain: Interceptor.Chain): Response {
      val req = chain.request()
      val buf = Buffer()
      req.body?.writeTo(buf)
      val call =
        HttpCall(
          method = req.method,
          path = req.url.encodedPath,
          body = buf.readUtf8(),
          authHeader = req.header("Authorization"),
        )
      calls.add(call)

      customHandler?.let { handler ->
        val (code, raw) = handler(call)
        return Response.Builder()
          .request(req)
          .protocol(Protocol.HTTP_1_1)
          .code(code)
          .message(if (code in 200..299) "OK" else "Error")
          .body(raw.toResponseBody("application/json; charset=utf-8".toMediaType()))
          .build()
      }

      val (code, json) =
        when {
          call.method == "GET" && call.path == "/api/projects" ->
            200 to
              """{"projects":[{"id":"php_proj","user_id":1,"name":"PHP Suite","template":"php","entry_file":"index.php","file_count":5}]}"""

          call.method == "GET" && call.path == "/api/projects/php_proj" -> {
            val filesJson = JSONArray()
            savedFiles.entries.forEachIndexed { index, (path, content) ->
              val lang =
                when {
                  path.endsWith(".php") -> "php"
                  path.endsWith(".css") -> "css"
                  path.endsWith(".js") -> "javascript"
                  else -> "svg"
                }
              filesJson.put(
                JSONObject()
                  .put("id", "f_$index")
                  .put("project_id", "php_proj")
                  .put("path", path)
                  .put("content", content)
                  .put("language", lang)
                  .put("size_bytes", content.length),
              )
            }
            val resp =
              JSONObject()
                .put(
                  "project",
                  JSONObject()
                    .put("id", "php_proj")
                    .put("user_id", 1)
                    .put("name", "PHP Suite")
                    .put("template", "php")
                    .put("entry_file", "index.php")
                    .put("file_count", savedFiles.size),
                )
                .put("files", filesJson)
            200 to resp.toString()
          }

          call.method == "GET" && call.path == "/api/agent/runs/php_proj" ->
            200 to """{"runs":[]}"""

          call.method == "POST" && call.path == "/api/projects/php_proj/php-preview" ->
            200 to simulateWorkerAndRunner(JSONObject(call.body))

          else ->
            404 to """{"error":"Not found"}"""
        }

      return Response.Builder()
        .request(req)
        .protocol(Protocol.HTTP_1_1)
        .code(code)
        .message(if (code in 200..299) "OK" else "Error")
        .body(json.toResponseBody("application/json; charset=utf-8".toMediaType()))
        .build()
    }

    private fun simulateWorkerAndRunner(payload: JSONObject): String {
      // Strictly mirror Worker requirement: dirtyFiles MUST be JSONArray of { path, content }
      val merged = savedFiles.toMutableMap()
      val dirtyArr = payload.optJSONArray("dirtyFiles")
      assertNotNull("Worker requires dirtyFiles to be a JSON array", dirtyArr)
      if (dirtyArr != null) {
        for (i in 0 until dirtyArr.length()) {
          val item = dirtyArr.getJSONObject(i)
          merged[item.getString("path")] = item.getString("content")
        }
      }

      val entryPath = payload.optString("entryPath", "index.php")
      val method = payload.optString("method", "GET").uppercase()
      val query = payload.optString("query", "")
      val postBody = payload.optString("postBody", "")
      val cookies = payload.optJSONObject("cookies") ?: JSONObject()
      val sessionStore = payload.optJSONObject("sessionStore") ?: JSONObject()

      val getParams = parseFormParams(query)
      val postParams = if (method == "POST") parseFormParams(postBody) else emptyMap()
      val headerSrc = merged["includes/header.php"].orEmpty()
      val indexSrc = merged[entryPath].orEmpty()

      // Scenario 7: intentional syntax/runtime error trigger
      if (indexSrc.contains("undefined_func_call()") || entryPath == "broken.php") {
        return JSONObject()
          .put("ok", false)
          .put("html", "")
          .put("errors", JSONArray().put("Fatal error: Uncaught Error: Call to undefined function undefined_func_call() in $entryPath:4"))
          .put("error", "Fatal error in $entryPath")
          .put("runtime", "cloudflare-php")
          .toString()
      }

      // Scenario 7b: empty output script
      if (indexSrc.contains("SILENT_EMPTY_OUTPUT")) {
        return JSONObject()
          .put("ok", true)
          .put("html", "")
          .put("errors", JSONArray())
          .put("runtime", "cloudflare-php")
          .toString()
      }

      // Scenario 5b: redirect to nested pages/dashboard.php
      if (getParams["redirect"] == "dashboard") {
        return JSONObject()
          .put("ok", true)
          .put("html", "<html><head><link rel=\"stylesheet\" href=\"../styles.css\"></head><body><h1>Dashboard PHP</h1></body></html>")
          .put("redirectedTo", "pages/dashboard.php")
          .put("query", "from=redirect")
          .put("cookies", cookies.put("ocong_visit", "1"))
          .put("sessionStore", sessionStore.put("auth_ok", "true"))
          .put("errors", JSONArray())
          .put("runtime", "cloudflare-php")
          .toString()
      }

      val varGreeting = if (indexSrc.contains("\$role = 'Admin'")) "Admin Panel Aktif" else "Guest Mode"
      val includeResolved = if (indexSrc.contains("includes/header.php")) headerSrc else ""
      val getEcho = getParams.entries.joinToString(", ") { "${it.key}=${it.value}" }
      val postEcho = postParams.entries.joinToString(", ") { "${it.key}=${it.value}" }

      val html =
        """
        <!DOCTYPE html>
        <html>
        <head>
          <meta charset="utf-8">
          <link rel="stylesheet" href="styles.css">
        </head>
        <body>
          $includeResolved
          <main class="card">
            <h1>Halo Chat Ocong PHP</h1>
            <p class="role">$varGreeting</p>
            <p class="method">Method: $method</p>
            <p class="get-params">GET: $getEcho</p>
            <p class="post-params">POST: $postEcho</p>
            <img src="assets/logo.svg" alt="Logo">
          </main>
          <script defer src="app.js"></script>
        </body>
        </html>
        """.trimIndent()

      return JSONObject()
        .put("ok", true)
        .put("html", html)
        .put("errors", JSONArray())
        .put("cookies", cookies.put("last_method", method))
        .put("sessionStore", sessionStore.put("hits", "1"))
        .put("query", query)
        .put("runtime", "cloudflare-php")
        .toString()
    }

    private fun parseFormParams(raw: String): Map<String, String> {
      if (raw.isBlank()) return emptyMap()
      return raw.split('&')
        .mapNotNull { pair ->
          val idx = pair.indexOf('=')
          if (idx <= 0) null
          else URLDecoder.decode(pair.substring(0, idx), "UTF-8") to URLDecoder.decode(pair.substring(idx + 1), "UTF-8")
        }
        .toMap()
    }
  }

  private fun createClient(interceptor: Interceptor): NetworkClient =
    NetworkClient(
      tokenHolder = TokenStoreHolder().apply { token = "jwt_test_secret_token" },
      baseUrl = "https://mock.chatocong.test/",
      extraInterceptor = interceptor,
    )

  private suspend fun awaitUntil(predicate: suspend () -> Boolean) {
    withTimeout(5_000L) {
      while (!predicate()) {
        Shadows.shadowOf(Looper.getMainLooper()).idle()
        delay(15L)
      }
    }
  }

  @Test
  fun scenario1to6_phpPreviewEndToEnd_htmlVarsGetPostAssetsIncludeRedirectCookies() = runBlocking {
    val sim = PhpRunnerSimulatorInterceptor()
    val vmStore = androidx.lifecycle.ViewModelStore()
    val client = createClient(sim)
    val vm = CloudWorkspaceViewModel(CloudWorkspaceRepository(client)).also { vmStore.put("php_1", it) }
    try {
      withTimeout(15_000L) {
    vm.onUserSessionChanged(userId = 1L, isProOrAdmin = true)
    awaitUntil { vm.uiState.value.activeProject?.id == "php_proj" }

    // Scenario 1 + 5 + 6 (HTML output, external CSS/JS/SVG assets, include/require + dirty files overlay)
    val indexTab = vm.uiState.value.openTabs.first { it.path == "index.php" }
    // Scenario 2: modify unsaved variable/conditional in index.php & unsaved include file
    vm.updateTabContent(indexTab.fileId, "<?php \$role = 'Admin'; include 'includes/header.php'; ?>")
    vm.openFileByPath("includes/header.php")
    val headerTab = vm.uiState.value.openTabs.first { it.path == "includes/header.php" }
    vm.updateTabContent(headerTab.fileId, "<header class=\"top-bar\">Ocong Header Dirty</header>")

    // Scenario 3: GET query parameter handling
    vm.runPhpPreview("index.php", "GET", "nama=Ocong&page=2", "")
    awaitUntil { vm.uiState.value.phpRuntime.executionCount == 1 }

    val phpReqCall = sim.calls.last { it.path == "/api/projects/php_proj/php-preview" }
    val sentJson = JSONObject(phpReqCall.body)
    assertTrue("dirtyFiles must be JSONArray", sentJson.get("dirtyFiles") is JSONArray)
    assertEquals(2, sentJson.getJSONArray("dirtyFiles").length())

    val rt1 = vm.uiState.value.phpRuntime
    assertFalse(rt1.isLoading)
    assertEquals(200, rt1.diagnostics.httpStatus)
    assertEquals("SUCCESS", rt1.diagnostics.requestStatus)
    assertTrue(rt1.renderedHtml.contains("Halo Chat Ocong PHP"))
    assertTrue(rt1.renderedHtml.contains("Admin Panel Aktif"))
    assertTrue(rt1.renderedHtml.contains("Ocong Header Dirty"))
    assertTrue(rt1.renderedHtml.contains("GET: nama=Ocong, page=2"))
    // CSS, deferred JS, SVG data-URI, and Android bridges must all be bundled into renderedHtml
    assertTrue(rt1.renderedHtml.contains("<style data-ocong-src=\"styles.css\">"))
    assertTrue(rt1.renderedHtml.contains("background: #1e293b"))
    assertTrue(rt1.renderedHtml.contains("<script data-ocong-src=\"app.js\">"))
    assertTrue(rt1.renderedHtml.contains("console.log('php-app-ready')"))
    assertTrue(rt1.renderedHtml.contains("data:image/svg+xml;charset=utf-8,"))
    assertTrue(rt1.renderedHtml.contains("OcongConsoleBridge"))
    assertTrue(rt1.renderedHtml.contains("OcongPhpBridge"))

    // Scenario 4: POST body + contentType + persistent cookies & sessionStore
    vm.runPhpPreview("index.php", "POST", "tab=submit", "user=Fadlan&pesan=Mantap")
    awaitUntil { vm.uiState.value.phpRuntime.executionCount == 2 }

    val postCall = sim.calls.last { it.path == "/api/projects/php_proj/php-preview" }
    val postJson = JSONObject(postCall.body)
    assertEquals("POST", postJson.getString("method"))
    assertEquals("application/x-www-form-urlencoded", postJson.getString("contentType"))
    assertEquals("GET", postJson.getJSONObject("cookies").getString("last_method"))
    assertEquals("1", postJson.getJSONObject("sessionStore").getString("hits"))

    val rt2 = vm.uiState.value.phpRuntime
    assertTrue(rt2.renderedHtml.contains("Method: POST"))
    assertTrue(rt2.renderedHtml.contains("POST: user=Fadlan, pesan=Mantap"))
    assertEquals("POST", rt2.cookies["last_method"])

    // Redirect relative asset resolution (pages/dashboard.php resolving ../styles.css)
    vm.runPhpPreview("index.php", "GET", "redirect=dashboard", "")
    awaitUntil { vm.uiState.value.phpRuntime.executionCount == 3 }
    val rt3 = vm.uiState.value.phpRuntime
    assertEquals("pages/dashboard.php", rt3.redirectedTo)
    assertEquals("from=redirect", rt3.query)
    assertTrue(rt3.renderedHtml.contains("<style data-ocong-src=\"styles.css\">"))
    assertTrue(rt3.renderedHtml.contains("Dashboard PHP"))
      }
    } finally {
      vmStore.clear()
      runCatching { client.okHttpClient.dispatcher.cancelAll() }
      runCatching { client.okHttpClient.dispatcher.executorService.shutdownNow() }
      runCatching { client.okHttpClient.connectionPool.evictAll() }
    }
  }

  @Test
  fun scenario7_phpErrorsHttp502ParseAndEmptyOutput_neverRenderBlankAndRecordSafeDiagnostics() = runBlocking {
    // 7a. PHP Fatal Error returned with ok=false and empty html
    val simFatal = PhpRunnerSimulatorInterceptor()
    val vmStore = androidx.lifecycle.ViewModelStore()
    val clientFatal = createClient(simFatal)
    var clientErr: NetworkClient? = null
    val vm = CloudWorkspaceViewModel(CloudWorkspaceRepository(clientFatal)).also { vmStore.put("php_fatal", it) }
    try {
      withTimeout(15_000L) {
    vm.onUserSessionChanged(userId = 1L, isProOrAdmin = true)
    awaitUntil { vm.uiState.value.activeProject?.id == "php_proj" }

    val tab = vm.uiState.value.openTabs.first { it.path == "index.php" }
    vm.updateTabContent(tab.fileId, "<?php undefined_func_call(); ?>")
    vm.runPhpPreview("index.php", "GET", "", "")
    awaitUntil { vm.uiState.value.phpRuntime.executionCount == 1 }

    val errState = vm.uiState.value.phpRuntime
    assertEquals("PHP_ERROR", errState.diagnostics.requestStatus)
    assertTrue(errState.errors.first().contains("undefined_func_call"))
    assertTrue(errState.renderedHtml.contains("PHP Preview Gagal"))
    assertTrue(errState.renderedHtml.contains("undefined_func_call"))
    assertFalse(errState.renderedHtml.contains("jwt_test_secret_token"))

    // 7b. PHP script finishes with 0-byte empty output (must show informative notice, NOT blank!)
    vm.updateTabContent(tab.fileId, "<?php /* SILENT_EMPTY_OUTPUT */ \$a = 1; ?>")
    vm.runPhpPreview("index.php", "GET", "", "")
    awaitUntil { vm.uiState.value.phpRuntime.executionCount == 2 }
    val emptyState = vm.uiState.value.phpRuntime
    assertEquals("EMPTY_OUTPUT", emptyState.diagnostics.requestStatus)
    assertTrue(emptyState.renderedHtml.contains("Output Kosong"))

    // 7c. HTTP 503 PHP Runner unavailable + malformed JSON 502 + Timeout
    val networkFailureInterceptor =
      PhpRunnerSimulatorInterceptor { call ->
        when {
          call.method == "GET" && call.path == "/api/projects" ->
            200 to """{"projects":[{"id":"p_err","user_id":1,"name":"Err","entry_file":"index.php","file_count":1}]}"""
          call.method == "GET" && call.path == "/api/projects/p_err" ->
            200 to """{"project":{"id":"p_err","user_id":1,"name":"Err","entry_file":"index.php","file_count":1},"files":[{"id":"f1","project_id":"p_err","path":"index.php","content":"<?php echo 1;","language":"php","size_bytes":13}]}"""
          call.method == "GET" && call.path == "/api/agent/runs/p_err" ->
            200 to """{"runs":[]}"""
          call.method == "POST" && call.path == "/api/projects/p_err/php-preview" && call.body.contains("mode=503") ->
            503 to """{"ok":false,"runtime":"cloudflare-worker-php-runner-unavailable","error":"PHP Runner production belum terkonfigurasi.","errors":["Pastikan PHP_RUNNER_URL & PHP_RUNNER_SECRET aktif."]}"""
          call.method == "POST" && call.path == "/api/projects/p_err/php-preview" && call.body.contains("mode=badjson") ->
            502 to """<html><body>502 Bad Gateway</body></html>"""
          call.method == "POST" && call.path == "/api/projects/p_err/php-preview" && call.body.contains("mode=timeout") ->
            throw SocketTimeoutException("Read timed out")
          else -> 404 to """{"error":"Not found"}"""
        }
      }
    val builtErrClient = createClient(networkFailureInterceptor).also { clientErr = it }
    val vmErr = CloudWorkspaceViewModel(CloudWorkspaceRepository(builtErrClient)).also { vmStore.put("php_err", it) }
    vmErr.onUserSessionChanged(userId = 1L, isProOrAdmin = true)
    awaitUntil { vmErr.uiState.value.activeProject?.id == "p_err" }

    vmErr.runPhpPreview("index.php", "GET", "mode=503", "")
    awaitUntil { vmErr.uiState.value.phpRuntime.executionCount == 1 }
    val s503 = vmErr.uiState.value.phpRuntime
    assertEquals(503, s503.diagnostics.httpStatus)
    assertEquals("HTTP_503", s503.diagnostics.requestStatus)
    assertTrue(s503.renderedHtml.contains("HTTP 503"))
    assertTrue(s503.renderedHtml.contains("PHP_RUNNER_URL"))

    vmErr.runPhpPreview("index.php", "GET", "mode=badjson", "")
    awaitUntil { vmErr.uiState.value.phpRuntime.executionCount == 2 }
    val sBadJson = vmErr.uiState.value.phpRuntime
    assertEquals(502, sBadJson.diagnostics.httpStatus)
    assertNotNull(sBadJson.diagnostics.parseError)
    assertTrue(sBadJson.renderedHtml.contains("HTTP 502"))

    vmErr.runPhpPreview("index.php", "GET", "mode=timeout", "")
    awaitUntil { vmErr.uiState.value.phpRuntime.executionCount == 3 }
    val sTimeout = vmErr.uiState.value.phpRuntime
    assertEquals("TIMEOUT", sTimeout.diagnostics.requestStatus)
    assertTrue(sTimeout.renderedHtml.contains("timeout"))
      }
    } finally {
      vmStore.clear()
      listOfNotNull(clientFatal, clientErr).forEach { c ->
        runCatching { c.okHttpClient.dispatcher.cancelAll() }
        runCatching { c.okHttpClient.dispatcher.executorService.shutdownNow() }
        runCatching { c.okHttpClient.connectionPool.evictAll() }
      }
    }
  }

  @Test
  fun workspacePreviewPane_rendersLoadingIndicatorPhpOutputDiagnosticsAndReRunsOnClick() {
    var runCount = 0
    val files =
      listOf(
        WorkspaceFileEntry("index.php", "<?php echo '<h1>Hi</h1>'; ?>", "php"),
        WorkspaceFileEntry("styles.css", "h1 { color: #38bdf8; }", "css"),
      )

    composeRule.setContent {
      ChatOcongTheme(darkTheme = true) {
        WorkspacePreviewPane(
          files = files,
          entryFilePath = "index.php",
          phpRuntime =
            PhpPreviewRuntimeState(
              entryPath = "index.php",
              method = "GET",
              query = "id=10",
              renderedHtml = "<h1>Output PHP Valid</h1><link rel=\"stylesheet\" href=\"styles.css\">",
              isLoading = true,
              executionCount = 1,
              diagnostics =
                PhpPreviewDiagnostics(
                  httpStatus = 200,
                  durationMs = 84L,
                  requestStatus = "SUCCESS",
                  runtimeName = "cloudflare-php",
                  outputBytes = 64,
                  entryResolved = "index.php",
                  runnerErrorSummary = "64B HTML (cloudflare-php)",
                ),
            ),
          consoleLogs = emptyList(),
          onSelectEntryFile = {},
          onRunPhpPreview = { _, _, _, _ -> runCount += 1 },
          onConsoleLog = { _, _ -> },
          onClearConsole = {},
          autoRunPhp = false,
        )
      }
    }

    composeRule.onNodeWithTag("preview_php_loading_indicator").assertIsDisplayed()
    composeRule.onNodeWithTag("preview_php_diagnostics_chip").assertIsDisplayed()
    composeRule.onNodeWithText("SUCCESS • HTTP 200 • 84ms • 64B").assertIsDisplayed()

    // Expand safe diagnostics panel
    composeRule.onNodeWithTag("preview_php_diagnostics_chip").performClick()
    composeRule.onNodeWithTag("preview_php_diagnostics_panel").assertIsDisplayed()
    composeRule.onNodeWithText("Runtime: cloudflare-php | Entry: index.php | Output: 64 byte").assertIsDisplayed()

    // Refresh button triggers re-execution cleanly even while testing pane
    composeRule.onNodeWithTag("preview_refresh_button").performClick()
    assertEquals(1, runCount)
  }

  @Test
  fun staticHtmlPreview_remainsIntactWithoutRegression() {
    val files =
      listOf(
        WorkspaceFileEntry("index.html", "<html><head><link rel=\"stylesheet\" href=\"app.css\"></head><body><h1>Static</h1><script src=\"app.js\"></script></body></html>"),
        WorkspaceFileEntry("app.css", "h1 { color: lime; }"),
        WorkspaceFileEntry("app.js", "console.log('static-ok');"),
      )
    val bundled = PreviewBundler.bundleStaticHtml("index.html", files)
    assertTrue(bundled.contains("<style data-ocong-src=\"app.css\">"))
    assertTrue(bundled.contains("h1 { color: lime; }"))
    assertTrue(bundled.contains("<script data-ocong-src=\"app.js\">"))
    assertTrue(bundled.contains("OcongConsoleBridge"))
  }
}
