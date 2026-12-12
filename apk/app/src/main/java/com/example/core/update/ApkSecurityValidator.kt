package com.example.core.update

import android.content.Context
import android.content.pm.PackageInfo
import android.content.pm.PackageManager
import android.content.pm.Signature
import android.os.Build
import androidx.core.content.pm.PackageInfoCompat
import java.io.File
import java.io.FileInputStream
import java.net.URI
import java.security.MessageDigest

sealed interface UrlValidationResult {
  data class Valid(val normalizedUrl: String, val host: String) : UrlValidationResult

  data class Invalid(val reason: String) : UrlValidationResult
}

data class ApkArchiveInfo(
  val packageName: String,
  val versionCode: Int,
  val versionName: String,
  val signingSha256Digests: Set<String>,
)

sealed interface ApkVerificationResult {
  data class Valid(
    val sha256: String,
    val fileSize: Long,
    val archiveInfo: ApkArchiveInfo,
  ) : ApkVerificationResult

  data class Invalid(val reason: String) : ApkVerificationResult
}

interface ApkArchiveInspector {
  fun inspectArchive(apkFile: File): ApkArchiveInfo?

  fun getInstalledSigningSha256(packageName: String): Set<String>
}

class AndroidApkArchiveInspector(
  private val context: Context,
) : ApkArchiveInspector {
  override fun inspectArchive(apkFile: File): ApkArchiveInfo? {
    val pm = context.packageManager
    val path = apkFile.absolutePath
    val pkgInfo =
      try {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
          pm.getPackageArchiveInfo(
            path,
            PackageManager.PackageInfoFlags.of(PackageManager.GET_SIGNING_CERTIFICATES.toLong()),
          )
        } else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
          @Suppress("DEPRECATION")
          pm.getPackageArchiveInfo(path, PackageManager.GET_SIGNING_CERTIFICATES)
        } else {
          @Suppress("DEPRECATION")
          pm.getPackageArchiveInfo(path, PackageManager.GET_SIGNATURES)
        }
      } catch (_: Throwable) {
        null
      } ?: return null

    pkgInfo.applicationInfo?.let { appInfo ->
      appInfo.sourceDir = path
      appInfo.publicSourceDir = path
    }

    val packageName = pkgInfo.packageName.orEmpty()
    if (packageName.isBlank()) return null

    val versionCode = PackageInfoCompat.getLongVersionCode(pkgInfo).toInt()
    val versionName = pkgInfo.versionName.orEmpty()
    val digests = extractSigningSha256Digests(pkgInfo)
    return ApkArchiveInfo(
      packageName = packageName,
      versionCode = versionCode,
      versionName = versionName,
      signingSha256Digests = digests,
    )
  }

  override fun getInstalledSigningSha256(packageName: String): Set<String> {
    val pm = context.packageManager
    val pkgInfo =
      try {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
          pm.getPackageInfo(
            packageName,
            PackageManager.PackageInfoFlags.of(PackageManager.GET_SIGNING_CERTIFICATES.toLong()),
          )
        } else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
          @Suppress("DEPRECATION")
          pm.getPackageInfo(packageName, PackageManager.GET_SIGNING_CERTIFICATES)
        } else {
          @Suppress("DEPRECATION")
          pm.getPackageInfo(packageName, PackageManager.GET_SIGNATURES)
        }
      } catch (_: Throwable) {
        return emptySet()
      }
    return extractSigningSha256Digests(pkgInfo)
  }

  private fun extractSigningSha256Digests(pkgInfo: PackageInfo): Set<String> {
    val signatures: Array<Signature>? =
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
        val signingInfo = pkgInfo.signingInfo
        val modern =
          if (signingInfo != null) {
            if (signingInfo.hasMultipleSigners()) signingInfo.apkContentsSigners
            else signingInfo.signingCertificateHistory
          } else {
            null
          }
        if (modern != null && modern.isNotEmpty()) {
          modern
        } else {
          @Suppress("DEPRECATION")
          pkgInfo.signatures
        }
      } else {
        @Suppress("DEPRECATION")
        pkgInfo.signatures
      }

    if (signatures.isNullOrEmpty()) return emptySet()
    val md = MessageDigest.getInstance("SHA-256")
    return signatures
      .mapNotNull { sig ->
        val bytes = sig.toByteArray()
        if (bytes.isEmpty()) null
        else md.digest(bytes).joinToString("") { "%02x".format(it) }
      }
      .toSet()
  }
}

object ApkSecurityValidator {
  private val SHA256_HEX_REGEX = Regex("^[0-9a-fA-F]{64}$")
  private const val MAX_APK_SIZE_BYTES = 350L * 1024L * 1024L // 350 MB safety cap

  private val TRUSTED_HOSTS =
    setOf(
      "github.com",
      "api.github.com",
      "objects.githubusercontent.com",
      "release-assets.githubusercontent.com",
      "github-releases.githubusercontent.com",
      "chat-ocong-worker.fadlan29fadillah.workers.dev",
    )

  fun validateMetadataUrl(rawUrl: String): UrlValidationResult =
    validateHttpsTrustedUrl(rawUrl, requireApkExtension = false)

  fun validateApkDownloadUrl(rawUrl: String): UrlValidationResult =
    validateHttpsTrustedUrl(rawUrl, requireApkExtension = true)

  fun validateRedirectTargetUrl(rawUrl: String): UrlValidationResult =
    validateHttpsTrustedUrl(rawUrl, requireApkExtension = false)

  private fun validateHttpsTrustedUrl(
    rawUrl: String,
    requireApkExtension: Boolean,
  ): UrlValidationResult {
    val trimmed = rawUrl.trim()
    if (trimmed.isEmpty()) {
      return UrlValidationResult.Invalid("URL update kosong.")
    }
    val uri =
      try {
        URI(trimmed)
      } catch (_: Exception) {
        return UrlValidationResult.Invalid("Format URL tidak valid.")
      }
    if (!uri.scheme.equals("https", ignoreCase = true)) {
      return UrlValidationResult.Invalid("URL download wajib menggunakan HTTPS.")
    }
    if (!uri.rawUserInfo.isNullOrBlank()) {
      return UrlValidationResult.Invalid("URL tidak boleh mengandung kredensial.")
    }
    val host = uri.host?.trim()?.lowercase().orEmpty()
    if (host.isEmpty()) {
      return UrlValidationResult.Invalid("Host URL tidak valid.")
    }
    if (!isTrustedHost(host)) {
      return UrlValidationResult.Invalid("Host URL ($host) tidak termasuk sumber rilis tepercaya.")
    }
    val path = uri.path.orEmpty()
    if (path.contains("..")) {
      return UrlValidationResult.Invalid("Path URL tidak valid.")
    }
    if (requireApkExtension && !path.lowercase().endsWith(".apk")) {
      return UrlValidationResult.Invalid("URL harus mengarah langsung ke file .apk.")
    }
    if (
      requireApkExtension &&
      host == "github.com" &&
      !path.startsWith("/JBHPocong/chat-ocong/releases/", ignoreCase = true)
    ) {
      return UrlValidationResult.Invalid("URL GitHub harus berasal dari rilis resmi JBHPocong/chat-ocong.")
    }
    return UrlValidationResult.Valid(normalizedUrl = uri.toString(), host = host)
  }

  private fun isTrustedHost(host: String): Boolean {
    if (host in TRUSTED_HOSTS) return true
    if (host.endsWith(".release-assets.githubusercontent.com")) return true
    if (host.endsWith(".objects.githubusercontent.com")) return true
    return false
  }

  fun isValidSha256Hex(raw: String): Boolean = SHA256_HEX_REGEX.matches(raw.trim())

  fun validateReleaseMetadata(
    metadata: AppUpdateMetadata,
    expectedPackageName: String,
  ): String? {
    if (metadata.versionCode <= 0) {
      return "Metadata rilis tidak memiliki versionCode yang valid."
    }
    if (metadata.versionName.isBlank()) {
      return "Metadata rilis tidak memiliki versionName yang valid."
    }
    if (metadata.packageName.isNotBlank() && metadata.packageName != expectedPackageName) {
      return "Package name metadata (${metadata.packageName}) tidak cocok dengan $expectedPackageName."
    }
    when (val urlCheck = validateApkDownloadUrl(metadata.downloadUrl)) {
      is UrlValidationResult.Invalid -> return urlCheck.reason
      is UrlValidationResult.Valid -> Unit
    }
    if (!isValidSha256Hex(metadata.sha256)) {
      return "Metadata rilis tidak memiliki checksum SHA-256 yang valid."
    }
    if (metadata.fileSize < 0L || metadata.fileSize > MAX_APK_SIZE_BYTES) {
      return "Ukuran file APK di metadata tidak valid."
    }
    if (metadata.signingSha256.isNotBlank() && !isValidSha256Hex(metadata.signingSha256)) {
      return "Fingerprint sertifikat signing pada metadata tidak valid."
    }
    return null
  }

  fun computeFileSha256(file: File): String {
    val digest = MessageDigest.getInstance("SHA-256")
    val buffer = ByteArray(32 * 1024)
    FileInputStream(file).use { input ->
      while (true) {
        val read = input.read(buffer)
        if (read <= 0) break
        digest.update(buffer, 0, read)
      }
    }
    return digest.digest().joinToString("") { "%02x".format(it) }
  }

  fun verifyDownloadedApk(
    apkFile: File,
    metadata: AppUpdateMetadata,
    installedPackageName: String,
    installedVersionCode: Int,
    archiveInspector: ApkArchiveInspector,
  ): ApkVerificationResult {
    if (!apkFile.exists() || !apkFile.isFile) {
      return ApkVerificationResult.Invalid("File APK hasil unduhan tidak ditemukan.")
    }
    val actualSize = apkFile.length()
    if (actualSize <= 0L || actualSize > MAX_APK_SIZE_BYTES) {
      return ApkVerificationResult.Invalid("Ukuran file APK tidak valid ($actualSize byte).")
    }
    if (metadata.fileSize > 0L && actualSize != metadata.fileSize) {
      return ApkVerificationResult.Invalid(
        "Ukuran file APK tidak cocok (terunduh $actualSize byte, diharapkan ${metadata.fileSize} byte).",
      )
    }

    val expectedSha256 = metadata.sha256.trim().lowercase()
    if (!isValidSha256Hex(expectedSha256)) {
      return ApkVerificationResult.Invalid("Checksum SHA-256 rilis tidak valid atau kosong.")
    }

    val actualSha256 =
      try {
        computeFileSha256(apkFile).lowercase()
      } catch (e: Exception) {
        return ApkVerificationResult.Invalid("Gagal menghitung SHA-256 APK: ${e.message ?: "error"}")
      }

    val shaMatch =
      MessageDigest.isEqual(
        actualSha256.toByteArray(Charsets.US_ASCII),
        expectedSha256.toByteArray(Charsets.US_ASCII),
      )
    if (!shaMatch) {
      return ApkVerificationResult.Invalid(
        "Validasi keamanan gagal: checksum SHA-256 APK tidak cocok dengan metadata rilis.",
      )
    }

    val archiveInfo =
      archiveInspector.inspectArchive(apkFile)
        ?: return ApkVerificationResult.Invalid(
          "File APK rusak atau tidak dapat dibaca oleh Android PackageManager.",
        )

    if (archiveInfo.packageName != installedPackageName) {
      return ApkVerificationResult.Invalid(
        "Package name APK (${archiveInfo.packageName}) tidak cocok dengan aplikasi terpasang ($installedPackageName).",
      )
    }
    if (archiveInfo.versionCode <= installedVersionCode) {
      return ApkVerificationResult.Invalid(
        "Versi APK (${archiveInfo.versionCode}) bukan pembaruan dari versi terpasang ($installedVersionCode).",
      )
    }
    if (archiveInfo.versionCode != metadata.versionCode) {
      return ApkVerificationResult.Invalid(
        "VersionCode APK (${archiveInfo.versionCode}) tidak sesuai metadata rilis (${metadata.versionCode}).",
      )
    }
    if (archiveInfo.signingSha256Digests.isEmpty()) {
      return ApkVerificationResult.Invalid(
        "APK tidak memiliki tanda tangan digital yang valid.",
      )
    }

    val installedDigests = archiveInspector.getInstalledSigningSha256(installedPackageName)
    if (installedDigests.isNotEmpty()) {
      val compatible = archiveInfo.signingSha256Digests.any { it.lowercase() in installedDigests.map(String::lowercase).toSet() }
      if (!compatible) {
        return ApkVerificationResult.Invalid(
          "Tanda tangan (signing key) APK baru tidak cocok dengan aplikasi yang sedang terpasang.",
        )
      }
    }

    if (metadata.signingSha256.isNotBlank()) {
      val expectedSigning = metadata.signingSha256.trim().lowercase()
      if (expectedSigning !in archiveInfo.signingSha256Digests.map(String::lowercase).toSet()) {
        return ApkVerificationResult.Invalid(
          "Sertifikat signing APK tidak cocok dengan fingerprint rilis resmi.",
        )
      }
    }

    return ApkVerificationResult.Valid(
      sha256 = actualSha256,
      fileSize = actualSize,
      archiveInfo = archiveInfo,
    )
  }
}
