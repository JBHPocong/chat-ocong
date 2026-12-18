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
import com.squareup.moshi.Types
import java.io.File
import java.io.IOException
import java.util.concurrent.TimeUnit
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.withContext
import okhttp3.OkHttpClient
import okhttp3.Response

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
    val cachedVerifiedApkPath: String? = null,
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
  private val githubReleasesListApiUrl: String = ApiConfig.GITHUB_RELEASES_LIST_API_URL,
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

  private class HttpStatusException(
    val code: Int,
    message: String,
  ) : IOException(message)

  private class ReleaseFormatException(
    message: String,
  ) : Exception(message)

  private val metadataAdapter by lazy { moshi.adapter(AppUpdateMetadata::class.java) }
  private val releaseAdapter by lazy { moshi.adapter(GitHubReleaseDto::class.java) }
  private val releaseListAdapter by lazy {
    moshi.adapter<List<GitHubReleaseDto>>(
      Types.newParameterizedType(List::class.java, GitHubReleaseDto::class.java),
    )
  }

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
          val isNetwork = err is IOException && (err !is HttpStatusException || err.code >= 500)
          return@withContext UpdateCheckOutcome.Failure(
            message = err.message ?: "Gagal memeriksa pembaruan aplikasi.",
            cachedAvailability = cachedAvailability,
            cachedVerifiedApkPath = cachedVerifiedPath,
            isNetworkError = isNetwork,
          )
        }

      val validationErr = ApkSecurityValidator.validateReleaseMetadata(fetchedMetadata, installedPkg)
      if (validationErr != null) {
        return@withContext UpdateCheckOutcome.Failure(
          message = validationErr,
          cachedAvailability = cachedAvailability,
          cachedVerifiedApkPath = cachedVerifiedPath,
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
    val primaryErr = primaryResult.exceptionOrNull()

    // Fallback to GitHub Releases API if direct metadata asset URL wasn't found or failed
    val releaseResp =
      ApkUpdateDownloader.executeValidatedGet(
        httpClient = httpClient,
        initialUrl = githubReleaseApiUrl,
        acceptHeader = "application/vnd.github+json",
        requireApkInitialUrl = false,
      ).getOrElse { err ->
        val primaryWasNotFound = primaryErr is HttpStatusException && primaryErr.code == 404
        return Result.failure(if (primaryWasNotFound) err else (primaryErr ?: err))
      }

    val latestOutcome: Result<GitHubReleaseDto>? =
      releaseResp.use { resp ->
        if (!resp.isSuccessful) {
          if (resp.code == 404) {
            null
          } else {
            Result.failure(HttpStatusException(resp.code, formatGitHubHttpError(resp)))
          }
        } else {
          val rawBody = readResponseBodySafely(resp).getOrElse { return Result.failure(it) }
          if (rawBody.isBlank()) {
            Result.failure(ReleaseFormatException("Respon GitHub Release kosong."))
          } else {
            val release = runCatching { releaseAdapter.fromJson(rawBody) }.getOrNull()
            when {
              release == null -> Result.failure(ReleaseFormatException("Format respon GitHub Release tidak valid."))
              release.draft -> Result.failure(HttpStatusException(404, "Tidak ada rilis stabil yang tersedia."))
              else -> Result.success(release)
            }
          }
        }
      }

    val resolvedRelease =
      if (latestOutcome != null) {
        latestOutcome.getOrElse { return Result.failure(it) }
      } else {
        probeReleasesListAfterLatest404().getOrElse { return Result.failure(it) }
      }

    return resolveMetadataFromRelease(resolvedRelease, expectedPackageName)
  }

  private suspend fun probeReleasesListAfterLatest404(): Result<GitHubReleaseDto> {
    if (githubReleasesListApiUrl.isBlank()) {
      return Result.failure(HttpStatusException(404, "Belum ada rilis APK publik yang ditemukan."))
    }
    val listResp =
      ApkUpdateDownloader.executeValidatedGet(
        httpClient = httpClient,
        initialUrl = githubReleasesListApiUrl,
        acceptHeader = "application/vnd.github+json",
        requireApkInitialUrl = false,
      ).getOrElse { err ->
        return Result.failure(err)
      }

    return listResp.use { resp ->
      if (!resp.isSuccessful) {
        if (resp.code == 404) {
          return Result.failure(
            HttpStatusException(
              404,
              "Repositori rilis ${ApiConfig.GITHUB_OWNER}/${ApiConfig.GITHUB_REPO} tidak dapat diakses secara publik (HTTP 404). Jika repositori masih private, ubah ke public atau sediakan rilis publik.",
            ),
          )
        }
        return Result.failure(HttpStatusException(resp.code, formatGitHubHttpError(resp)))
      }

      val rawBody = readResponseBodySafely(resp).getOrElse { return Result.failure(it) }
      if (rawBody.isBlank()) {
        return Result.failure(ReleaseFormatException("Respon daftar rilis GitHub kosong."))
      }
      val releases =
        runCatching { releaseListAdapter.fromJson(rawBody) }.getOrNull()
          ?: return Result.failure(ReleaseFormatException("Format daftar rilis GitHub tidak valid."))
      val published = releases.filter { !it.draft }
      if (published.isEmpty()) {
        return Result.failure(HttpStatusException(404, "Belum ada rilis APK publik yang ditemukan."))
      }
      val stable = published.firstOrNull { !it.prerelease }
      if (stable != null) {
        Result.success(stable)
      } else {
        Result.failure(
          HttpStatusException(
            404,
            "Belum ada rilis stabil publik yang ditemukan (saat ini hanya tersedia prarilis).",
          ),
        )
      }
    }
  }

  private suspend fun resolveMetadataFromRelease(
    release: GitHubReleaseDto,
    expectedPackageName: String,
  ): Result<AppUpdateMetadata> {
    val assets = release.assets.orEmpty()
    val bodyText = release.body.orEmpty()
    val tagName = release.tag_name.orEmpty()
    val releaseName = release.name.orEmpty()
    val publishedAt = release.published_at.orEmpty()

    val metadataAsset =
      assets.firstOrNull {
        it.name.equals("update-metadata.json", ignoreCase = true) ||
          it.name.equals("version.json", ignoreCase = true)
      }
    if (metadataAsset != null && metadataAsset.browser_download_url.isNotBlank()) {
      val assetMeta = fetchMetadataJsonFromUrl(metadataAsset.browser_download_url)
      if (assetMeta.isSuccess) return assetMeta
    }

    val apkAssets = assets.filter { it.name.lowercase().endsWith(".apk") }
    val apkAsset =
      apkAssets.firstOrNull { asset ->
        val lower = asset.name.lowercase()
        lower.startsWith("chat-ocong") && !lower.contains("debug") && !lower.contains("unsigned")
      }
        ?: apkAssets.firstOrNull { asset ->
          val lower = asset.name.lowercase()
          !lower.contains("debug") && !lower.contains("unsigned")
        }
        ?: return Result.failure(
          ReleaseFormatException(
            if (apkAssets.isNotEmpty()) {
              "Rilis terbaru hanya berisi APK debug/unsigned yang tidak dapat dipasang sebagai pembaruan resmi."
            } else {
              "Rilis terbaru tidak memiliki lampiran file APK."
            },
          ),
        )

    val shaAsset =
      assets.firstOrNull { it.name.equals("${apkAsset.name}.sha256", ignoreCase = true) }
        ?: assets.firstOrNull { it.name.lowercase().endsWith(".sha256") }
    val shaFromAsset =
      if (shaAsset != null && shaAsset.browser_download_url.isNotBlank()) {
        fetchSha256Asset(shaAsset.browser_download_url)
      } else {
        ""
      }
    val shaFromBody = extractSha256FromText(bodyText)
    val resolvedSha = shaFromAsset.ifBlank { shaFromBody }
    val resolvedSigningSha = extractSigningSha256FromText(bodyText)
    val resolvedVersionCode =
      extractVersionCodeFromText(bodyText) ?: extractVersionCodeFromText(releaseName) ?: 0
    val resolvedVersionName =
      tagName.trim().removePrefix("v").removePrefix("V").ifBlank { releaseName.trim() }

    return Result.success(
      AppUpdateMetadata(
        versionCode = resolvedVersionCode,
        versionName = resolvedVersionName,
        downloadUrl = apkAsset.browser_download_url,
        releaseNotes = bodyText,
        fileSize = apkAsset.size,
        sha256 = resolvedSha,
        releaseDate = publishedAt,
        minimumSupportedVersionCode = 1,
        updateRequired = false,
        packageName = expectedPackageName,
        signingSha256 = resolvedSigningSha,
      ),
    )
  }

  private fun formatGitHubHttpError(resp: Response): String {
    return when (resp.code) {
      403 -> {
        val remaining = resp.header("X-RateLimit-Remaining")?.trim()
        val resetEpochSec = resp.header("X-RateLimit-Reset")?.trim()?.toLongOrNull()
        if (remaining == "0") {
          val waitHint =
            resetEpochSec?.let { reset ->
              val diffMin = ((reset - (System.currentTimeMillis() / 1000L)) + 59L) / 60L
              if (diffMin > 0L) " Coba lagi dalam sekitar $diffMin menit." else " Coba lagi sebentar lagi."
            }.orEmpty()
          "Batas permintaan GitHub API tercapai (HTTP 403).$waitHint"
        } else {
          "Akses ke GitHub API ditolak (HTTP 403). Periksa akses jaringan atau status repositori."
        }
      }
      429 -> "Terlalu banyak permintaan ke GitHub API (HTTP 429). Coba lagi nanti."
      in 500..599 -> "Server GitHub sedang mengalami gangguan (HTTP ${resp.code}). Coba lagi nanti."
      else -> "Gagal memeriksa rilis GitHub (HTTP ${resp.code})."
    }
  }

  private fun readResponseBodySafely(response: Response): Result<String> {
    return try {
      Result.success(response.body?.string().orEmpty())
    } catch (e: CancellationException) {
      throw e
    } catch (e: Exception) {
      Result.failure(IOException("Gagal membaca respon server pembaruan: ${e.message ?: "gangguan jaringan"}", e))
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
        return Result.failure(
          HttpStatusException(response.code, "Metadata update belum tersedia (HTTP ${response.code})."),
        )
      }
      val body = readResponseBodySafely(response).getOrElse { return Result.failure(it) }
      if (body.isBlank()) {
        return Result.failure(ReleaseFormatException("Respon metadata update kosong."))
      }
      val parsed =
        runCatching { metadataAdapter.fromJson(body) }.getOrNull()
          ?: return Result.failure(ReleaseFormatException("Format JSON metadata update tidak valid."))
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
      if (!r.isSuccessful) "" else extractSha256FromText(readResponseBodySafely(r).getOrDefault(""))
    }
  }

  private fun extractSha256FromText(text: String): String {
    val lines = text.lineSequence().filter { !it.contains("signing", ignoreCase = true) }.toList()
    val labeledRegex =
      Regex("""\*{0,2}(?:apk[\s_-]*)?sha-?256\*{0,2}\s*[:=]\s*`?\*{0,2}([0-9a-fA-F]{64})\*{0,2}`?""", RegexOption.IGNORE_CASE)
    for (line in lines) {
      val labeled = labeledRegex.find(line)?.groupValues?.getOrNull(1)
      if (!labeled.isNullOrBlank()) return labeled.lowercase()
    }
    val bareRegex = Regex("\\b([0-9a-fA-F]{64})\\b")
    for (line in lines) {
      val bare = bareRegex.find(line)?.groupValues?.getOrNull(1)
      if (!bare.isNullOrBlank()) return bare.lowercase()
    }
    return ""
  }

  private fun extractSigningSha256FromText(text: String): String {
    val regex =
      Regex("""\*{0,2}signing[\s_-]*sha-?256\*{0,2}\s*[:=]\s*`?\*{0,2}([0-9a-fA-F]{64})\*{0,2}`?""", RegexOption.IGNORE_CASE)
    return regex.find(text)?.groupValues?.getOrNull(1)?.lowercase().orEmpty()
  }

  private fun extractVersionCodeFromText(text: String): Int? {
    val explicit =
      Regex("""\*{0,2}versionCode\*{0,2}\s*[:=]\s*`?\*{0,2}(\d+)\*{0,2}`?""", RegexOption.IGNORE_CASE)
        .find(text)
        ?.groupValues
        ?.getOrNull(1)
        ?.toIntOrNull()
    if (explicit != null) return explicit

    val parenBuild =
      Regex("""\(\s*build\s*[:=#]?\s*(\d+)\s*\)""", RegexOption.IGNORE_CASE)
        .find(text)
        ?.groupValues
        ?.getOrNull(1)
        ?.toIntOrNull()
    if (parenBuild != null) return parenBuild

    return Regex("""\bbuild\s*[:=#]\s*(\d+)\b""", RegexOption.IGNORE_CASE)
      .find(text)
      ?.groupValues
      ?.getOrNull(1)
      ?.toIntOrNull()
  }
}
