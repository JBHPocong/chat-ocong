package com.example.hybrid

import android.content.Context
import android.net.Uri
import android.webkit.WebResourceResponse
import com.example.BuildConfig
import java.io.ByteArrayInputStream
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.FileInputStream
import java.io.InputStream
import java.security.MessageDigest
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import okhttp3.OkHttpClient
import okhttp3.Request
import org.json.JSONObject

data class UiManifestFile(
  val path: String,
  val sha256: String,
  val size: Long,
  val contentType: String,
)

data class UiManifest(
  val schemaVersion: Int,
  val origin: String,
  val entry: String,
  val uiVersion: String,
  val apiVersion: String,
  val featureCompatVersion: Int,
  val minNativeVersionCode: Int,
  val minNativeVersionName: String,
  val files: List<UiManifestFile>,
)

data class ResolvedWebAsset(
  val stream: InputStream,
  val mimeType: String,
  val encoding: String?,
  val source: UiSource,
  val version: String,
)

sealed interface UiUpdateCheckResult {
  data class UpToDate(val version: String) : UiUpdateCheckResult

  data class ReadyToApply(val version: String) : UiUpdateCheckResult

  data class RequiresApkUpdate(
    val minNativeVersionCode: Int,
    val minNativeVersionName: String,
    val remoteUiVersion: String,
  ) : UiUpdateCheckResult

  data class Failed(val reason: String) : UiUpdateCheckResult
}

sealed interface IncomingHybridEvent {
  data class DeepLink(val url: String) : IncomingHybridEvent

  data class IncomingShare(
    val subject: String?,
    val text: String?,
    val uris: List<Uri>,
  ) : IncomingHybridEvent
}

/**
 * Pure manifest parsing & SHA-256 verification helpers (testable on JVM without Android runtime).
 */
object RemoteUiManifestVerifier {
  fun parseAndValidate(
    rawJson: String,
    expectedOrigin: String = HybridConfig.OFFICIAL_WEB_ORIGIN,
  ): Result<UiManifest> =
    runCatching {
      val obj = JSONObject(rawJson)
      val schemaVersion = obj.optInt("schemaVersion", 1)
      require(schemaVersion >= 1) { "schemaVersion manifest tidak valid." }

      val origin = obj.optString("origin", "").trim().trimEnd('/')
      val normalizedExpected = TrustedOriginGuard.normalizeOrigin(expectedOrigin)
      val normalizedOrigin = TrustedOriginGuard.normalizeOrigin(origin)
      require(normalizedExpected != null && normalizedOrigin == normalizedExpected) {
        "Origin manifest tidak cocok dengan domain resmi Chat Ocong."
      }

      val uiVersion = obj.optString("uiVersion", "").trim()
      require(TrustedOriginGuard.isValidUiVersion(uiVersion)) { "uiVersion manifest tidak valid." }

      val entry = obj.optString("entry", "index.html").trim()
      require(entry == "index.html") { "Entry point manifest harus index.html." }

      val minNativeCode = obj.optInt("minNativeVersionCode", 0)
      require(minNativeCode >= 0) { "minNativeVersionCode tidak valid." }

      val filesArr = obj.optJSONArray("files") ?: error("Daftar file manifest kosong.")
      require(filesArr.length() in 1..HybridConfig.MAX_MANIFEST_FILES) {
        "Jumlah file manifest di luar batas aman (${filesArr.length()})."
      }

      val files = ArrayList<UiManifestFile>(filesArr.length())
      var totalBytes = 0L
      var hasEntry = false
      val seenPaths = HashSet<String>(filesArr.length())
      for (i in 0 until filesArr.length()) {
        val item = filesArr.getJSONObject(i)
        val relPath = item.optString("path", "").trim()
        require(TrustedOriginGuard.isSafeRelativeAssetPath(relPath)) {
          "Path file manifest tidak aman: $relPath"
        }
        require(seenPaths.add(relPath)) { "Duplikat path file manifest: $relPath" }
        val sha = item.optString("sha256", "").trim().lowercase()
        require(SHA256_REGEX.matches(sha)) { "Checksum SHA-256 tidak valid untuk $relPath" }
        val size = item.optLong("size", -1L)
        require(size in 0L..HybridConfig.MAX_MANIFEST_TOTAL_BYTES) { "Ukuran file tidak valid untuk $relPath" }
        totalBytes += size
        require(totalBytes <= HybridConfig.MAX_MANIFEST_TOTAL_BYTES) {
          "Total ukuran bundle UI melebihi batas aman."
        }
        if (relPath == "index.html") hasEntry = true
        files.add(
          UiManifestFile(
            path = relPath,
            sha256 = sha,
            size = size,
            contentType = item.optString("contentType", "").trim(),
          ),
        )
      }
      require(hasEntry) { "Manifest tidak menyertakan index.html." }

      UiManifest(
        schemaVersion = schemaVersion,
        origin = normalizedExpected,
        entry = entry,
        uiVersion = uiVersion,
        apiVersion = obj.optString("apiVersion", HybridConfig.BACKEND_API_VERSION).trim(),
        featureCompatVersion = obj.optInt("featureCompatVersion", HybridConfig.FEATURE_COMPAT_VERSION),
        minNativeVersionCode = minNativeCode,
        minNativeVersionName = obj.optString("minNativeVersionName", "1.1").trim(),
        files = files,
      )
    }

  fun computeSha256Hex(bytes: ByteArray): String {
    val digest = MessageDigest.getInstance("SHA-256").digest(bytes)
    val sb = StringBuilder(digest.size * 2)
    for (b in digest) {
      val v = b.toInt() and 0xFF
      if (v < 16) sb.append('0')
      sb.append(v.toString(16))
    }
    return sb.toString()
  }

  private val SHA256_REGEX = Regex("^[a-f0-9]{64}$")
}

/**
 * Manages atomic, SHA-256 verified remote Web UI caching, version promotion,
 * mutex-locked background updates, and automatic rollback to the last known-good
 * version or the APK-bundled `assets/web-fallback/` bundle.
 */
class RemoteUiUpdateManager(
  private val context: Context,
  private val okHttpClient: OkHttpClient,
  private val rootDir: File = File(context.applicationContext.filesDir, HybridConfig.UI_STORAGE_ROOT_DIR),
  private val currentNativeVersionCode: Int = BuildConfig.VERSION_CODE,
  private val officialManifestUrl: String = HybridConfig.OFFICIAL_MANIFEST_URL,
  private val officialWebOrigin: String = HybridConfig.OFFICIAL_WEB_ORIGIN,
) {
  private val updateMutex = Mutex()
  private val versionsDir: File = File(rootDir, "versions")
  private val activePointerFile: File = File(rootDir, "active_version.txt")
  private val previousPointerFile: File = File(rootDir, "previous_version.txt")
  private val pendingPointerFile: File = File(rootDir, "pending_version.txt")
  private val bootMarkerFile: File = File(rootDir, "boot_in_progress.txt")

  init {
    rootDir.mkdirs()
    versionsDir.mkdirs()
  }

  fun getActiveVersion(): String? = readPointer(activePointerFile)

  fun getPreviousVersion(): String? = readPointer(previousPointerFile)

  fun getPendingVersion(): String? = readPointer(pendingPointerFile)

  fun getEffectiveUiVersion(): String = getActiveVersion() ?: HybridConfig.BUNDLED_WEB_UI_VERSION

  fun getEffectiveUiSource(): UiSource =
    if (getActiveVersion() != null) UiSource.CACHED_REMOTE else UiSource.BUNDLED_FALLBACK

  fun hasCachedVersion(version: String?): Boolean {
    if (version == null || !TrustedOriginGuard.isValidUiVersion(version)) return false
    val dir = File(versionsDir, version)
    return dir.isDirectory && File(dir, "index.html").isFile
  }

  /**
   * Called at app launch before opening the WebView. If the previously booted
   * remote UI crashed before calling [confirmActiveVersionBooted], rolls back
   * automatically. Otherwise promotes any staged pending version while keeping
   * the previous version intact for rollback.
   */
  fun prepareVersionForLaunch(): String {
    synchronized(this) {
      val crashedVersion = readPointer(bootMarkerFile)
      val currentActive = getActiveVersion()
      if (crashedVersion != null && crashedVersion == currentActive) {
        rollbackLocked()
      }

      val pending = getPendingVersion()
      if (pending != null && hasCachedVersion(pending)) {
        promotePendingLocked(pending)
      }

      val activeAfter = getActiveVersion()
      if (activeAfter != null && hasCachedVersion(activeAfter)) {
        writePointer(bootMarkerFile, activeAfter)
        return activeAfter
      }
      bootMarkerFile.delete()
      return HybridConfig.BUNDLED_WEB_UI_VERSION
    }
  }

  fun applyPendingUpdateNow(): Boolean {
    synchronized(this) {
      val pending = getPendingVersion() ?: return false
      if (!hasCachedVersion(pending)) {
        pendingPointerFile.delete()
        return false
      }
      promotePendingLocked(pending)
      writePointer(bootMarkerFile, pending)
      return true
    }
  }

  fun confirmActiveVersionBooted() {
    synchronized(this) {
      bootMarkerFile.delete()
      pruneOldVersionsLocked()
    }
  }

  fun rollbackToPreviousOrFallback(): String {
    synchronized(this) {
      rollbackLocked()
      return getEffectiveUiVersion()
    }
  }

  private fun promotePendingLocked(pendingVersion: String) {
    val oldActive = getActiveVersion()
    if (oldActive != null && oldActive != pendingVersion && hasCachedVersion(oldActive)) {
      writePointer(previousPointerFile, oldActive)
    }
    writePointer(activePointerFile, pendingVersion)
    pendingPointerFile.delete()
  }

  private fun rollbackLocked() {
    val failed = getActiveVersion()
    val prev = getPreviousVersion()
    bootMarkerFile.delete()
    if (prev != null && prev != failed && hasCachedVersion(prev)) {
      writePointer(activePointerFile, prev)
    } else {
      activePointerFile.delete()
    }
    previousPointerFile.delete()
    if (failed != null && TrustedOriginGuard.isValidUiVersion(failed)) {
      File(versionsDir, failed).deleteRecursively()
    }
  }

  private fun pruneOldVersionsLocked() {
    val keep = setOfNotNull(getActiveVersion(), getPreviousVersion(), getPendingVersion())
    versionsDir.listFiles()?.forEach { child ->
      if (child.isDirectory && child.name !in keep) {
        child.deleteRecursively()
      }
    }
  }

  suspend fun checkAndStageUpdate(): UiUpdateCheckResult =
    withContext(Dispatchers.IO) {
      if (!TrustedOriginGuard.isTrustedManifestUrl(officialManifestUrl)) {
        return@withContext UiUpdateCheckResult.Failed("URL manifest UI tidak berasal dari domain resmi.")
      }
      updateMutex.withLock {
        val manifestBytes =
          downloadBytes(officialManifestUrl, maxBytes = 2L * 1024L * 1024L)
            ?: return@withLock UiUpdateCheckResult.Failed("Gagal mengunduh manifest UI dari server resmi.")
        val manifest =
          RemoteUiManifestVerifier.parseAndValidate(
            String(manifestBytes, Charsets.UTF_8),
            expectedOrigin = officialWebOrigin,
          ).getOrElse { err ->
            return@withLock UiUpdateCheckResult.Failed(err.message ?: "Manifest UI tidak valid.")
          }

        if (manifest.minNativeVersionCode > currentNativeVersionCode) {
          return@withLock UiUpdateCheckResult.RequiresApkUpdate(
            minNativeVersionCode = manifest.minNativeVersionCode,
            minNativeVersionName = manifest.minNativeVersionName,
            remoteUiVersion = manifest.uiVersion,
          )
        }

        val currentVersion = getEffectiveUiVersion()
        if (manifest.uiVersion == currentVersion && (getActiveVersion() != null || currentVersion == HybridConfig.BUNDLED_WEB_UI_VERSION)) {
          return@withLock UiUpdateCheckResult.UpToDate(manifest.uiVersion)
        }
        if (manifest.uiVersion == getPendingVersion() && hasCachedVersion(manifest.uiVersion)) {
          return@withLock UiUpdateCheckResult.ReadyToApply(manifest.uiVersion)
        }

        val targetDir = File(versionsDir, manifest.uiVersion)
        if (hasCachedVersion(manifest.uiVersion) && verifyDirectoryMatchesManifest(targetDir, manifest)) {
          writePointer(pendingPointerFile, manifest.uiVersion)
          return@withLock UiUpdateCheckResult.ReadyToApply(manifest.uiVersion)
        }

        val stagingDir = File(rootDir, "staging_${manifest.uiVersion}_${System.currentTimeMillis()}")
        try {
          stagingDir.mkdirs()
          val baseOrigin = officialWebOrigin.trimEnd('/')
          for (entry in manifest.files) {
            val fileUrl = "$baseOrigin/${entry.path}"
            if (!TrustedOriginGuard.isTrustedWebUrl(fileUrl)) {
              return@withLock UiUpdateCheckResult.Failed("URL file tidak tepercaya: ${entry.path}")
            }
            val data =
              downloadBytes(fileUrl, maxBytes = entry.size.coerceAtMost(HybridConfig.MAX_MANIFEST_TOTAL_BYTES))
                ?: return@withLock UiUpdateCheckResult.Failed("Gagal mengunduh aset UI: ${entry.path}")
            if (data.size.toLong() != entry.size) {
              return@withLock UiUpdateCheckResult.Failed("Ukuran aset tidak cocok untuk ${entry.path}")
            }
            val digest = RemoteUiManifestVerifier.computeSha256Hex(data)
            if (digest != entry.sha256) {
              return@withLock UiUpdateCheckResult.Failed("Verifikasi SHA-256 gagal untuk ${entry.path}")
            }
            val outFile = File(stagingDir, entry.path)
            if (!outFile.canonicalPath.startsWith(stagingDir.canonicalPath + File.separator)) {
              return@withLock UiUpdateCheckResult.Failed("Path keluar dari direktori staging: ${entry.path}")
            }
            outFile.parentFile?.mkdirs()
            outFile.writeBytes(data)
          }
          File(stagingDir, "ui-manifest.json").writeBytes(manifestBytes)

          if (targetDir.exists()) targetDir.deleteRecursively()
          val moved = stagingDir.renameTo(targetDir)
          if (!moved) {
            stagingDir.copyRecursively(targetDir, overwrite = true)
            stagingDir.deleteRecursively()
          }
          writePointer(pendingPointerFile, manifest.uiVersion)
          UiUpdateCheckResult.ReadyToApply(manifest.uiVersion)
        } catch (err: Exception) {
          UiUpdateCheckResult.Failed(err.message ?: "Gagal menyimpan pembaruan UI.")
        } finally {
          if (stagingDir.exists()) {
            stagingDir.deleteRecursively()
          }
        }
      }
    }

  private fun verifyDirectoryMatchesManifest(dir: File, manifest: UiManifest): Boolean {
    return runCatching {
      val baseCanonical = dir.canonicalPath + File.separator
      for (entry in manifest.files) {
        val f = File(dir, entry.path)
        if (!f.canonicalPath.startsWith(baseCanonical) || !f.isFile || f.length() != entry.size) {
          return false
        }
        val sha = RemoteUiManifestVerifier.computeSha256Hex(f.readBytes())
        if (sha != entry.sha256) return false
      }
      true
    }.getOrDefault(false)
  }

  private fun downloadBytes(
    url: String,
    maxBytes: Long = HybridConfig.MAX_MANIFEST_TOTAL_BYTES,
  ): ByteArray? {
    val cap = maxBytes.coerceIn(1L, HybridConfig.MAX_MANIFEST_TOTAL_BYTES)
    return runCatching {
      val req =
        Request.Builder()
          .url(url)
          .header("Cache-Control", "no-cache")
          .get()
          .build()
      okHttpClient.newCall(req).execute().use { resp ->
        if (!resp.isSuccessful) return null
        if (!TrustedOriginGuard.isTrustedWebUrl(resp.request.url.toString())) return null
        val body = resp.body ?: return null
        val declaredLen = body.contentLength()
        if (declaredLen > cap) return null
        val out = ByteArrayOutputStream()
        val buf = ByteArray(8192)
        var total = 0L
        body.byteStream().use { input ->
          while (true) {
            val read = input.read(buf)
            if (read < 0) break
            if (read == 0) continue
            total += read.toLong()
            if (total > cap) return null
            out.write(buf, 0, read)
          }
        }
        out.toByteArray()
      }
    }.getOrNull()
  }

  fun resolveCachedOrBundledAsset(rawRequestPath: String?): ResolvedWebAsset? {
    val trimmed = rawRequestPath?.trim().orEmpty().trimStart('/')
    val candidate =
      when {
        trimmed.isEmpty() -> "index.html"
        !trimmed.contains('.') -> "index.html"
        else -> trimmed
      }
    if (!TrustedOriginGuard.isSafeRelativeAssetPath(candidate)) return null
    val mime = TrustedOriginGuard.guessMimeType(candidate)
    val encoding = if (TrustedOriginGuard.isTextMimeType(mime)) "UTF-8" else null

    val active = getActiveVersion()
    if (active != null && hasCachedVersion(active)) {
      openVersionFile(active, candidate)?.let {
        return ResolvedWebAsset(it, mime, encoding, UiSource.CACHED_REMOTE, active)
      }
    }
    val prev = getPreviousVersion()
    if (prev != null && hasCachedVersion(prev)) {
      openVersionFile(prev, candidate)?.let {
        return ResolvedWebAsset(it, mime, encoding, UiSource.CACHED_REMOTE, prev)
      }
    }
    val bundledPath = "${HybridConfig.BUNDLED_FALLBACK_ASSET_DIR}/$candidate"
    runCatching { context.applicationContext.assets.open(bundledPath) }.getOrNull()?.let {
      return ResolvedWebAsset(it, mime, encoding, UiSource.BUNDLED_FALLBACK, HybridConfig.BUNDLED_WEB_UI_VERSION)
    }
    if (candidate != "index.html") return null
    return ResolvedWebAsset(
      stream = ByteArrayInputStream(EMERGENCY_OFFLINE_HTML.toByteArray(Charsets.UTF_8)),
      mimeType = "text/html",
      encoding = "UTF-8",
      source = UiSource.BUNDLED_FALLBACK,
      version = HybridConfig.BUNDLED_WEB_UI_VERSION,
    )
  }

  fun toWebResourceResponse(asset: ResolvedWebAsset): WebResourceResponse {
    val headers =
      mapOf(
        "X-Ocong-Ui-Source" to asset.source.wireValue,
        "X-Ocong-Ui-Version" to asset.version,
        "X-Content-Type-Options" to "nosniff",
        "Cache-Control" to "no-cache",
      )
    return WebResourceResponse(asset.mimeType, asset.encoding, 200, "OK", headers, asset.stream)
  }

  private fun openVersionFile(version: String, relativePath: String): InputStream? {
    return runCatching {
      val dir = File(versionsDir, version)
      val file = File(dir, relativePath)
      if (!file.canonicalPath.startsWith(dir.canonicalPath + File.separator)) return null
      if (!file.isFile) return null
      FileInputStream(file)
    }.getOrNull()
  }

  private fun readPointer(file: File): String? {
    if (!file.isFile) return null
    val raw = runCatching { file.readText(Charsets.UTF_8).trim() }.getOrNull().orEmpty()
    return raw.takeIf { TrustedOriginGuard.isValidUiVersion(it) }
  }

  private fun writePointer(file: File, version: String) {
    rootDir.mkdirs()
    val tmp = File(rootDir, "${file.name}.tmp")
    tmp.writeText(version, Charsets.UTF_8)
    if (!tmp.renameTo(file)) {
      file.writeText(version, Charsets.UTF_8)
      tmp.delete()
    }
  }

  companion object {
    private const val EMERGENCY_OFFLINE_HTML =
      """<!doctype html><html lang="id"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Chat Ocong Offline</title><style>body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#0f1117;color:#f3f4f6;font-family:system-ui,sans-serif;padding:24px;text-align:center}.card{max-width:360px;background:#1a1d24;border:1px solid #2d323e;border-radius:16px;padding:24px}h1{font-size:1.25rem;margin:0 0 8px}p{font-size:.9rem;color:#9ca3af;margin:0 0 16px}button{background:#6366f1;color:#fff;border:0;border-radius:10px;padding:10px 16px;font-weight:600;cursor:pointer;margin:4px}</style></head><body><div class="card"><h1>Chat Ocong Sedang Offline</h1><p>Tidak dapat memuat antarmuka dari server. Pastikan koneksi internet aktif lalu coba lagi.</p><button onclick="location.reload()">Coba Lagi</button></div></body></html>"""
  }
}
