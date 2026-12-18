package com.example.ui.update

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.CheckCircle
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.Description
import androidx.compose.material.icons.filled.Download
import androidx.compose.material.icons.filled.InstallMobile
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.material.icons.filled.Security
import androidx.compose.material.icons.filled.SystemUpdate
import androidx.compose.material.icons.filled.Warning
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.example.core.update.AppUpdateMetadata
import com.example.core.update.AppUpdateStatus
import com.example.core.update.AppUpdateUiState
import com.example.ui.adaptive.OcongAdaptiveDialog
import com.example.ui.theme.LocalOcongColors
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

@OptIn(ExperimentalLayoutApi::class)
@Composable
fun ShellUpdateBanner(
  state: AppUpdateUiState,
  onUpdateNow: () -> Unit,
  onCancelDownload: () -> Unit,
  onOpenReleaseNotes: () -> Unit,
  onDismissOptional: () -> Unit,
  modifier: Modifier = Modifier,
) {
  val update = state.availableUpdate ?: return
  val ocongColors = LocalOcongColors.current
  val isRequired = update.isRequired
  val isBusy =
    state.status == AppUpdateStatus.DOWNLOADING || state.status == AppUpdateStatus.VERIFYING
  val isReady = state.status == AppUpdateStatus.READY_TO_INSTALL
  val needsPermission = state.status == AppUpdateStatus.WAITING_INSTALL_PERMISSION

  Surface(
    shape = RoundedCornerShape(12.dp),
    color = if (isRequired) ocongColors.warningBg else ocongColors.indigoActiveBg,
    border = BorderStroke(1.dp, if (isRequired) ocongColors.warning else ocongColors.indigoActiveBorder),
    modifier = modifier.fillMaxWidth().testTag("shell_update_banner"),
  ) {
    Column(
      modifier = Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 10.dp),
      verticalArrangement = Arrangement.spacedBy(8.dp),
    ) {
      Row(
        modifier = Modifier.fillMaxWidth(),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(8.dp),
      ) {
        Icon(
          imageVector = if (isRequired) Icons.Filled.Warning else Icons.Filled.SystemUpdate,
          contentDescription = null,
          tint = if (isRequired) ocongColors.warning else ocongColors.accent,
          modifier = Modifier.size(18.dp),
        )
        Surface(
          shape = RoundedCornerShape(6.dp),
          color = if (isRequired) ocongColors.warning else ocongColors.accent,
        ) {
          Text(
            text = if (isRequired) "Pembaruan Wajib" else "Update Tersedia",
            style = MaterialTheme.typography.labelSmall,
            fontWeight = FontWeight.Bold,
            color = MaterialTheme.colorScheme.onPrimary,
            modifier = Modifier.padding(horizontal = 7.dp, vertical = 3.dp),
          )
        }
        Text(
          text = "${formatVersionTag(update.installedVersionName)} → ${formatVersionTag(update.metadata.versionName)}",
          style = MaterialTheme.typography.labelMedium,
          fontWeight = FontWeight.SemiBold,
          color = ocongColors.textPrimary,
          maxLines = 1,
          overflow = TextOverflow.Ellipsis,
          modifier = Modifier.weight(1f),
        )
        if (!isRequired && !isBusy) {
          IconButton(
            onClick = onDismissOptional,
            modifier = Modifier.size(32.dp).testTag("shell_update_dismiss_btn"),
          ) {
            Icon(
              imageVector = Icons.Filled.Close,
              contentDescription = "Tunda update",
              tint = ocongColors.textSecondary,
              modifier = Modifier.size(16.dp),
            )
          }
        }
      }

      if (state.status == AppUpdateStatus.DOWNLOADING) {
        LinearProgressIndicator(
          progress = { (state.progressPercent.coerceIn(0, 100)) / 100f },
          modifier = Modifier.fillMaxWidth(),
        )
        Text(
          text = buildProgressSummary(state.bytesDownloaded, state.totalBytes, state.progressPercent),
          style = MaterialTheme.typography.labelSmall,
          color = ocongColors.textSecondary,
        )
      } else if (state.status == AppUpdateStatus.VERIFYING) {
        LinearProgressIndicator(modifier = Modifier.fillMaxWidth())
        Text(
          text = "Memverifikasi checksum SHA-256 & tanda tangan APK...",
          style = MaterialTheme.typography.labelSmall,
          color = ocongColors.textSecondary,
        )
      } else if (state.isError && !state.statusMessage.isNullOrBlank()) {
        Text(
          text = state.statusMessage,
          style = MaterialTheme.typography.labelSmall,
          color = ocongColors.danger,
        )
      }

      FlowRow(
        modifier = Modifier.fillMaxWidth(),
        horizontalArrangement = Arrangement.spacedBy(8.dp),
        verticalArrangement = Arrangement.spacedBy(8.dp),
      ) {
        if (state.status == AppUpdateStatus.DOWNLOADING) {
          OutlinedButton(
            onClick = onCancelDownload,
            modifier = Modifier.heightIn(min = 40.dp).testTag("shell_update_cancel_btn"),
          ) {
            Text("Batal", maxLines = 1, overflow = TextOverflow.Ellipsis)
          }
        } else {
          Button(
            onClick = onUpdateNow,
            enabled = state.status != AppUpdateStatus.VERIFYING,
            modifier = Modifier.heightIn(min = 40.dp).testTag("shell_update_now_btn"),
          ) {
            Text(
              text =
                when {
                  needsPermission -> "Izinkan & Pasang"
                  isReady -> "Pasang Sekarang"
                  else -> "Update Sekarang"
                },
              maxLines = 1,
              overflow = TextOverflow.Ellipsis,
            )
          }
        }
        OutlinedButton(
          onClick = onOpenReleaseNotes,
          modifier = Modifier.heightIn(min = 40.dp).testTag("shell_update_notes_btn"),
        ) {
          Text("Catatan Rilis", maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
      }
    }
  }
}

@Composable
fun AppUpdateSettingsCard(
  state: AppUpdateUiState,
  isOnline: Boolean,
  onCheckManual: () -> Unit,
  onUpdateNow: () -> Unit,
  onCancelDownload: () -> Unit,
  onOpenReleaseNotes: () -> Unit,
  modifier: Modifier = Modifier,
) {
  val ocongColors = LocalOcongColors.current
  val update = state.availableUpdate
  val isChecking = state.status == AppUpdateStatus.CHECKING
  val isDownloading = state.status == AppUpdateStatus.DOWNLOADING
  val isVerifying = state.status == AppUpdateStatus.VERIFYING
  val isReady = state.status == AppUpdateStatus.READY_TO_INSTALL
  val needsPermission = state.status == AppUpdateStatus.WAITING_INSTALL_PERMISSION

  Surface(
    shape = RoundedCornerShape(14.dp),
    color = ocongColors.bgElevated,
    border =
      BorderStroke(
        1.dp,
        when {
          update?.isRequired == true -> ocongColors.warning
          update != null -> ocongColors.accent.copy(alpha = 0.7f)
          else -> ocongColors.border
        },
      ),
    modifier = modifier.fillMaxWidth().testTag("settings_app_update_card"),
  ) {
    Column(
      modifier = Modifier.fillMaxWidth().padding(16.dp),
      verticalArrangement = Arrangement.spacedBy(10.dp),
    ) {
      Row(
        modifier = Modifier.fillMaxWidth(),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.SpaceBetween,
      ) {
        Row(
          verticalAlignment = Alignment.CenterVertically,
          horizontalArrangement = Arrangement.spacedBy(8.dp),
          modifier = Modifier.weight(1f),
        ) {
          Icon(
            imageVector = Icons.Filled.SystemUpdate,
            contentDescription = null,
            tint = if (update != null) ocongColors.accent else ocongColors.textSecondary,
          )
          Column {
            Text(
              text = "Pembaruan Aplikasi",
              style = MaterialTheme.typography.titleSmall,
              fontWeight = FontWeight.SemiBold,
              color = ocongColors.textPrimary,
            )
            Text(
              text = "Versi terpasang: ${formatVersionTag(state.installedVersionName)} (Build ${state.installedVersionCode})",
              style = MaterialTheme.typography.labelSmall,
              color = ocongColors.textSecondary,
            )
          }
        }

        when {
          update != null -> {
            Surface(
              shape = RoundedCornerShape(8.dp),
              color = if (update.isRequired) ocongColors.warningBg else ocongColors.indigoActiveBg,
              border =
                BorderStroke(
                  1.dp,
                  if (update.isRequired) ocongColors.warning else ocongColors.indigoActiveBorder,
                ),
            ) {
              Text(
                text = if (update.isRequired) "Wajib Update" else "Update Tersedia",
                style = MaterialTheme.typography.labelSmall,
                fontWeight = FontWeight.Bold,
                color = if (update.isRequired) ocongColors.warning else ocongColors.accent,
                modifier = Modifier.padding(horizontal = 8.dp, vertical = 4.dp).testTag("settings_update_badge"),
              )
            }
          }
          state.status == AppUpdateStatus.UP_TO_DATE -> {
            Surface(
              shape = RoundedCornerShape(8.dp),
              color = ocongColors.emeraldBg,
              border = BorderStroke(1.dp, ocongColors.emerald.copy(alpha = 0.5f)),
            ) {
              Row(
                modifier = Modifier.padding(horizontal = 8.dp, vertical = 4.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(4.dp),
              ) {
                Icon(
                  imageVector = Icons.Filled.CheckCircle,
                  contentDescription = null,
                  tint = ocongColors.emerald,
                  modifier = Modifier.size(12.dp),
                )
                Text(
                  text = "Versi Terbaru",
                  style = MaterialTheme.typography.labelSmall,
                  fontWeight = FontWeight.SemiBold,
                  color = ocongColors.emerald,
                )
              }
            }
          }
        }
      }

      if (update != null) {
        Surface(
          shape = RoundedCornerShape(10.dp),
          color = ocongColors.bgInput,
          border = BorderStroke(1.dp, ocongColors.borderSubtle),
        ) {
          Column(
            modifier = Modifier.fillMaxWidth().padding(12.dp),
            verticalArrangement = Arrangement.spacedBy(4.dp),
          ) {
            Text(
              text = "Versi terbaru: ${formatVersionTag(update.metadata.versionName)} (Build ${update.metadata.versionCode})",
              style = MaterialTheme.typography.bodySmall,
              fontWeight = FontWeight.SemiBold,
              color = ocongColors.textPrimary,
            )
            val metaLine = buildReleaseMetaLine(update.metadata)
            if (metaLine.isNotBlank()) {
              Text(
                text = metaLine,
                style = MaterialTheme.typography.labelSmall,
                color = ocongColors.textSecondary,
              )
            }
            if (update.metadata.releaseNotes.isNotBlank()) {
              Text(
                text = update.metadata.releaseNotes.trim(),
                style = MaterialTheme.typography.bodySmall,
                color = ocongColors.textSecondary,
                maxLines = 3,
                overflow = TextOverflow.Ellipsis,
              )
            }
          }
        }
      }

      if (isDownloading) {
        LinearProgressIndicator(
          progress = { (state.progressPercent.coerceIn(0, 100)) / 100f },
          modifier = Modifier.fillMaxWidth().testTag("settings_update_progress"),
        )
        Text(
          text = buildProgressSummary(state.bytesDownloaded, state.totalBytes, state.progressPercent),
          style = MaterialTheme.typography.labelSmall,
          color = ocongColors.textSecondary,
        )
      } else if (isVerifying) {
        LinearProgressIndicator(modifier = Modifier.fillMaxWidth())
        Text(
          text = "Memeriksa ukuran file, SHA-256, package name, dan tanda tangan APK...",
          style = MaterialTheme.typography.labelSmall,
          color = ocongColors.textSecondary,
        )
      }

      if (!state.statusMessage.isNullOrBlank() && !isDownloading && !isVerifying && (state.showManualFeedback || state.isError || isReady || needsPermission)) {
        val (bannerBg, bannerBorder) =
          when {
            state.isError -> ocongColors.dangerBg to ocongColors.danger
            state.isOfflineError || needsPermission -> ocongColors.warningBg to ocongColors.warning
            isChecking || state.status == AppUpdateStatus.AVAILABLE ->
              ocongColors.indigoActiveBg to ocongColors.indigoActiveBorder
            else -> ocongColors.emeraldBg to ocongColors.emerald.copy(alpha = 0.5f)
          }
        Surface(
          shape = RoundedCornerShape(8.dp),
          color = bannerBg,
          border = BorderStroke(1.dp, bannerBorder),
        ) {
          Text(
            text = state.statusMessage,
            style = MaterialTheme.typography.bodySmall,
            color = ocongColors.textPrimary,
            modifier = Modifier.fillMaxWidth().padding(10.dp).testTag("settings_update_status_msg"),
          )
        }
      }

      if (update != null) {
        Row(
          modifier = Modifier.fillMaxWidth(),
          horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
          if (isDownloading) {
            OutlinedButton(
              onClick = onCancelDownload,
              contentPadding = PaddingValues(horizontal = 12.dp, vertical = 8.dp),
              modifier = Modifier.weight(1f).heightIn(min = 48.dp).testTag("settings_update_cancel_btn"),
            ) {
              Text("Batalkan Unduhan", maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
          } else {
            Button(
              onClick = onUpdateNow,
              enabled = !isVerifying && (!state.isOfflineError || isReady || needsPermission || isOnline),
              contentPadding = PaddingValues(horizontal = 12.dp, vertical = 8.dp),
              modifier = Modifier.weight(1f).heightIn(min = 48.dp).testTag("settings_update_now_btn"),
            ) {
              Icon(
                imageVector = if (isReady || needsPermission) Icons.Filled.InstallMobile else Icons.Filled.Download,
                contentDescription = null,
                modifier = Modifier.size(18.dp),
              )
              Spacer(modifier = Modifier.width(6.dp))
              Text(
                text =
                  when {
                    needsPermission -> "Izinkan & Pasang"
                    isReady -> "Pasang Sekarang"
                    state.isError -> "Coba Lagi"
                    else -> "Update Sekarang"
                  },
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
              )
            }
          }

          OutlinedButton(
            onClick = onOpenReleaseNotes,
            contentPadding = PaddingValues(horizontal = 12.dp, vertical = 8.dp),
            modifier = Modifier.heightIn(min = 48.dp).testTag("settings_update_notes_btn"),
          ) {
            Icon(Icons.Filled.Description, contentDescription = null, modifier = Modifier.size(16.dp))
            Spacer(modifier = Modifier.width(6.dp))
            Text("Changelog", maxLines = 1, overflow = TextOverflow.Ellipsis)
          }
        }
      }

      OutlinedButton(
        onClick = onCheckManual,
        enabled = !isChecking && !isDownloading && !isVerifying,
        modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp).testTag("settings_check_update_btn"),
      ) {
        if (isChecking) {
          CircularProgressIndicator(modifier = Modifier.size(16.dp), strokeWidth = 2.dp)
        } else {
          Icon(Icons.Filled.Refresh, contentDescription = null, modifier = Modifier.size(18.dp))
        }
        Spacer(modifier = Modifier.width(8.dp))
        Text(
          text =
            when {
              isChecking -> "Memeriksa Pembaruan..."
              !isOnline -> "Periksa Pembaruan (Offline)"
              else -> "Periksa Pembaruan"
            },
        )
      }

      if (state.lastCheckedAtMs > 0L) {
        Text(
          text = "Terakhir diperiksa: ${formatCheckedTime(state.lastCheckedAtMs)}",
          style = MaterialTheme.typography.labelSmall,
          color = ocongColors.textMuted,
        )
      }
    }
  }
}

@Composable
fun ReleaseNotesDialog(
  state: AppUpdateUiState,
  onDismiss: () -> Unit,
  onUpdateNow: () -> Unit,
) {
  val update = state.availableUpdate ?: return
  val ocongColors = LocalOcongColors.current
  val meta = update.metadata

  OcongAdaptiveDialog(
    onDismissRequest = onDismiss,
    title = "Catatan Rilis ${formatVersionTag(meta.versionName)}",
    subtitle = "Versi terpasang: ${formatVersionTag(update.installedVersionName)} (Build ${update.installedVersionCode}) → Terbaru: Build ${meta.versionCode}",
    actions = {
      TextButton(
        onClick = onDismiss,
        modifier = Modifier.heightIn(min = 48.dp).testTag("release_notes_close_btn"),
      ) {
        Text("Tutup")
      }
      Button(
        onClick = {
          onDismiss()
          onUpdateNow()
        },
        enabled = state.status != AppUpdateStatus.DOWNLOADING && state.status != AppUpdateStatus.VERIFYING,
        modifier = Modifier.heightIn(min = 48.dp).testTag("release_notes_update_btn"),
      ) {
        Text(if (state.status == AppUpdateStatus.READY_TO_INSTALL) "Pasang Sekarang" else "Update Sekarang")
      }
    },
  ) {
    Column(
      modifier = Modifier.fillMaxWidth().verticalScroll(rememberScrollState()),
      verticalArrangement = Arrangement.spacedBy(10.dp),
    ) {
      Surface(
        shape = RoundedCornerShape(10.dp),
        color = ocongColors.bgInput,
        border = BorderStroke(1.dp, ocongColors.borderSubtle),
      ) {
        Column(
          modifier = Modifier.fillMaxWidth().padding(12.dp),
          verticalArrangement = Arrangement.spacedBy(4.dp),
        ) {
          val metaLine = buildReleaseMetaLine(meta)
          if (metaLine.isNotBlank()) {
            Text(
              text = metaLine,
              style = MaterialTheme.typography.labelSmall,
              color = ocongColors.textSecondary,
            )
          }
          Row(
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(6.dp),
          ) {
            Icon(Icons.Filled.Security, contentDescription = null, tint = ocongColors.emerald, modifier = Modifier.size(14.dp))
            Text(
              text = "SHA-256: ${meta.sha256.take(16)}…${meta.sha256.takeLast(8)}",
              style = MaterialTheme.typography.labelSmall,
              color = ocongColors.emerald,
            )
          }
        }
      }

      Text(
        text = meta.releaseNotes.ifBlank { "Peningkatan stabilitas, keamanan, dan performa Chat Ocong AI." },
        style = MaterialTheme.typography.bodyMedium,
        color = ocongColors.textPrimary,
      )
    }
  }
}

@Composable
fun MandatoryUpdateDialog(
  state: AppUpdateUiState,
  onUpdateNow: () -> Unit,
  onCancelDownload: () -> Unit,
  onMinimizeToBanner: () -> Unit,
) {
  val update = state.availableUpdate ?: return
  if (!update.isRequired || state.isMandatoryPromptDismissedTemporarily) return
  val ocongColors = LocalOcongColors.current
  val isDownloading = state.status == AppUpdateStatus.DOWNLOADING
  val isVerifying = state.status == AppUpdateStatus.VERIFYING
  val isReady = state.status == AppUpdateStatus.READY_TO_INSTALL

  OcongAdaptiveDialog(
    onDismissRequest = onMinimizeToBanner,
    title = "Pembaruan Wajib Tersedia",
    subtitle = "Versi ${formatVersionTag(update.metadata.versionName)} diperlukan untuk kompatibilitas penuh. Data lokal & login kamu tetap aman tersimpan.",
    actions = {
      if (isDownloading) {
        TextButton(onClick = onCancelDownload, modifier = Modifier.heightIn(min = 48.dp)) {
          Text("Batal")
        }
      } else {
        TextButton(onClick = onMinimizeToBanner, modifier = Modifier.heightIn(min = 48.dp)) {
          Text("Tutup")
        }
        Button(
          onClick = onUpdateNow,
          enabled = !isVerifying,
          colors = ButtonDefaults.buttonColors(containerColor = ocongColors.accent),
          modifier = Modifier.heightIn(min = 48.dp).testTag("mandatory_update_now_btn"),
        ) {
          Text(if (isReady) "Pasang Sekarang" else "Update Sekarang")
        }
      }
    },
  ) {
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
      Text(
        text = "Terpasang: ${formatVersionTag(update.installedVersionName)} (Build ${update.installedVersionCode}) • Terbaru: ${formatVersionTag(update.metadata.versionName)} (Build ${update.metadata.versionCode})",
        style = MaterialTheme.typography.bodySmall,
        color = ocongColors.textSecondary,
      )
      if (update.metadata.releaseNotes.isNotBlank()) {
        Text(
          text = update.metadata.releaseNotes.trim(),
          style = MaterialTheme.typography.bodySmall,
          color = ocongColors.textPrimary,
          maxLines = 5,
          overflow = TextOverflow.Ellipsis,
        )
      }
      if (isDownloading) {
        LinearProgressIndicator(
          progress = { (state.progressPercent.coerceIn(0, 100)) / 100f },
          modifier = Modifier.fillMaxWidth(),
        )
        Text(
          text = buildProgressSummary(state.bytesDownloaded, state.totalBytes, state.progressPercent),
          style = MaterialTheme.typography.labelSmall,
          color = ocongColors.textSecondary,
        )
      } else if (isVerifying) {
        LinearProgressIndicator(modifier = Modifier.fillMaxWidth())
        Text(
          text = "Memverifikasi SHA-256 & sertifikat APK...",
          style = MaterialTheme.typography.labelSmall,
          color = ocongColors.textSecondary,
        )
      } else if (state.isError && !state.statusMessage.isNullOrBlank()) {
        Text(
          text = state.statusMessage,
          style = MaterialTheme.typography.bodySmall,
          color = ocongColors.danger,
        )
      }
    }
  }
}

private fun buildReleaseMetaLine(metadata: AppUpdateMetadata): String {
  val parts = mutableListOf<String>()
  if (metadata.fileSize > 0L) {
    parts += "Ukuran: ${formatBytes(metadata.fileSize)}"
  }
  if (metadata.releaseDate.isNotBlank()) {
    parts += "Rilis: ${metadata.releaseDate.take(10)}"
  }
  return parts.joinToString(" • ")
}

private fun buildProgressSummary(downloaded: Long, total: Long, percent: Int): String {
  return if (total > 0L) {
    "${formatBytes(downloaded)} / ${formatBytes(total)} ($percent%)"
  } else {
    "Terunduh ${formatBytes(downloaded)}..."
  }
}

internal fun formatBytes(bytes: Long): String {
  if (bytes <= 0L) return "0 B"
  val kb = 1024.0
  val mb = kb * 1024.0
  return when {
    bytes >= mb -> String.format(Locale.US, "%.1f MB", bytes / mb)
    bytes >= kb -> String.format(Locale.US, "%.0f KB", bytes / kb)
    else -> "$bytes B"
  }
}

private fun formatVersionTag(versionName: String): String {
  val clean = versionName.trim().removePrefix("v").removePrefix("V")
  return "v${clean.ifBlank { "0" }}"
}

private fun formatCheckedTime(epochMs: Long): String {
  return runCatching {
    SimpleDateFormat("dd MMM yyyy, HH:mm", Locale.getDefault()).format(Date(epochMs))
  }.getOrDefault("-")
}
