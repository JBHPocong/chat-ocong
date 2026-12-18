package com.example.ui.update

import androidx.lifecycle.ViewModel
import androidx.lifecycle.ViewModelProvider
import androidx.lifecycle.viewModelScope
import com.example.core.update.ApkVerificationResult
import com.example.core.update.AppUpdateStatus
import com.example.core.update.AppUpdateUiState
import com.example.core.update.UpdateAvailability
import com.example.data.repository.AppUpdateRepository
import com.example.data.repository.DownloadAndVerifyOutcome
import com.example.data.repository.UpdateCheckOutcome
import java.io.File
import java.io.IOException
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asSharedFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

sealed interface InstallPromptEvent {
  data class LaunchInstaller(val apkFile: File) : InstallPromptEvent

  data object RequestUnknownSourcesPermission : InstallPromptEvent
}

class AppUpdateViewModel(
  private val repository: AppUpdateRepository,
  private val clockMs: () -> Long = { System.currentTimeMillis() },
) : ViewModel() {

  private val _uiState =
    MutableStateFlow(
      AppUpdateUiState(
        installedVersionCode = repository.getInstalledVersionCode(),
        installedVersionName = repository.getInstalledVersionName(),
      ),
    )
  val uiState: StateFlow<AppUpdateUiState> = _uiState.asStateFlow()

  private val _installEvents = MutableSharedFlow<InstallPromptEvent>(extraBufferCapacity = 4)
  val installEvents: SharedFlow<InstallPromptEvent> = _installEvents.asSharedFlow()

  private var checkJob: Job? = null
  private var downloadJob: Job? = null
  private var installJob: Job? = null
  private var lastBackgroundedAtMs: Long = 0L
  private var pendingInstallAfterPermissionGrant: Boolean = false
  private var lastCanRequestInstalls: Boolean = true

  init {
    viewModelScope.launch {
      val snapshot = repository.getCachedSnapshot()
      _uiState.update {
        it.copy(
          lastCheckedAtMs = snapshot.updateLastCheckedAtMs,
          dismissedVersionCode = snapshot.updateDismissedVersionCode,
        )
      }
    }
    checkOnStartup()
  }

  fun checkOnStartup() {
    checkForUpdates(
      forceRefresh = false,
      minIntervalMs = AppUpdateRepository.AUTO_CHECK_INTERVAL_MS,
      showManualFeedback = false,
    )
  }

  fun onAppBackgrounded() {
    lastBackgroundedAtMs = clockMs()
  }

  fun onAppForegrounded(canRequestInstalls: Boolean) {
    lastCanRequestInstalls = canRequestInstalls
    val now = clockMs()
    val state = _uiState.value
    if (
      pendingInstallAfterPermissionGrant &&
      canRequestInstalls &&
      state.availableUpdate != null &&
      !state.verifiedApkPath.isNullOrBlank()
    ) {
      pendingInstallAfterPermissionGrant = false
      requestInstall(canRequestInstalls = true)
    }

    val inactiveMs = if (lastBackgroundedAtMs > 0L) now - lastBackgroundedAtMs else 0L
    if (inactiveMs >= AppUpdateRepository.INACTIVITY_RECHECK_THRESHOLD_MS) {
      lastBackgroundedAtMs = 0L
      checkForUpdates(
        forceRefresh = false,
        minIntervalMs = AppUpdateRepository.INACTIVITY_RECHECK_THRESHOLD_MS,
        showManualFeedback = false,
      )
    }
  }

  fun onSettingsOpened() {
    val status = _uiState.value.status
    if (status == AppUpdateStatus.DOWNLOADING || status == AppUpdateStatus.VERIFYING) {
      return
    }
    checkForUpdates(
      forceRefresh = false,
      minIntervalMs = AppUpdateRepository.SETTINGS_CHECK_INTERVAL_MS,
      showManualFeedback = false,
    )
  }

  fun checkForUpdatesManual() {
    checkForUpdates(
      forceRefresh = true,
      minIntervalMs = 0L,
      showManualFeedback = true,
    )
  }

  private fun checkForUpdates(
    forceRefresh: Boolean,
    minIntervalMs: Long,
    showManualFeedback: Boolean,
  ) {
    val currentStatus = _uiState.value.status
    if (currentStatus == AppUpdateStatus.DOWNLOADING || currentStatus == AppUpdateStatus.VERIFYING) {
      return
    }
    if (checkJob?.isActive == true && !forceRefresh) {
      return
    }
    checkJob?.cancel()
    checkJob =
      viewModelScope.launch {
        val snapshot = runCatching { repository.getCachedSnapshot() }.getOrNull()
        _uiState.update { state ->
          state.copy(
            installedVersionCode = repository.getInstalledVersionCode(),
            installedVersionName = repository.getInstalledVersionName(),
            dismissedVersionCode = snapshot?.updateDismissedVersionCode ?: state.dismissedVersionCode,
            status =
              if (showManualFeedback || state.availableUpdate == null) {
                AppUpdateStatus.CHECKING
              } else {
                state.status
              },
            statusMessage = if (showManualFeedback) "Memeriksa pembaruan terbaru..." else state.statusMessage,
            isError = false,
            isOfflineError = false,
            showManualFeedback = showManualFeedback,
          )
        }

        val outcome =
          try {
            repository.checkForUpdate(
              forceRefresh = forceRefresh,
              minIntervalMs = minIntervalMs,
              nowMs = clockMs(),
            )
          } catch (e: CancellationException) {
            throw e
          } catch (t: Throwable) {
            UpdateCheckOutcome.Failure(
              message = t.message ?: "Gagal memeriksa pembaruan aplikasi.",
              isNetworkError = t is IOException,
            )
          }

        when (outcome) {
          is UpdateCheckOutcome.UpdateAvailable -> {
            val readyPath = outcome.verifiedApkPath
            _uiState.update { state ->
              state.copy(
                availableUpdate = outcome.availability,
                lastCheckedAtMs = outcome.checkedAtMs,
                verifiedApkPath = readyPath,
                status =
                  if (!readyPath.isNullOrBlank()) AppUpdateStatus.READY_TO_INSTALL
                  else AppUpdateStatus.AVAILABLE,
                statusMessage =
                  if (!readyPath.isNullOrBlank()) {
                    "Update ${formatVersionTag(outcome.availability.metadata.versionName)} sudah terverifikasi dan siap dipasang."
                  } else if (showManualFeedback) {
                    "Versi terbaru ${formatVersionTag(outcome.availability.metadata.versionName)} tersedia."
                  } else {
                    null
                  },
                isError = false,
                isOfflineError = false,
                showManualFeedback = showManualFeedback,
              )
            }
          }
          is UpdateCheckOutcome.UpToDate -> {
            _uiState.update { state ->
              state.copy(
                installedVersionCode = outcome.installedVersionCode,
                installedVersionName = outcome.installedVersionName,
                availableUpdate = null,
                verifiedApkPath = null,
                lastCheckedAtMs = outcome.checkedAtMs,
                status = AppUpdateStatus.UP_TO_DATE,
                statusMessage =
                  if (showManualFeedback) {
                    "Aplikasi sudah menggunakan versi terbaru (${formatVersionTag(outcome.installedVersionName)})."
                  } else {
                    null
                  },
                isError = false,
                isOfflineError = false,
                showManualFeedback = showManualFeedback,
              )
            }
          }
          is UpdateCheckOutcome.Offline -> {
            val cached = outcome.cachedAvailability
            val cachedPath = outcome.cachedVerifiedApkPath
            _uiState.update { state ->
              state.copy(
                availableUpdate = cached,
                verifiedApkPath = cachedPath,
                status =
                  when {
                    cached != null && !cachedPath.isNullOrBlank() -> AppUpdateStatus.READY_TO_INSTALL
                    cached != null -> AppUpdateStatus.AVAILABLE
                    showManualFeedback -> AppUpdateStatus.ERROR
                    else -> AppUpdateStatus.IDLE
                  },
                statusMessage = if (showManualFeedback) outcome.message else null,
                isError = showManualFeedback && cached == null,
                isOfflineError = showManualFeedback,
                showManualFeedback = showManualFeedback,
              )
            }
          }
          is UpdateCheckOutcome.Failure -> {
            val cached = outcome.cachedAvailability
            val cachedPath = outcome.cachedVerifiedApkPath
            _uiState.update { state ->
              state.copy(
                availableUpdate = cached,
                verifiedApkPath = cachedPath,
                status =
                  when {
                    cached != null && !cachedPath.isNullOrBlank() -> AppUpdateStatus.READY_TO_INSTALL
                    showManualFeedback && cached == null -> AppUpdateStatus.ERROR
                    cached != null -> AppUpdateStatus.AVAILABLE
                    else -> AppUpdateStatus.IDLE
                  },
                statusMessage = if (showManualFeedback) outcome.message else null,
                isError = showManualFeedback,
                isOfflineError = showManualFeedback && outcome.isNetworkError,
                showManualFeedback = showManualFeedback,
              )
            }
          }
        }
      }
  }

  fun startUpdateOrInstall(canRequestInstalls: Boolean) {
    lastCanRequestInstalls = canRequestInstalls
    val state = _uiState.value
    val availability = state.availableUpdate ?: return
    if (downloadJob?.isActive == true || installJob?.isActive == true) return

    val existingPath = state.verifiedApkPath
    downloadJob =
      viewModelScope.launch {
        if (!existingPath.isNullOrBlank()) {
          val existingFile = File(existingPath)
          _uiState.update {
            it.copy(
              status = AppUpdateStatus.VERIFYING,
              statusMessage = "Memverifikasi file APK tersimpan...",
              isError = false,
              isOfflineError = false,
              showManualFeedback = true,
            )
          }
          val isExistingValid =
            withContext(Dispatchers.IO) {
              existingFile.exists() &&
                repository.verifyExistingApkFile(existingFile, availability) is ApkVerificationResult.Valid
            }
          if (isExistingValid) {
            emitInstallPrompt(existingFile, lastCanRequestInstalls)
            return@launch
          }
        }

        _uiState.update {
          it.copy(
            status = AppUpdateStatus.DOWNLOADING,
            bytesDownloaded = 0L,
            totalBytes = availability.metadata.fileSize.coerceAtLeast(0L),
            progressPercent = 0,
            verifiedApkPath = null,
            statusMessage = "Mengunduh Chat Ocong ${formatVersionTag(availability.metadata.versionName)}...",
            isError = false,
            isOfflineError = false,
            showManualFeedback = true,
          )
        }

        val outcome =
          repository.downloadAndVerifyUpdate(availability) { downloaded, total, percent ->
            _uiState.update { current ->
              if (current.status != AppUpdateStatus.DOWNLOADING && current.status != AppUpdateStatus.VERIFYING) {
                current
              } else {
                val nextStatus =
                  if (percent >= 100 && total > 0L && downloaded >= total) {
                    AppUpdateStatus.VERIFYING
                  } else {
                    AppUpdateStatus.DOWNLOADING
                  }
                current.copy(
                  status = nextStatus,
                  bytesDownloaded = downloaded,
                  totalBytes = total,
                  progressPercent = percent,
                  statusMessage =
                    if (nextStatus == AppUpdateStatus.VERIFYING) {
                      "Memverifikasi SHA-256 & tanda tangan APK..."
                    } else {
                      "Mengunduh pembaruan ($percent%)..."
                    },
                )
              }
            }
          }

        when (outcome) {
          is DownloadAndVerifyOutcome.Verified -> {
            _uiState.update {
              it.copy(
                status = AppUpdateStatus.READY_TO_INSTALL,
                progressPercent = 100,
                verifiedApkPath = outcome.apkFile.absolutePath,
                statusMessage = "APK terverifikasi aman. Membuka installer Android...",
                isError = false,
                isOfflineError = false,
              )
            }
            verifyAndLaunchInstall(outcome.apkFile, availability, lastCanRequestInstalls)
          }
          is DownloadAndVerifyOutcome.Failed -> {
            _uiState.update {
              it.copy(
                status = AppUpdateStatus.ERROR,
                verifiedApkPath = null,
                bytesDownloaded = 0L,
                progressPercent = 0,
                statusMessage = outcome.message,
                isError = true,
                isOfflineError = outcome.isOffline,
                showManualFeedback = true,
              )
            }
          }
        }
      }
  }

  fun requestInstall(canRequestInstalls: Boolean) {
    lastCanRequestInstalls = canRequestInstalls
    val state = _uiState.value
    val availability = state.availableUpdate ?: return
    val path = state.verifiedApkPath ?: return
    if (installJob?.isActive == true) return
    val apkFile = File(path)
    installJob =
      viewModelScope.launch {
        _uiState.update {
          it.copy(
            status = AppUpdateStatus.VERIFYING,
            statusMessage = "Memverifikasi SHA-256 & tanda tangan APK...",
            isError = false,
          )
        }
        verifyAndLaunchInstall(apkFile, availability, lastCanRequestInstalls)
      }
  }

  private suspend fun verifyAndLaunchInstall(
    apkFile: File,
    availability: UpdateAvailability,
    canRequestInstalls: Boolean,
  ) {
    val check =
      withContext(Dispatchers.IO) {
        repository.verifyExistingApkFile(apkFile, availability)
      }
    when (check) {
      is ApkVerificationResult.Invalid -> {
        withContext(Dispatchers.IO) { runCatching { apkFile.delete() } }
        _uiState.update {
          it.copy(
            status = AppUpdateStatus.ERROR,
            verifiedApkPath = null,
            statusMessage = check.reason,
            isError = true,
            showManualFeedback = true,
          )
        }
        return
      }
      is ApkVerificationResult.Valid -> Unit
    }
    emitInstallPrompt(apkFile, canRequestInstalls)
  }

  private fun emitInstallPrompt(
    apkFile: File,
    canRequestInstalls: Boolean,
  ) {
    if (!canRequestInstalls) {
      pendingInstallAfterPermissionGrant = true
      _uiState.update {
        it.copy(
          status = AppUpdateStatus.WAITING_INSTALL_PERMISSION,
          statusMessage = "Izinkan pemasangan aplikasi dari sumber ini di Pengaturan Android untuk melanjutkan.",
          isError = false,
          showManualFeedback = true,
        )
      }
      _installEvents.tryEmit(InstallPromptEvent.RequestUnknownSourcesPermission)
      return
    }

    pendingInstallAfterPermissionGrant = false
    _uiState.update {
      it.copy(
        status = AppUpdateStatus.READY_TO_INSTALL,
        statusMessage = "Menunggu konfirmasi pemasangan dari Package Installer Android...",
        isError = false,
      )
    }
    _installEvents.tryEmit(InstallPromptEvent.LaunchInstaller(apkFile))
  }

  fun onInstallerReturned(errorMessage: String? = null) {
    val availability = _uiState.value.availableUpdate ?: return
    if (!errorMessage.isNullOrBlank()) {
      _uiState.update {
        it.copy(
          status = AppUpdateStatus.ERROR,
          statusMessage = errorMessage,
          isError = true,
          showManualFeedback = true,
        )
      }
      return
    }
    _uiState.update { state ->
      if (state.verifiedApkPath != null && File(state.verifiedApkPath).exists()) {
        state.copy(
          status = AppUpdateStatus.READY_TO_INSTALL,
          statusMessage = "File ${formatVersionTag(availability.metadata.versionName)} terverifikasi dan siap dipasang.",
          isError = false,
          showManualFeedback = true,
        )
      } else {
        state
      }
    }
  }

  fun cancelDownload() {
    downloadJob?.cancel()
    downloadJob = null
    _uiState.update { state ->
      state.copy(
        status = if (state.availableUpdate != null) AppUpdateStatus.AVAILABLE else AppUpdateStatus.IDLE,
        bytesDownloaded = 0L,
        progressPercent = 0,
        statusMessage = "Unduhan dibatalkan.",
        isError = false,
        showManualFeedback = true,
      )
    }
  }

  fun dismissOptionalUpdateBanner() {
    val update = _uiState.value.availableUpdate ?: return
    if (update.isRequired) return
    _uiState.update {
      it.copy(
        isBannerDismissedForSession = true,
        dismissedVersionCode = update.metadata.versionCode,
      )
    }
    viewModelScope.launch {
      repository.dismissOptionalUpdate(update.metadata.versionCode)
    }
  }

  fun dismissMandatoryPromptTemporarily() {
    _uiState.update { it.copy(isMandatoryPromptDismissedTemporarily = true) }
  }

  fun openReleaseNotes() {
    _uiState.update { it.copy(isReleaseNotesVisible = true) }
  }

  fun closeReleaseNotes() {
    _uiState.update { it.copy(isReleaseNotesVisible = false) }
  }

  private fun formatVersionTag(versionName: String): String {
    val clean = versionName.trim().removePrefix("v").removePrefix("V")
    return "v${clean.ifBlank { "0" }}"
  }

  class Factory(
    private val repository: AppUpdateRepository,
  ) : ViewModelProvider.Factory {
    @Suppress("UNCHECKED_CAST")
    override fun <T : ViewModel> create(modelClass: Class<T>): T {
      return AppUpdateViewModel(repository) as T
    }
  }
}
