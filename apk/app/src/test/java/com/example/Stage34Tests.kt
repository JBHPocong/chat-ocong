package com.example

import androidx.activity.ComponentActivity
import androidx.compose.foundation.ScrollState
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.Modifier
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performTextInput
import com.example.core.network.AdminDatabaseResponse
import com.example.core.network.AdminFilterCountsDto
import com.example.core.network.AdminPaginationDto
import com.example.core.network.AdminPaymentRowDto
import com.example.core.network.AdminStatsDto
import com.example.core.network.AdminUserRowDto
import com.example.core.network.BillingPaymentDto
import com.example.core.network.NetworkClient
import com.example.core.network.UserDto
import com.example.core.qr.QrMatrixEncoder
import com.example.data.repository.AdminRepository
import com.example.ui.admin.AdminPortalScreen
import com.example.ui.admin.AdminUiState
import com.example.ui.admin.AdminViewModel
import com.example.ui.auth.AuthUiState
import com.example.ui.billing.BillingQrisUiState
import com.example.ui.billing.PremiumQrisDialog
import com.example.ui.settings.SettingsAccountScreen
import com.example.ui.theme.ChatOcongTheme
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.test.UnconfinedTestDispatcher
import kotlinx.coroutines.test.resetMain
import kotlinx.coroutines.test.setMain
import kotlinx.coroutines.withTimeout
import okhttp3.Interceptor
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.Protocol
import okhttp3.Response
import okhttp3.ResponseBody.Companion.toResponseBody
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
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

  @Test
  fun adminPortalScreen_mapsSortLabels_preservesSearchDraftOnFilter_andShowsLoadingState() {
    val db =
      AdminDatabaseResponse(
        stats = AdminStatsDto(totalUsers = 5, proUsers = 2),
        filterCounts = AdminFilterCountsDto(all = 5, free = 3, pro = 2),
        pagination = AdminPaginationDto(page = 1, limit = 20, total = 5, totalPages = 1),
      )
    var lastSearch = ""
    var lastFilter = ""
    var lastSort = ""
    var dismissed = false

    composeRule.setContent {
      ChatOcongTheme(darkTheme = true) {
        Column(modifier = Modifier.fillMaxSize().verticalScroll(rememberScrollState())) {
          AdminPortalScreen(
            state =
              AdminUiState(
                activeTab = "users",
                isLoading = true,
                sort = "newest",
                database = db,
                statusMessage = "Data dimuat",
              ),
            currentAdminUserId = 1L,
            onLoadDatabase = { search, filter, sort, _ ->
              lastSearch = search
              lastFilter = filter
              lastSort = sort
            },
            onSelectTab = {},
            onUpdateUserPlan = { _, _ -> },
            onOpenBlockDialog = { _, _ -> },
            onDismissBlockDialog = {},
            onConfirmBlockUser = { _, _, _ -> },
            onRejectAppeal = {},
            onApprovePayment = {},
            onRejectPayment = {},
            onClearMessages = { dismissed = true },
          )
        }
      }
    }
    composeRule.waitForIdle()

    composeRule.onNodeWithTag("admin_refresh_btn").assertIsNotEnabled()
    composeRule.onNodeWithText("Memuat...").assertIsDisplayed()
    composeRule.onNodeWithTag("admin_status_banner").assertIsDisplayed()
    composeRule.onNodeWithContentDescription("Tutup pesan").performClick()
    assertTrue(dismissed)

    composeRule.onNodeWithText("Terbaru").assertIsDisplayed()
    composeRule.onNodeWithTag("admin_users_search").performTextInput("budi")
    composeRule.onNodeWithTag("admin_filter_pro").performScrollTo().performClick()
    assertEquals("budi", lastSearch)
    assertEquals("pro", lastFilter)
    assertEquals("newest", lastSort)

    composeRule.onNodeWithTag("admin_sort_btn").performClick()
    composeRule.waitForIdle()
    composeRule.onNodeWithText("Obrolan").performClick()
    assertEquals("conversations", lastSort)
  }

  @Test
  fun adminPortalScreen_displaysBlockDialogErrorAndDisablesConfirmWhileMutating() {
    val db = AdminDatabaseResponse(pagination = AdminPaginationDto(page = 1, limit = 20, total = 1, totalPages = 1))
    composeRule.setContent {
      ChatOcongTheme(darkTheme = true) {
        AdminPortalScreen(
          state =
            AdminUiState(
              activeTab = "users",
              isMutating = true,
              database = db,
              blockDialogUserId = 9L,
              blockDialogEmail = "budi@gmail.com",
              blockDialogError = "Gagal memblokir user",
            ),
          currentAdminUserId = 1L,
          onLoadDatabase = { _, _, _, _ -> },
          onSelectTab = {},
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

    composeRule.onNodeWithTag("admin_block_error_banner").assertIsDisplayed()
    composeRule.onNodeWithText("Gagal memblokir user").assertIsDisplayed()
    composeRule.onNodeWithTag("admin_block_confirm_btn").assertIsNotEnabled()
    composeRule.onNodeWithText("Memproses...").assertIsDisplayed()
  }

  @Test
  fun settingsAccountScreen_showsExternalFeedback_clearsOnTabSwitch_andStripsStaleCustomEndpoint() {
    val user = UserDto(id = 7L, email = "coder@example.com", username = "coder", plan = "free", hasPassword = true)
    var testedEndpoint: String? = null
    var savedEndpoint: String? = null
    var clearedExternal = false
    var outerScrollState: ScrollState? = null
    var testScope: CoroutineScope? = null

    composeRule.setContent {
      val scrollState = rememberScrollState()
      val scope = rememberCoroutineScope()
      outerScrollState = scrollState
      testScope = scope
      ChatOcongTheme(darkTheme = true) {
        Column(modifier = Modifier.fillMaxSize().verticalScroll(scrollState)) {
          SettingsAccountScreen(
            authState =
              AuthUiState(
                currentUser = user,
                byokProviderId = "openai",
                byokCustomEndpoint = "https://stale.example/v1",
              ),
            onSetThemeMode = {},
            onUpdateFontSize = {},
            onUpdateCodeFontSize = {},
            onUpdateEnterToSend = {},
            onUpdateUsername = { _, cb -> cb(Result.success("OK")) },
            onUpdatePassword = { _, _, cb -> cb(Result.success("OK")) },
            onOpenUpgradePro = {},
            onOpenMemory = {},
            onExportAllJson = {},
            onClearAllHistory = {},
            onOpenAdminPortal = null,
            onDeleteAccount = {},
            onLogout = {},
            onTestByokConnection = { _, _, _, endpoint -> testedEndpoint = endpoint },
            onSaveByokConfig = { _, _, _, endpoint, _ -> savedEndpoint = endpoint },
            externalFeedback = true to "Gagal menghapus akun.",
            onClearExternalFeedback = { clearedExternal = true },
          )
        }
      }
    }
    composeRule.waitForIdle()

    composeRule.onNodeWithTag("settings_feedback_banner").assertIsDisplayed()
    composeRule.onNodeWithText("Gagal menghapus akun.").assertIsDisplayed()
    assertTrue(clearedExternal)

    composeRule.onNodeWithTag("settings_byok_test_btn").performScrollTo().performClick()
    composeRule.onNodeWithTag("settings_byok_save_btn").performScrollTo().performClick()
    assertEquals("", testedEndpoint)
    assertEquals("", savedEndpoint)

    composeRule.runOnIdle {
      val state = checkNotNull(outerScrollState)
      val scope = checkNotNull(testScope)
      scope.launch { state.scrollTo(0) }
    }
    composeRule.waitUntil(3_000L) { outerScrollState?.value == 0 }
    composeRule.waitForIdle()

    composeRule.onNodeWithTag("settings_tab_tampilan").performScrollTo().assertIsDisplayed().performClick()
    composeRule.waitForIdle()
    composeRule.onNodeWithTag("settings_feedback_banner").assertDoesNotExist()
  }

  @OptIn(ExperimentalCoroutinesApi::class)
  @Test
  fun adminViewModel_resetsOnSessionChange_andReportsBlockErrorInlineInDialog() = runBlocking {
    withTimeout(15_000L) {
      Dispatchers.setMain(UnconfinedTestDispatcher())
      val vmStore = androidx.lifecycle.ViewModelStore()
      var clientRef: NetworkClient? = null
      try {
        val client =
          NetworkClient(
            baseUrl = "https://example.invalid/",
            extraInterceptor =
              Interceptor { chain ->
                val req = chain.request()
                val (code, body) =
                  if (req.method.equals("GET", ignoreCase = true)) {
                    200 to "{}"
                  } else {
                    500 to """{"error":"Gagal memblokir user"}"""
                  }
                Response.Builder()
                  .request(req)
                  .protocol(Protocol.HTTP_1_1)
                  .code(code)
                  .message(if (code == 200) "OK" else "Error")
                  .body(body.toResponseBody("application/json".toMediaType()))
                  .build()
              },
          )
        clientRef = client
        val vm = AdminViewModel(AdminRepository(client)).also { vmStore.put("admin", it) }
        vm.onUserSessionChanged(userId = 1L, isAdmin = true)
        vm.loadDatabase()
        withTimeout(5_000L) {
          while (vm.uiState.value.database == null) {
            delay(10L)
          }
        }
        assertNotNull(vm.uiState.value.database)

        vm.openBlockDialog(userId = 9L, email = "budi@gmail.com")
        vm.setUserBlocked(userId = 9L, blocked = true, reason = "spam")
        withTimeout(5_000L) {
          while (vm.uiState.value.isMutating || vm.uiState.value.blockDialogError == null) {
            delay(10L)
          }
        }
        assertEquals(9L, vm.uiState.value.blockDialogUserId)
        assertNotNull(vm.uiState.value.blockDialogError)
        assertNull(vm.uiState.value.errorMessage)

        vm.onUserSessionChanged(userId = 2L, isAdmin = false)
        assertNull(vm.uiState.value.database)
        assertNull(vm.uiState.value.blockDialogUserId)
        assertNull(vm.uiState.value.blockDialogError)
      } finally {
        vmStore.clear()
        clientRef?.okHttpClient?.let { ok ->
          runCatching { ok.dispatcher.cancelAll() }
          runCatching { ok.dispatcher.executorService.shutdownNow() }
          runCatching { ok.connectionPool.evictAll() }
        }
        Dispatchers.resetMain()
      }
    }
  }
}
