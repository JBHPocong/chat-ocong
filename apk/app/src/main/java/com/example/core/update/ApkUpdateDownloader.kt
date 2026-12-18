package com.example.core.update

import java.io.File
import java.io.FileOutputStream
import java.io.IOException
import java.net.SocketTimeoutException
import java.net.URI
import java.net.UnknownHostException
import java.util.concurrent.TimeUnit
import javax.net.ssl.SSLException
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.withContext
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response

sealed interface ApkDownloadResult {
  data class Success(val file: File) : ApkDownloadResult

  data class Failure(
    val message: String,
    val isNetworkError: Boolean = false,
  ) : ApkDownloadResult
}

object ApkUpdateDownloader {
  private const val MAX_REDIRECTS = 5
  private const val MAX_DOWNLOAD_BYTES = 350L * 1024L * 1024L
  private const val BUFFER_SIZE = 32 * 1024
  private const val METADATA_READ_TIMEOUT_SECONDS = 20L
  private const val METADATA_CALL_TIMEOUT_SECONDS = 30L

  fun updatesCacheDir(cacheDir: File): File {
    val dir = File(cacheDir, "updates")
    if (!dir.exists()) {
      dir.mkdirs()
    }
    return dir
  }

  fun targetApkFile(cacheDir: File, versionCode: Int): File =
    File(updatesCacheDir(cacheDir), "chat-ocong-v$versionCode.apk")

  fun cleanupObsoleteUpdateApks(cacheDir: File, installedVersionCode: Int) {
    val dir = File(cacheDir, "updates")
    if (!dir.exists() || !dir.isDirectory) return
    val regex = Regex("^chat-ocong-v(\\d+)\\.apk(\\.part)?$")
    dir.listFiles()?.forEach { file ->
      val match = regex.matchEntire(file.name) ?: return@forEach
      val fileVersionCode = match.groupValues[1].toIntOrNull() ?: return@forEach
      if (fileVersionCode <= installedVersionCode || match.groupValues[2].isNotEmpty()) {
        runCatching { file.delete() }
      }
    }
  }

  suspend fun executeValidatedGet(
    httpClient: OkHttpClient,
    initialUrl: String,
    acceptHeader: String,
    requireApkInitialUrl: Boolean,
  ): Result<Response> =
    withContext(Dispatchers.IO) {
      val initialCheck =
        if (requireApkInitialUrl) ApkSecurityValidator.validateApkDownloadUrl(initialUrl)
        else ApkSecurityValidator.validateMetadataUrl(initialUrl)
      if (initialCheck is UrlValidationResult.Invalid) {
        return@withContext Result.failure(SecurityException(initialCheck.reason))
      }

      var currentUrl = (initialCheck as UrlValidationResult.Valid).normalizedUrl
      val clientBuilder =
        httpClient.newBuilder()
          .followRedirects(false)
          .followSslRedirects(false)
      if (!requireApkInitialUrl) {
        clientBuilder
          .readTimeout(METADATA_READ_TIMEOUT_SECONDS, TimeUnit.SECONDS)
          .callTimeout(METADATA_CALL_TIMEOUT_SECONDS, TimeUnit.SECONDS)
      }
      val noRedirectClient = clientBuilder.build()

      for (hop in 0..MAX_REDIRECTS) {
        currentCoroutineContext().ensureActive()
        val response =
          try {
            val request =
              Request.Builder()
                .url(currentUrl)
                .header("Accept", acceptHeader)
                .header("User-Agent", "ChatOcong-Android-Updater")
                .get()
                .build()
            noRedirectClient.newCall(request).execute()
          } catch (e: CancellationException) {
            throw e
          } catch (_: SocketTimeoutException) {
            return@withContext Result.failure(
              SocketTimeoutException("Waktu koneksi habis saat menghubungi server pembaruan. Coba lagi."),
            )
          } catch (_: UnknownHostException) {
            return@withContext Result.failure(
              UnknownHostException("Server pembaruan tidak dapat dijangkau. Periksa koneksi internet kamu."),
            )
          } catch (e: SSLException) {
            return@withContext Result.failure(
              IOException("Koneksi aman HTTPS ke server pembaruan gagal: ${e.message ?: "kesalahan sertifikat"}", e),
            )
          } catch (e: IOException) {
            return@withContext Result.failure(
              IOException("Gagal terhubung ke server pembaruan: ${e.message ?: "gangguan jaringan"}", e),
            )
          } catch (e: Exception) {
            return@withContext Result.failure(
              IOException(e.message ?: "Terjadi kesalahan saat menghubungi server pembaruan.", e),
            )
          }
        if (response.code in listOf(301, 302, 303, 307, 308)) {
          val location = response.header("Location").orEmpty().trim()
          response.close()
          if (location.isEmpty()) {
            return@withContext Result.failure(IOException("Redirect update tanpa header Location."))
          }
          val resolved =
            try {
              URI(currentUrl).resolve(location).toString()
            } catch (_: Exception) {
              return@withContext Result.failure(SecurityException("URL redirect tidak valid."))
            }
          when (val redirectCheck = ApkSecurityValidator.validateRedirectTargetUrl(resolved)) {
            is UrlValidationResult.Invalid ->
              return@withContext Result.failure(SecurityException(redirectCheck.reason))
            is UrlValidationResult.Valid -> currentUrl = redirectCheck.normalizedUrl
          }
          continue
        }
        return@withContext Result.success(response)
      }
      Result.failure(IOException("Terlalu banyak pengalihan URL saat mengunduh update."))
    }

  suspend fun downloadApk(
    httpClient: OkHttpClient,
    downloadUrl: String,
    expectedFileSize: Long,
    cacheDir: File,
    versionCode: Int,
    onProgress: (bytesDownloaded: Long, totalBytes: Long, progressPercent: Int) -> Unit,
  ): ApkDownloadResult =
    withContext(Dispatchers.IO) {
      val destFile = targetApkFile(cacheDir, versionCode)
      val partFile = File(destFile.parentFile, "${destFile.name}.part")
      runCatching { if (partFile.exists()) partFile.delete() }

      val responseResult =
        executeValidatedGet(
          httpClient = httpClient,
          initialUrl = downloadUrl,
          acceptHeader = "application/vnd.android.package-archive, application/octet-stream",
          requireApkInitialUrl = true,
        )

      val response =
        responseResult.getOrElse { err ->
          return@withContext ApkDownloadResult.Failure(
            message = err.message ?: "Gagal memulai unduhan APK.",
            isNetworkError = err is IOException,
          )
        }

      try {
        response.use { resp ->
          if (!resp.isSuccessful) {
            return@withContext ApkDownloadResult.Failure(
              message = "Server mengembalikan HTTP ${resp.code} saat mengunduh APK.",
              isNetworkError = resp.code >= 500,
            )
          }
          val contentType = resp.header("Content-Type").orEmpty().lowercase()
          if (contentType.contains("text/html") || contentType.contains("application/json")) {
            return@withContext ApkDownloadResult.Failure(
              message = "Respon server bukan file APK yang valid ($contentType).",
            )
          }
          val body =
            resp.body
              ?: return@withContext ApkDownloadResult.Failure("Body unduhan APK kosong.")

          val headerLength = body.contentLength()
          val totalBytes =
            when {
              headerLength > 0L -> headerLength
              expectedFileSize > 0L -> expectedFileSize
              else -> -1L
            }
          if (headerLength > MAX_DOWNLOAD_BYTES) {
            return@withContext ApkDownloadResult.Failure("Ukuran file APK melebihi batas aman.")
          }

          var downloaded = 0L
          var lastReportedPercent = -1
          var lastReportTimeMs = 0L

          body.byteStream().use { input ->
            FileOutputStream(partFile).use { output ->
              val buffer = ByteArray(BUFFER_SIZE)
              while (true) {
                currentCoroutineContext().ensureActive()
                val read = input.read(buffer)
                if (read == -1) break
                downloaded += read
                if (downloaded > MAX_DOWNLOAD_BYTES) {
                  throw IOException("Unduhan melebihi batas ukuran maksimum yang diizinkan.")
                }
                output.write(buffer, 0, read)

                val percent =
                  if (totalBytes > 0L) {
                    ((downloaded * 100L) / totalBytes).toInt().coerceIn(0, 100)
                  } else {
                    0
                  }
                val now = System.currentTimeMillis()
                if (percent != lastReportedPercent || now - lastReportTimeMs >= 150L) {
                  lastReportedPercent = percent
                  lastReportTimeMs = now
                  onProgress(downloaded, totalBytes, percent)
                }
              }
              output.flush()
            }
          }

          onProgress(downloaded, if (totalBytes > 0L) totalBytes else downloaded, 100)

          if (destFile.exists()) {
            destFile.delete()
          }
          if (!partFile.renameTo(destFile)) {
            partFile.copyTo(destFile, overwrite = true)
            partFile.delete()
          }
          ApkDownloadResult.Success(destFile)
        }
      } catch (e: kotlinx.coroutines.CancellationException) {
        runCatching { partFile.delete() }
        throw e
      } catch (e: Exception) {
        runCatching { partFile.delete() }
        ApkDownloadResult.Failure(
          message = e.message ?: "Gagal mengunduh file APK.",
          isNetworkError = e is IOException,
        )
      }
    }
}
