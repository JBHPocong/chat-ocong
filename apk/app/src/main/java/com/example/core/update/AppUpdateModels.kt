package com.example.core.update

import com.squareup.moshi.JsonClass

@JsonClass(generateAdapter = true)
data class AppUpdateMetadata(
  val versionCode: Int,
  val versionName: String,
  val downloadUrl: String,
  val releaseNotes: String = "",
  val fileSize: Long = 0L,
  val sha256: String = "",
  val releaseDate: String = "",
  val minimumSupportedVersionCode: Int = 1,
  val updateRequired: Boolean = false,
  val packageName: String = "com.chatocong",
  val signingSha256: String = "",
)

@JsonClass(generateAdapter = true)
data class GitHubReleaseAssetDto(
  val name: String = "",
  val browser_download_url: String = "",
  val size: Long = 0L,
  val content_type: String? = null,
)

@JsonClass(generateAdapter = true)
data class GitHubReleaseDto(
  val tag_name: String? = null,
  val name: String? = null,
  val body: String? = null,
  val published_at: String? = null,
  val draft: Boolean = false,
  val prerelease: Boolean = false,
  val assets: List<GitHubReleaseAssetDto>? = null,
)

data class UpdateAvailability(
  val installedVersionCode: Int,
  val installedVersionName: String,
  val metadata: AppUpdateMetadata,
  val isRequired: Boolean,
)

enum class AppUpdateStatus {
  IDLE,
  CHECKING,
  UP_TO_DATE,
  AVAILABLE,
  DOWNLOADING,
  VERIFYING,
  READY_TO_INSTALL,
  WAITING_INSTALL_PERMISSION,
  ERROR,
}

data class AppUpdateUiState(
  val installedVersionCode: Int = 1,
  val installedVersionName: String = "1.0",
  val status: AppUpdateStatus = AppUpdateStatus.IDLE,
  val availableUpdate: UpdateAvailability? = null,
  val lastCheckedAtMs: Long = 0L,
  val dismissedVersionCode: Int = 0,
  val isBannerDismissedForSession: Boolean = false,
  val isReleaseNotesVisible: Boolean = false,
  val isMandatoryPromptDismissedTemporarily: Boolean = false,
  val bytesDownloaded: Long = 0L,
  val totalBytes: Long = 0L,
  val progressPercent: Int = 0,
  val verifiedApkPath: String? = null,
  val statusMessage: String? = null,
  val isError: Boolean = false,
  val isOfflineError: Boolean = false,
  val showManualFeedback: Boolean = false,
) {
  val hasUpdateAvailable: Boolean
    get() = availableUpdate != null

  val shouldShowShellBanner: Boolean
    get() {
      val update = availableUpdate ?: return false
      if (update.isRequired) return true
      if (isBannerDismissedForSession) return false
      return dismissedVersionCode != update.metadata.versionCode
    }
}
