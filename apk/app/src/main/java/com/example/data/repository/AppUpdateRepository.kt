package com.example.data.repository

import android.content.Context
import androidx.core.content.pm.PackageInfoCompat
import com.example.BuildConfig
import com.example.core.network.ApiConfig
import com.example.core.network.NetworkMonitor
import com.example.core.update.AndroidApkArchiveInspector
import com.example.core.update.ApkArchiveInspector
import com.example.core.update.ApkDownloadResult
import com.example.core.update.ApkSecurityValidator
import com.example.core.update.ApkUpdateDownloader
import com.example.core.update.ApkVerificationResult
import com.example.core.update.AppUpdateMetadata
import com.example.core.update.GitHubReleaseDto
import com.example.core.update.UpdateAvailability
import com.example.data.local.SessionDataStore
import com.squareup.moshi.Moshi
import java.io.File
import java.io.IOException
import java.util.concurrent.TimeUnit
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.withContext
import okhttp3.OkHttpClient

sealed interface UpdateCheckOutcome {
  data class UpdateAvailable(
    val availability: UpdateAvailability,
    val checkedAtMs: Long,
    val verifiedApkPath: String? = null,
    val fromCache: Boolean = false,
  ) : UpdateCheckOutcome

  data class UpToDate(
    val installedVersionCode: Int,
    val installedVersionName: String,
    val checkedAtMs: Long,
    val fromCache: Boolean = false,
  ) : UpdateCheckOutcome

  data class Offline(
    val cachedAvailability: UpdateAvailability? = null,
    val cachedVerifiedApkPath: String? = null,
    val message: String = "Tidak ada koneksi internet. Pemeriksaan pembaruan dilewati.",
  ) : UpdateCheckOutcome

  data class Failure(
    val message: String,
    val cachedAvailability: UpdateAvailability? = null,
    val isNetworkError: Boolean = false,
  ) : UpdateCheckOutcome
}

sealed interface DownloadAndVerifyOutcome {
  data class Verified(val apkFile: File) : DownloadAndVerifyOutcome

  data class Failed(
    val message: String,
    val isOffline: Boolean = false,
  ) : DownloadAndVerifyOutcome
}

open class AppUpdateRepository(
  private val context: Context,
  private val sessionDataStore: SessionDataStore,
  private val networkMonitor: NetworkMonitor,
  private val moshi: Moshi,
  private val httpClient: OkHttpClient = defaultUpdateHttpClient(),
  private val archiveInspector: ApkArchiveInspector = AndroidApkArchiveInspector(context),
  private val cacheDirProvider: () -> File = { context.cacheDir },
  private val installedVersionCodeProvider: () -> Int = { readInstalledVersionCode(context) },
  private val installedVersionNameProvider: () -> String = { readInstalledVersionName(context) },
  private val installedPackageNameProvider: () -> String = { context.packageName },
  private val metadataUrl: String = ApiConfig.UPDATE_METADATA_URL,
  private val githubReleaseApiUrl: String = ApiConfig.GITHUB_LATEST_RELEASE_API_URL,
) {
  companion object {
    const val AUTO_CHECK_INTERVAL_MS = 6L * 60L * 60L * 1000L // 6 jam
    const val SETTINGS_CHECK_INTERVAL_MS = 5L * 60L * 1000L // 5 menit
    const val INACTIVITY_RECHECK_THRESHOLD_MS = 30L * 60L * 1000L // 30 menit tidak aktif

    fun defaultUpdateHttpClient(): OkHttpClient =
      OkHttpClient.Builder()
        .connectTimeout(15, TimeUnit.SECONDS)
        .readTimeout(120, TimeUnit.SECONDS)
        .writeTimeout(30, TimeUnit.SECONDS)
        .followRedirects(false)
        .followSslRedirects(false)
        .build()

    fun readInstalledVersionCode(context: Context): Int {
      return runCatching {
        val pkgInfo = context.packageManager.getPackageInfo(context.packageName, 0)
        PackageInfoCompat.getLongVersionCode(pkgInfo).toInt().takeIf { it > 0 }
      }.getOrNull() ?: BuildConfig.VERSION_CODE
    }

    fun readInstalledVersionName(context: Context): String {
      return runCatching {
        val pkgInfo = context.packageManager.getPackageInfo(context.packageName, 0)
        pkgInfo.versionName?.takeIf { it.isNotBlank() }
      }.getOrNull() ?: BuildConfig.VERSION_NAME
    }
  }

  private val metadataAdapter by lazy { moshi.adapter(AppUpdateMetadata::class.java) }
  private val releaseAdapter by lazy { moshi.adapter(GitHubReleaseDto::class.java) }

  val isOnlineFlow: Flow<Boolean> get() = networkMonitor.isOnline

  fun getInstalledVersionCode(): Int = installedVersionCodeProvider()

  fun getInstalledVersionName(): String = installedVersionNameProvider()

  suspend fun getCachedSnapshot() = sessionDataStore.getSnapshot()

  suspend fun dismissOptionalUpdate(versionCode: Int) {
    sessionDataStore.saveDismissedUpdateVersion(versionCode)
  }

  fun cleanupObsoleteCachedApks() {
    runCatching {
      ApkUpdateDownloader.cleanupObsoleteUpdateApks(
        cacheDir = cacheDirProvider(),
        installedVersionCode = getInstalledVersionCode(),
      )
    }
  }

  fun findAlreadyVerifiedApkPath(availability: UpdateAvailability): String? {
    val file = ApkUpdateDownloader.targetApkFile(cacheDirProvider(), availability.metadata.versionCode)
    if (!file.exists() || !file.isFile) return null
    val verification =
      ApkSecurityValidator.verifyDownloadedApk(
        apkFile = file,
        metadata = availability.metadata,
        installedPackageName = installedPackageNameProvider(),
        installedVersionCode = availability.installedVersionCode,
        archiveInspector = archiveInspector,
      )
    return if (verification is ApkVerificationResult.Valid) {
      file.absolutePath
    } else {
      runCatching { file.delete() }
      null
    }
  }

  open suspend fun checkForUpdate(
    forceRefresh: Boolean,
    minIntervalMs: Long = AUTO_CHECK_INTERVAL_MS,
    nowMs: Long = System.currentTimeMillis(),
  ): UpdateCheckOutcome =
    withContext(Dispatchers.IO) {
      val installedCode = getInstalledVersionCode()
      val installedName = getInstalledVersionName()
      val installedPkg = installedPackageNameProvider()

      cleanupObsoleteCachedApks()

      val snapshot = sessionDataStore.getSnapshot()
      val cachedMeta = parseCachedMetadata(snapshot.updateCachedMetadataJson)
      val cachedAvailability =
        cachedMeta?.let { buildAvailabilityIfNewer(it, installedCode, installedName, installedPkg) }
      val cachedVerifiedPath =
        cachedAvailability?.let { findAlreadyVerifiedApkPath(it) }

      if (!forceRefresh && snapshot.updateLastCheckedAtMs > 0L && (nowMs - snapshot.updateLastCheckedAtMs) < minIntervalMs) {
        return@withContext if (cachedAvailability != null) {
          UpdateCheckOutcome.UpdateAvailable(
            availability = cachedAvailability,
            checkedAtMs = snapshot.updateLastCheckedAtMs,
            verifiedApkPath = cachedVerifiedPath,
            fromCache = true,
          )
        } else {
          UpdateCheckOutcome.UpToDate(
            installedVersionCode = installedCode,
            installedVersionName = installedName,
            checkedAtMs = snapshot.updateLastCheckedAtMs,
            fromCache = true,
          )
        }
      }

      if (!networkMonitor.refresh()) {
        return@withContext UpdateCheckOutcome.Offline(
          cachedAvailability = cachedAvailability,
          cachedVerifiedApkPath = cachedVerifiedPath,
        )
      }

      val fetchResult = fetchLatestMetadata(installedPkg)
      val fetchedMetadata =
        fetchResult.getOrElse { err ->
          return@withContext UpdateCheckOutcome.Failure(
            message = err.message ?: "Gagal memeriksa pembaruan aplikasi.",
            cachedAvailability = cachedAvailability,
            isNetworkError = err is IOException,
          )
        }

      val validationErr = ApkSecurityValidator.validateReleaseMetadata(fetchedMetadata, installedPkg)
      if (validationErr != null) {
        return@withContext UpdateCheckOutcome.Failure(
          message = validationErr,
          cachedAvailability = cachedAvailability,
        )
      }

      val serialized = runCatching { metadataAdapter.toJson(fetchedMetadata) }.getOrNull()
      sessionDataStore.saveUpdateCheckCache(checkedAtMs = nowMs, metadataJson = serialized)

      val availability =
        buildAvailabilityIfNewer(fetchedMetadata, installedCode, installedName, installedPkg)
      if (availability != null) {
        val readyPath = findAlreadyVerifiedApkPath(availability)
        UpdateCheckOutcome.UpdateAvailable(
          availability = availability,
          checkedAtMs = nowMs,
          verifiedApkPath = readyPath,
          fromCache = false,
        )
      } else {
        UpdateCheckOutcome.UpToDate(
          installedVersionCode = installedCode,
          installedVersionName = installedName,
          checkedAtMs = nowMs,
          fromCache = false,
        )
      }
    }

  open suspend fun downloadAndVerifyUpdate(
    availability: UpdateAvailability,
    onProgress: (bytesDownloaded: Long, totalBytes: Long, progressPercent: Int) -> Unit,
  ): DownloadAndVerifyOutcome =
    withContext(Dispatchers.IO) {
      val installedPkg = installedPackageNameProvider()
      val installedCode = getInstalledVersionCode()

      val metaError = ApkSecurityValidator.validateReleaseMetadata(availability.metadata, installedPkg)
      if (metaError != null) {
        return@withContext DownloadAndVerifyOutcome.Failed(metaError)
      }

      if (!networkMonitor.refresh()) {
        return@withContext DownloadAndVerifyOutcome.Failed(
          message = "Tidak ada koneksi internet untuk mengunduh pembaruan.",
          isOffline = true,
        )
      }

      val downloadResult =
        ApkUpdateDownloader.downloadApk(
          httpClient = httpClient,
          downloadUrl = availability.metadata.downloadUrl,
          expectedFileSize = availability.metadata.fileSize,
          cacheDir = cacheDirProvider(),
          versionCode = availability.metadata.versionCode,
          onProgress = onProgress,
        )

      val downloadedFile =
        when (downloadResult) {
          is ApkDownloadResult.Success -> downloadResult.file
          is ApkDownloadResult.Failure ->
            return@withContext DownloadAndVerifyOutcome.Failed(
              message = downloadResult.message,
              isOffline = downloadResult.isNetworkError,
            )
        }

      when (
        val verification =
          ApkSecurityValidator.verifyDownloadedApk(
            apkFile = downloadedFile,
            metadata = availability.metadata,
            installedPackageName = installedPkg,
            installedVersionCode = installedCode,
            archiveInspector = archiveInspector,
          )
      ) {
        is ApkVerificationResult.Valid -> DownloadAndVerifyOutcome.Verified(downloadedFile)
        is ApkVerificationResult.Invalid -> {
          runCatching { downloadedFile.delete() }
          DownloadAndVerifyOutcome.Failed(verification.reason)
        }
      }
    }

  fun verifyExistingApkFile(
    apkFile: File,
    availability: UpdateAvailability,
  ): ApkVerificationResult {
    return ApkSecurityValidator.verifyDownloadedApk(
      apkFile = apkFile,
      metadata = availability.metadata,
      installedPackageName = installedPackageNameProvider(),
      installedVersionCode = getInstalledVersionCode(),
      archiveInspector = archiveInspector,
    )
  }

  private fun parseCachedMetadata(json: String?): AppUpdateMetadata? {
    if (json.isNullOrBlank()) return null
    return runCatching { metadataAdapter.fromJson(json) }.getOrNull()
  }

  private fun buildAvailabilityIfNewer(
    metadata: AppUpdateMetadata,
    installedVersionCode: Int,
    installedVersionName: String,
    installedPackageName: String,
  ): UpdateAvailability? {
    if (metadata.packageName.isNotBlank() && metadata.packageName != installedPackageName) {
      return null
    }
    if (metadata.versionCode <= installedVersionCode) {
      return null
    }
    val isRequired =
      metadata.updateRequired || installedVersionCode < metadata.minimumSupportedVersionCode
    return UpdateAvailability(
      installedVersionCode = installedVersionCode,
      installedVersionName = installedVersionName,
      metadata = metadata,
      isRequired = isRequired,
    )
  }

  private suspend fun fetchLatestMetadata(expectedPackageName: String): Result<AppUpdateMetadata> {
    val primaryResult = fetchMetadataJsonFromUrl(metadataUrl)
    if (primaryResult.isSuccess) {
      return primaryResult
    }

    // Fallback to GitHub Releases API if direct metadata asset URL wasn't found (e.g. HTTP 404)
    val releaseResp =
      ApkUpdateDownloader.executeValidatedGet(
        httpClient = httpClient,
        initialUrl = githubReleaseApiUrl,
        acceptHeader = "application/vnd.github+json",
        requireApkInitialUrl = false,
      ).getOrElse { err ->
        return Result.failure(primaryResult.exceptionOrNull() ?: err)
      }

    releaseResp.use { resp ->
      if (!resp.isSuccessful) {
        val reason =
          when (resp.code) {
            404 -> "Belum ada rilis APK publik yang ditemukan."
            403, 429 -> "Batas permintaan GitHub API tercapai. Coba lagi nanti."
            else -> "Gagal memeriksa rilis GitHub (HTTP ${resp.code})."
          }
        return Result.failure(IOException(reason))
      }
      val rawBody = resp.body?.string().orEmpty()
      val release =
        runCatching { releaseAdapter.fromJson(rawBody) }.getOrNull()
          ?: return Result.failure(IOException("Format respon GitHub Release tidak valid."))
      if (release.draft) {
        return Result.failure(IOException("Tidak ada rilis stabil yang tersedia."))
      }

      val metadataAsset =
        release.assets.firstOrNull {
          it.name.equals("update-metadata.json", ignoreCase = true) ||
            it.name.equals("version.json", ignoreCase = true)
        }
      if (metadataAsset != null && metadataAsset.browser_download_url.isNotBlank()) {
        val assetMeta = fetchMetadataJsonFromUrl(metadataAsset.browser_download_url)
        if (assetMeta.isSuccess) return assetMeta
      }

      val apkAsset =
        release.assets.firstOrNull { it.name.lowercase().endsWith(".apk") }
          ?: return Result.failure(IOException("Rilis terbaru tidak memiliki lampiran file APK."))

      val shaAsset =
        release.assets.firstOrNull { it.name.lowercase().endsWith(".sha256") }
      val shaFromAsset =
        if (shaAsset != null && shaAsset.browser_download_url.isNotBlank()) {
          fetchSha256Asset(shaAsset.browser_download_url)
        } else {
          ""
        }
      val shaFromBody = extractSha256FromText(release.body)
      val resolvedSha = shaFromAsset.ifBlank { shaFromBody }
      val resolvedVersionCode = extractVersionCodeFromText(release.body) ?: 0
      val resolvedVersionName =
        release.tag_name.removePrefix("v").removePrefix("V").ifBlank { release.name }

      return Result.success(
        AppUpdateMetadata(
          versionCode = resolvedVersionCode,
          versionName = resolvedVersionName,
          downloadUrl = apkAsset.browser_download_url,
          releaseNotes = release.body,
          fileSize = apkAsset.size,
          sha256 = resolvedSha,
          releaseDate = release.published_at,
          minimumSupportedVersionCode = 1,
          updateRequired = false,
          packageName = expectedPackageName,
        ),
      )
    }
  }

  private suspend fun fetchMetadataJsonFromUrl(url: String): Result<AppUpdateMetadata> {
    val respResult =
      ApkUpdateDownloader.executeValidatedGet(
        httpClient = httpClient,
        initialUrl = url,
        acceptHeader = "application/json",
        requireApkInitialUrl = false,
      )
    val resp = respResult.getOrElse { return Result.failure(it) }
    resp.use { response ->
      if (!response.isSuccessful) {
        return Result.failure(IOException("Metadata update belum tersedia (HTTP ${response.code})."))
      }
      val body = response.body?.string().orEmpty()
      val parsed =
        runCatching { metadataAdapter.fromJson(body) }.getOrNull()
          ?: return Result.failure(IOException("Format JSON metadata update tidak valid."))
      return Result.success(parsed)
    }
  }

  private suspend fun fetchSha256Asset(url: String): String {
    val resp =
      ApkUpdateDownloader.executeValidatedGet(
        httpClient = httpClient,
        initialUrl = url,
        acceptHeader = "text/plain",
        requireApkInitialUrl = false,
      ).getOrNull() ?: return ""
    return resp.use { r ->
      if (!r.isSuccessful) "" else extractSha256FromText(r.body?.string().orEmpty())
    }
  }

  private fun extractSha256FromText(text: String): String {
    val match = Regex("\\b([0-9a-fA-F]{64})\\b").find(text)
    return match?.groupValues?.getOrNull(1)?.lowercase().orEmpty()
  }

  private fun extractVersionCodeFromText(text: String): Int? {
    val match = Regex("""\*{0,2}versionCode\*{0,2}\s*[:=]\s*`?\*{0,2}(\d+)\*{0,2}`?""", RegexOption.IGNORE_CASE).find(text)
    return match?.groupValues?.getOrNull(1)?.toIntOrNull()
  }
}
