package com.example.ui.admin

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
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
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.example.R
import com.example.core.network.AdminPaymentRowDto
import com.example.core.network.AdminUserRowDto
import com.example.ui.adaptive.OcongAdaptiveDialog
import com.example.ui.theme.LocalOcongColors
import com.example.ui.theme.OcongPlaceholderText
import java.text.NumberFormat
import java.util.Locale
import kotlinx.coroutines.delay

private val ADMIN_SORT_OPTIONS =
  listOf(
    "newest" to "Terbaru",
    "oldest" to "Terlama",
    "conversations" to "Obrolan",
    "email" to "Email",
  )

private fun adminSortLabel(key: String): String =
  ADMIN_SORT_OPTIONS.firstOrNull { it.first == key }?.second ?: key

@Composable
fun AdminPortalScreen(
  state: AdminUiState,
  currentAdminUserId: Long?,
  onLoadDatabase: (search: String, filter: String, sort: String, page: Int) -> Unit,
  onSelectTab: (String) -> Unit,
  onUpdateUserPlan: (Long, String) -> Unit,
  onOpenBlockDialog: (Long, String) -> Unit,
  onDismissBlockDialog: () -> Unit,
  onConfirmBlockUser: (Long, Boolean, String) -> Unit,
  onRejectAppeal: (Long) -> Unit,
  onApprovePayment: (String) -> Unit,
  onRejectPayment: (String) -> Unit,
  onClearMessages: () -> Unit = {},
) {
  val ocongColors = LocalOcongColors.current
  val db = state.database
  var sortMenuOpen by remember { mutableStateOf(false) }
  var searchDraft by remember(state.searchQuery) { mutableStateOf(state.searchQuery) }

  LaunchedEffect(currentAdminUserId) {
    if (db == null && !state.isLoading) {
      onLoadDatabase(state.searchQuery, state.filter, state.sort, 1)
    }
  }

  LaunchedEffect(searchDraft, state.activeTab) {
    if (state.activeTab == "users" && searchDraft != state.searchQuery) {
      delay(350L)
      onLoadDatabase(searchDraft, state.filter, state.sort, 1)
    }
  }

  BoxWithConstraints(modifier = Modifier.fillMaxWidth()) {
    val isFourColStats = maxWidth >= 660.dp
    val isTwoColCards = maxWidth >= 680.dp

    Column(
      modifier = Modifier.fillMaxWidth().testTag("admin_portal_screen"),
      verticalArrangement = Arrangement.spacedBy(14.dp),
    ) {
    Row(
      modifier = Modifier.fillMaxWidth(),
      horizontalArrangement = Arrangement.SpaceBetween,
      verticalAlignment = Alignment.CenterVertically,
    ) {
      Column(modifier = Modifier.weight(1f)) {
        Text(
          text = "Admin Portal (${db?.databaseEngine ?: "Cloudflare D1"})",
          style = MaterialTheme.typography.titleMedium,
          fontWeight = FontWeight.Bold,
          color = ocongColors.textPrimary,
        )
        if (db != null) {
          Text(
            text =
              if (db.webhookConfigured) "Webhook BILLING_WEBHOOK_SECRET aktif"
              else "Webhook secret belum diset di Worker",
            style = MaterialTheme.typography.labelSmall,
            color = if (db.webhookConfigured) ocongColors.emerald else ocongColors.warning,
          )
        }
      }
      Spacer(modifier = Modifier.width(8.dp))
      OutlinedButton(
        onClick = { onLoadDatabase(searchDraft, state.filter, state.sort, state.page) },
        enabled = !state.isLoading && !state.isMutating,
        modifier = Modifier.heightIn(min = 48.dp).testTag("admin_refresh_btn"),
      ) {
        if (state.isLoading) {
          CircularProgressIndicator(modifier = Modifier.size(16.dp), strokeWidth = 2.dp)
        } else {
          Icon(Icons.Filled.Refresh, contentDescription = null, modifier = Modifier.size(18.dp))
        }
        Spacer(modifier = Modifier.width(6.dp))
        Text(if (state.isLoading) "Memuat..." else "Muat Ulang", maxLines = 1)
      }
    }

    state.statusMessage?.let { msg ->
      Surface(
        shape = RoundedCornerShape(10.dp),
        color = ocongColors.emeraldBg,
        border = BorderStroke(1.dp, ocongColors.emerald),
        modifier = Modifier.fillMaxWidth().testTag("admin_status_banner"),
      ) {
        Row(
          modifier = Modifier.fillMaxWidth().padding(start = 12.dp, top = 6.dp, bottom = 6.dp, end = 4.dp),
          verticalAlignment = Alignment.CenterVertically,
        ) {
          Text(
            msg,
            style = MaterialTheme.typography.bodySmall,
            color = ocongColors.textPrimary,
            modifier = Modifier.weight(1f).padding(vertical = 6.dp),
          )
          IconButton(onClick = onClearMessages, modifier = Modifier.size(36.dp)) {
            Icon(Icons.Filled.Close, contentDescription = "Tutup pesan", tint = ocongColors.textSecondary, modifier = Modifier.size(16.dp))
          }
        }
      }
    }

    state.errorMessage?.let { err ->
      Surface(
        shape = RoundedCornerShape(10.dp),
        color = ocongColors.dangerBg,
        border = BorderStroke(1.dp, ocongColors.danger),
        modifier = Modifier.fillMaxWidth().testTag("admin_error_banner"),
      ) {
        Row(
          modifier = Modifier.fillMaxWidth().padding(start = 12.dp, top = 6.dp, bottom = 6.dp, end = 4.dp),
          verticalAlignment = Alignment.CenterVertically,
        ) {
          Text(
            err,
            style = MaterialTheme.typography.bodySmall,
            color = ocongColors.textPrimary,
            modifier = Modifier.weight(1f).padding(vertical = 6.dp),
          )
          IconButton(onClick = onClearMessages, modifier = Modifier.size(36.dp)) {
            Icon(Icons.Filled.Close, contentDescription = "Tutup pesan", tint = ocongColors.textSecondary, modifier = Modifier.size(16.dp))
          }
        }
      }
    }

    if (state.isLoading && db == null) {
      Box(modifier = Modifier.fillMaxWidth().padding(32.dp), contentAlignment = Alignment.Center) {
        CircularProgressIndicator(color = ocongColors.accent)
      }
    } else if (db != null) {
      val stats = db.stats
      if (isFourColStats) {
        Row(
          modifier = Modifier.fillMaxWidth().height(IntrinsicSize.Min).testTag("admin_four_col_stats"),
          horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
          AdminStatTile(
            label = "Total Users",
            value = stats.totalUsers.toString(),
            sub = "${stats.proUsers} Pro · ${stats.blockedUsers} Blokir",
            modifier = Modifier.weight(1f).fillMaxHeight(),
          )
          AdminStatTile(
            label = "Pending DANA",
            value = stats.pendingPayments.toString(),
            sub = "${stats.pendingAppeals} Banding",
            modifier = Modifier.weight(1f).fillMaxHeight(),
          )
          AdminStatTile(
            label = "Pendapatan",
            value = formatAdminIdr(stats.totalRevenueIdr),
            sub = "${stats.paidPayments} lunas",
            modifier = Modifier.weight(1f).fillMaxHeight(),
          )
          AdminStatTile(
            label = "Obrolan & Pesan",
            value = stats.totalConversations.toString(),
            sub = "${stats.totalMessages} pesan",
            modifier = Modifier.weight(1f).fillMaxHeight(),
          )
        }
      } else {
        Row(modifier = Modifier.fillMaxWidth().height(IntrinsicSize.Min), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
          AdminStatTile(
            label = "Total Users",
            value = stats.totalUsers.toString(),
            sub = "${stats.proUsers} Pro · ${stats.blockedUsers} Blokir",
            modifier = Modifier.weight(1f).fillMaxHeight(),
          )
          AdminStatTile(
            label = "Pending DANA",
            value = stats.pendingPayments.toString(),
            sub = "${stats.pendingAppeals} Banding",
            modifier = Modifier.weight(1f).fillMaxHeight(),
          )
        }
        Row(modifier = Modifier.fillMaxWidth().height(IntrinsicSize.Min), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
          AdminStatTile(
            label = "Pendapatan",
            value = formatAdminIdr(stats.totalRevenueIdr),
            sub = "${stats.paidPayments} lunas",
            modifier = Modifier.weight(1f).fillMaxHeight(),
          )
          AdminStatTile(
            label = "Obrolan & Pesan",
            value = stats.totalConversations.toString(),
            sub = "${stats.totalMessages} pesan",
            modifier = Modifier.weight(1f).fillMaxHeight(),
          )
        }
      }

      // Tabs: Pembayaran DANA / Database Users
      Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        AdminTabChip(
          label = "Pembayaran DANA (${db.payments.size})",
          selected = state.activeTab == "payments",
          onClick = { onSelectTab("payments") },
          tag = "admin_tab_payments",
          modifier = Modifier.weight(1f),
        )
        AdminTabChip(
          label = "Database Users (${db.pagination.total})",
          selected = state.activeTab == "users",
          onClick = { onSelectTab("users") },
          tag = "admin_tab_users",
          modifier = Modifier.weight(1f),
        )
      }

      if (state.activeTab == "payments") {
        if (db.payments.isEmpty()) {
          Text("Belum ada transaksi QRIS DANA.", style = MaterialTheme.typography.bodySmall, color = ocongColors.textMuted)
        } else if (isTwoColCards) {
          Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
            db.payments.chunked(2).forEach { pair ->
              Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(10.dp),
              ) {
                pair.forEach { pay ->
                  Box(modifier = Modifier.weight(1f)) {
                    AdminPaymentCard(
                      payment = pay,
                      currentAdminUserId = currentAdminUserId,
                      isBusy = state.isMutating,
                      onApprove = { onApprovePayment(pay.invoice_code) },
                      onReject = { onRejectPayment(pay.invoice_code) },
                      onToggleBlock = {
                        if (pay.user_premium_blocked == 1) {
                          onConfirmBlockUser(pay.user_id, false, "")
                        } else {
                          onOpenBlockDialog(pay.user_id, pay.user_email ?: "User #${pay.user_id}")
                        }
                      },
                    )
                  }
                }
                if (pair.size == 1) {
                  Spacer(modifier = Modifier.weight(1f))
                }
              }
            }
          }
        } else {
          Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
            db.payments.forEach { pay ->
              AdminPaymentCard(
                payment = pay,
                currentAdminUserId = currentAdminUserId,
                isBusy = state.isMutating,
                onApprove = { onApprovePayment(pay.invoice_code) },
                onReject = { onRejectPayment(pay.invoice_code) },
                onToggleBlock = {
                  if (pay.user_premium_blocked == 1) {
                    onConfirmBlockUser(pay.user_id, false, "")
                  } else {
                    onOpenBlockDialog(pay.user_id, pay.user_email ?: "User #${pay.user_id}")
                  }
                },
              )
            }
          }
        }
      } else {
        // Search & Sort row
        Row(
          modifier = Modifier.fillMaxWidth(),
          horizontalArrangement = Arrangement.spacedBy(8.dp),
          verticalAlignment = Alignment.CenterVertically,
        ) {
          OutlinedTextField(
            value = searchDraft,
            onValueChange = { next ->
              searchDraft = next
            },
            placeholder = { OcongPlaceholderText(stringResource(R.string.placeholder_admin_user_search)) },
            singleLine = true,
            modifier = Modifier.weight(1f).testTag("admin_users_search"),
          )
          Box {
            OutlinedButton(
              onClick = { sortMenuOpen = true },
              modifier = Modifier.heightIn(min = 48.dp).testTag("admin_sort_btn"),
            ) {
              Text(adminSortLabel(state.sort), maxLines = 1)
            }
            DropdownMenu(expanded = sortMenuOpen, onDismissRequest = { sortMenuOpen = false }) {
              ADMIN_SORT_OPTIONS.forEach { (key, label) ->
                DropdownMenuItem(
                  text = { Text(label) },
                  onClick = {
                    sortMenuOpen = false
                    onLoadDatabase(searchDraft, state.filter, key, 1)
                  },
                )
              }
            }
          }
        }

        // 7 Filter chips
        val counts = db.filterCounts
        val filters =
          listOf(
            "all" to "Semua (${counts.all})",
            "free" to "Free (${counts.free})",
            "pro" to "Pro (${counts.pro})",
            "blocked" to "Blokir (${counts.blocked})",
            "pending_appeal" to "Banding (${counts.pending_appeal})",
            "permanent_blocked" to "Permanen (${counts.permanent_blocked})",
            "pending_invoice" to "Invoice (${counts.pending_invoice})",
          )
        Row(
          modifier = Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()),
          horizontalArrangement = Arrangement.spacedBy(6.dp),
        ) {
          filters.forEach { (key, title) ->
            val selected = state.filter == key
            Surface(
              onClick = { onLoadDatabase(searchDraft, key, state.sort, 1) },
              shape = RoundedCornerShape(999.dp),
              color = if (selected) ocongColors.accent.copy(alpha = 0.16f) else ocongColors.bgInput,
              border = BorderStroke(1.dp, if (selected) ocongColors.accent else ocongColors.borderSubtle),
              modifier = Modifier.heightIn(min = 48.dp).testTag("admin_filter_$key"),
            ) {
              Box(contentAlignment = Alignment.Center, modifier = Modifier.padding(horizontal = 12.dp, vertical = 8.dp)) {
                Text(
                  text = title,
                  style = MaterialTheme.typography.labelSmall,
                  fontWeight = if (selected) FontWeight.Bold else FontWeight.Normal,
                  color = if (selected) ocongColors.accent else ocongColors.textSecondary,
                )
              }
            }
          }
        }

        if (db.users.isEmpty()) {
          Text("Tidak ada user yang cocok di database.", style = MaterialTheme.typography.bodySmall, color = ocongColors.textMuted)
        } else if (isTwoColCards) {
          Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
            db.users.chunked(2).forEach { pair ->
              Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(10.dp),
              ) {
                pair.forEach { u ->
                  Box(modifier = Modifier.weight(1f)) {
                    AdminUserCard(
                      userRow = u,
                      currentAdminUserId = currentAdminUserId,
                      isBusy = state.isMutating,
                      onTogglePlan = { nextPlan -> onUpdateUserPlan(u.id, nextPlan) },
                      onBlockOrUnblock = {
                        if (u.premium_blocked == 1) {
                          onConfirmBlockUser(u.id, false, "")
                        } else {
                          onOpenBlockDialog(u.id, u.email)
                        }
                      },
                      onRejectAppeal = { onRejectAppeal(u.id) },
                    )
                  }
                }
                if (pair.size == 1) {
                  Spacer(modifier = Modifier.weight(1f))
                }
              }
            }
          }
        } else {
          Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
            db.users.forEach { u ->
              AdminUserCard(
                userRow = u,
                currentAdminUserId = currentAdminUserId,
                isBusy = state.isMutating,
                onTogglePlan = { nextPlan -> onUpdateUserPlan(u.id, nextPlan) },
                onBlockOrUnblock = {
                  if (u.premium_blocked == 1) {
                    onConfirmBlockUser(u.id, false, "")
                  } else {
                    onOpenBlockDialog(u.id, u.email)
                  }
                },
                onRejectAppeal = { onRejectAppeal(u.id) },
              )
            }
          }
        }

        if (db.pagination.totalPages > 1) {
          Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically,
          ) {
            OutlinedButton(
              onClick = { onLoadDatabase(searchDraft, state.filter, state.sort, db.pagination.page - 1) },
              enabled = db.pagination.page > 1 && !state.isLoading && !state.isMutating,
              modifier = Modifier.heightIn(min = 48.dp),
            ) {
              Text("Sebelumnya")
            }
            Text(
              text = "Halaman ${db.pagination.page} / ${db.pagination.totalPages}",
              style = MaterialTheme.typography.labelMedium,
              color = ocongColors.textSecondary,
            )
            OutlinedButton(
              onClick = { onLoadDatabase(searchDraft, state.filter, state.sort, db.pagination.page + 1) },
              enabled = db.pagination.page < db.pagination.totalPages && !state.isLoading && !state.isMutating,
              modifier = Modifier.heightIn(min = 48.dp),
            ) {
              Text("Berikutnya")
            }
          }
        }
      }
    }
    }
  }

  state.blockDialogUserId?.let { targetUserId ->
    var reasonDraft by remember(targetUserId) { mutableStateOf("") }
    OcongAdaptiveDialog(
      onDismissRequest = { if (!state.isMutating) onDismissBlockDialog() },
      title = "Blokir User?",
      actions = {
        TextButton(
          onClick = onDismissBlockDialog,
          enabled = !state.isMutating,
          modifier = Modifier.heightIn(min = 48.dp),
        ) {
          Text("Batal")
        }
        Button(
          onClick = { onConfirmBlockUser(targetUserId, true, reasonDraft) },
          enabled = !state.isMutating,
          colors = ButtonDefaults.buttonColors(containerColor = ocongColors.danger),
          modifier = Modifier.heightIn(min = 48.dp).testTag("admin_block_confirm_btn"),
        ) {
          if (state.isMutating) {
            CircularProgressIndicator(
              modifier = Modifier.size(16.dp),
              strokeWidth = 2.dp,
              color = MaterialTheme.colorScheme.onPrimary,
            )
            Spacer(modifier = Modifier.width(8.dp))
            Text("Memproses...")
          } else {
            Text("Blokir User")
          }
        }
      },
    ) {
      Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
        Text(
          text = "Target: ${state.blockDialogEmail}",
          style = MaterialTheme.typography.bodySmall,
          color = ocongColors.textSecondary,
        )
        state.blockDialogError?.let { dialogErr ->
          Surface(
            shape = RoundedCornerShape(8.dp),
            color = ocongColors.dangerBg,
            border = BorderStroke(1.dp, ocongColors.danger),
            modifier = Modifier.fillMaxWidth().testTag("admin_block_error_banner"),
          ) {
            Text(
              text = dialogErr,
              style = MaterialTheme.typography.bodySmall,
              color = ocongColors.textPrimary,
              modifier = Modifier.padding(10.dp),
            )
          }
        }
        OutlinedTextField(
          value = reasonDraft,
          onValueChange = { reasonDraft = it },
          label = { Text("Alasan pemblokiran") },
          placeholder = {
            OcongPlaceholderText(
              text = stringResource(R.string.placeholder_admin_block_reason),
              maxLines = 2,
            )
          },
          enabled = !state.isMutating,
          modifier = Modifier.fillMaxWidth().testTag("admin_block_reason_input"),
        )
      }
    }
  }
}

@Composable
private fun AdminStatTile(
  label: String,
  value: String,
  sub: String,
  modifier: Modifier = Modifier,
) {
  val ocongColors = LocalOcongColors.current
  Surface(
    shape = RoundedCornerShape(12.dp),
    color = ocongColors.bgElevated,
    border = BorderStroke(1.dp, ocongColors.border),
    modifier = modifier,
  ) {
    Column(modifier = Modifier.padding(12.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
      Text(label, style = MaterialTheme.typography.labelSmall, color = ocongColors.textMuted)
      Text(value, style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold, color = ocongColors.textPrimary)
      Text(sub, style = MaterialTheme.typography.labelSmall, color = ocongColors.textSecondary)
    }
  }
}

@Composable
private fun AdminTabChip(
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
    color = if (selected) ocongColors.bgElevated else ocongColors.bgSidebar,
    border = BorderStroke(1.dp, if (selected) ocongColors.accent else ocongColors.borderSubtle),
    modifier = modifier.heightIn(min = 48.dp).testTag(tag),
  ) {
    Box(contentAlignment = Alignment.Center, modifier = Modifier.padding(horizontal = 10.dp, vertical = 8.dp)) {
      Text(
        text = label,
        style = MaterialTheme.typography.labelMedium,
        fontWeight = if (selected) FontWeight.Bold else FontWeight.Normal,
        color = if (selected) ocongColors.textPrimary else ocongColors.textSecondary,
        maxLines = 1,
        overflow = TextOverflow.Ellipsis,
      )
    }
  }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun AdminPaymentCard(
  payment: AdminPaymentRowDto,
  currentAdminUserId: Long?,
  isBusy: Boolean,
  onApprove: () -> Unit,
  onReject: () -> Unit,
  onToggleBlock: () -> Unit,
) {
  val ocongColors = LocalOcongColors.current
  Surface(
    shape = RoundedCornerShape(12.dp),
    color = ocongColors.bgElevated,
    border = BorderStroke(1.dp, ocongColors.border),
  ) {
    Column(
      modifier = Modifier.fillMaxWidth().padding(14.dp),
      verticalArrangement = Arrangement.spacedBy(8.dp),
    ) {
      Row(
        modifier = Modifier.fillMaxWidth(),
        horizontalArrangement = Arrangement.SpaceBetween,
        verticalAlignment = Alignment.CenterVertically,
      ) {
        Text(
          text = payment.invoice_code,
          fontWeight = FontWeight.Bold,
          color = ocongColors.textPrimary,
          maxLines = 1,
          overflow = TextOverflow.Ellipsis,
          modifier = Modifier.weight(1f),
        )
        Spacer(modifier = Modifier.width(8.dp))
        Text(formatAdminIdr(payment.amount_idr), fontWeight = FontWeight.SemiBold, color = ocongColors.proGold)
      }
      Text(
        text = "${payment.user_username ?: "User"} (${payment.user_email ?: "-"}) · Status: ${payment.status.uppercase()}",
        style = MaterialTheme.typography.bodySmall,
        color = ocongColors.textSecondary,
      )
      if (!payment.proof_note.isNullOrBlank()) {
        Text(
          text = "Info pengirim DANA: \"${payment.proof_note}\"",
          style = MaterialTheme.typography.labelSmall,
          color = ocongColors.emerald,
        )
      }
      FlowRow(
        modifier = Modifier.fillMaxWidth(),
        horizontalArrangement = Arrangement.spacedBy(8.dp),
        verticalArrangement = Arrangement.spacedBy(8.dp),
      ) {
        if (payment.status != "paid") {
          Button(
            onClick = onApprove,
            enabled = !isBusy,
            modifier = Modifier.heightIn(min = 48.dp),
          ) {
            Text("ACC / Lunas")
          }
          if (payment.status == "pending") {
            OutlinedButton(
              onClick = onReject,
              enabled = !isBusy,
              colors = ButtonDefaults.outlinedButtonColors(contentColor = ocongColors.danger),
              modifier = Modifier.heightIn(min = 48.dp),
            ) {
              Text("Tolak")
            }
          }
        }
        if (payment.user_id > 0L && payment.user_id != currentAdminUserId) {
          OutlinedButton(
            onClick = onToggleBlock,
            enabled = !isBusy,
            colors =
              ButtonDefaults.outlinedButtonColors(
                contentColor = if (payment.user_premium_blocked == 1) ocongColors.textPrimary else ocongColors.danger,
              ),
            modifier = Modifier.heightIn(min = 48.dp),
          ) {
            Text(if (payment.user_premium_blocked == 1) "Buka Blokir" else "Blokir")
          }
        }
      }
    }
  }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun AdminUserCard(
  userRow: AdminUserRowDto,
  currentAdminUserId: Long?,
  isBusy: Boolean,
  onTogglePlan: (String) -> Unit,
  onBlockOrUnblock: () -> Unit,
  onRejectAppeal: () -> Unit,
) {
  val ocongColors = LocalOcongColors.current
  val isPro = userRow.plan.equals("pro", ignoreCase = true)
  val isBlocked = userRow.premium_blocked == 1
  val blockReasonLabel = userRow.premium_blocked_reason?.takeIf { it.isNotBlank() } ?: "tanpa alasan"
  Surface(
    shape = RoundedCornerShape(12.dp),
    color = ocongColors.bgElevated,
    border = BorderStroke(1.dp, ocongColors.border),
  ) {
    Column(
      modifier = Modifier.fillMaxWidth().padding(14.dp),
      verticalArrangement = Arrangement.spacedBy(8.dp),
    ) {
      Row(
        modifier = Modifier.fillMaxWidth(),
        horizontalArrangement = Arrangement.SpaceBetween,
        verticalAlignment = Alignment.CenterVertically,
      ) {
        Text(
          text = userRow.email,
          fontWeight = FontWeight.Bold,
          color = ocongColors.textPrimary,
          maxLines = 1,
          overflow = TextOverflow.Ellipsis,
          modifier = Modifier.weight(1f),
        )
        Spacer(modifier = Modifier.width(8.dp))
        Surface(
          shape = RoundedCornerShape(999.dp),
          color = if (isPro) ocongColors.warningBg else ocongColors.bgInput,
        ) {
          Text(
            text = if (isPro) "PRO" else "FREE",
            style = MaterialTheme.typography.labelSmall,
            color = if (isPro) ocongColors.proGold else ocongColors.textSecondary,
            modifier = Modifier.padding(horizontal = 8.dp, vertical = 3.dp),
          )
        }
      }
      Text(
        text = "ID #${userRow.id} · ${userRow.username ?: "-"} · Obrolan: ${userRow.conversation_count}" +
          if (isBlocked) " · DIBLOKIR ($blockReasonLabel)" else "",
        style = MaterialTheme.typography.bodySmall,
        color = if (isBlocked) ocongColors.danger else ocongColors.textSecondary,
      )
      if (isBlocked && !userRow.appeal_message.isNullOrBlank()) {
        Surface(
          shape = RoundedCornerShape(8.dp),
          color = ocongColors.bgInput,
          border = BorderStroke(1.dp, ocongColors.warning.copy(alpha = 0.45f)),
        ) {
          Text(
            text = "Banding (${userRow.appeal_status ?: "pending"} · ${userRow.appeal_count}/3): ${userRow.appeal_message}",
            style = MaterialTheme.typography.bodySmall,
            color = ocongColors.textPrimary,
            modifier = Modifier.fillMaxWidth().padding(10.dp),
          )
        }
      }
      FlowRow(
        modifier = Modifier.fillMaxWidth(),
        horizontalArrangement = Arrangement.spacedBy(8.dp),
        verticalArrangement = Arrangement.spacedBy(8.dp),
      ) {
        OutlinedButton(
          onClick = { onTogglePlan(if (isPro) "free" else "pro") },
          enabled = !isBusy,
          modifier = Modifier.heightIn(min = 48.dp),
        ) {
          Text(if (isPro) "Ke Free" else "Ke Pro")
        }
        if (userRow.id != currentAdminUserId) {
          OutlinedButton(
            onClick = onBlockOrUnblock,
            enabled = !isBusy,
            colors =
              ButtonDefaults.outlinedButtonColors(
                contentColor = if (isBlocked) ocongColors.emerald else ocongColors.danger,
              ),
            modifier = Modifier.heightIn(min = 48.dp),
          ) {
            Text(
              when {
                isBlocked && userRow.appeal_status == "pending" -> "Terima Banding"
                isBlocked -> "Buka Blokir"
                else -> "Blokir"
              },
            )
          }
          if (isBlocked && userRow.appeal_status == "pending") {
            OutlinedButton(
              onClick = onRejectAppeal,
              enabled = !isBusy,
              colors = ButtonDefaults.outlinedButtonColors(contentColor = ocongColors.danger),
              modifier = Modifier.heightIn(min = 48.dp),
            ) {
              Text("Tolak Banding")
            }
          }
        }
      }
    }
  }
}

private fun formatAdminIdr(amount: Long): String {
  val fmt = NumberFormat.getNumberInstance(Locale.forLanguageTag("id-ID"))
  return "Rp ${fmt.format(amount)}"
}
