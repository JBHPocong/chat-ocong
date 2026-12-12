package com.example.core.update

import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.provider.Settings
import androidx.core.content.FileProvider
import java.io.File

sealed interface InstallLaunchPreparation {
  data class ReadyIntent(val intent: Intent) : InstallLaunchPreparation

  data class PermissionRequired(val settingsIntent: Intent) : InstallLaunchPreparation

  data class InvalidFile(val message: String) : InstallLaunchPreparation
}

object ApkInstaller {
  private const val APK_MIME_TYPE = "application/vnd.android.package-archive"

  fun canRequestPackageInstalls(context: Context): Boolean {
    return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      runCatching { context.packageManager.canRequestPackageInstalls() }.getOrDefault(false)
    } else {
      true
    }
  }

  fun buildUnknownSourcesSettingsIntent(context: Context): Intent {
    return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      Intent(
        Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
        Uri.parse("package:${context.packageName}"),
      )
    } else {
      Intent(Settings.ACTION_SECURITY_SETTINGS)
    }
  }

  fun prepareInstall(
    context: Context,
    apkFile: File,
    canRequestInstalls: Boolean = canRequestPackageInstalls(context),
  ): InstallLaunchPreparation {
    if (!apkFile.exists() || !apkFile.isFile || apkFile.length() <= 0L) {
      return InstallLaunchPreparation.InvalidFile("File APK tidak tersedia untuk dipasang.")
    }
    if (!canRequestInstalls) {
      return InstallLaunchPreparation.PermissionRequired(buildUnknownSourcesSettingsIntent(context))
    }
    val uri =
      try {
        FileProvider.getUriForFile(context, "${context.packageName}.fileprovider", apkFile)
      } catch (e: Exception) {
        return InstallLaunchPreparation.InvalidFile(
          "Gagal menyiapkan FileProvider untuk APK: ${e.message ?: "error"}",
        )
      }

    val intent =
      Intent(Intent.ACTION_VIEW).apply {
        setDataAndType(uri, APK_MIME_TYPE)
        addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
      }
    return InstallLaunchPreparation.ReadyIntent(intent)
  }
}
