package com.example.ui.billing

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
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
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.OpenInNew
import androidx.compose.material.icons.filled.CheckCircle
import androidx.compose.material.icons.filled.ContentCopy
import androidx.compose.material.icons.filled.ErrorOutline
import androidx.compose.material.icons.filled.Payments
import androidx.compose.material.icons.filled.QrCode2
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.material.icons.filled.WorkspacePremium
import androidx.compose.material3.Button
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import com.example.R
import com.example.core.network.UserDto
import com.example.core.qr.QrMatrixEncoder
import com.example.ui.adaptive.rememberAdaptiveLayoutSpec
import com.example.ui.theme.JetBrainsMonoFamily
import com.example.ui.theme.LocalOcongColors
import com.example.ui.theme.LocalOcongLanguagePref
import com.example.ui.theme.OcongPlaceholderText
import com.example.ui.theme.ProvideOcongAppLocale
import java.text.NumberFormat
import java.util.Locale

@Composable
fun PremiumQrisDialog(
  state: BillingQrisUiState,
  currentUser: UserDto?,
  onProofChange: (String) -> Unit,
  onSubmitProof: () -> Unit,
  onConfirmPayment: () -> Unit,
  onReloadQr: (Boolean) -> Unit,
  onProActivated: (UserDto) -> Unit,
  onDismiss: () -> Unit,
  onCheckStatus: () -> Unit = {},
) {
  val ocongColors = LocalOcongColors.current
  val uriHandler = LocalUriHandler.current
  @Suppress("DEPRECATION")
  val clipboardManager = LocalClipboardManager.current
  var copiedPayloadNotice by remember { mutableStateOf(false) }

  LaunchedEffect(state.activatedUser) {
    state.activatedUser?.let { proUser ->
      onProActivated(proUser)
    }
  }

  val isPro = currentUser?.plan.equals("pro", ignoreCase = true) || state.activatedUser != null
  val payment = state.payment
  val payloadStr = (payment?.qr_payload?.takeIf { it.isNotBlank() } ?: payment?.invoice_code).orEmpty()
  val qrMatrix = remember(payloadStr) {
    if (payloadStr.isNotBlank()) QrMatrixEncoder.encode(payloadStr) else null
  }
  val displayAmount = payment?.amount_idr?.takeIf { it >= 1000L } ?: state.basePriceIdr
  val paymentMethodLabel =
    when (state.gatewayProvider.lowercase(Locale.ROOT)) {
      "dana_api" -> "DANA Open API (Verifikasi Otomatis)"
      "dana_qris" -> "DANA QRIS Dinamis (Kode Unik)"
      else -> "DANA QRIS (Konfirmasi Server)"
    }

  val langPref = LocalOcongLanguagePref.current
  Dialog(
    onDismissRequest = onDismiss,
    properties = DialogProperties(usePlatformDefaultWidth = false),
  ) {
    ProvideOcongAppLocale(
      aiLanguageMode = langPref.mode,
      aiLanguageCode = langPref.code,
    ) {
    BoxWithConstraints(
      modifier =
        Modifier
          .fillMaxWidth()
          .systemBarsPadding()
          .imePadding()
          .padding(horizontal = 14.dp, vertical = 10.dp),
      contentAlignment = Alignment.Center,
    ) {
      val spec = rememberAdaptiveLayoutSpec(maxWidth, maxHeight)
      val twoColLandscape = (spec.isLandscape && maxWidth >= 540.dp) || (spec.isShortHeight && maxWidth >= 500.dp)
      val maxDialogWidth = if (twoColLandscape) 720.dp else 460.dp
      val maxDialogHeight = (maxHeight * 0.92f).coerceAtLeast(240.dp)
      val qrSize =
        when {
          spec.isShortHeight -> 132.dp
          twoColLandscape -> 168.dp
          else -> 144.dp
        }

      Surface(
        shape = RoundedCornerShape(22.dp),
        color = ocongColors.bgElevated,
        border = BorderStroke(1.dp, ocongColors.border),
        tonalElevation = 6.dp,
        modifier =
          Modifier
            .widthIn(max = maxDialogWidth)
            .fillMaxWidth()
            .heightIn(max = maxDialogHeight),
      ) {
        Column(
          modifier =
            Modifier
              .fillMaxWidth()
              .padding(
                horizontal = if (spec.isShortHeight) 16.dp else 18.dp,
                vertical = if (spec.isShortHeight) 12.dp else 14.dp,
              ),
          verticalArrangement = Arrangement.spacedBy(if (spec.isShortHeight) 8.dp else 8.dp),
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
              Icon(Icons.Filled.WorkspacePremium, contentDescription = null, tint = ocongColors.proGold)
              Text(
                text = "Ocong AI Premium Pro",
                style = if (spec.isShortHeight) MaterialTheme.typography.titleMedium else MaterialTheme.typography.titleLarge,
                fontWeight = FontWeight.Bold,
                color = ocongColors.textPrimary,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
              )
            }
            Surface(
              shape = RoundedCornerShape(999.dp),
              color = if (isPro) ocongColors.emeraldBg else ocongColors.indigoActiveBg,
              border = BorderStroke(1.dp, if (isPro) ocongColors.emerald.copy(alpha = 0.4f) else ocongColors.indigoActiveBorder),
            ) {
              Text(
                text = if (isPro) "PRO AKTIF" else formatIdrCurrency(displayAmount),
                style = MaterialTheme.typography.labelSmall,
                fontWeight = FontWeight.Bold,
                color = if (isPro) ocongColors.emerald else ocongColors.accent,
                modifier = Modifier.padding(horizontal = 10.dp, vertical = 4.dp),
              )
            }
          }

          Column(
            modifier =
              Modifier
                .fillMaxWidth()
                .weight(1f, fill = false)
                .verticalScroll(rememberScrollState()),
            verticalArrangement = Arrangement.spacedBy(if (spec.isShortHeight) 8.dp else 10.dp),
          ) {
            if (isPro) {
              Surface(
                shape = RoundedCornerShape(12.dp),
                color = ocongColors.emeraldBg,
                border = BorderStroke(1.dp, ocongColors.emerald.copy(alpha = 0.5f)),
                modifier = Modifier.fillMaxWidth().testTag("qris_pro_active_card"),
              ) {
                Row(
                  modifier = Modifier.padding(14.dp),
                  verticalAlignment = Alignment.CenterVertically,
                  horizontalArrangement = Arrangement.spacedBy(10.dp),
                ) {
                  Icon(Icons.Filled.CheckCircle, contentDescription = null, tint = ocongColors.emerald)
                  Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    Text("Paket Pro Aktif!", fontWeight = FontWeight.Bold, color = ocongColors.textPrimary)
                    Text(
                      "Gemini AI, Pencarian Internet Otomatis, Code Generation penuh, PHP Runtime & Agentic Coding tanpa batas kuota Free sudah terbuka.",
                      style = MaterialTheme.typography.bodySmall,
                      color = ocongColors.textSecondary,
                    )
                  }
                }
              }
            } else {
              val packageSummaryCard: @Composable (Boolean) -> Unit = { compact ->
                Surface(
                  shape = RoundedCornerShape(14.dp),
                  color = ocongColors.bgSidebar,
                  border = BorderStroke(1.dp, ocongColors.border),
                  modifier = Modifier.fillMaxWidth().testTag("qris_package_summary_card"),
                ) {
                  Column(
                    modifier = Modifier.fillMaxWidth().padding(if (compact) 10.dp else 12.dp),
                    verticalArrangement = Arrangement.spacedBy(if (compact) 4.dp else 5.dp),
                  ) {
                    Row(
                      modifier = Modifier.fillMaxWidth(),
                      horizontalArrangement = Arrangement.SpaceBetween,
                      verticalAlignment = Alignment.CenterVertically,
                    ) {
                      Column(modifier = Modifier.weight(1f)) {
                        Text(
                          text = state.packageName,
                          style = MaterialTheme.typography.titleSmall,
                          fontWeight = FontWeight.Bold,
                          color = ocongColors.textPrimary,
                        )
                        Text(
                          text = state.validityTerms,
                          style = MaterialTheme.typography.labelSmall,
                          color = ocongColors.textSecondary,
                        )
                      }
                      Spacer(modifier = Modifier.width(8.dp))
                      Text(
                        text = formatIdrCurrency(displayAmount),
                        style = MaterialTheme.typography.titleMedium,
                        fontWeight = FontWeight.Bold,
                        color = ocongColors.proGold,
                      )
                    }

                    if (!compact) {
                      Column(
                        modifier = Modifier.fillMaxWidth().padding(top = 2.dp).testTag("qris_benefits_card"),
                        verticalArrangement = Arrangement.spacedBy(2.dp),
                      ) {
                        val benefits = listOf(
                          "Akses Gemini AI + Pencarian Internet Otomatis & Thinking Mode",
                          "Bebas buat kode, script, website & API dari nol",
                          "PHP Runtime & Agentic Coding tanpa batas kuota Free",
                        )
                        benefits.forEach { perk ->
                          Row(
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(6.dp),
                          ) {
                            Icon(
                              Icons.Filled.CheckCircle,
                              contentDescription = null,
                              tint = ocongColors.emerald,
                              modifier = Modifier.size(13.dp),
                            )
                            Text(
                              text = perk,
                              style = MaterialTheme.typography.labelSmall,
                              color = ocongColors.textPrimary,
                            )
                          }
                        }
                      }
                    }
                  }
                }
              }

              val paymentMethodCard: @Composable () -> Unit = {
                Surface(
                  shape = RoundedCornerShape(12.dp),
                  color = ocongColors.bgInput,
                  border = BorderStroke(1.dp, ocongColors.borderSubtle),
                  modifier = Modifier.fillMaxWidth().testTag("qris_payment_method_card"),
                ) {
                  Row(
                    modifier = Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 8.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                  ) {
                    Icon(
                      Icons.Filled.Payments,
                      contentDescription = null,
                      tint = ocongColors.accent,
                      modifier = Modifier.size(18.dp),
                    )
                    Column(modifier = Modifier.weight(1f)) {
                      Text(
                        text = "Metode Pembayaran: $paymentMethodLabel",
                        style = MaterialTheme.typography.labelMedium,
                        fontWeight = FontWeight.SemiBold,
                        color = ocongColors.textPrimary,
                      )
                      Text(
                        text = "Scan QR pakai DANA atau e-wallet QRIS sesuai nominal tertera.",
                        style = MaterialTheme.typography.labelSmall,
                        color = ocongColors.textMuted,
                      )
                    }
                  }
                }
              }

              val statusAndErrorBanners: @Composable () -> Unit = {
                Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                  if (copiedPayloadNotice) {
                    Text(
                      text = "Kode QRIS disalin ke clipboard.",
                      style = MaterialTheme.typography.labelSmall,
                      color = ocongColors.emerald,
                    )
                  }
                  state.statusMessage?.let { msg ->
                    Surface(
                      shape = RoundedCornerShape(10.dp),
                      color = ocongColors.emeraldBg,
                      border = BorderStroke(1.dp, ocongColors.emerald.copy(alpha = 0.5f)),
                      modifier = Modifier.fillMaxWidth().testTag("qris_status_box"),
                    ) {
                      Text(
                        text = msg,
                        style = MaterialTheme.typography.bodySmall,
                        color = ocongColors.textPrimary,
                        modifier = Modifier.padding(10.dp),
                      )
                    }
                  }
                  state.errorMessage?.let { err ->
                    Surface(
                      shape = RoundedCornerShape(10.dp),
                      color = ocongColors.dangerBg,
                      border = BorderStroke(1.dp, ocongColors.danger),
                      modifier = Modifier.fillMaxWidth().testTag("qris_error_box"),
                    ) {
                      Row(
                        modifier = Modifier.padding(10.dp),
                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                        verticalAlignment = Alignment.Top,
                      ) {
                        Icon(
                          Icons.Filled.ErrorOutline,
                          contentDescription = null,
                          tint = ocongColors.danger,
                          modifier = Modifier.size(18.dp),
                        )
                        Text(
                          text = err,
                          style = MaterialTheme.typography.bodySmall,
                          color = ocongColors.textPrimary,
                          textAlign = TextAlign.Start,
                        )
                      }
                    }
                  }
                }
              }

              val emptyOrFailedTransactionCard: @Composable () -> Unit = {
                Surface(
                  shape = RoundedCornerShape(14.dp),
                  color = ocongColors.bgSidebar,
                  border = BorderStroke(1.dp, ocongColors.border),
                  modifier = Modifier.fillMaxWidth().testTag("qris_empty_fallback_card"),
                ) {
                  Column(
                    modifier = Modifier.fillMaxWidth().padding(14.dp),
                    verticalArrangement = Arrangement.spacedBy(10.dp),
                  ) {
                    Row(
                      verticalAlignment = Alignment.CenterVertically,
                      horizontalArrangement = Arrangement.spacedBy(8.dp),
                    ) {
                      Icon(Icons.Filled.QrCode2, contentDescription = null, tint = ocongColors.accent)
                      Text(
                        text = "Transaksi Pembayaran DANA",
                        style = MaterialTheme.typography.titleSmall,
                        fontWeight = FontWeight.Bold,
                        color = ocongColors.textPrimary,
                      )
                    }
                    Text(
                      text = "QR pembayaran aktif belum dimuat. Ketuk tombol di bawah untuk membuat transaksi DANA QRIS baru atau memeriksa status invoice terakhir.",
                      style = MaterialTheme.typography.bodySmall,
                      color = ocongColors.textSecondary,
                    )
                    Row(
                      modifier = Modifier.fillMaxWidth(),
                      horizontalArrangement = Arrangement.spacedBy(8.dp),
                    ) {
                      Button(
                        onClick = { onReloadQr(false) },
                        enabled = !state.isLoadingQr && !state.isCheckingStatus,
                        modifier = Modifier.weight(1f).heightIn(min = 48.dp).testTag("qris_retry_btn"),
                      ) {
                        Text("Buat / Muat QR")
                      }
                      OutlinedButton(
                        onClick = onCheckStatus,
                        enabled = !state.isLoadingQr && !state.isCheckingStatus,
                        modifier = Modifier.weight(1f).heightIn(min = 48.dp).testTag("qris_check_status_btn"),
                      ) {
                        if (state.isCheckingStatus) {
                          CircularProgressIndicator(modifier = Modifier.size(16.dp), strokeWidth = 2.dp)
                        } else {
                          Text("Cek Status")
                        }
                      }
                    }
                  }
                }
              }

              val qrCardContent: @Composable () -> Unit = {
                val pay = payment!!
                Surface(
                  shape = RoundedCornerShape(14.dp),
                  color = ocongColors.bgElevated,
                  border = BorderStroke(1.dp, ocongColors.border),
                  modifier = Modifier.fillMaxWidth(),
                ) {
                  Column(
                    modifier = Modifier.fillMaxWidth().padding(10.dp),
                    horizontalAlignment = Alignment.CenterHorizontally,
                    verticalArrangement = Arrangement.spacedBy(4.dp),
                  ) {
                    Text(
                      text = "${pay.merchant_name ?: "OCONG AI PRO"} · ${formatIdrCurrency(pay.amount_idr)}",
                      style = MaterialTheme.typography.titleSmall,
                      fontWeight = FontWeight.Bold,
                      color = ocongColors.textPrimary,
                    )

                    val statusText =
                      when (pay.status) {
                        "paid" -> "Lunas"
                        "expired" -> "Kedaluwarsa"
                        else -> "Menunggu Scan · ${formatCountdown(state.remainingSeconds)}"
                      }
                    Surface(
                      shape = RoundedCornerShape(999.dp),
                      color =
                        when (pay.status) {
                          "paid" -> ocongColors.emeraldBg
                          "expired" -> ocongColors.dangerBg
                          else -> ocongColors.warningBg
                        },
                    ) {
                      Text(
                        text = statusText,
                        style = MaterialTheme.typography.labelSmall,
                        fontWeight = FontWeight.SemiBold,
                        color =
                          when (pay.status) {
                            "paid" -> ocongColors.emerald
                            "expired" -> ocongColors.danger
                            else -> ocongColors.warning
                          },
                        modifier = Modifier.padding(horizontal = 10.dp, vertical = 3.dp),
                      )
                    }

                    if (qrMatrix != null && pay.status != "expired") {
                      Box(
                        modifier =
                          Modifier
                            .size(qrSize)
                            .background(Color.White, RoundedCornerShape(12.dp))
                            .padding(8.dp)
                            .testTag("qris_qr_canvas"),
                      ) {
                        Canvas(modifier = Modifier.matchParentSize()) {
                          val n = qrMatrix.size
                          val cell = size.width / n.toFloat()
                          for (r in 0 until n) {
                            for (c in 0 until n) {
                              if (qrMatrix[r][c]) {
                                drawRect(
                                  color = Color.Black,
                                  topLeft = Offset(c * cell, r * cell),
                                  size = Size(cell + 0.5f, cell + 0.5f),
                                )
                              }
                            }
                          }
                        }
                      }
                    }

                    Text(
                      text = "Invoice: ${pay.invoice_code}",
                      style = MaterialTheme.typography.labelSmall.copy(fontFamily = JetBrainsMonoFamily),
                      color = ocongColors.textMuted,
                    )

                    if (payloadStr.isNotBlank() && !spec.isShortHeight) {
                      Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                      ) {
                        OutlinedButton(
                          onClick = {
                            clipboardManager.setText(AnnotatedString(payloadStr))
                            copiedPayloadNotice = true
                          },
                          modifier = Modifier.weight(1f).heightIn(min = 48.dp).testTag("qris_copy_payload_btn"),
                        ) {
                          Icon(Icons.Filled.ContentCopy, contentDescription = null, modifier = Modifier.size(16.dp))
                          Spacer(modifier = Modifier.width(6.dp))
                          Text("Salin QRIS", maxLines = 1, overflow = TextOverflow.Ellipsis)
                        }
                        if (payloadStr.startsWith("http://", ignoreCase = true) ||
                          payloadStr.startsWith("https://", ignoreCase = true)
                        ) {
                          OutlinedButton(
                            onClick = { runCatching { uriHandler.openUri(payloadStr) } },
                            modifier = Modifier.weight(1f).heightIn(min = 48.dp),
                          ) {
                            Icon(Icons.AutoMirrored.Filled.OpenInNew, contentDescription = null, modifier = Modifier.size(16.dp))
                            Spacer(modifier = Modifier.width(6.dp))
                            Text("Buka DANA", maxLines = 1, overflow = TextOverflow.Ellipsis)
                          }
                        }
                      }
                    } else if (payloadStr.startsWith("http://", ignoreCase = true) ||
                      payloadStr.startsWith("https://", ignoreCase = true)
                    ) {
                      OutlinedButton(
                        onClick = { runCatching { uriHandler.openUri(payloadStr) } },
                        modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp),
                      ) {
                        Icon(Icons.AutoMirrored.Filled.OpenInNew, contentDescription = null, modifier = Modifier.size(16.dp))
                        Spacer(modifier = Modifier.width(6.dp))
                        Text("Buka Link DANA")
                      }
                    }
                  }
                }
              }

              val paymentActionsContent: @Composable () -> Unit = {
                val pay = payment!!
                Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                  if (pay.status == "pending" && state.gatewayProvider == "dana_qris") {
                    if (!pay.proof_note.isNullOrBlank()) {
                      Text(
                        text = "Info pengirim tercatat: \"${pay.proof_note}\" (menunggu dana masuk).",
                        style = MaterialTheme.typography.labelSmall,
                        color = ocongColors.emerald,
                      )
                    }
                    Row(
                      modifier = Modifier.fillMaxWidth(),
                      horizontalArrangement = Arrangement.spacedBy(8.dp),
                      verticalAlignment = Alignment.CenterVertically,
                    ) {
                      OutlinedTextField(
                        value = state.proofInput,
                        onValueChange = onProofChange,
                        label = { Text("Nama / Akun DANA pengirim") },
                        placeholder = { OcongPlaceholderText(stringResource(R.string.placeholder_qris_dana_proof)) },
                        singleLine = true,
                        modifier = Modifier.weight(1f).testTag("qris_proof_input"),
                      )
                      OutlinedButton(
                        onClick = onSubmitProof,
                        enabled = !state.isSubmittingProof,
                        modifier = Modifier.heightIn(min = 48.dp).testTag("qris_proof_submit_btn"),
                      ) {
                        Text(if (state.isSubmittingProof) "..." else "Kirim")
                      }
                    }
                  }

                  Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                  ) {
                    Button(
                      onClick = onConfirmPayment,
                      enabled = !state.isConfirming && pay.status != "paid",
                      modifier = Modifier.weight(1f).heightIn(min = 48.dp).testTag("qris_confirm_btn"),
                    ) {
                      if (state.isConfirming) {
                        CircularProgressIndicator(modifier = Modifier.size(16.dp), strokeWidth = 2.dp, color = Color.White)
                      } else {
                        Text("Saya Sudah Bayar")
                      }
                    }
                    OutlinedButton(
                      onClick = { onReloadQr(true) },
                      modifier = Modifier.heightIn(min = 48.dp).testTag("qris_refresh_btn"),
                    ) {
                      Icon(Icons.Filled.Refresh, contentDescription = "Buat QR baru", modifier = Modifier.size(18.dp))
                    }
                  }

                  statusAndErrorBanners()
                }
              }

              if (state.isLoadingQr) {
                if (!twoColLandscape) {
                  packageSummaryCard(false)
                  paymentMethodCard()
                }
                Box(
                  modifier = Modifier.fillMaxWidth().height(if (spec.isShortHeight) 120.dp else 170.dp),
                  contentAlignment = Alignment.Center,
                ) {
                  Column(
                    horizontalAlignment = Alignment.CenterHorizontally,
                    verticalArrangement = Arrangement.spacedBy(8.dp),
                  ) {
                    CircularProgressIndicator(color = ocongColors.accent)
                    Text("Menyiapkan QR pembayaran DANA...", style = MaterialTheme.typography.bodySmall, color = ocongColors.textSecondary)
                  }
                }
              } else if (twoColLandscape) {
                Row(
                  modifier = Modifier.fillMaxWidth().testTag("qris_landscape_two_column"),
                  horizontalArrangement = Arrangement.spacedBy(12.dp),
                  verticalAlignment = Alignment.Top,
                ) {
                  if (payment != null) {
                    Box(modifier = Modifier.weight(0.95f)) { qrCardContent() }
                    Column(
                      modifier = Modifier.weight(1.05f),
                      verticalArrangement = Arrangement.spacedBy(6.dp),
                    ) {
                      Surface(
                        shape = RoundedCornerShape(10.dp),
                        color = ocongColors.bgSidebar,
                        border = BorderStroke(1.dp, ocongColors.borderSubtle),
                        modifier = Modifier.fillMaxWidth().testTag("qris_package_summary_card"),
                      ) {
                        Row(
                          modifier = Modifier.fillMaxWidth().padding(horizontal = 10.dp, vertical = 6.dp),
                          horizontalArrangement = Arrangement.SpaceBetween,
                          verticalAlignment = Alignment.CenterVertically,
                        ) {
                          Text(
                            text = "${state.packageName} · $paymentMethodLabel",
                            style = MaterialTheme.typography.labelSmall,
                            fontWeight = FontWeight.SemiBold,
                            color = ocongColors.textPrimary,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                            modifier = Modifier.weight(1f),
                          )
                          Spacer(modifier = Modifier.width(6.dp))
                          Text(
                            text = formatIdrCurrency(displayAmount),
                            style = MaterialTheme.typography.labelMedium,
                            fontWeight = FontWeight.Bold,
                            color = ocongColors.proGold,
                          )
                        }
                      }
                      paymentActionsContent()
                    }
                  } else {
                    Column(
                      modifier = Modifier.weight(1f),
                      verticalArrangement = Arrangement.spacedBy(8.dp),
                    ) {
                      packageSummaryCard(spec.isShortHeight)
                      paymentMethodCard()
                    }
                    Column(
                      modifier = Modifier.weight(1f),
                      verticalArrangement = Arrangement.spacedBy(8.dp),
                    ) {
                      emptyOrFailedTransactionCard()
                      statusAndErrorBanners()
                    }
                  }
                }
              } else {
                packageSummaryCard(payment != null)
                paymentMethodCard()
                if (payment != null) {
                  qrCardContent()
                  paymentActionsContent()
                } else {
                  emptyOrFailedTransactionCard()
                  statusAndErrorBanners()
                }
              }
            }
          }

          Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.End,
          ) {
            TextButton(onClick = onDismiss, modifier = Modifier.heightIn(min = 48.dp)) {
              Text("Tutup")
            }
          }
        }
      }
    }
    }
  }
}

private fun formatIdrCurrency(amount: Long): String {
  val fmt = NumberFormat.getNumberInstance(Locale.forLanguageTag("id-ID"))
  return "Rp ${fmt.format(amount)}"
}

private fun formatCountdown(seconds: Int): String {
  val mins = seconds / 60
  val secs = seconds % 60
  return String.format(Locale.US, "%02d:%02d", mins, secs)
}
