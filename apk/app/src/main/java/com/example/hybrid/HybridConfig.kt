package com.example.hybrid

import com.example.core.network.ApiConfig
import java.net.URI
import java.util.Locale

enum class UiSource(val wireValue: String) {
  REMOTE_LIVE("remote"),
  CACHED_REMOTE("cached_remote"),
  BUNDLED_FALLBACK("bundled_fallback"),
}

object HybridConfig {
  const val HYBRID_PLATFORM_ID = "android-hybrid"
  const val BUNDLED_WEB_UI_VERSION = "2026.12.18-hybrid.1"
  const val BACKEND_API_VERSION = "2.0.0"
  const val FEATURE_COMPAT_VERSION = 2

  const val OFFICIAL_WEB_ORIGIN = ApiConfig.WEB_PRODUCTION_ORIGIN
  val OFFICIAL_API_ORIGIN: String = ApiConfig.BASE_URL.trimEnd('/')
  const val OFFICIAL_MANIFEST_URL = "$OFFICIAL_WEB_ORIGIN/ui-manifest.json"
  const val OFFICIAL_APK_RELEASE_URL = "https://github.com/JBHPocong/chat-ocong/releases/latest"

  const val JS_HOST_INTERFACE_NAME = "OcongNativeHost"
  const val BUNDLED_FALLBACK_ASSET_DIR = "web-fallback"
  const val UI_STORAGE_ROOT_DIR = "web_ui"
  const val SESSION_COOKIE_NAME = "ocong_session"

  const val EXTRA_FORCE_NATIVE_UI = "com.chatocong.FORCE_NATIVE_UI"

  const val MAX_BRIDGE_PAYLOAD_BYTES = 22 * 1024 * 1024 // 22 MB JSON envelope for base64 downloads/uploads
  const val MAX_CLIPBOARD_CHARS = 200_000
  const val MAX_SECURE_STORAGE_VALUE_CHARS = 16_384
  const val MAX_UPLOAD_BASE64_BYTES = 16 * 1024 * 1024
  const val MAX_MANIFEST_FILES = 250
  const val MAX_MANIFEST_TOTAL_BYTES = 60L * 1024L * 1024L
  const val UI_BOOT_READY_TIMEOUT_MS = 12_000L

  val SUPPORTED_CAPABILITIES: List<String> =
    listOf(
      "camera",
      "photoPicker",
      "filePicker",
      "voice",
      "localWorkspace",
      "secureStorage",
      "notifications",
      "clipboard",
      "share",
      "nativeTerminal",
      "googleSignIn",
      "apkUpdate",
      "fileDownload",
      "themeSync",
      "deepLinks",
      "remoteUiUpdate",
    )

  val WHITELISTED_BRIDGE_METHODS: Set<String> =
    setOf(
      "camera.capture",
      "photoPicker.pick",
      "filePicker.pick",
      "voice.start",
      "voice.stop",
      "voice.cancel",
      "voice.isAvailable",
      "localWorkspace.listProjects",
      "localWorkspace.createProject",
      "localWorkspace.renameProject",
      "localWorkspace.setEntryFile",
      "localWorkspace.deleteProject",
      "localWorkspace.listFiles",
      "localWorkspace.readFile",
      "localWorkspace.saveFile",
      "localWorkspace.createFile",
      "localWorkspace.renameFile",
      "localWorkspace.duplicateFile",
      "localWorkspace.deleteFile",
      "localWorkspace.renameFolder",
      "localWorkspace.deleteFolder",
      "localWorkspace.openSafFolder",
      "localWorkspace.relinkSafFolder",
      "localWorkspace.syncFromSaf",
      "localWorkspace.exportToSafFolder",
      "localWorkspace.exportZip",
      "localWorkspace.openNative",
      "secureStorage.set",
      "secureStorage.get",
      "secureStorage.remove",
      "secureStorage.has",
      "notifications.show",
      "notifications.hasPermission",
      "notifications.requestPermission",
      "clipboard.writeText",
      "clipboard.readText",
      "share.text",
      "terminal.execute",
      "terminal.openNative",
      "auth.prepareSession",
      "auth.getStatus",
      "auth.signInWithGoogle",
      "auth.completeGoogleLink",
      "auth.syncSession",
      "auth.logout",
      "app.getInfo",
      "app.markUiReady",
      "app.checkUiUpdate",
      "app.applyUiUpdate",
      "app.checkApkUpdate",
      "app.installApkUpdate",
      "app.openExternalUrl",
      "app.downloadBase64",
      "app.setTheme",
      "app.setPreviewFullscreen",
      "app.openNativeFallback",
      "app.notifyBackHandled",
    )
}

object TrustedOriginGuard {
  private val UI_VERSION_REGEX = Regex("^[0-9A-Za-z._-]{1,64}$")
  private val SAFE_STORAGE_KEY_REGEX = Regex("^[a-zA-Z0-9._-]{1,64}$")
  private val BLOCKED_STORAGE_KEY_REGEX =
    Regex(
      "(token|jwt|secret|password|passwd|cookie|session|apikey|api_key|auth|credential|private|bearer|refresh)",
      RegexOption.IGNORE_CASE,
    )
  private val SAFE_DEEP_LINK_HOSTS =
    setOf("github-oauth-callback", "chat", "workspace", "plugins", "plugin", "extensions", "mcp", "settings", "share", "open", "native")

  private val TRUSTED_WEB_ORIGINS: Set<String> =
    setOf(normalizeOrigin(HybridConfig.OFFICIAL_WEB_ORIGIN)!!)

  fun normalizeOrigin(rawUrl: String?): String? {
    val clean = rawUrl?.trim().orEmpty()
    if (clean.isEmpty()) return null
    return try {
      val uri = URI(clean)
      val scheme = uri.scheme?.lowercase(Locale.ROOT) ?: return null
      val host = uri.host?.lowercase(Locale.ROOT) ?: return null
      if (scheme != "https" && scheme != "http") return null
      if (uri.userInfo != null) return null
      val defaultPort = if (scheme == "https") 443 else 80
      val portPart = if (uri.port != -1 && uri.port != defaultPort) ":${uri.port}" else ""
      "$scheme://$host$portPart"
    } catch (_: Exception) {
      null
    }
  }

  fun isTrustedWebUrl(rawUrl: String?, allowDebugLocalhost: Boolean = false): Boolean {
    val origin = normalizeOrigin(rawUrl) ?: return false
    if (origin in TRUSTED_WEB_ORIGINS) return true
    if (allowDebugLocalhost) {
      val uri = runCatching { URI(origin) }.getOrNull() ?: return false
      val host = uri.host?.lowercase(Locale.ROOT)
      if (uri.scheme == "http" && (host == "10.0.2.2" || host == "localhost" || host == "127.0.0.1")) {
        return true
      }
    }
    return false
  }

  fun isTrustedApiUrl(rawUrl: String?): Boolean {
    val origin = normalizeOrigin(rawUrl) ?: return false
    return origin == normalizeOrigin(HybridConfig.OFFICIAL_API_ORIGIN)
  }

  fun isTrustedManifestUrl(rawUrl: String?): Boolean {
    val clean = rawUrl?.trim().orEmpty()
    if (!clean.startsWith("https://")) return false
    if (!isTrustedWebUrl(clean)) return false
    val path = runCatching { URI(clean).path }.getOrNull() ?: return false
    return path == "/ui-manifest.json"
  }

  fun isAllowedExternalUrl(rawUrl: String?): Boolean {
    val clean = rawUrl?.trim().orEmpty()
    if (clean.isEmpty() || clean.length > 4096) return false
    return try {
      val uri = URI(clean)
      val scheme = uri.scheme?.lowercase(Locale.ROOT) ?: return false
      when (scheme) {
        "https" -> !uri.host.isNullOrBlank()
        "mailto" -> !uri.schemeSpecificPart.isNullOrBlank()
        else -> false
      }
    } catch (_: Exception) {
      false
    }
  }

  fun isAllowedDeepLink(rawUrl: String?): Boolean {
    val clean = rawUrl?.trim().orEmpty()
    if (clean.isEmpty() || clean.length > 2048) return false
    return try {
      val uri = URI(clean)
      val scheme = uri.scheme?.lowercase(Locale.ROOT) ?: return false
      when (scheme) {
        "chatocong" -> uri.host?.lowercase(Locale.ROOT) in SAFE_DEEP_LINK_HOSTS
        "https" -> isTrustedWebUrl(clean)
        else -> false
      }
    } catch (_: Exception) {
      false
    }
  }

  fun isNativeFallbackDeepLink(rawUrl: String?): Boolean {
    val clean = rawUrl?.trim().orEmpty()
    return try {
      val uri = URI(clean)
      uri.scheme.equals("chatocong", ignoreCase = true) && uri.host.equals("native", ignoreCase = true)
    } catch (_: Exception) {
      false
    }
  }

  fun isValidUiVersion(version: String?): Boolean {
    val clean = version?.trim().orEmpty()
    return UI_VERSION_REGEX.matches(clean)
  }

  fun isSafeRelativeAssetPath(rawPath: String?): Boolean {
    val clean = rawPath?.trim().orEmpty()
    if (clean.isEmpty() || clean.length > 256) return false
    if (clean.startsWith("/") || clean.startsWith("\\") || clean.contains('\u0000')) return false
    if (clean.contains('\\') || clean.contains("..") || clean.contains(':')) return false
    val segments = clean.split('/')
    return segments.all { seg -> seg.isNotEmpty() && seg != "." && seg != ".." }
  }

  fun sanitizeDownloadFileName(rawName: String?, fallback: String = "chat-ocong-file.txt"): String {
    val base = rawName?.substringAfterLast('/')?.substringAfterLast('\\')?.trim().orEmpty()
    val cleaned = base.replace(Regex("[^a-zA-Z0-9._ -]"), "_").trim().trimStart('.')
    return if (cleaned.isNotEmpty()) cleaned.take(120) else fallback
  }

  fun isSafeWebStorageKey(rawKey: String?): Boolean {
    val clean = rawKey?.trim().orEmpty()
    if (!SAFE_STORAGE_KEY_REGEX.matches(clean)) return false
    return !BLOCKED_STORAGE_KEY_REGEX.containsMatchIn(clean)
  }

  fun isWhitelistedBridgeMethod(method: String?): Boolean {
    return method?.trim() in HybridConfig.WHITELISTED_BRIDGE_METHODS
  }

  fun guessMimeType(relativePath: String): String {
    val lower = relativePath.lowercase(Locale.ROOT)
    return when {
      lower.endsWith(".html") || lower.endsWith(".htm") -> "text/html"
      lower.endsWith(".css") -> "text/css"
      lower.endsWith(".js") || lower.endsWith(".mjs") -> "application/javascript"
      lower.endsWith(".json") -> "application/json"
      lower.endsWith(".svg") -> "image/svg+xml"
      lower.endsWith(".png") -> "image/png"
      lower.endsWith(".jpg") || lower.endsWith(".jpeg") -> "image/jpeg"
      lower.endsWith(".webp") -> "image/webp"
      lower.endsWith(".gif") -> "image/gif"
      lower.endsWith(".ico") -> "image/x-icon"
      lower.endsWith(".woff") -> "font/woff"
      lower.endsWith(".woff2") -> "font/woff2"
      lower.endsWith(".ttf") -> "font/ttf"
      lower.endsWith(".txt") -> "text/plain"
      lower.endsWith(".webmanifest") -> "application/manifest+json"
      else -> "application/octet-stream"
    }
  }

  fun isTextMimeType(mimeType: String): Boolean {
    return mimeType.startsWith("text/") ||
      mimeType == "application/javascript" ||
      mimeType == "application/json" ||
      mimeType == "image/svg+xml" ||
      mimeType == "application/manifest+json"
  }
}
