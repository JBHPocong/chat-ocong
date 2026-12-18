package com.example.core.preview

import com.example.core.workspace.WorkspaceFileEntry
import com.example.ui.workspace.PhpPreviewDiagnostics
import java.net.URLEncoder

object PreviewBundler {

  private val linkCssRegex =
    Regex("""<link\b([^>]*\bhref\s*=\s*["']([^"']+)["'][^>]*)>""", RegexOption.IGNORE_CASE)
  private val linkAttrsHrefRegex =
    Regex("""\bhref\s*=\s*["']([^"']+)["']""", RegexOption.IGNORE_CASE)
  private val scriptSrcRegex =
    Regex("""<script\b([^>]*\bsrc\s*=\s*["']([^"']+)["'][^>]*)>\s*</script\s*>""", RegexOption.IGNORE_CASE)
  private val imgSrcRegex =
    Regex("""<img\b([^>]*\bsrc\s*=\s*["']([^"']+)["'][^>]*)>""", RegexOption.IGNORE_CASE)

  fun isPhpFile(path: String): Boolean = path.trim().lowercase().endsWith(".php")

  fun pickDefaultEntry(files: List<WorkspaceFileEntry>, preferred: String = ""): String {
    val map = files.associateBy { it.path }
    if (preferred.isNotBlank() && preferred in map) return preferred
    return files.firstOrNull { it.path.equals("index.html", ignoreCase = true) }?.path
      ?: files.firstOrNull { it.path.equals("index.php", ignoreCase = true) }?.path
      ?: files.firstOrNull { it.path.endsWith(".html", ignoreCase = true) || it.path.endsWith(".php", ignoreCase = true) }?.path
      ?: files.firstOrNull()?.path
      ?: "index.html"
  }

  fun bundleStaticHtml(
    entryPath: String,
    files: List<WorkspaceFileEntry>,
  ): String {
    val fileMap = files.associate { it.path to it.content }
    val rawEntry = fileMap[entryPath]
    if (rawEntry == null) {
      return buildNoticeHtml(
        title = "Belum Ada File Preview",
        body = "Buat file HTML (mis. index.html) untuk melihat Live Preview secara langsung.",
        isError = false,
      )
    }

    val ext = entryPath.substringAfterLast('.', "").lowercase()
    if (ext != "html" && ext != "htm") {
      return buildNoticeHtml(
        title = "Preview Statis ($entryPath)",
        body = "Pilih file .html untuk menjalankan HTML/CSS/JS Live Preview, atau gunakan mode PHP Preview untuk file .php di Cloud Workspace.",
        isError = false,
      )
    }

    return processHtmlDocument(
      rawHtml = rawEntry,
      entryPath = entryPath,
      files = files,
      isPhpMode = false,
      enablePhpBridge = false,
    )
  }

  fun bundlePhpOutputHtml(
    rawHtml: String,
    effectiveEntryPath: String,
    files: List<WorkspaceFileEntry>,
    phpErrors: List<String> = emptyList(),
    diagnostics: PhpPreviewDiagnostics? = null,
    enablePhpBridge: Boolean = true,
  ): String {
    val cleanErrors = phpErrors.map { it.trim() }.filter { it.isNotBlank() }
    if (rawHtml.isBlank()) {
      return if (cleanErrors.isNotEmpty()) {
        buildPhpErrorNoticeHtml(
          title = "PHP Runtime Error ($effectiveEntryPath)",
          messages = cleanErrors,
          diagnostics = diagnostics,
        )
      } else {
        val diagLine =
          diagnostics?.let { d ->
            "HTTP ${d.httpStatus ?: 200} • ${d.durationMs} ms • runtime: ${d.runtimeName.ifBlank { "cloudflare-php" }}"
          }
        buildNoticeHtml(
          title = "PHP Selesai Dieksekusi (Output Kosong)",
          body =
            buildString {
              append("File $effectiveEntryPath berhasil dijalankan tanpa menghasilkan output HTML (0 byte). ")
              append("Pastikan skrip memanggil echo/print atau menghasilkan markup HTML.")
              if (!diagLine.isNullOrBlank()) {
                append("\n\nDiagnostik: $diagLine")
              }
            },
          isError = false,
        )
      }
    }

    val bundled =
      processHtmlDocument(
        rawHtml = rawHtml,
        entryPath = effectiveEntryPath,
        files = files,
        isPhpMode = true,
        enablePhpBridge = enablePhpBridge,
      )

    if (cleanErrors.isEmpty()) return bundled

    val banner =
      """
      <div id="ocong-php-error-banner" style="margin:12px;padding:12px 14px;border-radius:10px;border:1px solid #ef4444;background:#450a0a;color:#fecaca;font-family:ui-monospace,monospace;font-size:12px;line-height:1.45;">
        <div style="font-weight:700;color:#fca5a5;margin-bottom:4px;">PHP Warning / Error (${escapeHtml(effectiveEntryPath)})</div>
        <pre style="margin:0;white-space:pre-wrap;word-break:break-word;">${escapeHtml(cleanErrors.joinToString("\n"))}</pre>
      </div>
      """.trimIndent()

    return replaceFirstMatch(bundled, Regex("<body\\b[^>]*>", RegexOption.IGNORE_CASE)) { m ->
      "${m.value}\n$banner"
    } ?: "$banner\n$bundled"
  }

  fun buildPhpErrorNoticeHtml(
    title: String,
    messages: List<String>,
    diagnostics: PhpPreviewDiagnostics? = null,
  ): String {
    val cleanMessages = messages.map { it.trim() }.filter { it.isNotBlank() }.ifEmpty {
      listOf("Eksekusi PHP gagal tanpa detail error tambahan.")
    }
    val diagRows =
      buildList {
        diagnostics?.let { d ->
          add("Status Request: ${d.requestStatus}")
          d.httpStatus?.let { add("HTTP Status: $it") }
          if (d.durationMs > 0L) add("Durasi: ${d.durationMs} ms")
          if (d.runtimeName.isNotBlank()) add("Runtime: ${d.runtimeName}")
          if (d.entryResolved.isNotBlank()) add("Entry File: ${d.entryResolved}")
          d.parseError?.takeIf { it.isNotBlank() }?.let { add("Response Parse: $it") }
        }
      }
    val diagBlock =
      if (diagRows.isEmpty()) ""
      else """
        <div style="margin-top:12px;padding:10px 12px;border-radius:8px;background:#0F172A;border:1px solid #334155;">
          <div style="font-size:11px;font-weight:700;color:#94A3B8;text-transform:uppercase;margin-bottom:4px;">Diagnostik Eksekusi</div>
          <pre style="margin:0;color:#CBD5E1;font-size:12px;line-height:1.45;white-space:pre-wrap;font-family:ui-monospace,monospace;">${escapeHtml(diagRows.joinToString("\n"))}</pre>
        </div>
      """.trimIndent()

    return """
      <!DOCTYPE html>
      <html>
      <head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"></head>
      <body style="margin:0;padding:18px;background:#0F172A;color:#E2E8F0;font-family:system-ui,sans-serif;">
        <div style="border:1px solid #EF4444;border-radius:12px;padding:16px;background:#1E293B;">
          <h3 style="margin:0 0 8px 0;color:#F87171;font-size:16px;">${escapeHtml(title)}</h3>
          <pre style="margin:0;color:#FECACA;font-size:13px;line-height:1.5;white-space:pre-wrap;word-break:break-word;font-family:ui-monospace,monospace;">${escapeHtml(cleanMessages.joinToString("\n"))}</pre>
          $diagBlock
        </div>
      </body>
      </html>
    """.trimIndent()
  }

  private fun processHtmlDocument(
    rawHtml: String,
    entryPath: String,
    files: List<WorkspaceFileEntry>,
    isPhpMode: Boolean,
    enablePhpBridge: Boolean,
  ): String {
    var html = rawHtml

    // 1. Inline local CSS <link rel="stylesheet" href="...">
    html =
      linkCssRegex.replace(html) { match ->
        val attrs = match.groupValues[1]
        val href = (linkAttrsHrefRegex.find(attrs)?.groupValues?.getOrNull(1) ?: match.groupValues[2]).trim()
        val isStylesheet = attrs.contains("stylesheet", ignoreCase = true) || href.endsWith(".css", ignoreCase = true)
        if (!isStylesheet || isRemoteOrSpecialUrl(href)) {
          match.value
        } else {
          val resolved = resolveProjectAsset(entryPath, href, files)
          if (resolved != null) {
            val safeCss = resolved.content.replace("</style>", "<\\/style>", ignoreCase = true)
            "<style data-ocong-src=\"${escapeAttr(resolved.path)}\">\n$safeCss\n</style>"
          } else {
            match.value
          }
        }
      }

    // 2. Inline local JS <script src="..."></script> (preserving attributes & defer ordering)
    val deferredScripts = mutableListOf<String>()
    html =
      scriptSrcRegex.replace(html) { match ->
        val rawAttrs = match.groupValues[1]
        val src = match.groupValues[2].trim()
        if (isRemoteOrSpecialUrl(src)) {
          match.value
        } else {
          val resolved = resolveProjectAsset(entryPath, src, files, tryJsExtensions = true)
          if (resolved != null) {
            val hasDefer = Regex("""\bdefer\b""", RegexOption.IGNORE_CASE).containsMatchIn(rawAttrs)
            val safeJs = resolved.content.replace("</script>", "<\\/script>", ignoreCase = true)
            val tag = "<script data-ocong-src=\"${escapeAttr(resolved.path)}\">\n$safeJs\n</script>"
            if (hasDefer) {
              deferredScripts += tag
              ""
            } else {
              tag
            }
          } else {
            match.value
          }
        }
      }

    if (deferredScripts.isNotEmpty()) {
      val block = "\n${deferredScripts.joinToString("\n")}\n"
      html =
        replaceFirstMatch(html, Regex("</body\\s*>", RegexOption.IGNORE_CASE)) { m ->
          "$block${m.value}"
        } ?: "$html$block"
    }

    // 3. Inline local project text/SVG/data-URI images <img src="...">
    html =
      imgSrcRegex.replace(html) { match ->
        val attrs = match.groupValues[1]
        val src = match.groupValues[2].trim()
        if (isRemoteOrSpecialUrl(src)) {
          match.value
        } else {
          val resolved = resolveProjectAsset(entryPath, src, files)
          if (resolved != null) {
            val dataUri = toInlineAssetDataUri(resolved.path, resolved.content)
            if (dataUri != null) {
              val updatedAttrs = attrs.replace(src, dataUri)
              "<img$updatedAttrs>"
            } else {
              match.value
            }
          } else {
            match.value
          }
        }
      }

    if (html.contains("window.__ocongConsoleHooked")) {
      return html
    }

    val entryJsLiteral = quoteJsString(entryPath)
    val bridgeScript =
      """
      <script>
      (function() {
        if (window.__ocongConsoleHooked) return;
        window.__ocongConsoleHooked = true;
        var OCONG_PHP_MODE = ${if (isPhpMode && enablePhpBridge) "true" else "false"};
        var OCONG_PHP_ENTRY = $entryJsLiteral;
        function forward(level, args) {
          try {
            var msg = Array.prototype.slice.call(args).map(function(a) {
              if (a instanceof Error) return a.stack || a.message;
              if (typeof a === 'object' && a !== null) { try { return JSON.stringify(a); } catch(e) {} }
              return String(a);
            }).join(' ');
            if (window.OcongConsoleBridge && typeof window.OcongConsoleBridge.onLog === 'function') {
              window.OcongConsoleBridge.onLog(level, msg);
            }
          } catch (e) {}
        }
        ['log', 'info', 'warn', 'error'].forEach(function(lv) {
          var orig = console[lv];
          console[lv] = function() {
            forward(lv, arguments);
            if (orig) return orig.apply(console, arguments);
          };
        });
        window.addEventListener('error', function(ev) {
          forward('error', [ev.message + (ev.lineno ? ' (baris ' + ev.lineno + ')' : '')]);
        });
        window.addEventListener('unhandledrejection', function(ev) {
          forward('error', ['Unhandled Promise: ' + (ev.reason && ev.reason.message ? ev.reason.message : ev.reason)]);
        });
        if (OCONG_PHP_MODE && window.OcongPhpBridge && typeof window.OcongPhpBridge.onPhpRequest === 'function') {
          document.addEventListener('click', function(ev) {
            var link = ev.target && ev.target.closest ? ev.target.closest('a[href]') : null;
            if (!link) return;
            var href = (link.getAttribute('href') || '').trim();
            if (!href || href.charAt(0) === '#' || /^(https?:)?\/\/|^mailto:|^tel:|^javascript:/i.test(href)) return;
            var clean = href.split('#')[0];
            var qIdx = clean.indexOf('?');
            var target = (qIdx >= 0 ? clean.slice(0, qIdx) : clean).trim() || OCONG_PHP_ENTRY;
            var query = qIdx >= 0 ? clean.slice(qIdx + 1) : '';
            if (/\.php$/i.test(target) || href.charAt(0) === '?') {
              ev.preventDefault();
              window.OcongPhpBridge.onPhpRequest('GET', target, query, '');
            }
          });
          document.addEventListener('submit', function(ev) {
            var form = ev.target;
            if (!form || ev.defaultPrevented) return;
            var action = (form.getAttribute('action') || '').trim();
            if (/^(https?:)?\/\//i.test(action)) return;
            ev.preventDefault();
            var method = String(form.getAttribute('method') || 'GET').toUpperCase() === 'POST' ? 'POST' : 'GET';
            var clean = action.split('#')[0];
            var qIdx = clean.indexOf('?');
            var target = (qIdx >= 0 ? clean.slice(0, qIdx) : clean).trim() || OCONG_PHP_ENTRY;
            var actionQuery = qIdx >= 0 ? clean.slice(qIdx + 1) : '';
            var params = new URLSearchParams();
            try {
              var fd = new FormData(form);
              fd.forEach(function(v, k) {
                if (typeof v === 'string') params.append(k, v);
              });
            } catch (e) {}
            var encoded = params.toString();
            var queryStr = method === 'POST' ? actionQuery : [actionQuery, encoded].filter(Boolean).join('&');
            var postBody = method === 'POST' ? encoded : '';
            window.OcongPhpBridge.onPhpRequest(method, target, queryStr, postBody);
          });
        }
      })();
      </script>
      """.trimIndent()

    val hasViewport = html.contains("viewport", ignoreCase = true)
    val metaTags =
      if (hasViewport) ""
      else "<meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width,initial-scale=1.0\">"

    return replaceFirstMatch(html, Regex("<head\\b[^>]*>", RegexOption.IGNORE_CASE)) { m ->
      "${m.value}\n$metaTags\n$bridgeScript"
    }
      ?: replaceFirstMatch(html, Regex("<html\\b[^>]*>", RegexOption.IGNORE_CASE)) { m ->
        "${m.value}<head>$metaTags\n$bridgeScript</head>"
      }
      ?: "<!DOCTYPE html><html><head>$metaTags\n$bridgeScript</head><body>\n$html\n</body></html>"
  }

  private fun replaceFirstMatch(
    input: String,
    regex: Regex,
    transform: (MatchResult) -> String,
  ): String? {
    val match = regex.find(input) ?: return null
    val replacement = transform(match)
    return buildString(input.length + replacement.length) {
      append(input, 0, match.range.first)
      append(replacement)
      append(input, match.range.last + 1, input.length)
    }
  }

  fun buildNoticeHtml(
    title: String,
    body: String,
    isError: Boolean,
  ): String {
    val accent = if (isError) "#F87171" else "#60A5FA"
    return """
      <!DOCTYPE html>
      <html>
      <head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"></head>
      <body style="margin:0;padding:20px;background:#0F172A;color:#E2E8F0;font-family:system-ui,sans-serif;">
        <div style="border:1px solid #334155;border-radius:12px;padding:16px;background:#1E293B;">
          <h3 style="margin:0 0 8px 0;color:$accent;">${escapeHtml(title)}</h3>
          <p style="margin:0;color:#CBD5E1;font-size:14px;line-height:1.5;white-space:pre-line;">${escapeHtml(body)}</p>
        </div>
      </body>
      </html>
    """.trimIndent()
  }

  private fun isRemoteOrSpecialUrl(url: String): Boolean {
    val u = url.trim()
    return u.isEmpty() ||
      u.startsWith("http://", true) ||
      u.startsWith("https://", true) ||
      u.startsWith("//") ||
      u.startsWith("data:", true) ||
      u.startsWith("blob:", true) ||
      u.startsWith("mailto:", true) ||
      u.startsWith("tel:", true) ||
      u.startsWith("#")
  }

  private fun resolveProjectAsset(
    baseHtmlPath: String,
    relHref: String,
    files: List<WorkspaceFileEntry>,
    tryJsExtensions: Boolean = false,
  ): WorkspaceFileEntry? {
    val cleanRel = relHref.substringBefore('?').substringBefore('#').trim()
    if (cleanRel.isEmpty()) return null

    val byPath = files.associateBy { it.path }
    val candidates = mutableListOf<String>()
    val resolved = resolveRelativeAsset(baseHtmlPath, cleanRel)
    if (resolved.isNotBlank()) candidates += resolved
    val bare = cleanRel.trimStart('.').trimStart('/')
    if (bare.isNotBlank() && bare !in candidates) candidates += bare

    for (cand in candidates) {
      byPath[cand]?.let { return it }
      if (tryJsExtensions) {
        for (ext in listOf(".js", ".mjs", ".cjs")) {
          byPath["$cand$ext"]?.let { return it }
        }
      }
    }

    val fileName = bare.substringAfterLast('/')
    return files.firstOrNull { f ->
      f.path.equals(bare, ignoreCase = true) ||
        f.path.endsWith("/$bare", ignoreCase = true) ||
        (fileName.isNotBlank() && f.path.substringAfterLast('/').equals(fileName, ignoreCase = true))
    }
  }

  private fun toInlineAssetDataUri(path: String, content: String): String? {
    val trimmed = content.trim()
    if (trimmed.startsWith("data:image/", ignoreCase = true)) return trimmed
    if (path.endsWith(".svg", ignoreCase = true) || trimmed.startsWith("<svg", ignoreCase = true)) {
      val encoded = URLEncoder.encode(trimmed, "UTF-8").replace("+", "%20")
      return "data:image/svg+xml;charset=utf-8,$encoded"
    }
    return null
  }

  private fun resolveRelativeAsset(baseHtmlPath: String, relHref: String): String {
    val cleanRel = relHref.substringBefore('?').substringBefore('#').trim()
    if (cleanRel.startsWith("/")) return cleanRel.trimStart('/')
    val parts = baseHtmlPath.split('/').dropLast(1).toMutableList()
    for (seg in cleanRel.split('/')) {
      when (seg) {
        "", "." -> Unit
        ".." -> if (parts.isNotEmpty()) parts.removeAt(parts.lastIndex)
        else -> parts += seg
      }
    }
    return parts.joinToString("/")
  }

  private fun quoteJsString(value: String): String =
    "\"" +
      value
        .replace("\\", "\\\\")
        .replace("\"", "\\\"")
        .replace("\n", "\\n")
        .replace("\r", "\\r")
        .replace("<", "\\u003c")
        .replace(">", "\\u003e")
        .replace("\u2028", "\\u2028")
        .replace("\u2029", "\\u2029") +
      "\""

  private fun escapeAttr(text: String): String =
    escapeHtml(text).replace("\"", "&quot;").replace("'", "&#39;")

  private fun escapeHtml(text: String): String =
    text.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")
}
