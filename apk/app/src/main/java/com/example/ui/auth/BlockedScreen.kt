package com.example.ui.auth

import androidx.activity.compose.BackHandler
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.systemBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Block
import androidx.compose.material.icons.filled.FolderOpen
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.example.R
import com.example.ui.adaptive.rememberAdaptiveLayoutSpec
import com.example.ui.theme.LocalOcongColors
import com.example.ui.theme.OcongPlaceholderText

@Composable
fun BlockedScreen(
  blockedState: BlockedUiState,
  isOnline: Boolean,
  onEmailChange: (String) -> Unit,
  onAppealInputChange: (String) -> Unit,
  onToggleAppealForm: (Boolean) -> Unit,
  onSubmitAppeal: () -> Unit,
  onRefreshStatus: () -> Unit,
  onBackToLogin: () -> Unit,
  onEnterOfflineLocalMode: () -> Unit,
) {
  val ocongColors = LocalOcongColors.current

  BackHandler(enabled = blockedState.isAppealFormVisible) {
    onToggleAppealForm(false)
  }

  val isPermanent = blockedState.permanentBlocked || blockedState.appealStatus == "permanent"
  val isPending = blockedState.appealStatus == "pending"

  BoxWithConstraints(
    modifier =
      Modifier
        .fillMaxSize()
        .background(ocongColors.bgMain)
        .systemBarsPadding()
        .imePadding(),
  ) {
    val spec = rememberAdaptiveLayoutSpec(maxWidth, maxHeight)
    val twoColLandscape = spec.useTwoColumnForm && spec.isLandscape
    val cardPad = if (spec.isShortHeight) 16.dp else 24.dp

    val statusInfoContent: @Composable () -> Unit = {
      Column(
        horizontalAlignment = if (twoColLandscape) Alignment.Start else Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(if (spec.isShortHeight) 10.dp else 14.dp),
      ) {
        Row(
          verticalAlignment = Alignment.CenterVertically,
          horizontalArrangement = Arrangement.spacedBy(12.dp),
        ) {
          Surface(
            modifier = Modifier.size(if (spec.isShortHeight) 48.dp else 64.dp),
            shape = CircleShape,
            color = ocongColors.dangerBg,
          ) {
            Box(contentAlignment = Alignment.Center) {
              Icon(
                imageVector = Icons.Filled.Block,
                contentDescription = stringResource(R.string.cd_blocked_icon),
                tint = ocongColors.danger,
                modifier = Modifier.size(if (spec.isShortHeight) 26.dp else 34.dp),
              )
            }
          }
          if (twoColLandscape) {
            Text(
              text = stringResource(R.string.blocked_title),
              style = MaterialTheme.typography.titleLarge,
              fontWeight = FontWeight.Bold,
              color = ocongColors.textPrimary,
            )
          }
        }

        if (!twoColLandscape) {
          Text(
            text = stringResource(R.string.blocked_title),
            style = MaterialTheme.typography.headlineSmall,
            color = ocongColors.textPrimary,
          )
        }

        Text(
          text =
            "Akun lu telah diblokir oleh Admin karena terindikasi spam atau pelanggaran aturan. Lu tidak dapat membuka layanan Chat maupun AI (Gratis maupun Premium).",
          style = MaterialTheme.typography.bodyMedium,
          color = ocongColors.textSecondary,
        )

        Surface(
          modifier = Modifier.fillMaxWidth(),
          shape = RoundedCornerShape(12.dp),
          color = ocongColors.dangerBg,
          border = BorderStroke(1.dp, ocongColors.danger.copy(alpha = 0.35f)),
        ) {
          Column(modifier = Modifier.padding(14.dp)) {
            Text(
              text = "Alasan Pemblokiran:",
              style = MaterialTheme.typography.labelMedium,
              color = ocongColors.textSecondary,
            )
            Spacer(modifier = Modifier.height(4.dp))
            Text(
              text = blockedState.reason.ifBlank { "Spam / Pelanggaran Aturan" },
              style = MaterialTheme.typography.titleSmall,
              color = ocongColors.danger,
            )
          }
        }

        if (blockedState.email.isNotBlank()) {
          Text(
            text = "Akun: ${blockedState.email}",
            style = MaterialTheme.typography.bodySmall,
            color = ocongColors.textMuted,
          )
        }

        Text(
          text =
            if (isPermanent) {
              "Banding habis (${blockedState.appealRejectedCount}/${blockedState.maxAppeals} ditolak) — Blokir Permanen"
            } else {
              "Sisa kesempatan banding: ${blockedState.remainingAppeals}/${blockedState.maxAppeals}"
            },
          style = MaterialTheme.typography.labelMedium,
          fontWeight = FontWeight.SemiBold,
          color = if (isPermanent) ocongColors.danger else ocongColors.warning,
        )
      }
    }

    val appealActionsContent: @Composable () -> Unit = {
      Column(
        modifier = Modifier.fillMaxWidth(),
        verticalArrangement = Arrangement.spacedBy(if (spec.isShortHeight) 10.dp else 14.dp),
      ) {
        if (blockedState.appealStatus.isNotBlank()) {
          val statusMessage =
            when (blockedState.appealStatus) {
              "pending" -> "Banding sudah dikirim dan sedang menunggu tinjauan Admin."
              "rejected" ->
                "Banding terakhir ditolak Admin. Sisa kesempatan: ${blockedState.remainingAppeals}x."
              "permanent" ->
                "Batas 3x banding telah habis dan ditolak semua. Akun diblokir permanen."
              else -> "Status banding: ${blockedState.appealStatus}"
            }
          Surface(
            modifier = Modifier.fillMaxWidth(),
            shape = RoundedCornerShape(12.dp),
            color = if (isPending) ocongColors.warningBg else ocongColors.dangerBg,
          ) {
            Text(
              text = statusMessage,
              style = MaterialTheme.typography.bodySmall,
              color = if (isPending) ocongColors.warning else ocongColors.danger,
              modifier = Modifier.padding(12.dp),
            )
          }
        }

        AnimatedVisibility(visible = !blockedState.feedbackMessage.isNullOrBlank()) {
          Surface(
            modifier = Modifier.fillMaxWidth(),
            shape = RoundedCornerShape(12.dp),
            color =
              if (blockedState.isFeedbackError) ocongColors.dangerBg
              else ocongColors.successBg,
          ) {
            Text(
              text = blockedState.feedbackMessage.orEmpty(),
              style = MaterialTheme.typography.bodySmall,
              color =
                if (blockedState.isFeedbackError) ocongColors.danger
                else ocongColors.success,
              modifier = Modifier.padding(12.dp),
            )
          }
        }

        if (!blockedState.isAppealFormVisible) {
          Button(
            onClick = { onToggleAppealForm(true) },
            enabled = !isPermanent && !isPending && blockedState.remainingAppeals > 0,
            modifier =
              Modifier.fillMaxWidth().heightIn(min = 48.dp).testTag("blocked_open_appeal_button"),
            shape = RoundedCornerShape(12.dp),
          ) {
            Text(
              when {
                isPermanent -> "Banding Ditutup Permanen"
                isPending -> "Menunggu Tinjauan Admin"
                else -> stringResource(R.string.blocked_send_appeal)
              },
            )
          }
        } else {
          Column(
            modifier = Modifier.fillMaxWidth(),
            verticalArrangement = Arrangement.spacedBy(10.dp),
          ) {
            OutlinedTextField(
              value = blockedState.email,
              onValueChange = onEmailChange,
              label = { Text("Email Akun yang Diblokir") },
              placeholder = { OcongPlaceholderText(stringResource(R.string.placeholder_blocked_email)) },
              singleLine = true,
              modifier = Modifier.fillMaxWidth().testTag("blocked_email_input"),
              shape = RoundedCornerShape(12.dp),
              colors =
                OutlinedTextFieldDefaults.colors(
                  focusedContainerColor = ocongColors.bgInput,
                  unfocusedContainerColor = ocongColors.bgInput,
                  focusedBorderColor = ocongColors.accent,
                  unfocusedBorderColor = ocongColors.border,
                  focusedPlaceholderColor = ocongColors.textMuted,
                  unfocusedPlaceholderColor = ocongColors.textMuted,
                ),
            )

            OutlinedTextField(
              value = blockedState.appealInput,
              onValueChange = onAppealInputChange,
              label = { Text("Alasan Banding ke Admin (min. 10 karakter)") },
              placeholder = {
                OcongPlaceholderText(
                  text = stringResource(R.string.placeholder_blocked_appeal),
                  maxLines = 2,
                )
              },
              minLines = if (spec.isShortHeight) 2 else 3,
              maxLines = if (spec.isShortHeight) 4 else 5,
              modifier = Modifier.fillMaxWidth().testTag("blocked_appeal_input"),
              shape = RoundedCornerShape(12.dp),
              colors =
                OutlinedTextFieldDefaults.colors(
                  focusedContainerColor = ocongColors.bgInput,
                  unfocusedContainerColor = ocongColors.bgInput,
                  focusedBorderColor = ocongColors.accent,
                  unfocusedBorderColor = ocongColors.border,
                  focusedPlaceholderColor = ocongColors.textMuted,
                  unfocusedPlaceholderColor = ocongColors.textMuted,
                ),
            )

            Row(
              modifier = Modifier.fillMaxWidth(),
              horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
              OutlinedButton(
                onClick = { onToggleAppealForm(false) },
                modifier = Modifier.weight(1f).heightIn(min = 48.dp),
                shape = RoundedCornerShape(12.dp),
              ) {
                Text(stringResource(R.string.cancel))
              }
              Button(
                onClick = onSubmitAppeal,
                enabled = !blockedState.isSubmittingAppeal && isOnline,
                modifier =
                  Modifier
                    .weight(1.4f)
                    .heightIn(min = 48.dp)
                    .testTag("blocked_submit_appeal_button"),
                shape = RoundedCornerShape(12.dp),
              ) {
                if (blockedState.isSubmittingAppeal) {
                  CircularProgressIndicator(
                    modifier = Modifier.size(18.dp),
                    strokeWidth = 2.dp,
                    color = MaterialTheme.colorScheme.onPrimary,
                  )
                } else {
                  Text(stringResource(R.string.blocked_submit_appeal))
                }
              }
            }
          }
        }

        Row(
          modifier = Modifier.fillMaxWidth(),
          horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
          OutlinedButton(
            onClick = onRefreshStatus,
            enabled = !blockedState.isLoadingStatus && isOnline && blockedState.email.isNotBlank(),
            modifier = Modifier.weight(1f).heightIn(min = 48.dp).testTag("blocked_refresh_button"),
            shape = RoundedCornerShape(12.dp),
            colors =
              ButtonDefaults.outlinedButtonColors(
                containerColor = ocongColors.bgInput,
                contentColor = ocongColors.textPrimary,
              ),
          ) {
            if (blockedState.isLoadingStatus) {
              CircularProgressIndicator(modifier = Modifier.size(16.dp), strokeWidth = 2.dp)
            } else {
              Icon(Icons.Filled.Refresh, contentDescription = null, modifier = Modifier.size(16.dp))
              Spacer(modifier = Modifier.width(6.dp))
              Text("Cek Status")
            }
          }

          TextButton(
            onClick = onBackToLogin,
            modifier = Modifier.weight(1f).heightIn(min = 48.dp).testTag("blocked_back_login_button"),
          ) {
            Text(stringResource(R.string.back_to_login))
          }
        }

        OutlinedButton(
          onClick = onEnterOfflineLocalMode,
          modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp),
          shape = RoundedCornerShape(12.dp),
        ) {
          Icon(Icons.Filled.FolderOpen, contentDescription = null, modifier = Modifier.size(16.dp))
          Spacer(modifier = Modifier.width(8.dp))
          Text(stringResource(R.string.btn_local_offline_entry))
        }
      }
    }

    Column(
      modifier =
        Modifier
          .fillMaxSize()
          .verticalScroll(rememberScrollState())
          .padding(horizontal = if (maxWidth < 380.dp) 14.dp else 20.dp, vertical = if (spec.isShortHeight) 12.dp else 24.dp),
      horizontalAlignment = Alignment.CenterHorizontally,
      verticalArrangement = Arrangement.Center,
    ) {
      if (twoColLandscape) {
        Row(
          modifier = Modifier.widthIn(max = 920.dp).fillMaxWidth().testTag("blocked_landscape_two_column"),
          horizontalArrangement = Arrangement.spacedBy(16.dp),
          verticalAlignment = Alignment.Top,
        ) {
          Surface(
            modifier = Modifier.weight(1f),
            shape = RoundedCornerShape(18.dp),
            color = ocongColors.bgSidebar,
            border = BorderStroke(1.dp, ocongColors.danger.copy(alpha = 0.45f)),
          ) {
            Box(modifier = Modifier.padding(cardPad)) { statusInfoContent() }
          }
          Surface(
            modifier = Modifier.weight(1f),
            shape = RoundedCornerShape(18.dp),
            color = ocongColors.bgSidebar,
            border = BorderStroke(1.dp, ocongColors.border),
          ) {
            Box(modifier = Modifier.padding(cardPad)) { appealActionsContent() }
          }
        }
      } else {
        Surface(
          modifier = Modifier.widthIn(max = 480.dp).fillMaxWidth(),
          shape = RoundedCornerShape(18.dp),
          color = ocongColors.bgSidebar,
          border = BorderStroke(1.dp, ocongColors.danger.copy(alpha = 0.45f)),
        ) {
          Column(
            modifier = Modifier.padding(cardPad),
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(14.dp),
          ) {
            statusInfoContent()
            appealActionsContent()
          }
        }
      }
    }
  }
}
