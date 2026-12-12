package com.example

import androidx.activity.ComponentActivity
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import com.example.core.network.AdminDatabaseResponse
import com.example.core.network.AdminFilterCountsDto
import com.example.core.network.AdminPaginationDto
import com.example.core.network.AdminPaymentRowDto
import com.example.core.network.AdminStatsDto
import com.example.core.network.AdminUserRowDto
import com.example.core.network.BillingPaymentDto
import com.example.core.network.UserDto
import com.example.core.qr.QrMatrixEncoder
import com.example.ui.admin.AdminPortalScreen
import com.example.ui.admin.AdminUiState
import com.example.ui.auth.AuthUiState
import com.example.ui.billing.BillingQrisUiState
import com.example.ui.billing.PremiumQrisDialog
import com.example.ui.settings.SettingsAccountScreen
import com.example.ui.theme.ChatOcongTheme
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [36], qualifiers = "w400dp-h840dp-xhdpi")
class Stage34Tests {

  @get:Rule
  val composeRule = createAndroidComposeRule<ComponentActivity>()

  @Test
  fun qrMatrixEncoder_producesValidFinderPatternsForQrisPayload() {
    val qris = "00020101021126570011ID.DANA.WWW01189360091500000000000209000000000520454995802ID5912OCONG AI PRO6007JAKARTA6304ABCD"
    val matrix = QrMatrixEncoder.encode(qris)
    assertNotNull(matrix)
    val n = matrix!!.size
    assertTrue("QR version matrix must be at least 21x21", n >= 21)
    assertEquals(n, matrix[0].size)
    // Verify top-left finder pattern border & core
    assertTrue(matrix[0][0])
    assertTrue(matrix[3][3])
    assertTrue(matrix[6][6])
  }

  @Test
  fun settingsAccountScreen_switchesAllFourTabsAndInvokesPreferenceCallbacks() {
    var selectedTheme = ""
    var selectedFontSize = ""
    var selectedCodeFont = ""
    var enterToSendChanged = true

    val user =
      UserDto(
        id = 7L,
        email = "coder@example.com",
        username = "coder",
        plan = "free",
        hasPassword = true,
      )

    composeRule.setContent {
      ChatOcongTheme(darkTheme = true) {
        SettingsAccountScreen(
          authState = AuthUiState(currentUser = user, isDarkTheme = true, enterToSend = true),
          onSetThemeMode = { selectedTheme = it },
          onUpdateFontSize = { selectedFontSize = it },
          onUpdateCodeFontSize = { selectedCodeFont = it },
          onUpdateEnterToSend = { enterToSendChanged = it },
          onUpdateUsername = { _, cb -> cb(Result.success("OK")) },
          onUpdatePassword = { _, _, cb -> cb(Result.success("OK")) },
          onOpenUpgradePro = {},
          onOpenMemory = {},
          onExportAllJson = {},
          onClearAllHistory = {},
          onOpenAdminPortal = null,
          onDeleteAccount = {},
          onLogout = {},
        )
      }
    }
    composeRule.waitForIdle()

    composeRule.onNodeWithTag("settings_upgrade_pro_btn").assertIsDisplayed()
    composeRule.onNodeWithTag("settings_tab_tampilan").performClick()
    composeRule.waitForIdle()

    composeRule.onNodeWithTag("settings_theme_light").performClick()
    composeRule.onNodeWithTag("settings_fontsize_large").performClick()
    composeRule.onNodeWithTag("settings_codefont_15px").performClick()

    assertEquals("light", selectedTheme)
    assertEquals("large", selectedFontSize)
    assertEquals("15px", selectedCodeFont)

    composeRule.onNodeWithTag("settings_tab_chat").performClick()
    composeRule.waitForIdle()
    composeRule.onNodeWithTag("settings_enter_send_switch").performClick()
    assertEquals(false, enterToSendChanged)

    composeRule.onNodeWithTag("settings_tab_privasi").performClick()
    composeRule.waitForIdle()
    composeRule.onNodeWithTag("settings_export_all_btn").assertIsDisplayed()
  }

  @Test
  fun premiumQrisDialog_rendersNativeQrCanvasAndConfirmButton() {
    val pay =
      BillingPaymentDto(
        id = "pay_1",
        invoice_code = "OCONG-INV-001",
        amount_idr = 49000L,
        qr_payload = "00020101021226570011ID.DANA.WWW63041234",
        status = "pending",
        merchant_name = "OCONG AI",
      )

    composeRule.setContent {
      ChatOcongTheme(darkTheme = true) {
        PremiumQrisDialog(
          state =
            BillingQrisUiState(
              isVisible = true,
              payment = pay,
              gatewayProvider = "dana_qris",
              remainingSeconds = 600,
            ),
          currentUser = UserDto(id = 7L, email = "u@test.com", plan = "free"),
          onProofChange = {},
          onSubmitProof = {},
          onConfirmPayment = {},
          onReloadQr = {},
          onProActivated = {},
          onDismiss = {},
        )
      }
    }
    composeRule.waitForIdle()

    composeRule.onNodeWithTag("qris_qr_canvas").assertIsDisplayed()
    composeRule.onNodeWithTag("qris_proof_input").assertIsDisplayed()
    composeRule.onNodeWithTag("qris_confirm_btn").assertIsDisplayed()
  }

  @Test
  fun adminPortalScreen_rendersPaymentsAndSwitchesToUsersTabWithFilters() {
    val db =
      AdminDatabaseResponse(
        stats = AdminStatsDto(totalUsers = 12, proUsers = 4, pendingPayments = 1, totalRevenueIdr = 196000L),
        filterCounts = AdminFilterCountsDto(all = 12, free = 8, pro = 4, blocked = 1),
        pagination = AdminPaginationDto(page = 1, limit = 20, total = 12, totalPages = 1),
        payments =
          listOf(
            AdminPaymentRowDto(
              id = "p1",
              user_id = 9L,
              invoice_code = "INV-DANA-99",
              amount_idr = 49000L,
              status = "pending",
              proof_note = "Budi Santoso",
              user_email = "budi@gmail.com",
            ),
          ),
        users =
          listOf(
            AdminUserRowDto(
              id = 9L,
              email = "budi@gmail.com",
              username = "budi",
              plan = "free",
              conversation_count = 3,
            ),
          ),
      )

    var activeTab = "payments"
    composeRule.setContent {
      ChatOcongTheme(darkTheme = true) {
        AdminPortalScreen(
          state = AdminUiState(activeTab = activeTab, database = db),
          currentAdminUserId = 1L,
          onLoadDatabase = { _, _, _, _ -> },
          onSelectTab = { activeTab = it },
          onUpdateUserPlan = { _, _ -> },
          onOpenBlockDialog = { _, _ -> },
          onDismissBlockDialog = {},
          onConfirmBlockUser = { _, _, _ -> },
          onRejectAppeal = {},
          onApprovePayment = {},
          onRejectPayment = {},
        )
      }
    }
    composeRule.waitForIdle()

    composeRule.onNodeWithText("INV-DANA-99").assertIsDisplayed()
    composeRule.onNodeWithTag("admin_tab_users").performClick()
    assertEquals("users", activeTab)
  }
}
