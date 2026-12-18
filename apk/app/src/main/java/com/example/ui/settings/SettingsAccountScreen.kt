package com.example.ui.settings

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.Logout
import androidx.compose.material.icons.filled.AdminPanelSettings
import androidx.compose.material.icons.filled.CheckCircle
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.CloudSync
import androidx.compose.material.icons.filled.Delete
import androidx.compose.material.icons.filled.DeleteForever
import androidx.compose.material.icons.filled.Download
import androidx.compose.material.icons.filled.Key
import androidx.compose.material.icons.filled.Language
import androidx.compose.material.icons.filled.Psychology
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.material.icons.filled.Visibility
import androidx.compose.material.icons.filled.VisibilityOff
import androidx.compose.material.icons.filled.WorkspacePremium
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.example.R
import com.example.core.byok.ByokCatalog
import com.example.core.language.AiLanguageCatalog
import com.example.core.update.AppUpdateUiState
import com.example.ui.adaptive.OcongAdaptiveDialog
import com.example.ui.auth.AuthUiState
import com.example.ui.theme.LocalOcongColors
import com.example.ui.theme.OcongPlaceholderText
import com.example.ui.update.AppUpdateSettingsCard

enum class SettingsTab(val label: String, val tag: String) {
  AKUN("Akun", "settings_tab_akun"),
  TAMPILAN("Tampilan", "settings_tab_tampilan"),
  CHAT("Chat", "settings_tab_chat"),
  PRIVASI("Privasi", "settings_tab_privasi"),
}

@Composable
fun SettingsAccountScreen(
  authState: AuthUiState,
  onSetThemeMode: (String) -> Unit,
  onUpdateFontSize: (String) -> Unit,
  onUpdateCodeFontSize: (String) -> Unit,
  onUpdateEnterToSend: (Boolean) -> Unit,
  onUpdateUsername: (String, (Result<String>) -> Unit) -> Unit,
  onUpdatePassword: (String, String, (Result<String>) -> Unit) -> Unit,
  onOpenUpgradePro: () -> Unit,
  onOpenMemory: () -> Unit,
  onExportAllJson: () -> Unit,
  onClearAllHistory: () -> Unit,
  onOpenAdminPortal: (() -> Unit)?,
  onDeleteAccount: () -> Unit,
  onLogout: () -> Unit,
  onUpdateAiLanguage: (mode: String, code: String) -> Unit = { _, _ -> },
  onSelectByokProvider: (providerId: String) -> Unit = {},
  onToggleByokEnabled: (Boolean) -> Unit = {},
  onSaveByokConfig: (
    providerId: String,
    rawApiKeyOrBlankToKeep: String,
    modelId: String,
    customEndpoint: String,
    enabled: Boolean,
  ) -> Unit = { _, _, _, _, _ -> },
  onDeleteByokKey: (providerId: String) -> Unit = {},
  onFetchByokModels: (providerId: String, rawApiKeyDraft: String, customEndpoint: String) -> Unit = { _, _, _ -> },
  onTestByokConnection: (providerId: String, rawApiKeyDraft: String, modelId: String, customEndpoint: String) -> Unit = { _, _, _, _ -> },
  onLinkGoogleAccount: (((Result<String>) -> Unit) -> Unit)? = null,
  isLinkingGoogle: Boolean = false,
  appUpdateState: AppUpdateUiState = AppUpdateUiState(),
  onCheckUpdateManual: () -> Unit = {},
  onUpdateNow: () -> Unit = {},
  onCancelUpdateDownload: () -> Unit = {},
  onOpenUpdateReleaseNotes: () -> Unit = {},
  externalFeedback: Pair<Boolean, String>? = null,
  onClearExternalFeedback: () -> Unit = {},
) {
  val ocongColors = LocalOcongColors.current
  val user = authState.currentUser
  var selectedTab by rememberSaveable { mutableStateOf(SettingsTab.AKUN) }
  var feedbackText by remember { mutableStateOf<Pair<Boolean, String>?>(null) }

  LaunchedEffect(externalFeedback) {
    if (externalFeedback != null) {
      feedbackText = externalFeedback
      onClearExternalFeedback()
    }
  }

  var usernameDraft by remember(user?.id, user?.username) { mutableStateOf(user?.username.orEmpty()) }
  var currentPwDraft by remember(user?.id) { mutableStateOf("") }
  var newPwDraft by remember(user?.id) { mutableStateOf("") }
  var isSavingUsername by remember(user?.id) { mutableStateOf(false) }
  var isSavingPassword by remember(user?.id) { mutableStateOf(false) }
  var showCurrentPw by remember(user?.id) { mutableStateOf(false) }
  var showNewPw by remember(user?.id) { mutableStateOf(false) }
  var confirmClearHistory by rememberSaveable { mutableStateOf(false) }
  var confirmDeleteAccount by rememberSaveable { mutableStateOf(false) }

  BoxWithConstraints(modifier = Modifier.fillMaxWidth()) {
    val isWide = maxWidth >= 560.dp

    Column(verticalArrangement = Arrangement.spacedBy(14.dp)) {
    // Web-parity horizontal tab switcher
    Row(
      modifier = Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()),
      horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
      SettingsTab.entries.forEach { tab ->
        val selected = selectedTab == tab
        Surface(
          onClick = {
            selectedTab = tab
            feedbackText = null
            onClearExternalFeedback()
          },
          shape = RoundedCornerShape(10.dp),
          color = if (selected) ocongColors.bgElevated else ocongColors.bgSidebar,
          border = BorderStroke(1.dp, if (selected) ocongColors.accent else ocongColors.borderSubtle),
          modifier = Modifier.heightIn(min = 48.dp).testTag(tab.tag),
        ) {
          Box(
            contentAlignment = Alignment.Center,
            modifier = Modifier.padding(horizontal = 16.dp, vertical = 10.dp),
          ) {
            Text(
              text = tab.label,
              style = MaterialTheme.typography.labelLarge,
              fontWeight = if (selected) FontWeight.Bold else FontWeight.Medium,
              color = if (selected) ocongColors.textPrimary else ocongColors.textSecondary,
            )
          }
        }
      }
    }

    feedbackText?.let { (isErr, msg) ->
      Surface(
        shape = RoundedCornerShape(10.dp),
        color = if (isErr) ocongColors.dangerBg else ocongColors.emeraldBg,
        border = BorderStroke(1.dp, if (isErr) ocongColors.danger else ocongColors.emerald),
        modifier = Modifier.fillMaxWidth().testTag("settings_feedback_banner"),
      ) {
        Row(
          modifier = Modifier.fillMaxWidth().padding(start = 12.dp, top = 6.dp, bottom = 6.dp, end = 4.dp),
          verticalAlignment = Alignment.CenterVertically,
          horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
          Text(
            text = msg,
            style = MaterialTheme.typography.bodySmall,
            color = ocongColors.textPrimary,
            modifier = Modifier.weight(1f).padding(vertical = 6.dp),
          )
          IconButton(
            onClick = { feedbackText = null },
            modifier = Modifier.size(36.dp).testTag("settings_feedback_dismiss_btn"),
          ) {
            Icon(
              imageVector = Icons.Filled.Close,
              contentDescription = "Tutup pesan",
              tint = ocongColors.textSecondary,
              modifier = Modifier.size(16.dp),
            )
          }
        }
      }
    }

    when (selectedTab) {
      SettingsTab.AKUN -> {
        if (user == null) {
          Surface(
            shape = RoundedCornerShape(14.dp),
            color = ocongColors.bgElevated,
            border = BorderStroke(1.dp, ocongColors.border),
          ) {
            Column(
              modifier = Modifier.fillMaxWidth().padding(16.dp),
              verticalArrangement = Arrangement.spacedBy(10.dp),
            ) {
              Text("Mode Local Offline", style = MaterialTheme.typography.titleMedium, color = ocongColors.textPrimary)
              Text(
                "Kamu sedang memakai mode lokal tanpa login. Masuk ke akun Chat Ocong untuk membuka sinkronisasi cloud, memory, dan upgrade Pro.",
                style = MaterialTheme.typography.bodySmall,
                color = ocongColors.textSecondary,
              )
              Button(
                onClick = onLogout,
                modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp).testTag("settings_login_btn"),
              ) {
                Text("Masuk / Daftar Akun")
              }
            }
          }
        } else {
          // Upgrade Pro Banner / Status
          Surface(
            shape = RoundedCornerShape(14.dp),
            color = ocongColors.bgElevated,
            border = BorderStroke(1.dp, if (user.isProOrAdmin) ocongColors.proGold.copy(alpha = 0.5f) else ocongColors.border),
          ) {
            Column(
              modifier = Modifier.fillMaxWidth().padding(16.dp),
              verticalArrangement = Arrangement.spacedBy(10.dp),
            ) {
              Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(8.dp),
              ) {
                Icon(Icons.Filled.WorkspacePremium, contentDescription = null, tint = ocongColors.proGold)
                Text(
                  text = if (user.isProOrAdmin) "Paket Aktif: ${user.plan.uppercase()}" else "Upgrade ke Ocong AI Pro",
                  style = MaterialTheme.typography.titleMedium,
                  color = ocongColors.textPrimary,
                )
              }
              Text(
                text =
                  if (user.isProOrAdmin) {
                    "Semua fitur Gemini AI, Pencarian Internet Otomatis, Code Generation penuh, PHP Runtime & Agentic Coding tanpa batas tersedia untuk akunmu."
                  } else {
                    "Upgrade ke Pro via DANA QRIS (Rp 49.000) untuk membuka Gemini AI, Pencarian Internet Otomatis, Code Generation penuh, PHP Preview & Agentic Coding tanpa batas kuota Free."
                  },
                style = MaterialTheme.typography.bodySmall,
                color = ocongColors.textSecondary,
              )
              if (!user.isProOrAdmin) {
                Button(
                  onClick = onOpenUpgradePro,
                  modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp).testTag("settings_upgrade_pro_btn"),
                ) {
                  Icon(Icons.Filled.WorkspacePremium, contentDescription = null, modifier = Modifier.size(18.dp))
                  Spacer(modifier = Modifier.width(8.dp))
                  Text("Upgrade Pro (QRIS DANA)")
                }
              }
              if (onOpenAdminPortal != null) {
                OutlinedButton(
                  onClick = onOpenAdminPortal,
                  modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp).testTag("settings_open_admin_btn"),
                ) {
                  Icon(Icons.Filled.AdminPanelSettings, contentDescription = null, modifier = Modifier.size(18.dp))
                  Spacer(modifier = Modifier.width(8.dp))
                  Text("Buka Admin Portal Cloudflare D1")
                }
              }
            }
          }

          // Dual Login Methods Card (Email/Password + Google)
          Surface(
            shape = RoundedCornerShape(14.dp),
            color = ocongColors.bgElevated,
            border = BorderStroke(1.dp, ocongColors.border),
          ) {
            Column(
              modifier = Modifier.fillMaxWidth().padding(16.dp),
              verticalArrangement = Arrangement.spacedBy(8.dp),
            ) {
              Text("Akun & Metode Login", style = MaterialTheme.typography.titleSmall, color = ocongColors.textPrimary)
              Text(user.email, style = MaterialTheme.typography.bodyMedium, color = ocongColors.textSecondary)
              Text(
                text =
                  if (user.hasPassword) "Email & Password: Aktif"
                  else "Email & Password: Belum dibuat",
                style = MaterialTheme.typography.bodySmall,
                color = if (user.hasPassword) ocongColors.emerald else ocongColors.textSecondary,
              )
              Text(
                text =
                  if (user.isGoogleLinked) "Akun Google: Terhubung"
                  else "Akun Google: Belum terhubung",
                style = MaterialTheme.typography.bodySmall,
                color = if (user.isGoogleLinked) ocongColors.emerald else ocongColors.textSecondary,
              )
              if (!user.isGoogleLinked && onLinkGoogleAccount != null) {
                OutlinedButton(
                  onClick = {
                    onLinkGoogleAccount { res ->
                      feedbackText =
                        res.fold(
                          onSuccess = { false to it },
                          onFailure = { true to (it.message ?: "Gagal menghubungkan akun Google.") },
                        )
                    }
                  },
                  enabled = !isLinkingGoogle && authState.isOnline,
                  modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp).testTag("settings_link_google_btn"),
                ) {
                  if (isLinkingGoogle) {
                    CircularProgressIndicator(modifier = Modifier.size(18.dp), strokeWidth = 2.dp)
                  } else {
                    Text(stringResource(R.string.btn_link_google_account))
                  }
                }
              }
            }
          }

          val usernameCard: @Composable (Modifier) -> Unit = { cardMod ->
            Surface(
              modifier = cardMod,
              shape = RoundedCornerShape(14.dp),
              color = ocongColors.bgElevated,
              border = BorderStroke(1.dp, ocongColors.border),
            ) {
              Column(
                modifier = Modifier.fillMaxWidth().padding(16.dp),
                verticalArrangement = Arrangement.spacedBy(10.dp),
              ) {
                Text("Profil & Username", style = MaterialTheme.typography.titleSmall, color = ocongColors.textPrimary)
                OutlinedTextField(
                  value = usernameDraft,
                  onValueChange = { usernameDraft = it.take(40) },
                  label = { Text("Username") },
                  placeholder = { OcongPlaceholderText(stringResource(R.string.placeholder_settings_username)) },
                  singleLine = true,
                  enabled = !isSavingUsername,
                  modifier = Modifier.fillMaxWidth().testTag("settings_username_input"),
                )
                Button(
                  onClick = {
                    if (isSavingUsername) return@Button
                    isSavingUsername = true
                    feedbackText = null
                    onUpdateUsername(usernameDraft) { res ->
                      isSavingUsername = false
                      feedbackText =
                        res.fold(
                          onSuccess = { false to it },
                          onFailure = { true to (it.message ?: "Gagal memperbarui username.") },
                        )
                    }
                  },
                  enabled = !isSavingUsername && authState.isOnline,
                  modifier = Modifier.heightIn(min = 48.dp).testTag("settings_save_username_btn"),
                ) {
                  if (isSavingUsername) {
                    CircularProgressIndicator(
                      modifier = Modifier.size(16.dp),
                      strokeWidth = 2.dp,
                      color = MaterialTheme.colorScheme.onPrimary,
                    )
                    Spacer(modifier = Modifier.width(8.dp))
                    Text("Menyimpan...")
                  } else {
                    Text("Simpan Username")
                  }
                }
              }
            }
          }

          val passwordCard: @Composable (Modifier) -> Unit = { cardMod ->
            Surface(
              modifier = cardMod,
              shape = RoundedCornerShape(14.dp),
              color = ocongColors.bgElevated,
              border = BorderStroke(1.dp, ocongColors.border),
            ) {
              Column(
                modifier = Modifier.fillMaxWidth().padding(16.dp),
                verticalArrangement = Arrangement.spacedBy(10.dp),
              ) {
                Text(
                  text = if (user.hasPassword) "Ubah Password" else "Buat Password Login Email",
                  style = MaterialTheme.typography.titleSmall,
                  color = ocongColors.textPrimary,
                )
                if (!user.hasPassword) {
                  Text(
                    text = "Akun ini belum memiliki password. Buat password agar kamu juga bisa login via Email & Password.",
                    style = MaterialTheme.typography.bodySmall,
                    color = ocongColors.textSecondary,
                  )
                }
                if (user.hasPassword) {
                  OutlinedTextField(
                    value = currentPwDraft,
                    onValueChange = { currentPwDraft = it },
                    label = { Text("Password Saat Ini") },
                    placeholder = { OcongPlaceholderText(stringResource(R.string.placeholder_settings_current_password)) },
                    visualTransformation =
                      if (showCurrentPw) VisualTransformation.None else PasswordVisualTransformation(),
                    trailingIcon = {
                      IconButton(onClick = { showCurrentPw = !showCurrentPw }) {
                        Icon(
                          imageVector = if (showCurrentPw) Icons.Filled.VisibilityOff else Icons.Filled.Visibility,
                          contentDescription = "Tampilkan/Sembunyikan Password Saat Ini",
                        )
                      }
                    },
                    singleLine = true,
                    enabled = !isSavingPassword,
                    modifier = Modifier.fillMaxWidth().testTag("settings_current_pw_input"),
                  )
                }
                OutlinedTextField(
                  value = newPwDraft,
                  onValueChange = { newPwDraft = it },
                  label = { Text("Password Baru (min. 8 karakter, huruf + angka)") },
                  placeholder = { OcongPlaceholderText(stringResource(R.string.placeholder_settings_new_password)) },
                  visualTransformation =
                    if (showNewPw) VisualTransformation.None else PasswordVisualTransformation(),
                  trailingIcon = {
                    IconButton(onClick = { showNewPw = !showNewPw }) {
                      Icon(
                        imageVector = if (showNewPw) Icons.Filled.VisibilityOff else Icons.Filled.Visibility,
                        contentDescription = "Tampilkan/Sembunyikan Password Baru",
                      )
                    }
                  },
                  singleLine = true,
                  enabled = !isSavingPassword,
                  modifier = Modifier.fillMaxWidth().testTag("settings_new_pw_input"),
                )
                Button(
                  onClick = {
                    if (isSavingPassword) return@Button
                    isSavingPassword = true
                    feedbackText = null
                    onUpdatePassword(currentPwDraft, newPwDraft) { res ->
                      isSavingPassword = false
                      res.fold(
                        onSuccess = {
                          currentPwDraft = ""
                          newPwDraft = ""
                          feedbackText = false to it
                        },
                        onFailure = { feedbackText = true to (it.message ?: "Gagal menyimpan password.") },
                      )
                    }
                  },
                  enabled = !isSavingPassword && authState.isOnline,
                  modifier = Modifier.heightIn(min = 48.dp).testTag("settings_save_pw_btn"),
                ) {
                  if (isSavingPassword) {
                    CircularProgressIndicator(
                      modifier = Modifier.size(16.dp),
                      strokeWidth = 2.dp,
                      color = MaterialTheme.colorScheme.onPrimary,
                    )
                    Spacer(modifier = Modifier.width(8.dp))
                    Text("Menyimpan...")
                  } else {
                    Text("Simpan Password")
                  }
                }
              }
            }
          }

          if (isWide) {
            Row(
              modifier = Modifier.fillMaxWidth(),
              horizontalArrangement = Arrangement.spacedBy(12.dp),
              verticalAlignment = Alignment.Top,
            ) {
              usernameCard(Modifier.weight(1f))
              passwordCard(Modifier.weight(1f))
            }
          } else {
            usernameCard(Modifier.fillMaxWidth())
            passwordCard(Modifier.fillMaxWidth())
          }

          // Danger actions
          Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.spacedBy(10.dp),
          ) {
            OutlinedButton(
              onClick = onLogout,
              modifier = Modifier.weight(1f).heightIn(min = 48.dp).testTag("settings_logout_btn"),
            ) {
              Icon(Icons.AutoMirrored.Filled.Logout, contentDescription = null, modifier = Modifier.size(18.dp))
              Spacer(modifier = Modifier.width(6.dp))
              Text("Keluar")
            }
            OutlinedButton(
              onClick = { confirmDeleteAccount = true },
              colors = ButtonDefaults.outlinedButtonColors(contentColor = ocongColors.danger),
              border = BorderStroke(1.dp, ocongColors.danger.copy(alpha = 0.6f)),
              modifier = Modifier.weight(1f).heightIn(min = 48.dp).testTag("settings_delete_account_btn"),
            ) {
              Icon(Icons.Filled.DeleteForever, contentDescription = null, modifier = Modifier.size(18.dp))
              Spacer(modifier = Modifier.width(6.dp))
              Text("Hapus Akun")
            }
          }
        }

        AiLanguageSettingsCard(
          aiLanguageMode = authState.aiLanguageMode,
          aiLanguageCode = authState.aiLanguageCode,
          onUpdateAiLanguage = onUpdateAiLanguage,
        )

        ByokSettingsCard(
          authState = authState,
          onSelectProvider = onSelectByokProvider,
          onToggleByokEnabled = onToggleByokEnabled,
          onSaveByokConfig = onSaveByokConfig,
          onDeleteByokKey = onDeleteByokKey,
          onFetchByokModels = onFetchByokModels,
          onTestByokConnection = onTestByokConnection,
        )

        AppUpdateSettingsCard(
          state = appUpdateState,
          isOnline = authState.isOnline,
          onCheckManual = onCheckUpdateManual,
          onUpdateNow = onUpdateNow,
          onCancelDownload = onCancelUpdateDownload,
          onOpenReleaseNotes = onOpenUpdateReleaseNotes,
        )
      }

      SettingsTab.TAMPILAN -> {
        Surface(
          shape = RoundedCornerShape(14.dp),
          color = ocongColors.bgElevated,
          border = BorderStroke(1.dp, ocongColors.border),
        ) {
          Column(
            modifier = Modifier.fillMaxWidth().padding(16.dp),
            verticalArrangement = Arrangement.spacedBy(14.dp),
          ) {
            Text("Tema Aplikasi", style = MaterialTheme.typography.titleSmall, color = ocongColors.textPrimary)
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
              OptionChip(
                label = "Gelap (Dark)",
                selected = authState.isDarkTheme,
                onClick = { onSetThemeMode("dark") },
                tag = "settings_theme_dark",
                modifier = Modifier.weight(1f),
              )
              OptionChip(
                label = "Terang (Light)",
                selected = !authState.isDarkTheme,
                onClick = { onSetThemeMode("light") },
                tag = "settings_theme_light",
                modifier = Modifier.weight(1f),
              )
            }

            HorizontalDivider(color = ocongColors.borderSubtle)
            Text("Ukuran Teks Chat", style = MaterialTheme.typography.titleSmall, color = ocongColors.textPrimary)
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
              listOf("small" to "Kecil", "medium" to "Sedang", "large" to "Besar").forEach { (key, title) ->
                OptionChip(
                  label = title,
                  selected = authState.fontSize == key,
                  onClick = { onUpdateFontSize(key) },
                  tag = "settings_fontsize_$key",
                  modifier = Modifier.weight(1f),
                )
              }
            }

            HorizontalDivider(color = ocongColors.borderSubtle)
            Text("Ukuran Font Blok Kode", style = MaterialTheme.typography.titleSmall, color = ocongColors.textPrimary)
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
              listOf("12px", "13px", "14px", "15px").forEach { sz ->
                OptionChip(
                  label = sz,
                  selected = authState.codeFontSize == sz,
                  onClick = { onUpdateCodeFontSize(sz) },
                  tag = "settings_codefont_$sz",
                  modifier = Modifier.weight(1f),
                )
              }
            }
          }
        }
      }

      SettingsTab.CHAT -> {
        Surface(
          shape = RoundedCornerShape(14.dp),
          color = ocongColors.bgElevated,
          border = BorderStroke(1.dp, ocongColors.border),
        ) {
          Column(
            modifier = Modifier.fillMaxWidth().padding(16.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
          ) {
            Row(
              modifier = Modifier.fillMaxWidth(),
              verticalAlignment = Alignment.CenterVertically,
              horizontalArrangement = Arrangement.SpaceBetween,
            ) {
              Column(modifier = Modifier.weight(1f)) {
                Text("Enter untuk kirim pesan", style = MaterialTheme.typography.titleSmall, color = ocongColors.textPrimary)
                Text(
                  "Aktifkan agar tombol Send / Enter langsung mengirim prompt.",
                  style = MaterialTheme.typography.bodySmall,
                  color = ocongColors.textSecondary,
                )
              }
              Switch(
                checked = authState.enterToSend,
                onCheckedChange = onUpdateEnterToSend,
                modifier = Modifier.testTag("settings_enter_send_switch"),
              )
            }

            if (user != null) {
              HorizontalDivider(color = ocongColors.borderSubtle)
              OutlinedButton(
                onClick = onOpenMemory,
                modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp).testTag("settings_open_memory_btn"),
              ) {
                Icon(Icons.Filled.Psychology, contentDescription = null, modifier = Modifier.size(18.dp))
                Spacer(modifier = Modifier.width(8.dp))
                Text("Kelola Memory & Konteks AI")
              }
              OutlinedButton(
                onClick = { confirmClearHistory = true },
                colors = ButtonDefaults.outlinedButtonColors(contentColor = ocongColors.danger),
                modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp),
              ) {
                Text("Hapus Semua Riwayat Obrolan")
              }
            }
          }
        }
      }

      SettingsTab.PRIVASI -> {
        Surface(
          shape = RoundedCornerShape(14.dp),
          color = ocongColors.bgElevated,
          border = BorderStroke(1.dp, ocongColors.border),
        ) {
          Column(
            modifier = Modifier.fillMaxWidth().padding(16.dp),
            verticalArrangement = Arrangement.spacedBy(10.dp),
          ) {
            Text("Kontrol Data & Privasi", style = MaterialTheme.typography.titleSmall, color = ocongColors.textPrimary)
            if (user != null) {
              Button(
                onClick = onExportAllJson,
                modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp).testTag("settings_export_all_btn"),
              ) {
                Icon(Icons.Filled.Download, contentDescription = null, modifier = Modifier.size(18.dp))
                Spacer(modifier = Modifier.width(8.dp))
                Text("Export Semua Riwayat (JSON)")
              }
              OutlinedButton(
                onClick = onOpenMemory,
                modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp),
              ) {
                Text("Lihat / Hapus Memory AI")
              }
              OutlinedButton(
                onClick = { confirmClearHistory = true },
                colors = ButtonDefaults.outlinedButtonColors(contentColor = ocongColors.danger),
                modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp).testTag("settings_clear_history_btn"),
              ) {
                Text("Bersihkan Semua Riwayat Obrolan")
              }
              OutlinedButton(
                onClick = { confirmDeleteAccount = true },
                colors = ButtonDefaults.outlinedButtonColors(contentColor = ocongColors.danger),
                modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp),
              ) {
                Text("Hapus Akun Permanen")
              }
            } else {
              Text(
                "Saat dalam Mode Local Offline, seluruh file proyek lokal hanya tersimpan di penyimpanan internal aplikasi.",
                style = MaterialTheme.typography.bodySmall,
                color = ocongColors.textSecondary,
              )
            }
          }
        }
      }
    }
    }
  }

  if (confirmClearHistory) {
    OcongAdaptiveDialog(
      onDismissRequest = { confirmClearHistory = false },
      title = "Hapus Semua Riwayat?",
      actions = {
        TextButton(onClick = { confirmClearHistory = false }, modifier = Modifier.heightIn(min = 48.dp)) {
          Text("Batal")
        }
        Button(
          onClick = {
            confirmClearHistory = false
            onClearAllHistory()
          },
          colors = ButtonDefaults.buttonColors(containerColor = ocongColors.danger),
          modifier = Modifier.heightIn(min = 48.dp),
        ) {
          Text("Hapus Semua")
        }
      },
    ) {
      Text(
        text = "Semua percakapan kamu akan dihapus permanen dari Cloudflare D1 dan cache lokal.",
        style = MaterialTheme.typography.bodyMedium,
        color = ocongColors.textSecondary,
      )
    }
  }

  if (confirmDeleteAccount) {
    OcongAdaptiveDialog(
      onDismissRequest = { confirmDeleteAccount = false },
      title = "Hapus Akun Permanen?",
      actions = {
        TextButton(onClick = { confirmDeleteAccount = false }, modifier = Modifier.heightIn(min = 48.dp)) {
          Text("Batal")
        }
        Button(
          onClick = {
            confirmDeleteAccount = false
            onDeleteAccount()
          },
          colors = ButtonDefaults.buttonColors(containerColor = ocongColors.danger),
          modifier = Modifier.heightIn(min = 48.dp).testTag("settings_confirm_delete_account"),
        ) {
          Text("Hapus Akun")
        }
      },
    ) {
      Text(
        text = "Semua percakapan, memory, dan data akun kamu akan dihapus selamanya dan tidak dapat dipulihkan.",
        style = MaterialTheme.typography.bodyMedium,
        color = ocongColors.textSecondary,
      )
    }
  }
}

@Composable
private fun OptionChip(
  label: String,
  selected: Boolean,
  onClick: () -> Unit,
  tag: String,
  modifier: Modifier = Modifier,
) {
  val ocongColors = LocalOcongColors.current
  Surface(
    onClick = onClick,
    shape = RoundedCornerShape(10.dp),
    color = if (selected) ocongColors.accent.copy(alpha = 0.16f) else ocongColors.bgInput,
    border = BorderStroke(1.dp, if (selected) ocongColors.accent else ocongColors.borderSubtle),
    modifier = modifier.heightIn(min = 48.dp).testTag(tag),
  ) {
    Box(contentAlignment = Alignment.Center, modifier = Modifier.padding(horizontal = 8.dp, vertical = 10.dp)) {
      Text(
        text = label,
        style = MaterialTheme.typography.labelMedium,
        fontWeight = if (selected) FontWeight.Bold else FontWeight.Normal,
        color = if (selected) ocongColors.accent else ocongColors.textSecondary,
        maxLines = 1,
        overflow = TextOverflow.Ellipsis,
      )
    }
  }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun AiLanguageSettingsCard(
  aiLanguageMode: String,
  aiLanguageCode: String,
  onUpdateAiLanguage: (mode: String, code: String) -> Unit,
) {
  val ocongColors = LocalOcongColors.current
  val isAuto = aiLanguageMode.equals(AiLanguageCatalog.MODE_AUTO, ignoreCase = true)
  val isKnownPreset = AiLanguageCatalog.findByCode(aiLanguageCode) != null
  var customLangDraft by remember(aiLanguageCode) {
    mutableStateOf(if (isKnownPreset) "" else aiLanguageCode)
  }

  Surface(
    shape = RoundedCornerShape(14.dp),
    color = ocongColors.bgElevated,
    border = BorderStroke(1.dp, ocongColors.border),
    modifier = Modifier.fillMaxWidth().testTag("settings_ai_language_card"),
  ) {
    Column(
      modifier = Modifier.fillMaxWidth().padding(16.dp),
      verticalArrangement = Arrangement.spacedBy(10.dp),
    ) {
      Row(
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(8.dp),
      ) {
        Icon(Icons.Filled.Language, contentDescription = null, tint = ocongColors.accent)
        Column {
          Text(
            text = "Bahasa AI (Multilingual 18+)",
            style = MaterialTheme.typography.titleSmall,
            fontWeight = FontWeight.SemiBold,
            color = ocongColors.textPrimary,
          )
          Text(
            text = "Aktif: ${AiLanguageCatalog.displayLabel(aiLanguageMode, aiLanguageCode)}",
            style = MaterialTheme.typography.labelSmall,
            color = ocongColors.accent,
          )
        }
      }

      Text(
        text = "Pilih apakah AI otomatis mengikuti bahasa prompt kamu atau konsisten memakai bahasa pilihanmu. Kode sumber, identifier, nama file, dan istilah teknis selalu dipertahankan.",
        style = MaterialTheme.typography.bodySmall,
        color = ocongColors.textSecondary,
      )

      Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        OptionChip(
          label = "Otomatis (Ikuti Prompt)",
          selected = isAuto,
          onClick = { onUpdateAiLanguage(AiLanguageCatalog.MODE_AUTO, aiLanguageCode) },
          tag = "settings_lang_mode_auto",
          modifier = Modifier.weight(1f),
        )
        OptionChip(
          label = "Tetapkan Bahasa",
          selected = !isAuto,
          onClick = { onUpdateAiLanguage(AiLanguageCatalog.MODE_FIXED, aiLanguageCode) },
          tag = "settings_lang_mode_fixed",
          modifier = Modifier.weight(1f),
        )
      }

      FlowRow(
        modifier = Modifier.fillMaxWidth(),
        horizontalArrangement = Arrangement.spacedBy(6.dp),
        verticalArrangement = Arrangement.spacedBy(6.dp),
      ) {
        AiLanguageCatalog.SUPPORTED_LANGUAGES.forEach { lang ->
          val selected = !isAuto && aiLanguageCode.equals(lang.code, ignoreCase = true)
          Surface(
            onClick = { onUpdateAiLanguage(AiLanguageCatalog.MODE_FIXED, lang.code) },
            shape = RoundedCornerShape(8.dp),
            color = if (selected) ocongColors.accent.copy(alpha = 0.16f) else ocongColors.bgInput,
            border = BorderStroke(1.dp, if (selected) ocongColors.accent else ocongColors.borderSubtle),
            modifier = Modifier.testTag("settings_lang_chip_${lang.code}"),
          ) {
            Text(
              text = "${lang.displayName} (${lang.code})",
              style = MaterialTheme.typography.labelMedium,
              color = if (selected) ocongColors.accent else ocongColors.textSecondary,
              modifier = Modifier.padding(horizontal = 10.dp, vertical = 7.dp),
            )
          }
        }
      }

      Row(
        modifier = Modifier.fillMaxWidth(),
        horizontalArrangement = Arrangement.spacedBy(8.dp),
        verticalAlignment = Alignment.CenterVertically,
      ) {
        OutlinedTextField(
          value = customLangDraft,
          onValueChange = { customLangDraft = it.take(40) },
          label = { Text("Bahasa Kustom") },
          placeholder = { OcongPlaceholderText(stringResource(R.string.placeholder_settings_custom_language)) },
          singleLine = true,
          modifier = Modifier.weight(1f).testTag("settings_lang_custom_input"),
        )
        Button(
          onClick = {
            val clean = customLangDraft.trim()
            if (clean.isNotEmpty()) {
              onUpdateAiLanguage(AiLanguageCatalog.MODE_FIXED, clean)
            }
          },
          enabled = customLangDraft.isNotBlank(),
          modifier = Modifier.heightIn(min = 48.dp).testTag("settings_lang_custom_save"),
        ) {
          Text("Pakai")
        }
      }
    }
  }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun ByokSettingsCard(
  authState: AuthUiState,
  onSelectProvider: (String) -> Unit,
  onToggleByokEnabled: (Boolean) -> Unit,
  onSaveByokConfig: (String, String, String, String, Boolean) -> Unit,
  onDeleteByokKey: (String) -> Unit,
  onFetchByokModels: (String, String, String) -> Unit,
  onTestByokConnection: (String, String, String, String) -> Unit,
) {
  val ocongColors = LocalOcongColors.current
  val selectedProvider = remember(authState.byokProviderId) {
    ByokCatalog.findById(authState.byokProviderId)
  }
  var apiKeyDraft by remember(selectedProvider.id) { mutableStateOf("") }
  var showDraftKey by remember(selectedProvider.id) { mutableStateOf(false) }
  var modelDraft by remember(selectedProvider.id, authState.byokModelId) {
    mutableStateOf(authState.byokModelId.ifBlank { selectedProvider.defaultModel })
  }
  var customEndpointDraft by remember(selectedProvider.id, authState.byokCustomEndpoint) {
    mutableStateOf(if (selectedProvider.requiresCustomEndpoint) authState.byokCustomEndpoint else "")
  }
  var pendingClearApiKey by remember(selectedProvider.id) { mutableStateOf(false) }
  LaunchedEffect(authState.byokConfigSavedVersion) {
    if (pendingClearApiKey && authState.byokConfigSavedVersion > 0) {
      apiKeyDraft = ""
      pendingClearApiKey = false
    }
  }
  LaunchedEffect(authState.byokStatusIsError, authState.byokStatusMessage) {
    if (authState.byokStatusIsError && pendingClearApiKey) {
      pendingClearApiKey = false
    }
  }
  val effectiveEndpoint = if (selectedProvider.requiresCustomEndpoint) customEndpointDraft else ""
  val maskedKey = authState.byokMaskedKeys[selectedProvider.id]
  val hasStoredKey = selectedProvider.id in authState.byokConfiguredProviders

  Surface(
    shape = RoundedCornerShape(14.dp),
    color = ocongColors.bgElevated,
    border = BorderStroke(1.dp, if (authState.byokEnabled) ocongColors.accent.copy(alpha = 0.6f) else ocongColors.border),
    modifier = Modifier.fillMaxWidth().testTag("settings_byok_card"),
  ) {
    Column(
      modifier = Modifier.fillMaxWidth().padding(16.dp),
      verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
      Row(
        modifier = Modifier.fillMaxWidth(),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.SpaceBetween,
      ) {
        Row(
          modifier = Modifier.weight(1f),
          verticalAlignment = Alignment.CenterVertically,
          horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
          Icon(Icons.Filled.Key, contentDescription = null, tint = ocongColors.accent)
          Column {
            Text(
              text = "Custom AI / API Key (BYOK — ${ByokCatalog.PROVIDERS.size} Provider)",
              style = MaterialTheme.typography.titleSmall,
              fontWeight = FontWeight.SemiBold,
              color = ocongColors.textPrimary,
            )
            Text(
              text = "Key terenkripsi AES-256-GCM (Android Keystore) & tidak pernah dikirim ke log.",
              style = MaterialTheme.typography.labelSmall,
              color = ocongColors.textSecondary,
            )
          }
        }
        Switch(
          checked = authState.byokEnabled,
          onCheckedChange = onToggleByokEnabled,
          modifier = Modifier.testTag("settings_byok_enable_switch"),
        )
      }

      Text(
        text = "Pilih Provider Aktif (${ByokCatalog.PROVIDERS.size} Provider):",
        style = MaterialTheme.typography.labelMedium,
        color = ocongColors.textSecondary,
      )
      FlowRow(
        modifier = Modifier.fillMaxWidth(),
        horizontalArrangement = Arrangement.spacedBy(6.dp),
        verticalArrangement = Arrangement.spacedBy(6.dp),
      ) {
        ByokCatalog.PROVIDERS.forEach { provider ->
          val isSelected = provider.id == selectedProvider.id
          val isConfigured = provider.id in authState.byokConfiguredProviders
          Surface(
            onClick = { onSelectProvider(provider.id) },
            shape = RoundedCornerShape(8.dp),
            color = if (isSelected) ocongColors.accent.copy(alpha = 0.18f) else ocongColors.bgInput,
            border = BorderStroke(1.dp, if (isSelected) ocongColors.accent else ocongColors.borderSubtle),
            modifier = Modifier.testTag("settings_byok_provider_${provider.id}"),
          ) {
            Row(
              modifier = Modifier.padding(horizontal = 10.dp, vertical = 7.dp),
              verticalAlignment = Alignment.CenterVertically,
              horizontalArrangement = Arrangement.spacedBy(4.dp),
            ) {
              if (isConfigured) {
                Icon(
                  Icons.Filled.CheckCircle,
                  contentDescription = null,
                  tint = ocongColors.emerald,
                  modifier = Modifier.size(13.dp),
                )
              }
              Text(
                text = provider.displayName,
                style = MaterialTheme.typography.labelMedium,
                fontWeight = if (isSelected) FontWeight.Bold else FontWeight.Normal,
                color = if (isSelected) ocongColors.accent else ocongColors.textPrimary,
              )
            }
          }
        }
      }

      if (hasStoredKey && maskedKey != null) {
        Surface(
          shape = RoundedCornerShape(8.dp),
          color = ocongColors.emeraldBg,
          border = BorderStroke(1.dp, ocongColors.emerald.copy(alpha = 0.5f)),
        ) {
          Row(
            modifier = Modifier.fillMaxWidth().padding(horizontal = 10.dp, vertical = 8.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.SpaceBetween,
          ) {
            Text(
              text = "API Key tersimpan (${selectedProvider.displayName}): $maskedKey",
              style = MaterialTheme.typography.labelSmall,
              color = ocongColors.textPrimary,
              modifier = Modifier.weight(1f),
            )
            TextButton(
              onClick = {
                apiKeyDraft = ""
                onDeleteByokKey(selectedProvider.id)
              },
              modifier = Modifier.testTag("settings_byok_delete_key_btn"),
            ) {
              Icon(Icons.Filled.Delete, contentDescription = null, tint = ocongColors.danger, modifier = Modifier.size(16.dp))
              Spacer(modifier = Modifier.width(4.dp))
              Text("Hapus", color = ocongColors.danger)
            }
          }
        }
      }

      OutlinedTextField(
        value = apiKeyDraft,
        onValueChange = { apiKeyDraft = it },
        label = {
          Text(
            if (hasStoredKey) "Ganti API Key ${selectedProvider.displayName} (kosongkan jika tetap)"
            else "API Key ${selectedProvider.displayName}",
          )
        },
        placeholder = {
          OcongPlaceholderText(
            text =
              when (selectedProvider.id) {
                "custom" -> stringResource(R.string.placeholder_byok_custom_key)
                "mistral", "together" -> stringResource(R.string.placeholder_byok_generic_key)
                else -> selectedProvider.keyPlaceholder
              },
          )
        },
        singleLine = true,
        visualTransformation = if (showDraftKey) VisualTransformation.None else PasswordVisualTransformation(),
        trailingIcon = {
          IconButton(onClick = { showDraftKey = !showDraftKey }) {
            Icon(
              imageVector = if (showDraftKey) Icons.Filled.VisibilityOff else Icons.Filled.Visibility,
              contentDescription = "Tampilkan/Sembunyikan API Key",
            )
          }
        },
        modifier = Modifier.fillMaxWidth().testTag("settings_byok_key_input"),
      )

      if (selectedProvider.requiresCustomEndpoint) {
        OutlinedTextField(
          value = customEndpointDraft,
          onValueChange = { customEndpointDraft = it },
          label = { Text("Base URL OpenAI-Compatible (HTTPS wajib)") },
          placeholder = { OcongPlaceholderText(stringResource(R.string.placeholder_byok_custom_endpoint)) },
          singleLine = true,
          modifier = Modifier.fillMaxWidth().testTag("settings_byok_endpoint_input"),
        )
      }

      OutlinedTextField(
        value = modelDraft,
        onValueChange = { modelDraft = it },
        label = { Text("ID Model Aktif (atau isi Model Kustom)") },
        placeholder = { OcongPlaceholderText(selectedProvider.defaultModel) },
        singleLine = true,
        modifier = Modifier.fillMaxWidth().testTag("settings_byok_model_input"),
      )

      val modelChips = remember(authState.byokAvailableModels, selectedProvider.id) {
        (authState.byokAvailableModels.ifEmpty { selectedProvider.curatedModels }).take(16)
      }
      if (modelChips.isNotEmpty()) {
        FlowRow(
          modifier = Modifier.fillMaxWidth(),
          horizontalArrangement = Arrangement.spacedBy(6.dp),
          verticalArrangement = Arrangement.spacedBy(6.dp),
        ) {
          modelChips.forEach { m ->
            val selected = modelDraft.trim() == m
            Surface(
              onClick = { modelDraft = m },
              shape = RoundedCornerShape(8.dp),
              color = if (selected) ocongColors.accent.copy(alpha = 0.16f) else ocongColors.bgInput,
              border = BorderStroke(1.dp, if (selected) ocongColors.accent else ocongColors.borderSubtle),
            ) {
              Text(
                text = m,
                style = MaterialTheme.typography.labelSmall,
                color = if (selected) ocongColors.accent else ocongColors.textSecondary,
                modifier = Modifier.padding(horizontal = 8.dp, vertical = 6.dp),
              )
            }
          }
        }
      }

      Row(
        modifier = Modifier.fillMaxWidth(),
        horizontalArrangement = Arrangement.spacedBy(8.dp),
      ) {
        OutlinedButton(
          onClick = {
            onFetchByokModels(selectedProvider.id, apiKeyDraft, effectiveEndpoint)
          },
          enabled = !authState.isFetchingByokModels && !authState.isTestingByok,
          modifier = Modifier.weight(1f).heightIn(min = 48.dp).testTag("settings_byok_fetch_models_btn"),
        ) {
          if (authState.isFetchingByokModels) {
            CircularProgressIndicator(modifier = Modifier.size(16.dp), strokeWidth = 2.dp)
          } else {
            Icon(Icons.Filled.Refresh, contentDescription = null, modifier = Modifier.size(16.dp))
          }
          Spacer(modifier = Modifier.width(6.dp))
          Text("Ambil Model", maxLines = 1, overflow = TextOverflow.Ellipsis)
        }

        OutlinedButton(
          onClick = {
            onTestByokConnection(selectedProvider.id, apiKeyDraft, modelDraft, effectiveEndpoint)
          },
          enabled = !authState.isTestingByok && !authState.isFetchingByokModels,
          modifier = Modifier.weight(1f).heightIn(min = 48.dp).testTag("settings_byok_test_btn"),
        ) {
          if (authState.isTestingByok) {
            CircularProgressIndicator(modifier = Modifier.size(16.dp), strokeWidth = 2.dp)
          } else {
            Icon(Icons.Filled.CloudSync, contentDescription = null, modifier = Modifier.size(16.dp))
          }
          Spacer(modifier = Modifier.width(6.dp))
          Text("Uji Koneksi", maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
      }

      Button(
        onClick = {
          val willEnable =
            authState.byokEnabled || apiKeyDraft.isNotBlank() || hasStoredKey
          pendingClearApiKey = apiKeyDraft.isNotBlank()
          onSaveByokConfig(
            selectedProvider.id,
            apiKeyDraft,
            modelDraft,
            effectiveEndpoint,
            willEnable,
          )
        },
        enabled = !authState.isFetchingByokModels && !authState.isTestingByok,
        modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp).testTag("settings_byok_save_btn"),
      ) {
        Text("Simpan Konfigurasi & API Key")
      }

      authState.byokStatusMessage?.let { statusMsg ->
        Surface(
          shape = RoundedCornerShape(8.dp),
          color = if (authState.byokStatusIsError) ocongColors.dangerBg else ocongColors.emeraldBg,
          border = BorderStroke(1.dp, if (authState.byokStatusIsError) ocongColors.danger else ocongColors.emerald),
        ) {
          Text(
            text = statusMsg,
            style = MaterialTheme.typography.bodySmall,
            color = ocongColors.textPrimary,
            modifier = Modifier.fillMaxWidth().padding(10.dp).testTag("settings_byok_status_banner"),
          )
        }
      }

      Text(
        text = "Catatan backend: penyimpanan Keystore terenkripsi, ambil /models, uji koneksi langsung ke provider, dan sinkronisasi preferensi sudah aktif. Routing chat server-side melalui kunci BYOK membutuhkan endpoint BYOK di Cloudflare Worker.",
        style = MaterialTheme.typography.labelSmall,
        color = ocongColors.textMuted,
      )
    }
  }
}
