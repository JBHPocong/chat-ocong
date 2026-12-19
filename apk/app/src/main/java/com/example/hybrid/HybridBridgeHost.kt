package com.example.hybrid

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Handler
import android.os.Looper
import android.webkit.JavascriptInterface
import android.webkit.WebView
import com.example.BuildConfig
import com.example.core.auth.GoogleCredentialHelper
import com.example.core.auth.GoogleCredentialPickResult
import com.example.core.media.MediaAttachmentHelper
import com.example.core.network.ApiConfig
import com.example.core.network.NetworkClient
import com.example.core.network.UserDto
import com.example.data.local.SafProjectManager
import com.example.data.local.SessionDataStore
import com.example.data.repository.AuthCallResult
import com.example.data.repository.AuthRepository
import com.example.data.repository.GoogleSignInResult
import com.example.data.repository.LocalProjectRepository
import com.example.ui.update.AppUpdateViewModel
import com.example.ui.workspace.executeWorkspaceTerminalCommand
import java.security.SecureRandom
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject

interface HybridHostUiDelegate {
  fun requestCameraCapture(mode: String, onResult: (Uri?, String?, String?) -> Unit)

  fun requestPhotoPicker(multiple: Boolean, mediaType: String, onResult: (List<Uri>) -> Unit)

  fun requestFilePicker(multiple: Boolean, accept: String, onResult: (List<Uri>) -> Unit)

  fun requestOpenDirectoryTree(onResult: (Uri?) -> Unit)

  fun requestVoiceStart(locale: String, onPermissionResult: (Boolean) -> Unit)

  fun requestVoiceStop()

  fun requestVoiceCancel()

  fun isVoiceAvailable(): Boolean

  fun requestNotificationPermission(onResult: (Boolean) -> Unit)

  fun onThemeChanged(theme: String)

  fun onUiReady(uiVersion: String)

  fun onApplyUiUpdate()

  fun onCheckUiUpdate(onDone: (UiUpdateCheckResult) -> Unit)

  fun onOpenNativeFallback(openLocalWorkspace: Boolean)

  fun onBackHandled(requestId: String, handled: Boolean)

  fun onPreviewFullscreenChanged(active: Boolean)

  fun onInstallApkUpdate()

  fun isForegrounded(): Boolean

  fun getUiSource(): UiSource

  fun getActivityContext(): Context
}

/**
 * Pure request envelope parser/validator (unit-testable on JVM).
 */
object HybridBridgeValidator {
  data class ValidatedEnvelope(
    val id: String,
    val method: String,
    val params: JSONObject,
  )

  fun parseAndValidate(
    rawMessage: String?,
    expectedNonce: String,
    currentMainFrameUrl: String?,
    allowDebugLocalhost: Boolean = false,
  ): Result<ValidatedEnvelope> =
    runCatching {
      require(!rawMessage.isNullOrBlank()) { "Pesan bridge kosong." }
      require(rawMessage.length <= HybridConfig.MAX_BRIDGE_PAYLOAD_BYTES) {
        "Payload bridge melebihi batas maksimal."
      }
      require(expectedNonce.length >= 32) { "Handshake nonce tidak aktif." }
      require(TrustedOriginGuard.isTrustedWebUrl(currentMainFrameUrl, allowDebugLocalhost)) {
        "Origin halaman tidak diizinkan mengakses native bridge."
      }
      val obj = JSONObject(rawMessage)
      val id = obj.optString("id", "").trim()
      require(id.isNotEmpty() && id.length <= 80 && ID_REGEX.matches(id)) { "ID RPC bridge tidak valid." }
      val nonce = obj.optString("nonce", "").trim()
      require(constantTimeEquals(nonce, expectedNonce)) { "Nonce keamanan bridge tidak cocok." }
      val method = obj.optString("method", "").trim()
      require(TrustedOriginGuard.isWhitelistedBridgeMethod(method)) {
        "Method bridge tidak terdaftar pada whitelist: $method"
      }
      val params = obj.optJSONObject("params") ?: JSONObject()
      ValidatedEnvelope(id = id, method = method, params = params)
    }

  private fun constantTimeEquals(a: String, b: String): Boolean {
    if (a.length != b.length) return false
    var diff = 0
    for (i in a.indices) {
      diff = diff or (a[i].code xor b[i].code)
    }
    return diff == 0
  }

  private val ID_REGEX = Regex("^[a-zA-Z0-9._-]+$")
}

class HybridBridgeHost(
  private val context: Context,
  private val scope: CoroutineScope,
  private val secureVault: HybridSecureVault,
  private val sessionDataStore: SessionDataStore,
  private val networkClient: NetworkClient,
  private val authRepository: AuthRepository,
  private val localProjectRepository: LocalProjectRepository,
  private val remoteUiUpdateManager: RemoteUiUpdateManager,
  private val appUpdateViewModel: AppUpdateViewModel,
  private val uiDelegate: HybridHostUiDelegate,
) {
  private val mainHandler = Handler(Looper.getMainLooper())
  private val secureRandom = SecureRandom()

  @Volatile
  private var webViewRef: WebView? = null

  @Volatile
  private var sessionNonce: String = generateNonce()

  @Volatile
  private var pendingGoogleLinkToken: String? = null

  @Volatile
  private var pendingGoogleLinkEmail: String? = null

  @Volatile
  private var activeUserId: Long = 0L

  fun attachWebView(webView: WebView) {
    webViewRef = webView
  }

  fun detachWebView() {
    webViewRef = null
  }

  fun rotateNonce(): String {
    val next = generateNonce()
    sessionNonce = next
    return next
  }

  fun currentNonce(): String = sessionNonce

  private fun generateNonce(): String {
    val bytes = ByteArray(32)
    secureRandom.nextBytes(bytes)
    val sb = StringBuilder(64)
    for (b in bytes) {
      val v = b.toInt() and 0xFF
      if (v < 16) sb.append('0')
      sb.append(v.toString(16))
    }
    return sb.toString()
  }

  fun injectRuntimeFlag(webView: WebView) {
    mainHandler.post {
      if (TrustedOriginGuard.isTrustedWebUrl(webView.url, BuildConfig.DEBUG)) {
        webView.evaluateJavascript("window.__OCONG_NATIVE_RUNTIME__ = true;", null)
      }
    }
  }

  fun injectHandshake(webView: WebView, isDarkTheme: Boolean) {
    val nonce = sessionNonce
    val payload =
      JSONObject()
        .put("nonce", nonce)
        .put("platform", HybridConfig.HYBRID_PLATFORM_ID)
        .put("nativeVersionCode", BuildConfig.VERSION_CODE)
        .put("nativeVersionName", BuildConfig.VERSION_NAME)
        .put("uiVersion", remoteUiUpdateManager.getEffectiveUiVersion())
        .put("apiVersion", HybridConfig.BACKEND_API_VERSION)
        .put("featureCompatVersion", HybridConfig.FEATURE_COMPAT_VERSION)
        .put("capabilities", JSONArray(HybridConfig.SUPPORTED_CAPABILITIES))
        .put("webOrigin", HybridConfig.OFFICIAL_WEB_ORIGIN)
        .put("apiBaseUrl", HybridConfig.OFFICIAL_API_ORIGIN)
        .put("uiSource", uiDelegate.getUiSource().wireValue)
        .put("isDarkTheme", isDarkTheme)
    val script =
      "if (typeof window.__OCONG_NATIVE_HANDSHAKE__ === 'function') { window.__OCONG_NATIVE_HANDSHAKE__(${encodeJsonForJs(payload)}); }"
    mainHandler.post {
      if (TrustedOriginGuard.isTrustedWebUrl(webView.url, BuildConfig.DEBUG)) {
        webView.evaluateJavascript(script, null)
      }
    }
  }

  fun emitEvent(eventName: String, data: JSONObject = JSONObject()) {
    val envelope =
      JSONObject()
        .put("type", "event")
        .put("nonce", sessionNonce)
        .put("event", eventName)
        .put("data", data)
    dispatchEnvelope(envelope)
  }

  private fun sendSuccess(id: String, data: Any? = JSONObject().put("ok", true)) {
    val envelope =
      JSONObject()
        .put("type", "response")
        .put("nonce", sessionNonce)
        .put("id", id)
        .put("ok", true)
        .put("data", data ?: JSONObject.NULL)
    dispatchEnvelope(envelope)
  }

  private fun sendError(
    id: String,
    message: String,
    code: String = "NATIVE_ERROR",
    includeNonce: Boolean = true,
  ) {
    val envelope =
      JSONObject()
        .put("type", "response")
        .put("id", id)
        .put("ok", false)
        .put("code", code)
        .put("error", message.take(300))
    if (includeNonce) {
      envelope.put("nonce", sessionNonce)
    }
    dispatchEnvelope(envelope)
  }

  private fun encodeJsonForJs(obj: JSONObject): String =
    obj.toString()
      .replace("\u2028", "\\u2028")
      .replace("\u2029", "\\u2029")

  private suspend fun isOwnedProject(projectId: String): Boolean {
    if (projectId.isBlank()) return false
    return localProjectRepository.observeProjectsByOwner(activeUserId).first().any { it.id == projectId }
  }

  private fun dispatchEnvelope(envelope: JSONObject) {
    val wv = webViewRef ?: return
    val js = "if (typeof window.__ocongReceiveNativeMessage === 'function') { window.__ocongReceiveNativeMessage(${encodeJsonForJs(envelope)}); }"
    mainHandler.post {
      if (TrustedOriginGuard.isTrustedWebUrl(wv.url, BuildConfig.DEBUG)) {
        wv.evaluateJavascript(js, null)
      }
    }
  }

  @JavascriptInterface
  fun postMessage(rawMessage: String?) {
    // Always inspect webView.url on the main thread to prevent TOCTOU/cross-origin bypass.
    mainHandler.post {
      val wv = webViewRef ?: return@post
      val currentUrl = wv.url
      if (rawMessage != null && rawMessage.length > HybridConfig.MAX_BRIDGE_PAYLOAD_BYTES) {
        return@post
      }
      val validated =
        HybridBridgeValidator.parseAndValidate(
          rawMessage = rawMessage,
          expectedNonce = sessionNonce,
          currentMainFrameUrl = currentUrl,
          allowDebugLocalhost = BuildConfig.DEBUG,
        ).getOrElse { err ->
          val maybeId =
            if (rawMessage != null && rawMessage.length <= 65_536) {
              runCatching { JSONObject(rawMessage).optString("id", "") }.getOrDefault("")
            } else {
              ""
            }
          if (maybeId.isNotBlank() && TrustedOriginGuard.isTrustedWebUrl(currentUrl, BuildConfig.DEBUG)) {
            sendError(
              id = maybeId,
              message = err.message ?: "Permintaan bridge ditolak.",
              code = "SECURITY_REJECTED",
              includeNonce = false,
            )
          }
          return@post
        }
      handleMethod(validated.id, validated.method, validated.params)
    }
  }

  private fun handleMethod(id: String, method: String, params: JSONObject) {
    when (method) {
      "camera.capture" -> {
        val mode = if (params.optString("mode") == "video") "video" else "photo"
        uiDelegate.requestCameraCapture(mode) { uri, errMsg, errCode ->
          if (errMsg != null) {
            sendError(id, errMsg, errCode ?: "CAMERA_ERROR")
          } else if (uri == null) {
            sendSuccess(id, JSONObject().put("cancelled", true))
          } else {
            scope.launch(Dispatchers.IO) {
              val json = HybridUriReader.readAsBridgeFileJson(context, uri)
              if (json == null) {
                sendError(id, "Gagal membaca hasil kamera atau ukuran file melebihi 16 MB.", "FILE_TOO_LARGE")
              } else {
                sendSuccess(id, json)
              }
            }
          }
        }
      }

      "photoPicker.pick" -> {
        val multiple = params.optBoolean("multiple", false)
        val mediaType = params.optString("mediaType", "image")
        uiDelegate.requestPhotoPicker(multiple, mediaType) { uris ->
          readUrisAndReply(id, uris)
        }
      }

      "filePicker.pick" -> {
        val multiple = params.optBoolean("multiple", false)
        val accept = params.optString("accept", "*/*").take(120)
        uiDelegate.requestFilePicker(multiple, accept) { uris ->
          readUrisAndReply(id, uris)
        }
      }

      "voice.isAvailable" -> {
        sendSuccess(id, JSONObject().put("available", uiDelegate.isVoiceAvailable()))
      }

      "voice.start" -> {
        val locale = params.optString("locale", "id-ID").take(24)
        uiDelegate.requestVoiceStart(locale) { granted ->
          if (granted) sendSuccess(id, JSONObject().put("ok", true))
          else sendError(id, "Izin mikrofon diperlukan untuk input suara.", "PERMISSION_DENIED")
        }
      }

      "voice.stop" -> {
        uiDelegate.requestVoiceStop()
        sendSuccess(id)
      }

      "voice.cancel" -> {
        uiDelegate.requestVoiceCancel()
        sendSuccess(id)
      }

      "localWorkspace.listProjects" -> {
        scope.launch(Dispatchers.IO) {
          val projects = localProjectRepository.observeProjectsByOwner(activeUserId).first()
          val arr = JSONArray()
          for (p in projects) {
            val fileCount = runCatching { localProjectRepository.observeFiles(p.id).first().size }.getOrDefault(0)
            val isSaf = p.storageMode == "SAF" && !p.safTreeUri.isNullOrBlank()
            val hasSafPerm = if (isSaf) SafProjectManager.hasPersistedReadWritePermission(context, p.safTreeUri) else false
            arr.put(
              JSONObject()
                .put("id", p.id)
                .put("name", p.name)
                .put("description", p.description)
                .put("template", p.template)
                .put("entryFile", p.entryFile)
                .put("updatedAt", p.updatedAt)
                .put("storageMode", p.storageMode)
                .put("fileCount", fileCount)
                .put("safLinked", isSaf)
                .put("safPermissionMissing", isSaf && !hasSafPerm),
            )
          }
          sendSuccess(id, JSONObject().put("projects", arr))
        }
      }

      "localWorkspace.createProject" -> {
        val name = params.optString("name", "").trim().take(80)
        val template = params.optString("template", "web").trim().take(32)
        scope.launch(Dispatchers.IO) {
          localProjectRepository.createProject(
            name = name.ifBlank { "Project Lokal Baru" },
            description = "",
            template = template.ifBlank { "web" },
            ownerUserId = activeUserId,
          ).onSuccess { p ->
            sendSuccess(id, JSONObject().put("id", p.id).put("name", p.name).put("entryFile", p.entryFile))
          }.onFailure { err ->
            sendError(id, err.message ?: "Gagal membuat project lokal.")
          }
        }
      }

      "localWorkspace.renameProject" -> {
        val projectId = params.optString("projectId", "").trim()
        val name = params.optString("name", "").trim().take(80)
        if (projectId.isEmpty() || name.length < 2) {
          sendError(id, "projectId dan nama proyek minimal 2 karakter wajib diisi.", "INVALID_PARAMS")
          return
        }
        scope.launch(Dispatchers.IO) {
          if (!isOwnedProject(projectId)) {
            sendError(id, "Project lokal tidak ditemukan atau akses ditolak.", "FORBIDDEN")
            return@launch
          }
          localProjectRepository.updateProjectMeta(projectId = projectId, name = name)
            .onSuccess { p -> sendSuccess(id, JSONObject().put("id", p.id).put("name", p.name)) }
            .onFailure { sendError(id, it.message ?: "Gagal mengubah nama project lokal.") }
        }
      }

      "localWorkspace.setEntryFile" -> {
        val projectId = params.optString("projectId", "").trim()
        val entryFile = params.optString("entryFile", "").trim()
        if (projectId.isEmpty() || !TrustedOriginGuard.isSafeRelativeAssetPath(entryFile)) {
          sendError(id, "Parameter projectId/entryFile tidak valid.", "INVALID_PARAMS")
          return
        }
        scope.launch(Dispatchers.IO) {
          if (!isOwnedProject(projectId)) {
            sendError(id, "Project lokal tidak ditemukan atau akses ditolak.", "FORBIDDEN")
            return@launch
          }
          localProjectRepository.updateProjectMeta(projectId = projectId, entryFile = entryFile)
            .onSuccess { p -> sendSuccess(id, JSONObject().put("id", p.id).put("entryFile", p.entryFile)) }
            .onFailure { sendError(id, it.message ?: "Gagal mengubah entry file lokal.") }
        }
      }

      "localWorkspace.deleteProject" -> {
        val projectId = params.optString("projectId", "").trim()
        if (projectId.isEmpty()) {
          sendError(id, "projectId wajib diisi.", "INVALID_PARAMS")
          return
        }
        scope.launch(Dispatchers.IO) {
          if (!isOwnedProject(projectId)) {
            sendError(id, "Project lokal tidak ditemukan atau akses ditolak.", "FORBIDDEN")
            return@launch
          }
          localProjectRepository.deleteProject(projectId)
            .onSuccess { sendSuccess(id) }
            .onFailure { sendError(id, it.message ?: "Gagal menghapus project lokal.") }
        }
      }

      "localWorkspace.listFiles" -> {
        val projectId = params.optString("projectId", "").trim()
        scope.launch(Dispatchers.IO) {
          if (!isOwnedProject(projectId)) {
            sendError(id, "Project lokal tidak ditemukan atau akses ditolak.", "FORBIDDEN")
            return@launch
          }
          val files = localProjectRepository.observeFiles(projectId).first()
          val arr = JSONArray()
          for (f in files) {
            arr.put(
              JSONObject()
                .put("id", f.id)
                .put("path", f.relativePath)
                .put("language", f.language)
                .put("sizeBytes", f.sizeBytes)
                .put("updatedAt", f.updatedAt),
            )
          }
          sendSuccess(id, JSONObject().put("files", arr))
        }
      }

      "localWorkspace.readFile" -> {
        val projectId = params.optString("projectId", "").trim()
        val relPath = params.optString("path", "").trim()
        if (projectId.isEmpty() || !TrustedOriginGuard.isSafeRelativeAssetPath(relPath)) {
          sendError(id, "Parameter projectId/path tidak valid.", "INVALID_PARAMS")
          return
        }
        scope.launch(Dispatchers.IO) {
          if (!isOwnedProject(projectId)) {
            sendError(id, "Project lokal tidak ditemukan atau akses ditolak.", "FORBIDDEN")
            return@launch
          }
          runCatching { localProjectRepository.readFileContent(projectId, relPath) }
            .onSuccess { content -> sendSuccess(id, JSONObject().put("path", relPath).put("content", content)) }
            .onFailure { sendError(id, it.message ?: "Gagal membaca file lokal.") }
        }
      }

      "localWorkspace.createFile" -> {
        val projectId = params.optString("projectId", "").trim()
        val relPath = params.optString("path", "").trim()
        val content = params.optString("content", "")
        if (projectId.isEmpty() || !TrustedOriginGuard.isSafeRelativeAssetPath(relPath)) {
          sendError(id, "Parameter projectId/path tidak valid.", "INVALID_PARAMS")
          return
        }
        scope.launch(Dispatchers.IO) {
          if (!isOwnedProject(projectId)) {
            sendError(id, "Project lokal tidak ditemukan atau akses ditolak.", "FORBIDDEN")
            return@launch
          }
          localProjectRepository.createFile(projectId, relPath, content)
            .onSuccess { f -> sendSuccess(id, JSONObject().put("id", f.id).put("path", f.relativePath)) }
            .onFailure { sendError(id, it.message ?: "Gagal membuat file lokal.") }
        }
      }

      "localWorkspace.saveFile" -> {
        val projectId = params.optString("projectId", "").trim()
        val relPath = params.optString("path", "").trim()
        val content = params.optString("content", "")
        if (projectId.isEmpty() || !TrustedOriginGuard.isSafeRelativeAssetPath(relPath)) {
          sendError(id, "Parameter projectId/path tidak valid.", "INVALID_PARAMS")
          return
        }
        scope.launch(Dispatchers.IO) {
          if (!isOwnedProject(projectId)) {
            sendError(id, "Project lokal tidak ditemukan atau akses ditolak.", "FORBIDDEN")
            return@launch
          }
          val files = localProjectRepository.observeFiles(projectId).first()
          val match = files.firstOrNull { it.relativePath == relPath }
          if (match != null) {
            localProjectRepository.saveFileContent(projectId, match.id, content)
              .onSuccess { sendSuccess(id, JSONObject().put("id", match.id).put("path", relPath)) }
              .onFailure { sendError(id, it.message ?: "Gagal menyimpan file lokal.") }
          } else {
            localProjectRepository.createFile(projectId, relPath, content)
              .onSuccess { f -> sendSuccess(id, JSONObject().put("id", f.id).put("path", f.relativePath)) }
              .onFailure { sendError(id, it.message ?: "Gagal membuat file lokal.") }
          }
        }
      }

      "localWorkspace.deleteFile" -> {
        val projectId = params.optString("projectId", "").trim()
        val relPath = params.optString("path", "").trim()
        if (projectId.isEmpty() || !TrustedOriginGuard.isSafeRelativeAssetPath(relPath)) {
          sendError(id, "Parameter projectId/path tidak valid.", "INVALID_PARAMS")
          return
        }
        scope.launch(Dispatchers.IO) {
          if (!isOwnedProject(projectId)) {
            sendError(id, "Project lokal tidak ditemukan atau akses ditolak.", "FORBIDDEN")
            return@launch
          }
          val files = localProjectRepository.observeFiles(projectId).first()
          val match = files.firstOrNull { it.relativePath == relPath }
          if (match == null) {
            sendError(id, "File tidak ditemukan.", "NOT_FOUND")
          } else {
            localProjectRepository.deleteFile(projectId, match.id)
              .onSuccess { sendSuccess(id) }
              .onFailure { sendError(id, it.message ?: "Gagal menghapus file lokal.") }
          }
        }
      }

      "localWorkspace.renameFile" -> {
        val projectId = params.optString("projectId", "").trim()
        val oldPath = params.optString("oldPath", "").trim()
        val newPath = params.optString("newPath", "").trim()
        if (projectId.isEmpty() || !TrustedOriginGuard.isSafeRelativeAssetPath(oldPath) || !TrustedOriginGuard.isSafeRelativeAssetPath(newPath)) {
          sendError(id, "Parameter rename file tidak valid.", "INVALID_PARAMS")
          return
        }
        scope.launch(Dispatchers.IO) {
          if (!isOwnedProject(projectId)) {
            sendError(id, "Project lokal tidak ditemukan atau akses ditolak.", "FORBIDDEN")
            return@launch
          }
          val files = localProjectRepository.observeFiles(projectId).first()
          val match = files.firstOrNull { it.relativePath == oldPath }
          if (match == null) {
            sendError(id, "File asal tidak ditemukan.", "NOT_FOUND")
          } else {
            localProjectRepository.renameFile(projectId, match.id, newPath)
              .onSuccess { f -> sendSuccess(id, JSONObject().put("id", f.id).put("path", f.relativePath)) }
              .onFailure { sendError(id, it.message ?: "Gagal mengganti nama file lokal.") }
          }
        }
      }

      "localWorkspace.duplicateFile" -> {
        val projectId = params.optString("projectId", "").trim()
        val relPath = params.optString("path", "").trim()
        val newPath = params.optString("newPath", "").trim()
        if (projectId.isEmpty() || !TrustedOriginGuard.isSafeRelativeAssetPath(relPath) || !TrustedOriginGuard.isSafeRelativeAssetPath(newPath)) {
          sendError(id, "Parameter duplikasi file tidak valid.", "INVALID_PARAMS")
          return
        }
        scope.launch(Dispatchers.IO) {
          if (!isOwnedProject(projectId)) {
            sendError(id, "Project lokal tidak ditemukan atau akses ditolak.", "FORBIDDEN")
            return@launch
          }
          val files = localProjectRepository.observeFiles(projectId).first()
          val match = files.firstOrNull { it.relativePath == relPath }
          if (match == null) {
            sendError(id, "File sumber tidak ditemukan.", "NOT_FOUND")
          } else {
            localProjectRepository.duplicateFile(projectId, match.id, newPath)
              .onSuccess { f -> sendSuccess(id, JSONObject().put("id", f.id).put("path", f.relativePath)) }
              .onFailure { sendError(id, it.message ?: "Gagal menduplikasi file lokal.") }
          }
        }
      }

      "localWorkspace.renameFolder" -> {
        val projectId = params.optString("projectId", "").trim()
        val oldFolder = params.optString("oldFolder", "").trim()
        val newFolder = params.optString("newFolder", "").trim()
        if (projectId.isEmpty() || !TrustedOriginGuard.isSafeRelativeAssetPath(oldFolder) || !TrustedOriginGuard.isSafeRelativeAssetPath(newFolder)) {
          sendError(id, "Parameter rename folder tidak valid.", "INVALID_PARAMS")
          return
        }
        scope.launch(Dispatchers.IO) {
          if (!isOwnedProject(projectId)) {
            sendError(id, "Project lokal tidak ditemukan atau akses ditolak.", "FORBIDDEN")
            return@launch
          }
          localProjectRepository.renameFolder(projectId, oldFolder, newFolder)
            .onSuccess { updated -> sendSuccess(id, JSONObject().put("count", updated.size)) }
            .onFailure { sendError(id, it.message ?: "Gagal mengganti nama folder lokal.") }
        }
      }

      "localWorkspace.deleteFolder" -> {
        val projectId = params.optString("projectId", "").trim()
        val folderPath = params.optString("folderPath", "").trim()
        if (projectId.isEmpty() || !TrustedOriginGuard.isSafeRelativeAssetPath(folderPath)) {
          sendError(id, "Parameter folderPath tidak valid.", "INVALID_PARAMS")
          return
        }
        scope.launch(Dispatchers.IO) {
          if (!isOwnedProject(projectId)) {
            sendError(id, "Project lokal tidak ditemukan atau akses ditolak.", "FORBIDDEN")
            return@launch
          }
          localProjectRepository.deleteFolder(projectId, folderPath)
            .onSuccess { count -> sendSuccess(id, JSONObject().put("deletedCount", count)) }
            .onFailure { sendError(id, it.message ?: "Gagal menghapus folder lokal.") }
        }
      }

      "localWorkspace.openSafFolder" -> {
        val customName = params.optString("name", "").trim().take(80).ifBlank { null }
        val linkLiveSaf = params.optBoolean("linkLiveSaf", true)
        uiDelegate.requestOpenDirectoryTree { treeUri ->
          if (treeUri == null) {
            sendSuccess(id, JSONObject().put("cancelled", true))
            return@requestOpenDirectoryTree
          }
          scope.launch(Dispatchers.IO) {
            localProjectRepository.importSafDirectoryAsProject(
              treeUri = treeUri,
              ownerUserId = activeUserId,
              customName = customName,
              linkLiveSaf = linkLiveSaf,
            ).onSuccess { p ->
              val fileCount = runCatching { localProjectRepository.observeFiles(p.id).first().size }.getOrDefault(0)
              sendSuccess(
                id,
                JSONObject()
                  .put("cancelled", false)
                  .put("id", p.id)
                  .put("name", p.name)
                  .put("entryFile", p.entryFile)
                  .put("storageMode", p.storageMode)
                  .put("fileCount", fileCount)
                  .put("safLinked", p.storageMode == "SAF"),
              )
            }.onFailure { err ->
              sendError(id, err.message ?: "Gagal membuka folder perangkat (SAF).")
            }
          }
        }
      }

      "localWorkspace.relinkSafFolder" -> {
        val projectId = params.optString("projectId", "").trim()
        if (projectId.isEmpty()) {
          sendError(id, "projectId wajib diisi.", "INVALID_PARAMS")
          return
        }
        uiDelegate.requestOpenDirectoryTree { treeUri ->
          if (treeUri == null) {
            sendSuccess(id, JSONObject().put("cancelled", true))
            return@requestOpenDirectoryTree
          }
          scope.launch(Dispatchers.IO) {
            if (!isOwnedProject(projectId)) {
              sendError(id, "Project lokal tidak ditemukan atau akses ditolak.", "FORBIDDEN")
              return@launch
            }
            localProjectRepository.relinkSafPermission(projectId, treeUri)
              .onSuccess { p ->
                sendSuccess(
                  id,
                  JSONObject()
                    .put("cancelled", false)
                    .put("id", p.id)
                    .put("name", p.name)
                    .put("storageMode", p.storageMode)
                    .put("safLinked", true)
                    .put("safPermissionMissing", false),
                )
              }
              .onFailure { sendError(id, it.message ?: "Gagal menautkan ulang izin folder perangkat.") }
          }
        }
      }

      "localWorkspace.syncFromSaf" -> {
        val projectId = params.optString("projectId", "").trim()
        if (projectId.isEmpty()) {
          sendError(id, "projectId wajib diisi.", "INVALID_PARAMS")
          return
        }
        scope.launch(Dispatchers.IO) {
          if (!isOwnedProject(projectId)) {
            sendError(id, "Project lokal tidak ditemukan atau akses ditolak.", "FORBIDDEN")
            return@launch
          }
          localProjectRepository.syncProjectFromSaf(projectId)
            .onSuccess { count -> sendSuccess(id, JSONObject().put("syncedCount", count)) }
            .onFailure { sendError(id, it.message ?: "Gagal menyinkronkan file dari folder perangkat.") }
        }
      }

      "localWorkspace.exportToSafFolder" -> {
        val projectId = params.optString("projectId", "").trim()
        if (projectId.isEmpty()) {
          sendError(id, "projectId wajib diisi.", "INVALID_PARAMS")
          return
        }
        uiDelegate.requestOpenDirectoryTree { treeUri ->
          if (treeUri == null) {
            sendSuccess(id, JSONObject().put("cancelled", true))
            return@requestOpenDirectoryTree
          }
          scope.launch(Dispatchers.IO) {
            if (!isOwnedProject(projectId)) {
              sendError(id, "Project lokal tidak ditemukan atau akses ditolak.", "FORBIDDEN")
              return@launch
            }
            localProjectRepository.exportProjectToSafTree(projectId, treeUri)
              .onSuccess { count -> sendSuccess(id, JSONObject().put("cancelled", false).put("exportedCount", count)) }
              .onFailure { sendError(id, it.message ?: "Gagal mengekspor project ke folder perangkat.") }
          }
        }
      }

      "localWorkspace.exportZip" -> {
        val projectId = params.optString("projectId", "").trim()
        scope.launch(Dispatchers.IO) {
          if (!isOwnedProject(projectId)) {
            sendError(id, "Project lokal tidak ditemukan atau akses ditolak.", "FORBIDDEN")
            return@launch
          }
          localProjectRepository.exportProjectZip(projectId)
            .onSuccess { uri ->
              val fileJson = HybridUriReader.readAsBridgeFileJson(context, uri)
              if (fileJson != null) {
                val saved =
                  HybridDownloadHelper.saveBase64ToDownloads(
                    context = context,
                    rawFilename = fileJson.optString("name", "local-project.zip"),
                    rawMimeType = "application/zip",
                    base64Data = fileJson.optString("dataBase64", ""),
                  ).getOrNull()
                sendSuccess(
                  id,
                  JSONObject()
                    .put("ok", true)
                    .put("filename", saved?.filename ?: fileJson.optString("name"))
                    .put("location", saved?.locationLabel ?: ""),
                )
              } else {
                sendError(id, "Gagal membaca arsip ZIP lokal.")
              }
            }
            .onFailure { sendError(id, it.message ?: "Gagal mengekspor ZIP project lokal.") }
        }
      }

      "localWorkspace.openNative", "terminal.openNative" -> {
        uiDelegate.onOpenNativeFallback(openLocalWorkspace = true)
        sendSuccess(id)
      }

      "terminal.execute" -> {
        val projectId = params.optString("projectId", "").trim()
        val command = params.optString("command", "").trim().take(400)
        if (command.isEmpty()) {
          sendError(id, "Perintah terminal kosong.", "INVALID_PARAMS")
          return
        }
        scope.launch(Dispatchers.IO) {
          val projects = localProjectRepository.observeProjectsByOwner(activeUserId).first()
          if (projectId.isNotEmpty() && projects.none { it.id == projectId }) {
            sendError(id, "Project lokal tidak ditemukan atau akses ditolak.", "FORBIDDEN")
            return@launch
          }
          val project = if (projectId.isNotEmpty()) projects.firstOrNull { it.id == projectId } else projects.firstOrNull()
          val files =
            if (project != null) localProjectRepository.observeFiles(project.id).first().map { it.relativePath }
            else emptyList()
          val logs = JSONArray()
          var cleared = false
          var triggerPreview = false
          executeWorkspaceTerminalCommand(
            rawCommand = command,
            projectName = project?.name ?: "local",
            entryFilePath = project?.entryFile ?: "index.html",
            filePaths = files,
            onRunPreview = { triggerPreview = true },
            onSelectEntryFile = {},
            onLogMessage = { level, message ->
              logs.put(JSONObject().put("level", level).put("message", message))
            },
            onClearLogs = { cleared = true },
          )
          sendSuccess(
            id,
            JSONObject()
              .put("logs", logs)
              .put("cleared", cleared)
              .put("runPreview", triggerPreview),
          )
        }
      }

      "secureStorage.set" -> {
        val key = params.optString("key", "")
        val value = params.optString("value", "")
        if (!TrustedOriginGuard.isSafeWebStorageKey(key)) {
          sendError(id, "Kunci penyimpanan ditolak demi keamanan (jangan simpan token/secret).", "FORBIDDEN_KEY")
          return
        }
        val ok = secureVault.putWebValue(key, value)
        if (ok) sendSuccess(id) else sendError(id, "Gagal menyimpan nilai (melebihi batas ukuran).")
      }

      "secureStorage.get" -> {
        val key = params.optString("key", "")
        if (!TrustedOriginGuard.isSafeWebStorageKey(key)) {
          sendError(id, "Kunci penyimpanan ditolak demi keamanan.", "FORBIDDEN_KEY")
          return
        }
        sendSuccess(id, JSONObject().put("value", secureVault.getWebValue(key) ?: JSONObject.NULL))
      }

      "secureStorage.has" -> {
        val key = params.optString("key", "")
        if (!TrustedOriginGuard.isSafeWebStorageKey(key)) {
          sendError(id, "Kunci penyimpanan ditolak demi keamanan.", "FORBIDDEN_KEY")
          return
        }
        sendSuccess(id, JSONObject().put("exists", secureVault.hasWebValue(key)))
      }

      "secureStorage.remove" -> {
        val key = params.optString("key", "")
        if (!TrustedOriginGuard.isSafeWebStorageKey(key)) {
          sendError(id, "Kunci penyimpanan ditolak demi keamanan.", "FORBIDDEN_KEY")
          return
        }
        secureVault.removeWebValue(key)
        sendSuccess(id)
      }

      "notifications.hasPermission" -> {
        sendSuccess(id, JSONObject().put("granted", HybridNotificationHelper.hasPermission(context)))
      }

      "notifications.requestPermission" -> {
        uiDelegate.requestNotificationPermission { granted ->
          sendSuccess(id, JSONObject().put("granted", granted))
        }
      }

      "notifications.show" -> {
        val title = params.optString("title", "Chat Ocong")
        val body = params.optString("body", "")
        val channel = params.optString("channel", "general")
        val deepLink = params.optString("deepLink", "").takeIf { it.isNotBlank() }
        val shown = HybridNotificationHelper.show(context, title, body, channel, deepLink)
        sendSuccess(id, JSONObject().put("shown", shown))
      }

      "clipboard.writeText" -> {
        val text = params.optString("text", "")
        if (text.length > HybridConfig.MAX_CLIPBOARD_CHARS) {
          sendError(id, "Teks clipboard melebihi batas maksimal.", "PAYLOAD_TOO_LARGE")
          return
        }
        val cm = context.getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
        cm.setPrimaryClip(ClipData.newPlainText("Chat Ocong", text))
        sendSuccess(id)
      }

      "clipboard.readText" -> {
        if (!uiDelegate.isForegrounded()) {
          sendError(id, "Akses clipboard hanya diizinkan saat aplikasi aktif di layar.", "FORBIDDEN_BACKGROUND")
          return
        }
        val cm = context.getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
        val text =
          runCatching {
            cm.primaryClip?.takeIf { it.itemCount > 0 }?.getItemAt(0)?.coerceToText(context)?.toString().orEmpty()
          }.getOrDefault("")
        sendSuccess(id, JSONObject().put("text", text.take(HybridConfig.MAX_CLIPBOARD_CHARS)))
      }

      "share.text" -> {
        val title = params.optString("title", "Chat Ocong").take(120)
        val text = params.optString("text", "").take(HybridConfig.MAX_CLIPBOARD_CHARS)
        runCatching {
          MediaAttachmentHelper.shareText(uiDelegate.getActivityContext(), title, text)
          sendSuccess(id)
        }.onFailure {
          sendError(id, it.message ?: "Gagal membuka menu berbagi Android.")
        }
      }

      "auth.prepareSession" -> {
        scope.launch(Dispatchers.IO) {
          val snapshot = sessionDataStore.getSnapshot()
          // Migrate any legacy plaintext DataStore auth token into AndroidKeyStore vault.
          val legacyToken = snapshot.token?.takeIf { it.isNotBlank() }
          if (legacyToken != null) {
            secureVault.saveNativeAuthToken(legacyToken)
            sessionDataStore.updateTokenOnly("")
          }
          val vaultToken = secureVault.getNativeAuthToken()
          val cookieToken = if (vaultToken == null) HybridCookieSync.readSessionTokenInternal() else null
          if (vaultToken != null) {
            networkClient.tokenHolder.token = vaultToken
            HybridCookieSync.setSessionCookie(vaultToken)
          } else if (cookieToken != null) {
            networkClient.tokenHolder.token = cookieToken
          }
          val cachedUserObj =
            secureVault.getCachedUserJson()?.let { runCatching { JSONObject(it) }.getOrNull() }
              ?: snapshot.cachedUser?.let { userDtoToPublicJson(it) }
          cachedUserObj?.optLong("id", 0L)?.takeIf { it > 0L }?.let { activeUserId = it }
          // Never return the raw JWT to JavaScript!
          sendSuccess(
            id,
            JSONObject()
              .put("hasNativeSession", vaultToken != null || cookieToken != null)
              .put("cachedUser", cachedUserObj ?: JSONObject.NULL),
          )
        }
      }

      "auth.getStatus" -> {
        val cachedUserObj = secureVault.getCachedUserJson()?.let { runCatching { JSONObject(it) }.getOrNull() }
        val hasSession =
          secureVault.getNativeAuthToken() != null || HybridCookieSync.readSessionTokenInternal() != null
        sendSuccess(
          id,
          JSONObject()
            .put("hasNativeSession", hasSession)
            .put("user", cachedUserObj ?: JSONObject.NULL),
        )
      }

      "auth.syncSession" -> {
        val userObj = params.optJSONObject("user")
        scope.launch(Dispatchers.IO) {
          if (userObj != null) {
            val safe =
              JSONObject()
                .put("id", userObj.optLong("id", 0L))
                .put("email", userObj.optString("email", "").take(160))
                .put("username", userObj.optString("username", "").take(80))
                .put("plan", userObj.optString("plan", "free").take(24))
                .put("avatarUrl", userObj.optString("avatarUrl", "").take(500))
                .put("isAdminSession", userObj.optBoolean("isAdmin", false))
            activeUserId = safe.optLong("id", 0L)
            secureVault.saveCachedUserJson(safe.toString())
            if (secureVault.getNativeAuthToken() == null) {
              HybridCookieSync.readSessionTokenInternal()?.let { cookieToken ->
                secureVault.saveNativeAuthToken(cookieToken)
                networkClient.tokenHolder.token = cookieToken
              }
            }
          } else {
            activeUserId = 0L
            secureVault.clearCachedUserJson()
          }
          sendSuccess(id)
        }
      }

      "auth.signInWithGoogle" -> {
        val mode = if (params.optString("mode") == "register") "register" else "login"
        val intent = if (params.optString("intent") == "link") "link" else "login"
        handleGoogleSignIn(id, mode, intent)
      }

      "auth.completeGoogleLink" -> {
        val password = params.optString("password", "")
        val linkToken = pendingGoogleLinkToken
        if (linkToken.isNullOrBlank()) {
          sendError(id, "Sesi penautan Google tidak ditemukan atau sudah kedaluwarsa.", "INVALID_STATE")
          return
        }
        scope.launch(Dispatchers.IO) {
          when (val result = authRepository.verifyGoogleLink(linkToken, password)) {
            is AuthCallResult.Success -> {
              pendingGoogleLinkToken = null
              pendingGoogleLinkEmail = null
              persistNativeTokenAsHttpOnlyCookieAndClearPlaintext(result.data)
              sendSuccess(id, JSONObject().put("ok", true).put("user", userDtoToPublicJson(result.data)))
            }
            is AuthCallResult.Failure -> sendError(id, result.message, "LINK_FAILED")
            is AuthCallResult.Blocked ->
              sendSuccess(
                id,
                JSONObject()
                  .put("ok", false)
                  .put("blocked", true)
                  .put("blockedReason", result.reason)
                  .put("email", result.email.orEmpty()),
              )
            is AuthCallResult.RateLimited -> sendError(id, result.message, "RATE_LIMITED")
            is AuthCallResult.SetupRequired -> sendError(id, result.message, "SETUP_REQUIRED")
          }
        }
      }

      "auth.logout" -> {
        pendingGoogleLinkToken = null
        pendingGoogleLinkEmail = null
        activeUserId = 0L
        scope.launch(Dispatchers.IO) {
          secureVault.clearNativeAuthToken()
          secureVault.clearCachedUserJson()
          HybridCookieSync.clearSessionCookies()
          runCatching { authRepository.logout() }
          sendSuccess(id)
        }
      }

      "app.getInfo" -> {
        val updateState = appUpdateViewModel.uiState.value
        sendSuccess(
          id,
          JSONObject()
            .put("platform", HybridConfig.HYBRID_PLATFORM_ID)
            .put("nativeVersionCode", BuildConfig.VERSION_CODE)
            .put("nativeVersionName", BuildConfig.VERSION_NAME)
            .put("uiVersion", remoteUiUpdateManager.getEffectiveUiVersion())
            .put("apiVersion", HybridConfig.BACKEND_API_VERSION)
            .put("featureCompatVersion", HybridConfig.FEATURE_COMPAT_VERSION)
            .put("uiSource", uiDelegate.getUiSource().wireValue)
            .put("pendingUiVersion", remoteUiUpdateManager.getPendingVersion() ?: JSONObject.NULL)
            .put("hasApkUpdate", updateState.availableUpdate != null),
        )
      }

      "app.markUiReady" -> {
        val reported = params.optString("uiVersion", "")
        uiDelegate.onUiReady(reported)
        sendSuccess(id)
      }

      "app.checkUiUpdate" -> {
        uiDelegate.onCheckUiUpdate { result ->
          when (result) {
            is UiUpdateCheckResult.UpToDate ->
              sendSuccess(id, JSONObject().put("status", "up_to_date").put("version", result.version))
            is UiUpdateCheckResult.ReadyToApply ->
              sendSuccess(id, JSONObject().put("status", "ready").put("version", result.version))
            is UiUpdateCheckResult.RequiresApkUpdate ->
              sendSuccess(
                id,
                JSONObject()
                  .put("status", "requires_apk_update")
                  .put("minNativeVersionCode", result.minNativeVersionCode)
                  .put("minNativeVersionName", result.minNativeVersionName)
                  .put("remoteUiVersion", result.remoteUiVersion),
              )
            is UiUpdateCheckResult.Failed -> sendError(id, result.reason, "UPDATE_CHECK_FAILED")
          }
        }
      }

      "app.applyUiUpdate" -> {
        uiDelegate.onApplyUiUpdate()
        sendSuccess(id)
      }

      "app.checkApkUpdate" -> {
        appUpdateViewModel.checkForUpdatesManual()
        sendSuccess(id, JSONObject().put("ok", true))
      }

      "app.installApkUpdate" -> {
        uiDelegate.onInstallApkUpdate()
        sendSuccess(id, JSONObject().put("ok", true))
      }

      "app.openExternalUrl" -> {
        val rawUrl = params.optString("url", "").trim()
        if (!TrustedOriginGuard.isAllowedExternalUrl(rawUrl)) {
          sendError(id, "URL eksternal tidak diizinkan.", "FORBIDDEN_URL")
          return
        }
        runCatching {
          val intent =
            Intent(Intent.ACTION_VIEW, Uri.parse(rawUrl)).apply {
              addCategory(Intent.CATEGORY_BROWSABLE)
              addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
          context.startActivity(intent)
          sendSuccess(id)
        }.onFailure {
          sendError(id, "Tidak ada aplikasi browser untuk membuka tautan ini.")
        }
      }

      "app.downloadBase64" -> {
        val filename = params.optString("filename", "chat-ocong-file.txt")
        val mimeType = params.optString("mimeType", "application/octet-stream")
        val dataBase64 = params.optString("dataBase64", "")
        scope.launch(Dispatchers.IO) {
          HybridDownloadHelper.saveBase64ToDownloads(context, filename, mimeType, dataBase64)
            .onSuccess { saved ->
              HybridNotificationHelper.show(
                context = context,
                title = "Unduhan selesai",
                body = "Disimpan: ${saved.locationLabel}",
                channel = "general",
              )
              sendSuccess(
                id,
                JSONObject()
                  .put("ok", true)
                  .put("filename", saved.filename)
                  .put("size", saved.size)
                  .put("location", saved.locationLabel),
              )
            }
            .onFailure { sendError(id, it.message ?: "Gagal menyimpan file.") }
        }
      }

      "app.setTheme" -> {
        val theme = if (params.optString("theme") == "light") "light" else "dark"
        uiDelegate.onThemeChanged(theme)
        sendSuccess(id)
      }

      "app.setPreviewFullscreen" -> {
        val active = params.optBoolean("active", false)
        uiDelegate.onPreviewFullscreenChanged(active)
        sendSuccess(id, JSONObject().put("active", active))
      }

      "app.openNativeFallback" -> {
        uiDelegate.onOpenNativeFallback(openLocalWorkspace = false)
        sendSuccess(id)
      }

      "app.notifyBackHandled" -> {
        val requestId = params.optString("requestId", "")
        val handled = params.optBoolean("handled", false)
        uiDelegate.onBackHandled(requestId, handled)
        sendSuccess(id)
      }

      else -> sendError(id, "Method bridge tidak dikenali: $method", "UNKNOWN_METHOD")
    }
  }

  private fun readUrisAndReply(id: String, uris: List<Uri>) {
    if (uris.isEmpty()) {
      sendSuccess(id, JSONObject().put("files", JSONArray()))
      return
    }
    scope.launch(Dispatchers.IO) {
      val arr = JSONArray()
      for (uri in uris.take(10)) {
        HybridUriReader.readAsBridgeFileJson(context, uri)?.let { arr.put(it) }
      }
      sendSuccess(id, JSONObject().put("files", arr))
    }
  }

  private fun handleGoogleSignIn(id: String, mode: String, intent: String) {
    scope.launch {
      val pickResult =
        GoogleCredentialHelper.requestGoogleIdToken(
          context = uiDelegate.getActivityContext(),
          serverClientId = ApiConfig.GOOGLE_WEB_CLIENT_ID,
        )
      when (pickResult) {
        is GoogleCredentialPickResult.Cancelled -> {
          sendSuccess(id, JSONObject().put("cancelled", true))
        }
        is GoogleCredentialPickResult.Unavailable -> {
          sendError(id, pickResult.message, "UNAVAILABLE")
        }
        is GoogleCredentialPickResult.Error -> {
          sendError(id, pickResult.message, "GOOGLE_ERROR")
        }
        is GoogleCredentialPickResult.Success -> {
          withContext(Dispatchers.IO) {
            if (intent == "link") {
              val activeToken =
                secureVault.getNativeAuthToken() ?: HybridCookieSync.readSessionTokenInternal()
              if (activeToken != null) networkClient.tokenHolder.token = activeToken
              when (val res = authRepository.linkAccountGoogle(pickResult.idToken)) {
                is AuthCallResult.Success -> {
                  persistNativeTokenAsHttpOnlyCookieAndClearPlaintext(res.data)
                  sendSuccess(
                    id,
                    JSONObject()
                      .put("ok", true)
                      .put("linked", true)
                      .put("user", userDtoToPublicJson(res.data)),
                  )
                }
                is AuthCallResult.Failure -> sendError(id, res.message, "LINK_FAILED")
                is AuthCallResult.Blocked ->
                  sendSuccess(
                    id,
                    JSONObject().put("ok", false).put("blocked", true).put("blockedReason", res.reason),
                  )
                is AuthCallResult.RateLimited -> sendError(id, res.message, "RATE_LIMITED")
                is AuthCallResult.SetupRequired -> sendError(id, res.message, "SETUP_REQUIRED")
              }
            } else {
              when (val res = authRepository.signInWithGoogleIdToken(pickResult.idToken, mode = mode)) {
                is GoogleSignInResult.Authenticated -> {
                  persistNativeTokenAsHttpOnlyCookieAndClearPlaintext(res.user)
                  sendSuccess(
                    id,
                    JSONObject()
                      .put("ok", true)
                      .put("isNewUser", res.isNewUser)
                      .put("user", userDtoToPublicJson(res.user)),
                  )
                }
                is GoogleSignInResult.RequiresLink -> {
                  // Keep linkToken strictly in native memory; never pass it to JavaScript!
                  pendingGoogleLinkToken = res.linkToken
                  pendingGoogleLinkEmail = res.email
                  sendSuccess(
                    id,
                    JSONObject()
                      .put("ok", false)
                      .put("requiresLink", true)
                      .put("email", res.email)
                      .put("googleName", pickResult.displayName.orEmpty())
                      .put("message", res.message),
                  )
                }
                is GoogleSignInResult.Blocked -> {
                  sendSuccess(
                    id,
                    JSONObject()
                      .put("ok", false)
                      .put("blocked", true)
                      .put("blockedReason", res.reason)
                      .put("email", res.email.orEmpty()),
                  )
                }
                is GoogleSignInResult.Failure -> {
                  sendError(id, res.message, "GOOGLE_AUTH_FAILED")
                }
              }
            }
          }
        }
      }
    }
  }

  private suspend fun persistNativeTokenAsHttpOnlyCookieAndClearPlaintext(user: UserDto) {
    val snapshot = sessionDataStore.getSnapshot()
    val token = networkClient.tokenHolder.token?.takeIf { it.isNotBlank() } ?: snapshot.token?.takeIf { it.isNotBlank() }
    if (token != null) {
      secureVault.saveNativeAuthToken(token)
      networkClient.tokenHolder.token = token
      HybridCookieSync.setSessionCookie(token)
      // Remove plaintext JWT copy from Preferences DataStore once stored in AndroidKeyStore vault.
      sessionDataStore.updateTokenOnly("")
    }
    activeUserId = user.id
    secureVault.saveCachedUserJson(userDtoToPublicJson(user).toString())
  }

  private fun userDtoToPublicJson(user: UserDto): JSONObject {
    return JSONObject()
      .put("id", user.id)
      .put("email", user.email)
      .put("username", user.username ?: JSONObject.NULL)
      .put("plan", user.plan)
      .put("avatarUrl", user.avatarUrl)
      .put("avatar_url", user.avatarUrl)
      .put("authProvider", user.authProvider)
      .put("hasPassword", user.hasPassword)
      .put("hasGoogle", user.hasGoogle)
      .put("premiumBlocked", user.premiumBlocked)
      .put("premiumBlockedReason", user.premiumBlockedReason)
      .put("isAdmin", user.isAdmin)
      .put("isAdminSession", user.isAdminSession)
  }
}
