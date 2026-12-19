package com.example.ui.workspace

import android.annotation.SuppressLint
import android.os.Build
import android.view.KeyEvent
import android.view.ViewGroup
import android.webkit.ConsoleMessage
import android.webkit.CookieManager
import android.webkit.JavascriptInterface
import android.webkit.JsPromptResult
import android.webkit.JsResult
import android.webkit.RenderProcessGoneDetail
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.displayCutoutPadding
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.AspectRatio
import androidx.compose.material.icons.filled.BugReport
import androidx.compose.material.icons.filled.Computer
import androidx.compose.material.icons.filled.DeleteSweep
import androidx.compose.material.icons.filled.Fullscreen
import androidx.compose.material.icons.filled.FullscreenExit
import androidx.compose.material.icons.filled.PhoneAndroid
import androidx.compose.material.icons.filled.PlayArrow
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.material.icons.filled.Terminal
import androidx.compose.material3.Button
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.VerticalDivider
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.key
import androidx.compose.ui.input.key.onPreviewKeyEvent
import androidx.compose.ui.input.key.type
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.compose.ui.zIndex
import com.example.R
import com.example.core.preview.PreviewBundler
import com.example.core.workspace.WorkspaceFileEntry
import com.example.ui.theme.JetBrainsMonoFamily
import com.example.ui.theme.LocalOcongColors
import com.example.ui.theme.OcongPlaceholderText

private const val SANDBOX_PREVIEW_BASE_URL = "https://preview.chat-ocong.invalid/"

private class OcongConsoleBridge(
  private val onLogMessage: (String, String) -> Unit,
) {
  @JavascriptInterface
  fun onLog(level: String, message: String) {
    onLogMessage(level, message)
  }
}

private class OcongPhpBridge(
  private val onRequest: (method: String, target: String, query: String, postBody: String) -> Unit,
) {
  @JavascriptInterface
  fun onPhpRequest(method: String, target: String, query: String, postBody: String) {
    onRequest(method, target, query, postBody)
  }
}

@Suppress("DEPRECATION")
@SuppressLint("SetJavaScriptEnabled")
@Composable
fun WorkspacePreviewPane(
  files: List<WorkspaceFileEntry>,
  entryFilePath: String,
  phpRuntime: PhpPreviewRuntimeState?,
  consoleLogs: List<ConsoleLogEntry>,
  onSelectEntryFile: (String) -> Unit,
  onRunPhpPreview: ((entryPath: String, method: String, query: String, postBody: String) -> Unit)?,
  onConsoleLog: (String, String) -> Unit,
  onClearConsole: () -> Unit,
  modifier: Modifier = Modifier,
  autoRunPhp: Boolean = true,
  isFullscreenPreview: Boolean = false,
  onToggleFullscreenPreview: (() -> Unit)? = null,
) {
  val ocongColors = LocalOcongColors.current
  var viewportMode by remember { mutableStateOf(PreviewViewportMode.RESPONSIVE) }
  var showConsole by remember { mutableStateOf(false) }
  var showDiagnostics by remember { mutableStateOf(false) }
  var entryDropdownOpen by remember { mutableStateOf(false) }
  var reloadSeed by remember { mutableIntStateOf(0) }
  var previewCrashed by remember { mutableStateOf(false) }
  var phpMethod by remember(entryFilePath) { mutableStateOf(phpRuntime?.method ?: "GET") }
  var phpQuery by remember(entryFilePath) { mutableStateOf(phpRuntime?.query ?: "") }
  var phpPostBody by remember(entryFilePath) { mutableStateOf(phpRuntime?.postBody ?: "") }

  val latestOnRunPhpPreview by rememberUpdatedState(onRunPhpPreview)
  val latestOnConsoleLog by rememberUpdatedState(onConsoleLog)

  // Keep local form inputs synced if server redirected or updated query/method (e.g., via in-page PHP form/link)
  LaunchedEffect(phpRuntime?.executionCount) {
    if (phpRuntime != null && phpRuntime.executionCount > 0) {
      phpMethod = phpRuntime.method
      phpQuery = phpRuntime.query
      phpPostBody = phpRuntime.postBody
    }
  }

  val isPhpEntry = PreviewBundler.isPhpFile(entryFilePath)
  val effectivePhpEntry = phpRuntime?.effectiveEntryPath ?: entryFilePath

  LaunchedEffect(entryFilePath, isPhpEntry, autoRunPhp) {
    if (
      isPhpEntry &&
        autoRunPhp &&
        onRunPhpPreview != null &&
        phpRuntime != null &&
        phpRuntime.executionCount == 0 &&
        !phpRuntime.isLoading &&
        phpRuntime.errors.isEmpty() &&
        phpRuntime.renderedHtml.isBlank()
    ) {
      onRunPhpPreview(entryFilePath, phpMethod, phpQuery, phpPostBody)
    }
  }

  val htmlToRender =
    remember(
      entryFilePath,
      effectivePhpEntry,
      files,
      phpRuntime?.renderedHtml,
      phpRuntime?.errors,
      phpRuntime?.isLoading,
      phpRuntime?.executionCount,
      phpRuntime?.diagnostics,
      reloadSeed,
    ) {
      if (isPhpEntry && onRunPhpPreview != null) {
        when {
          phpRuntime == null ->
            PreviewBundler.buildNoticeHtml(
              title = "PHP Live Preview Siap",
              body = "Ketuk tombol Jalankan di atas untuk mengeksekusi $entryFilePath di runtime PHP Cloudflare.",
              isError = false,
            )
          phpRuntime.isLoading && phpRuntime.renderedHtml.isBlank() ->
            PreviewBundler.buildNoticeHtml(
              title = "Menjalankan PHP Runtime...",
              body = "Mengesekusi $entryFilePath di runtime PHP server-side...",
              isError = false,
            )
          phpRuntime.renderedHtml.isBlank() && phpRuntime.errors.isNotEmpty() ->
            PreviewBundler.buildPhpErrorNoticeHtml(
              title = "PHP Runtime Error ($effectivePhpEntry)",
              messages = phpRuntime.errors,
              diagnostics = phpRuntime.diagnostics,
            )
          phpRuntime.renderedHtml.isBlank() ->
            PreviewBundler.buildNoticeHtml(
              title = "PHP Live Preview Siap",
              body = "Ketuk tombol Jalankan di atas untuk mengeksekusi $entryFilePath di runtime PHP Cloudflare.",
              isError = false,
            )
          phpRuntime.renderedHtml.contains("window.__ocongConsoleHooked") ->
            phpRuntime.renderedHtml
          else ->
            PreviewBundler.bundlePhpOutputHtml(
              rawHtml = phpRuntime.renderedHtml,
              effectiveEntryPath = effectivePhpEntry,
              files = files,
              phpErrors = phpRuntime.errors,
              diagnostics = phpRuntime.diagnostics,
            )
        }
      } else {
        PreviewBundler.bundleStaticHtml(entryFilePath, files)
      }
    }

  val previewCandidates =
    remember(files) {
      files.filter {
        it.path.endsWith(".html", true) ||
          it.path.endsWith(".htm", true) ||
          it.path.endsWith(".php", true)
      }.ifEmpty { files }
    }

  BoxWithConstraints(
    modifier =
      modifier
        .fillMaxSize()
        .background(ocongColors.ideBgCanvas)
        .onPreviewKeyEvent { keyEvent ->
          if (
            isFullscreenPreview &&
              onToggleFullscreenPreview != null &&
              keyEvent.type == KeyEventType.KeyDown &&
              keyEvent.key == Key.Escape
          ) {
            onToggleFullscreenPreview()
            true
          } else {
            false
          }
        },
  ) {
    val isCompactHeight = maxHeight < 420.dp
    val isCompactWidth = maxWidth < 420.dp
    val sideBySideConsole = maxWidth >= 560.dp && maxWidth > maxHeight

    Column(modifier = Modifier.fillMaxSize()) {
      // Preview Toolbar: Entry selector, Refresh/Console/Viewport toggle/Fullscreen, + Desktop / Mobile / Responsive chips
      Row(
        modifier =
          Modifier
            .fillMaxWidth()
            .background(ocongColors.ideBgHeader)
            .horizontalScroll(rememberScrollState())
            .padding(horizontal = 8.dp, vertical = if (isCompactHeight) 2.dp else 4.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(4.dp),
      ) {
        Box(modifier = Modifier.widthIn(min = 84.dp, max = 148.dp)) {
          OutlinedButton(
            onClick = { entryDropdownOpen = true },
            contentPadding = androidx.compose.foundation.layout.PaddingValues(horizontal = 8.dp, vertical = 4.dp),
            modifier = Modifier.fillMaxWidth().heightIn(min = 38.dp).testTag("preview_entry_selector"),
          ) {
            Text(
              text = entryFilePath.ifBlank { "index.html" },
              maxLines = 1,
              overflow = TextOverflow.Ellipsis,
            )
          }
          DropdownMenu(expanded = entryDropdownOpen, onDismissRequest = { entryDropdownOpen = false }) {
            previewCandidates.forEach { entry ->
              DropdownMenuItem(
                text = { Text(entry.path) },
                onClick = {
                  entryDropdownOpen = false
                  onSelectEntryFile(entry.path)
                },
              )
            }
          }
        }

        // Core quick action buttons placed before explicit viewport chips so they never clip on narrow phones
        IconButton(
          onClick = {
            viewportMode =
              when (viewportMode) {
                PreviewViewportMode.RESPONSIVE -> PreviewViewportMode.MOBILE
                PreviewViewportMode.MOBILE -> PreviewViewportMode.DESKTOP
                PreviewViewportMode.DESKTOP -> PreviewViewportMode.RESPONSIVE
              }
          },
          modifier = Modifier.size(44.dp).testTag("preview_viewport_toggle"),
        ) {
          Icon(
            imageVector =
              when (viewportMode) {
                PreviewViewportMode.MOBILE -> Icons.Filled.PhoneAndroid
                PreviewViewportMode.DESKTOP -> Icons.Filled.Computer
                PreviewViewportMode.RESPONSIVE -> Icons.Filled.AspectRatio
              },
            contentDescription = "Ubah ukuran layar preview",
            tint = ocongColors.accent,
            modifier = Modifier.size(19.dp),
          )
        }

        IconButton(
          onClick = { showConsole = !showConsole },
          modifier = Modifier.size(44.dp).testTag("preview_console_toggle"),
        ) {
          Icon(
            imageVector = Icons.Filled.Terminal,
            contentDescription = "Buka/tutup console preview",
            tint = if (showConsole) ocongColors.accent else ocongColors.textSecondary,
            modifier = Modifier.size(19.dp),
          )
        }

        IconButton(
          onClick = {
            if (isPhpEntry && onRunPhpPreview != null) {
              onRunPhpPreview(entryFilePath, phpMethod, phpQuery, phpPostBody)
            } else {
              reloadSeed += 1
            }
          },
          modifier = Modifier.size(44.dp).testTag("preview_refresh_button"),
        ) {
          Icon(Icons.Filled.Refresh, contentDescription = "Muat ulang preview", tint = ocongColors.textPrimary, modifier = Modifier.size(19.dp))
        }

        if (onToggleFullscreenPreview != null) {
          IconButton(
            onClick = onToggleFullscreenPreview,
            modifier = Modifier.size(44.dp).testTag("preview_fullscreen_button"),
          ) {
            Icon(
              imageVector = if (isFullscreenPreview) Icons.Filled.FullscreenExit else Icons.Filled.Fullscreen,
              contentDescription = if (isFullscreenPreview) "Keluar Fullscreen Preview" else "Fullscreen Preview",
              tint = if (isFullscreenPreview) ocongColors.accent else ocongColors.textSecondary,
              modifier = Modifier.size(20.dp),
            )
          }
        }

        if (!isCompactWidth) {
          PreviewViewportChip(
            icon = Icons.Filled.Computer,
            label = PreviewViewportMode.DESKTOP.label,
            contentDescription = PreviewViewportMode.DESKTOP.label,
            selected = viewportMode == PreviewViewportMode.DESKTOP,
            tag = PreviewViewportMode.DESKTOP.tag,
            onClick = { viewportMode = PreviewViewportMode.DESKTOP },
          )
          PreviewViewportChip(
            icon = Icons.Filled.PhoneAndroid,
            label = PreviewViewportMode.MOBILE.label,
            contentDescription = PreviewViewportMode.MOBILE.label,
            selected = viewportMode == PreviewViewportMode.MOBILE,
            tag = PreviewViewportMode.MOBILE.tag,
            onClick = { viewportMode = PreviewViewportMode.MOBILE },
          )
          PreviewViewportChip(
            icon = Icons.Filled.AspectRatio,
            label = PreviewViewportMode.RESPONSIVE.label,
            contentDescription = PreviewViewportMode.RESPONSIVE.label,
            selected = viewportMode == PreviewViewportMode.RESPONSIVE,
            tag = PreviewViewportMode.RESPONSIVE.tag,
            onClick = { viewportMode = PreviewViewportMode.RESPONSIVE },
          )
        }
      }
      if (isCompactWidth) {
        HorizontalDivider(color = ocongColors.ideBorder.copy(alpha = 0.6f))
        Row(
          modifier =
            Modifier
              .fillMaxWidth()
              .background(ocongColors.ideBgHeader)
              .padding(horizontal = 8.dp, vertical = 3.dp),
          horizontalArrangement = Arrangement.spacedBy(6.dp),
          verticalAlignment = Alignment.CenterVertically,
        ) {
          PreviewViewportChip(
            icon = Icons.Filled.Computer,
            label = PreviewViewportMode.DESKTOP.label,
            contentDescription = PreviewViewportMode.DESKTOP.label,
            selected = viewportMode == PreviewViewportMode.DESKTOP,
            tag = PreviewViewportMode.DESKTOP.tag,
            onClick = { viewportMode = PreviewViewportMode.DESKTOP },
          )
          PreviewViewportChip(
            icon = Icons.Filled.PhoneAndroid,
            label = PreviewViewportMode.MOBILE.label,
            contentDescription = PreviewViewportMode.MOBILE.label,
            selected = viewportMode == PreviewViewportMode.MOBILE,
            tag = PreviewViewportMode.MOBILE.tag,
            onClick = { viewportMode = PreviewViewportMode.MOBILE },
          )
          PreviewViewportChip(
            icon = Icons.Filled.AspectRatio,
            label = PreviewViewportMode.RESPONSIVE.label,
            contentDescription = PreviewViewportMode.RESPONSIVE.label,
            selected = viewportMode == PreviewViewportMode.RESPONSIVE,
            tag = PreviewViewportMode.RESPONSIVE.tag,
            onClick = { viewportMode = PreviewViewportMode.RESPONSIVE },
          )
        }
      }
      HorizontalDivider(color = ocongColors.ideBorder)

      if (isPhpEntry && onRunPhpPreview != null) {
        Column(
          modifier =
            Modifier
              .fillMaxWidth()
              .background(ocongColors.ideBgPanel)
              .padding(horizontal = 10.dp, vertical = if (isCompactHeight) 4.dp else 8.dp),
          verticalArrangement = Arrangement.spacedBy(6.dp),
        ) {
          Row(
            modifier = Modifier.fillMaxWidth(),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(8.dp),
          ) {
            OutlinedButton(
              onClick = { phpMethod = if (phpMethod == "GET") "POST" else "GET" },
              modifier = Modifier.heightIn(min = 46.dp).testTag("preview_php_method_button"),
            ) { Text(phpMethod) }
            OutlinedTextField(
              value = phpQuery,
              onValueChange = { phpQuery = it },
              placeholder = { OcongPlaceholderText(stringResource(R.string.placeholder_preview_php_query)) },
              singleLine = true,
              modifier = Modifier.weight(1f).testTag("preview_php_query_input"),
            )
            if (phpMethod == "POST" && this@BoxWithConstraints.maxWidth >= 600.dp) {
              OutlinedTextField(
                value = phpPostBody,
                onValueChange = { phpPostBody = it },
                placeholder = { OcongPlaceholderText(stringResource(R.string.placeholder_preview_php_post)) },
                singleLine = true,
                modifier = Modifier.weight(1f).testTag("preview_php_post_input"),
              )
            }
            Button(
              onClick = { onRunPhpPreview(entryFilePath, phpMethod, phpQuery, phpPostBody) },
              enabled = phpRuntime?.isLoading != true,
              modifier = Modifier.heightIn(min = 46.dp).testTag("preview_run_php_button"),
            ) {
              if (phpRuntime?.isLoading == true) {
                CircularProgressIndicator(modifier = Modifier.size(16.dp), strokeWidth = 2.dp)
              } else {
                Icon(Icons.Filled.PlayArrow, contentDescription = null, modifier = Modifier.size(16.dp))
                Spacer(modifier = Modifier.width(4.dp))
                Text("Jalankan")
              }
            }
          }
          if (phpMethod == "POST" && this@BoxWithConstraints.maxWidth < 600.dp) {
            OutlinedTextField(
              value = phpPostBody,
              onValueChange = { phpPostBody = it },
              placeholder = { OcongPlaceholderText(stringResource(R.string.placeholder_preview_php_post)) },
              singleLine = true,
              modifier = Modifier.fillMaxWidth().testTag("preview_php_post_input"),
            )
          }

          val diag = phpRuntime?.diagnostics
          if (diag != null && diag.requestStatus != "IDLE") {
            val isDiagError =
              diag.requestStatus.startsWith("HTTP_") ||
                diag.requestStatus == "PHP_ERROR" ||
                diag.requestStatus == "TIMEOUT" ||
                diag.requestStatus == "NETWORK_ERROR" ||
                diag.requestStatus == "PARSE_ERROR" ||
                diag.requestStatus == "CLIENT_ERROR"
            Row(
              modifier = Modifier.fillMaxWidth(),
              verticalAlignment = Alignment.CenterVertically,
              horizontalArrangement = Arrangement.SpaceBetween,
            ) {
              Surface(
                onClick = { showDiagnostics = !showDiagnostics },
                shape = RoundedCornerShape(999.dp),
                color = ocongColors.bgSidebar,
                border = BorderStroke(1.dp, if (isDiagError) ocongColors.danger else ocongColors.borderSubtle),
                modifier = Modifier.heightIn(min = 32.dp).testTag("preview_php_diagnostics_chip"),
              ) {
                Row(
                  modifier = Modifier.padding(horizontal = 10.dp, vertical = 4.dp),
                  verticalAlignment = Alignment.CenterVertically,
                  horizontalArrangement = Arrangement.spacedBy(6.dp),
                ) {
                  Icon(
                    imageVector = Icons.Filled.BugReport,
                    contentDescription = "Diagnostik PHP Preview",
                    tint = if (isDiagError) ocongColors.danger else ocongColors.accent,
                    modifier = Modifier.size(14.dp),
                  )
                  val statusText =
                    buildString {
                      append(diag.requestStatus)
                      diag.httpStatus?.let { append(" • HTTP $it") }
                      if (diag.durationMs > 0L) append(" • ${diag.durationMs}ms")
                      if (diag.outputBytes > 0) append(" • ${diag.outputBytes}B")
                    }
                  Text(
                    text = statusText,
                    style = MaterialTheme.typography.labelSmall,
                    color = if (isDiagError) ocongColors.danger else ocongColors.textSecondary,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                  )
                }
              }

              if (!phpRuntime.redirectedTo.isNullOrBlank()) {
                Text(
                  text = "Redirect: ${phpRuntime.redirectedTo}",
                  style = MaterialTheme.typography.labelSmall,
                  color = ocongColors.accent,
                  maxLines = 1,
                  overflow = TextOverflow.Ellipsis,
                )
              }
            }

            if (showDiagnostics) {
              Surface(
                shape = RoundedCornerShape(8.dp),
                color = ocongColors.bgSidebar,
                border = BorderStroke(1.dp, ocongColors.borderSubtle),
                modifier = Modifier.fillMaxWidth().testTag("preview_php_diagnostics_panel"),
              ) {
                Column(
                  modifier = Modifier.padding(10.dp),
                  verticalArrangement = Arrangement.spacedBy(2.dp),
                ) {
                  Text(
                    text = "Status: ${diag.requestStatus} | HTTP: ${diag.httpStatus ?: "-"} | Durasi: ${diag.durationMs} ms",
                    fontFamily = JetBrainsMonoFamily,
                    style = MaterialTheme.typography.labelSmall,
                    color = ocongColors.textPrimary,
                  )
                  Text(
                    text = "Runtime: ${diag.runtimeName.ifBlank { "-" }} | Entry: ${diag.entryResolved.ifBlank { entryFilePath }} | Output: ${diag.outputBytes} byte",
                    fontFamily = JetBrainsMonoFamily,
                    style = MaterialTheme.typography.labelSmall,
                    color = ocongColors.textSecondary,
                  )
                  if (!diag.parseError.isNullOrBlank()) {
                    Text(
                      text = "Parse: ${diag.parseError}",
                      fontFamily = JetBrainsMonoFamily,
                      style = MaterialTheme.typography.labelSmall,
                      color = ocongColors.danger,
                    )
                  }
                  if (!diag.runnerErrorSummary.isNullOrBlank()) {
                    Text(
                      text = "Ringkasan: ${diag.runnerErrorSummary}",
                      fontFamily = JetBrainsMonoFamily,
                      style = MaterialTheme.typography.labelSmall,
                      color = if (isDiagError) ocongColors.danger else ocongColors.textSecondary,
                    )
                  }
                }
              }
            }
          }

          if (!phpRuntime?.errors.isNullOrEmpty()) {
            Text(
              text = "Warning/Error: ${phpRuntime.errors.joinToString("; ")}",
              style = MaterialTheme.typography.labelSmall,
              color = ocongColors.danger,
              modifier = Modifier.testTag("preview_php_error_text"),
            )
          }
        }
        if (phpRuntime?.isLoading == true) {
          LinearProgressIndicator(
            modifier = Modifier.fillMaxWidth().testTag("preview_php_loading_indicator"),
          )
        }
        HorizontalDivider(color = ocongColors.ideBorder)
      }

      val webViewPane: @Composable (Modifier) -> Unit = { boxMod ->
        val desktopWidthDp = 1024.dp
        val isDesktopScaled = viewportMode == PreviewViewportMode.DESKTOP && this@BoxWithConstraints.maxWidth < desktopWidthDp
        val innerContainerMod =
          when (viewportMode) {
            PreviewViewportMode.MOBILE -> Modifier.widthIn(max = 390.dp).fillMaxSize()
            PreviewViewportMode.DESKTOP ->
              if (isDesktopScaled) Modifier.width(desktopWidthDp).fillMaxHeight()
              else Modifier.fillMaxSize()
            PreviewViewportMode.RESPONSIVE -> Modifier.fillMaxSize()
          }

        Box(
          modifier =
            boxMod
              .then(if (isDesktopScaled) Modifier.horizontalScroll(rememberScrollState()) else Modifier)
              .padding(if (isCompactHeight) 4.dp else 8.dp),
          contentAlignment = if (viewportMode == PreviewViewportMode.MOBILE) Alignment.TopCenter else Alignment.TopStart,
        ) {
          Surface(
            shape = RoundedCornerShape(12.dp),
            border = BorderStroke(1.dp, ocongColors.ideBorder),
            modifier = innerContainerMod.testTag("preview_viewport_frame_${viewportMode.name.lowercase()}"),
          ) {
            if (previewCrashed) {
              Column(
                modifier = Modifier.fillMaxSize().background(ocongColors.ideBgPanel).padding(20.dp),
                verticalArrangement = Arrangement.Center,
                horizontalAlignment = Alignment.CenterHorizontally,
              ) {
                Text(
                  text = "Renderer Live Preview berhenti tak terduga.",
                  style = MaterialTheme.typography.titleSmall,
                  fontWeight = FontWeight.SemiBold,
                  color = ocongColors.textPrimary,
                )
                Spacer(modifier = Modifier.size(10.dp))
                Button(
                  onClick = {
                    previewCrashed = false
                    reloadSeed += 1
                  },
                  modifier = Modifier.testTag("preview_reload_after_crash_btn"),
                ) {
                  Text("Muat Ulang Preview")
                }
              }
            } else {
              AndroidView(
                factory = { ctx ->
                  WebView(ctx).apply {
                    layoutParams =
                      ViewGroup.LayoutParams(
                        ViewGroup.LayoutParams.MATCH_PARENT,
                        ViewGroup.LayoutParams.MATCH_PARENT,
                      )
                    settings.javaScriptEnabled = true
                    settings.domStorageEnabled = true
                    settings.databaseEnabled = false
                    settings.allowFileAccess = false
                    settings.allowContentAccess = false
                    settings.allowFileAccessFromFileURLs = false
                    settings.allowUniversalAccessFromFileURLs = false
                    settings.javaScriptCanOpenWindowsAutomatically = false
                    settings.setSupportMultipleWindows(false)
                    settings.setGeolocationEnabled(false)
                    settings.savePassword = false
                    settings.saveFormData = false
                    settings.mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
                    settings.useWideViewPort = viewportMode == PreviewViewportMode.DESKTOP
                    settings.loadWithOverviewMode = viewportMode == PreviewViewportMode.DESKTOP
                    runCatching { CookieManager.getInstance().setAcceptThirdPartyCookies(this, false) }
                    webViewClient =
                      object : WebViewClient() {
                        override fun shouldOverrideUrlLoading(
                          view: WebView?,
                          request: WebResourceRequest?,
                        ): Boolean {
                          val url = request?.url ?: return true
                          val raw = url.toString()
                          if (raw == "about:blank") return false
                          val scheme = url.scheme?.lowercase().orEmpty()
                          latestOnConsoleLog(
                            "warn",
                            "Navigasi ke ${scheme.ifBlank { "tautan eksternal" }} diblokir di Live Preview demi keamanan sandbox.",
                          )
                          return true
                        }

                        override fun onRenderProcessGone(
                          view: WebView?,
                          detail: RenderProcessGoneDetail?,
                        ): Boolean {
                          if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                            runCatching {
                              (view?.parent as? ViewGroup)?.removeView(view)
                              view?.destroy()
                            }
                            previewCrashed = true
                            latestOnConsoleLog("error", "Renderer Live Preview berhenti (crash/OOM). Muat ulang untuk melanjutkan.")
                            return true
                          }
                          return false
                        }
                      }
                    webChromeClient =
                      object : WebChromeClient() {
                        override fun onConsoleMessage(consoleMessage: ConsoleMessage?): Boolean {
                          val cm = consoleMessage ?: return false
                          val lvl =
                            when (cm.messageLevel()) {
                              ConsoleMessage.MessageLevel.ERROR -> "error"
                              ConsoleMessage.MessageLevel.WARNING -> "warn"
                              else -> "info"
                            }
                          latestOnConsoleLog(lvl, cm.message())
                          return true
                        }

                        override fun onJsAlert(
                          view: WebView?,
                          url: String?,
                          message: String?,
                          result: JsResult?,
                        ): Boolean {
                          result?.cancel()
                          latestOnConsoleLog("info", "[alert] ${message.orEmpty().take(300)}")
                          return true
                        }

                        override fun onJsConfirm(
                          view: WebView?,
                          url: String?,
                          message: String?,
                          result: JsResult?,
                        ): Boolean {
                          result?.cancel()
                          latestOnConsoleLog("warn", "Dialog confirm() diblokir di sandbox Live Preview.")
                          return true
                        }

                        override fun onJsPrompt(
                          view: WebView?,
                          url: String?,
                          message: String?,
                          defaultValue: String?,
                          result: JsPromptResult?,
                        ): Boolean {
                          result?.cancel()
                          latestOnConsoleLog("warn", "Dialog prompt() diblokir di sandbox Live Preview.")
                          return true
                        }
                      }
                    addJavascriptInterface(
                      OcongConsoleBridge { lvl, msg -> post { latestOnConsoleLog(lvl, msg.take(2_000)) } },
                      "OcongConsoleBridge",
                    )
                    addJavascriptInterface(
                      OcongPhpBridge { method, target, query, postBody ->
                        val normMethod = method.trim().uppercase()
                        val cleanTarget = target.trim().take(260)
                        val isSafeMethod = normMethod == "GET" || normMethod == "POST"
                        val isSafeTarget =
                          cleanTarget.isNotEmpty() &&
                            !cleanTarget.contains('\u0000') &&
                            !cleanTarget.contains("..") &&
                            !cleanTarget.contains("://")
                        if (isSafeMethod && isSafeTarget) {
                          post {
                            latestOnRunPhpPreview?.invoke(cleanTarget, normMethod, query.take(4_096), postBody.take(65_536))
                          }
                        } else {
                          post {
                            latestOnConsoleLog("warn", "Permintaan PHP preview tidak valid ditolak oleh sandbox.")
                          }
                        }
                      },
                      "OcongPhpBridge",
                    )
                  }
                },
                update = { webView ->
                  webView.setOnKeyListener { _, keyCode, event ->
                    if (
                      isFullscreenPreview &&
                        onToggleFullscreenPreview != null &&
                        keyCode == KeyEvent.KEYCODE_ESCAPE &&
                        event.action == KeyEvent.ACTION_DOWN
                    ) {
                      webView.post { onToggleFullscreenPreview() }
                      true
                    } else {
                      false
                    }
                  }
                  webView.settings.useWideViewPort = viewportMode == PreviewViewportMode.DESKTOP
                  webView.settings.loadWithOverviewMode = viewportMode == PreviewViewportMode.DESKTOP
                  val currentTag = webView.tag as? String
                  val execCount = phpRuntime?.executionCount ?: 0
                  val key = "$effectivePhpEntry#$reloadSeed#$execCount#${viewportMode.name}#${htmlToRender.length}#${htmlToRender.hashCode()}"
                  if (currentTag != key) {
                    webView.tag = key
                    webView.loadDataWithBaseURL(
                      SANDBOX_PREVIEW_BASE_URL,
                      htmlToRender,
                      "text/html",
                      "utf-8",
                      null,
                    )
                  }
                },
                onRelease = { webView ->
                  webView.stopLoading()
                  webView.removeJavascriptInterface("OcongConsoleBridge")
                  webView.removeJavascriptInterface("OcongPhpBridge")
                  webView.destroy()
                },
                modifier = Modifier.fillMaxSize().testTag("workspace_preview_webview"),
              )
            }
          }
          if (isFullscreenPreview && onToggleFullscreenPreview != null) {
            Surface(
              onClick = onToggleFullscreenPreview,
              shape = RoundedCornerShape(10.dp),
              color = ocongColors.bgElevated.copy(alpha = 0.96f),
              shadowElevation = 6.dp,
              border = BorderStroke(1.dp, ocongColors.accent.copy(alpha = 0.7f)),
              modifier =
                Modifier
                  .align(Alignment.TopEnd)
                  .zIndex(20f)
                  .statusBarsPadding()
                  .displayCutoutPadding()
                  .padding(top = 8.dp, end = 10.dp)
                  .heightIn(min = 44.dp)
                  .testTag("preview_exit_fullscreen_overlay"),
            ) {
              Row(
                modifier = Modifier.padding(horizontal = 12.dp, vertical = 8.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(6.dp),
              ) {
                Icon(
                  imageVector = Icons.Filled.FullscreenExit,
                  contentDescription = "Keluar Fullscreen Preview",
                  tint = ocongColors.accent,
                  modifier = Modifier.size(18.dp),
                )
                Text(
                  text = "Keluar Fullscreen",
                  style = MaterialTheme.typography.labelMedium,
                  fontWeight = FontWeight.SemiBold,
                  color = ocongColors.textPrimary,
                  maxLines = 1,
                )
              }
            }
          }
        }
      }

      val consolePane: @Composable (Modifier) -> Unit = { conMod ->
        Column(modifier = conMod.background(ocongColors.ideBgPanel)) {
          Row(
            modifier = Modifier.fillMaxWidth().padding(horizontal = 10.dp, vertical = 2.dp),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically,
          ) {
            Text(
              "Console & Errors (${consoleLogs.size})",
              style = MaterialTheme.typography.labelSmall,
              fontWeight = FontWeight.Bold,
              color = ocongColors.textSecondary,
            )
            IconButton(
              onClick = onClearConsole,
              modifier = Modifier.size(40.dp).testTag("preview_clear_console_button"),
            ) {
              Icon(Icons.Filled.DeleteSweep, contentDescription = "Bersihkan console", tint = ocongColors.textMuted)
            }
          }
          LazyColumn(
            modifier = Modifier.weight(1f).fillMaxWidth().padding(horizontal = 10.dp, vertical = 4.dp),
            verticalArrangement = Arrangement.spacedBy(4.dp),
          ) {
            items(consoleLogs, key = { it.id }) { log ->
              val tint =
                when (log.level.lowercase()) {
                  "error" -> ocongColors.danger
                  "warn" -> ocongColors.warning
                  else -> ocongColors.textSecondary
                }
              Text(
                text = "[${log.level.uppercase()}] ${log.message}",
                fontFamily = JetBrainsMonoFamily,
                style = MaterialTheme.typography.labelSmall,
                color = tint,
              )
            }
          }
        }
      }

      // WebView + Console adaptive arrangement
      if (showConsole && sideBySideConsole) {
        Row(modifier = Modifier.weight(1f).fillMaxWidth()) {
          webViewPane(Modifier.weight(1.4f).fillMaxHeight())
          VerticalDivider(color = ocongColors.ideBorder)
          consolePane(Modifier.weight(0.8f).widthIn(min = 200.dp, max = 300.dp).fillMaxHeight().testTag("preview_console_panel"))
        }
      } else {
        Column(modifier = Modifier.weight(1f).fillMaxWidth()) {
          webViewPane(Modifier.weight(1f).fillMaxWidth())
          if (showConsole) {
            HorizontalDivider(color = ocongColors.ideBorder)
            consolePane(
              Modifier
                .fillMaxWidth()
                .weight(if (isCompactHeight) 0.55f else 0.36f)
                .heightIn(min = 88.dp, max = 180.dp)
                .testTag("preview_console_panel"),
            )
          }
        }
      }
    }
  }
}

@Composable
private fun PreviewViewportChip(
  icon: ImageVector,
  label: String?,
  contentDescription: String,
  selected: Boolean,
  tag: String,
  onClick: () -> Unit,
) {
  val ocongColors = LocalOcongColors.current
  Surface(
    onClick = onClick,
    shape = RoundedCornerShape(7.dp),
    color = if (selected) ocongColors.indigoActiveBg else ocongColors.ideBgPanel,
    border = BorderStroke(1.dp, if (selected) ocongColors.accent else ocongColors.ideBorder),
    modifier = Modifier.heightIn(min = 38.dp).testTag(tag),
  ) {
    Row(
      modifier = Modifier.padding(horizontal = if (label == null) 8.dp else 9.dp, vertical = 4.dp),
      verticalAlignment = Alignment.CenterVertically,
      horizontalArrangement = Arrangement.spacedBy(4.dp),
    ) {
      Icon(
        imageVector = icon,
        contentDescription = contentDescription,
        tint = if (selected) ocongColors.accent else ocongColors.textSecondary,
        modifier = Modifier.size(15.dp),
      )
      if (label != null) {
        Text(
          text = label,
          style = MaterialTheme.typography.labelSmall,
          fontWeight = if (selected) FontWeight.Bold else FontWeight.Medium,
          color = if (selected) ocongColors.textPrimary else ocongColors.textSecondary,
          maxLines = 1,
        )
      }
    }
  }
}
