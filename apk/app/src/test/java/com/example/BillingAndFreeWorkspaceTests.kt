package com.example

import android.os.Looper
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import com.example.core.network.NetworkClient
import com.example.core.network.TokenStoreHolder
import com.example.core.network.UserDto
import com.example.data.repository.BillingRepository
import com.example.data.repository.CloudWorkspaceRepository
import com.example.ui.billing.BillingPackageDefaults
import com.example.ui.billing.BillingQrisUiState
import com.example.ui.billing.PremiumQrisDialog
import com.example.ui.billing.PremiumQrisViewModel
import com.example.ui.theme.ChatOcongTheme
import com.example.ui.workspace.CloudWorkspaceScreen
import com.example.ui.workspace.CloudWorkspaceUiState
import com.example.ui.workspace.CloudWorkspaceViewModel
import java.util.concurrent.CopyOnWriteArrayList
import kotlinx.coroutines.delay
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import okhttp3.Interceptor
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.Protocol
import okhttp3.Response
import okhttp3.ResponseBody.Companion.toResponseBody
import okio.Buffer
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [36], qualifiers = "w411dp-h891dp-xxhdpi")
class BillingAndFreeWorkspaceTests {

  @get:Rule
  val composeRule = createComposeRule()

  private data class HttpCall(
    val method: String,
    val path: String,
    val body: String,
    val authHeader: String?,
  )

  private class MockApiInterceptor(
    private val handler: (HttpCall) -> Pair<Int, String>,
  ) : Interceptor {
    val calls = CopyOnWriteArrayList<HttpCall>()

    override fun intercept(chain: Interceptor.Chain): Response {
      val req = chain.request()
      val buf = Buffer()
      req.body?.writeTo(buf)
      val call =
        HttpCall(
          method = req.method,
          path = req.url.encodedPath,
          body = buf.readUtf8(),
          authHeader = req.header("Authorization"),
        )
      calls.add(call)
      val (code, json) = handler(call)
      return Response.Builder()
        .request(req)
        .protocol(Protocol.HTTP_1_1)
        .code(code)
        .message(if (code in 200..299) "OK" else "Error")
        .body(json.toResponseBody("application/json; charset=utf-8".toMediaType()))
        .build()
    }
  }

  private fun createMockClient(
    authToken: String = "jwt_test_token",
    handler: (HttpCall) -> Pair<Int, String>,
  ): Pair<NetworkClient, MockApiInterceptor> {
    val interceptor = MockApiInterceptor(handler)
    val tokenHolder = TokenStoreHolder().apply { token = authToken }
    val client =
      NetworkClient(
        tokenHolder = tokenHolder,
        baseUrl = "https://mock.chatocong.test/",
        extraInterceptor = interceptor,
      )
    return client to interceptor
  }

  private suspend fun awaitUntil(predicate: suspend () -> Boolean) {
    withTimeout(5_000L) {
      while (!predicate()) {
        Shadows.shadowOf(Looper.getMainLooper()).idle()
        delay(15L)
      }
    }
  }

  // ---------------------------------------------------------------------------
  // 1. Payment / Premium Modal UI & ViewModel Tests
  // ---------------------------------------------------------------------------

  @Test
  fun premiumQrisDialog_whenPaymentNullAndErrorOccurs_neverBlankAndShowsPackageBenefitsMethodRetry() {
    var dismissed = false
    var retried = false
    var checkedStatus = false

    composeRule.setContent {
      ChatOcongTheme(darkTheme = true) {
        PremiumQrisDialog(
          state =
            BillingQrisUiState(
              isVisible = true,
              isLoadingQr = false,
              payment = null,
              gatewayProvider = "dana_qris",
              errorMessage = "Batas permintaan Premium hanya 1x dalam 24 jam! Tunggu beberapa jam lagi.",
            ),
          currentUser = UserDto(id = 7L, email = "free@test.com", plan = "free"),
          onProofChange = {},
          onSubmitProof = {},
          onConfirmPayment = {},
          onReloadQr = { retried = true },
          onProActivated = {},
          onDismiss = { dismissed = true },
          onCheckStatus = { checkedStatus = true },
        )
      }
    }
    composeRule.waitForIdle()

    composeRule.onNodeWithText("Ocong AI Premium Pro").assertIsDisplayed()
    composeRule.onNodeWithTag("qris_package_summary_card").assertIsDisplayed()
    composeRule.onNodeWithText(BillingPackageDefaults.PACKAGE_NAME).assertIsDisplayed()
    composeRule.onNodeWithTag("qris_benefits_card").assertIsDisplayed()
    composeRule.onNodeWithTag("qris_payment_method_card").assertIsDisplayed()
    composeRule.onNodeWithTag("qris_empty_fallback_card").assertIsDisplayed()
    composeRule.onNodeWithTag("qris_error_box").assertIsDisplayed()
    composeRule.onNodeWithText("Batas permintaan Premium hanya 1x dalam 24 jam!", substring = true).assertIsDisplayed()

    composeRule.onNodeWithTag("qris_retry_btn").performClick()
    composeRule.onNodeWithTag("qris_check_status_btn").performClick()
    composeRule.onNodeWithText("Tutup").performClick()

    assertTrue(retried)
    assertTrue(checkedStatus)
    assertTrue(dismissed)
  }

  @Test
  @Config(qualifiers = "w800dp-h360dp-xxhdpi")
  fun premiumQrisDialog_landscapeWhenPaymentNull_rendersTwoColumnFallbackWithoutEmptyModal() {
    composeRule.setContent {
      ChatOcongTheme(darkTheme = true) {
        PremiumQrisDialog(
          state =
            BillingQrisUiState(
              isVisible = true,
              isLoadingQr = false,
              payment = null,
              gatewayProvider = "dana_api",
              errorMessage = "Gateway DANA sedang sibuk (HTTP 502).",
            ),
          currentUser = UserDto(id = 7L, email = "free@test.com", plan = "free"),
          onProofChange = {},
          onSubmitProof = {},
          onConfirmPayment = {},
          onReloadQr = {},
          onProActivated = {},
          onDismiss = {},
          onCheckStatus = {},
        )
      }
    }
    composeRule.waitForIdle()

    composeRule.onNodeWithTag("qris_landscape_two_column").assertIsDisplayed()
    composeRule.onNodeWithTag("qris_package_summary_card").assertIsDisplayed()
    composeRule.onNodeWithTag("qris_payment_method_card").assertIsDisplayed()
    composeRule.onNodeWithTag("qris_empty_fallback_card").assertIsDisplayed()
    composeRule.onNodeWithTag("qris_error_box").assertIsDisplayed()
  }

  @Test
  fun premiumQrisViewModel_loadsQrSuccessfullyAndHandlesCooldownRecovery() = runBlocking {
    val (client, interceptor) =
      createMockClient { call ->
        when (call.path) {
          "/api/billing/create-qr" ->
            201 to
              """
              {
                "payment": {
                  "id": "pay_101",
                  "invoice_code": "OCONG-INV101",
                  "plan": "pro",
                  "amount_idr": 49123,
                  "qr_payload": "00020101021226570011ID.DANA.WWW6304ABCD",
                  "status": "pending",
                  "merchant_name": "OCONG AI",
                  "expires_at": "2099-12-31T23:59:59Z"
                },
                "gateway_configured": true,
                "gateway_provider": "dana_qris",
                "package_name": "Ocong AI Pro",
                "base_price_idr": 49000,
                "validity_note": "QR berlaku 15 menit."
              }
              """.trimIndent()
          "/api/billing/status" ->
            200 to
              """
              {
                "payment": null,
                "gateway_configured": true,
                "gateway_provider": "dana_qris",
                "package_name": "Ocong AI Pro",
                "base_price_idr": 49000
              }
              """.trimIndent()
          else -> 404 to """{"error":"Not found"}"""
        }
      }

    val vmStore = androidx.lifecycle.ViewModelStore()
    val vm = PremiumQrisViewModel(BillingRepository(client)).also { vmStore.put("qris_1", it) }
    try {
      vm.openCheckout(isAlreadyPro = false, forceNew = false)
      awaitUntil { !vm.uiState.value.isLoadingQr && vm.uiState.value.payment != null }

      val loaded = vm.uiState.value
      assertNotNull(loaded.payment)
      assertEquals("OCONG-INV101", loaded.payment?.invoice_code)
      assertEquals(49123L, loaded.basePriceIdr)
      assertEquals("Ocong AI Pro", loaded.packageName)
      assertNull(loaded.errorMessage)
      assertTrue(interceptor.calls.any { it.path == "/api/billing/create-qr" })
      vm.dismiss()
    } finally {
      vm.dismiss()
      vmStore.clear()
      runCatching { client.okHttpClient.dispatcher.cancelAll() }
      runCatching { client.okHttpClient.dispatcher.executorService.shutdownNow() }
      runCatching { client.okHttpClient.connectionPool.evictAll() }
    }
  }

  @Test
  fun premiumQrisViewModel_on429Cooldown_preservesErrorMessageAndRecoversPaidStatusWhenSettled() = runBlocking {
    var returnPaidOnStatus = false
    val (client, _) =
      createMockClient { call ->
        when (call.path) {
          "/api/billing/create-qr" ->
            429 to
              """
              {
                "error": "Batas permintaan Premium hanya 1x dalam 24 jam! Tunggu 23 jam lagi.",
                "cooldownActive": true,
                "retryAfterSeconds": 82800
              }
              """.trimIndent()
          "/api/billing/status" ->
            if (returnPaidOnStatus) {
              200 to
                """
                {
                  "payment": {
                    "id": "pay_paid",
                    "invoice_code": "OCONG-PAID99",
                    "plan": "pro",
                    "amount_idr": 49000,
                    "qr_payload": "000201",
                    "status": "paid"
                  },
                  "user": { "id": 7, "email": "u@test.com", "plan": "pro" },
                  "gateway_configured": true,
                  "gateway_provider": "dana_api"
                }
                """.trimIndent()
            } else {
              200 to
                """
                {
                  "payment": null,
                  "user": { "id": 7, "email": "u@test.com", "plan": "free" },
                  "gateway_configured": true,
                  "gateway_provider": "dana_qris"
                }
                """.trimIndent()
            }
          else -> 404 to """{"error":"Not found"}"""
        }
      }

    val vmStore = androidx.lifecycle.ViewModelStore()
    val vm = PremiumQrisViewModel(BillingRepository(client)).also { vmStore.put("qris_2", it) }
    try {
      vm.openCheckout(isAlreadyPro = false, forceNew = false)
      awaitUntil { !vm.uiState.value.isLoadingQr && vm.uiState.value.errorMessage != null }

      // Cooldown error is preserved while payment == null so dialog renders package + fallback + error cleanly
      assertNull(vm.uiState.value.payment)
      assertTrue(vm.uiState.value.errorMessage!!.contains("1x dalam 24 jam"))

      // Explicit status check recovers already-paid invoice
      returnPaidOnStatus = true
      vm.checkLatestStatus()
      awaitUntil { !vm.uiState.value.isCheckingStatus && vm.uiState.value.activatedUser != null }

      assertEquals("pro", vm.uiState.value.activatedUser?.plan)
      assertNull(vm.uiState.value.errorMessage)
      vm.dismiss()
    } finally {
      vm.dismiss()
      vmStore.clear()
      runCatching { client.okHttpClient.dispatcher.cancelAll() }
      runCatching { client.okHttpClient.dispatcher.executorService.shutdownNow() }
      runCatching { client.okHttpClient.connectionPool.evictAll() }
    }
  }

  // ---------------------------------------------------------------------------
  // 2. Cloud Workspace Access Policy (Free / Pro / Admin)
  // ---------------------------------------------------------------------------

  @Test
  fun cloudWorkspaceViewModel_freeUserLoadsCreatesAndEditsProjectWithoutProGate() = runBlocking {
    val (client, interceptor) =
      createMockClient("jwt_free_user") { call ->
        when {
          call.method == "GET" && call.path == "/api/projects" ->
            200 to
              """
              {
                "projects": [
                  {
                    "id": "proj_free_1",
                    "user_id": 7,
                    "name": "Landing Free",
                    "description": "HTML CSS JS",
                    "template": "web",
                    "entry_file": "index.html",
                    "file_count": 1
                  }
                ]
              }
              """.trimIndent()
          call.method == "GET" && call.path == "/api/projects/proj_free_1" ->
            200 to
              """
              {
                "project": {
                  "id": "proj_free_1",
                  "user_id": 7,
                  "name": "Landing Free",
                  "template": "web",
                  "entry_file": "index.html",
                  "file_count": 1
                },
                "files": [
                  {
                    "id": "file_1",
                    "project_id": "proj_free_1",
                    "path": "index.html",
                    "content": "<h1>Hello Free</h1>",
                    "language": "html",
                    "size_bytes": 19
                  }
                ]
              }
              """.trimIndent()
          call.method == "GET" && call.path == "/api/agent/runs/proj_free_1" ->
            200 to """{"runs":[]}"""
          call.method == "PATCH" && call.path == "/api/projects/proj_free_1/files/file_1" ->
            200 to
              """
              {
                "file": {
                  "id": "file_1",
                  "project_id": "proj_free_1",
                  "path": "index.html",
                  "content": "<h1>Updated Free</h1>",
                  "language": "html",
                  "size_bytes": 21
                }
              }
              """.trimIndent()
          call.method == "POST" && call.path == "/api/projects" ->
            201 to
              """
              {
                "project": {
                  "id": "proj_free_2",
                  "user_id": 7,
                  "name": "Web Kedua",
                  "template": "web",
                  "entry_file": "index.html",
                  "file_count": 1
                },
                "files": [
                  {
                    "id": "file_2",
                    "project_id": "proj_free_2",
                    "path": "index.html",
                    "content": "<h1>Web Kedua</h1>",
                    "language": "html",
                    "size_bytes": 18
                  }
                ]
              }
              """.trimIndent()
          call.method == "GET" && call.path == "/api/projects/proj_free_2" ->
            200 to
              """
              {
                "project": {
                  "id": "proj_free_2",
                  "user_id": 7,
                  "name": "Web Kedua",
                  "template": "web",
                  "entry_file": "index.html",
                  "file_count": 1
                },
                "files": [
                  {
                    "id": "file_2",
                    "project_id": "proj_free_2",
                    "path": "index.html",
                    "content": "<h1>Web Kedua</h1>",
                    "language": "html",
                    "size_bytes": 18
                  }
                ]
              }
              """.trimIndent()
          call.method == "GET" && call.path == "/api/agent/runs/proj_free_2" ->
            200 to """{"runs":[]}"""
          else -> 404 to """{"error":"Not found"}"""
        }
      }

    val vmStore = androidx.lifecycle.ViewModelStore()
    val vm = CloudWorkspaceViewModel(CloudWorkspaceRepository(client)).also { vmStore.put("cloud_1", it) }
    try {
      vm.onUserSessionChanged(userId = 7L, isProOrAdmin = false)

      awaitUntil { vm.uiState.value.activeProject?.id == "proj_free_1" && vm.uiState.value.files.isNotEmpty() }

      assertFalse(vm.uiState.value.isProOrAdmin)
      assertEquals("file_1", vm.uiState.value.activeTabFileId)
      assertTrue(interceptor.calls.any { it.path == "/api/projects" && it.authHeader == "Bearer jwt_free_user" })

      // Free user edits & saves file
      vm.updateTabContent("file_1", "<h1>Updated Free</h1>")
      vm.saveTab("file_1", autosave = false)
      awaitUntil { !vm.uiState.value.isSaving && vm.uiState.value.files.first().content == "<h1>Updated Free</h1>" }

      // Free user creates new cloud project
      vm.createProject("Web Kedua", "Proyek Free", "web")
      awaitUntil { vm.uiState.value.activeProject?.id == "proj_free_2" }
      assertNull(vm.uiState.value.errorMessage)
      assertNull(vm.uiState.value.upgradePromptMessage)
    } finally {
      vmStore.clear()
      runCatching { client.okHttpClient.dispatcher.cancelAll() }
      runCatching { client.okHttpClient.dispatcher.executorService.shutdownNow() }
      runCatching { client.okHttpClient.connectionPool.evictAll() }
    }
  }

  @Test
  fun cloudWorkspaceViewModel_freeUserQuotaExceededSurfacesUpgradePrompt() = runBlocking {
    val (client, _) =
      createMockClient("jwt_free_user") { call ->
        when {
          call.method == "GET" && call.path == "/api/projects" ->
            200 to
              """
              {
                "projects": [
                  { "id": "p1", "user_id": 7, "name": "P1", "entry_file": "index.php", "file_count": 1 }
                ]
              }
              """.trimIndent()
          call.method == "GET" && call.path == "/api/projects/p1" ->
            200 to
              """
              {
                "project": { "id": "p1", "user_id": 7, "name": "P1", "entry_file": "index.php", "file_count": 1 },
                "files": [
                  { "id": "f1", "project_id": "p1", "path": "index.php", "content": "<?php echo 1;", "language": "php", "size_bytes": 13 }
                ]
              }
              """.trimIndent()
          call.method == "GET" && call.path == "/api/agent/runs/p1" ->
            200 to """{"runs":[]}"""
          call.method == "POST" && call.path == "/api/projects/p1/php-preview" ->
            429 to
              """
              {
                "error": "Batas PHP Live Preview akun Free (15x/jam) tercapai. Upgrade ke Ocong AI Pro.",
                "upgradeRequired": true
              }
              """.trimIndent()
          else -> 404 to """{"error":"Not found"}"""
        }
      }

    val vmStore = androidx.lifecycle.ViewModelStore()
    val vm = CloudWorkspaceViewModel(CloudWorkspaceRepository(client)).also { vmStore.put("cloud_2", it) }
    try {
      vm.onUserSessionChanged(userId = 7L, isProOrAdmin = false)
      awaitUntil { vm.uiState.value.activeProject?.id == "p1" }

      vm.runPhpPreview("index.php", "GET", "", "")
      awaitUntil { vm.uiState.value.upgradePromptMessage != null }

      assertTrue(vm.uiState.value.upgradePromptMessage!!.contains("Upgrade ke Ocong AI Pro"))
      vm.dismissUpgradePrompt()
      assertNull(vm.uiState.value.upgradePromptMessage)
    } finally {
      vmStore.clear()
      runCatching { client.okHttpClient.dispatcher.cancelAll() }
      runCatching { client.okHttpClient.dispatcher.executorService.shutdownNow() }
      runCatching { client.okHttpClient.connectionPool.evictAll() }
    }
  }

  @Test
  fun cloudWorkspaceViewModel_proAndAdminKeepFullAccessWithoutFreeQuotaPrompt() = runBlocking {
    val (client, interceptor) =
      createMockClient("jwt_admin_pro") { call ->
        when {
          call.method == "GET" && call.path == "/api/projects" ->
            200 to
              """
              {
                "projects": [
                  { "id": "p_pro", "user_id": 1, "name": "Pro App", "entry_file": "index.html", "file_count": 1 }
                ]
              }
              """.trimIndent()
          call.method == "GET" && call.path == "/api/projects/p_pro" ->
            200 to
              """
              {
                "project": { "id": "p_pro", "user_id": 1, "name": "Pro App", "entry_file": "index.html", "file_count": 1 },
                "files": [
                  { "id": "f_pro", "project_id": "p_pro", "path": "index.html", "content": "<h1>Pro</h1>", "language": "html", "size_bytes": 12 }
                ]
              }
              """.trimIndent()
          call.method == "GET" && call.path == "/api/agent/runs/p_pro" ->
            200 to """{"runs":[]}"""
          else -> 404 to """{"error":"Not found"}"""
        }
      }

    val vmStore = androidx.lifecycle.ViewModelStore()
    val vm = CloudWorkspaceViewModel(CloudWorkspaceRepository(client)).also { vmStore.put("cloud_3", it) }
    try {
      vm.onUserSessionChanged(userId = 1L, isProOrAdmin = true)
      awaitUntil { vm.uiState.value.activeProject?.id == "p_pro" }

      assertTrue(vm.uiState.value.isProOrAdmin)
      assertNull(vm.uiState.value.upgradePromptMessage)
      assertTrue(interceptor.calls.any { it.path == "/api/projects" })
    } finally {
      vmStore.clear()
      runCatching { client.okHttpClient.dispatcher.cancelAll() }
      runCatching { client.okHttpClient.dispatcher.executorService.shutdownNow() }
      runCatching { client.okHttpClient.connectionPool.evictAll() }
    }
  }

  @Test
  fun cloudWorkspaceScreen_displaysFreeQuotaUpgradeBannerAndErrorCardRecovery() {
    var upgradeClicks = 0
    var localClicks = 0
    val vmStore = androidx.lifecycle.ViewModelStore()
    val client = NetworkClient()
    val vm = CloudWorkspaceViewModel(CloudWorkspaceRepository(client)).also { vmStore.put("cloud_ui", it) }
    try {
      composeRule.setContent {
        ChatOcongTheme(darkTheme = true) {
          CloudWorkspaceScreen(
            state =
              CloudWorkspaceUiState(
                activeProject = null,
                errorMessage = "Server sementara tidak merespons.",
                upgradePromptMessage = "Batas paket Free tercapai. Upgrade ke Ocong AI Pro.",
              ),
            isProOrAdmin = false,
            isLoggedIn = true,
            isOnline = true,
            viewModel = vm,
            onOpenUpgradePro = { upgradeClicks++ },
            onOpenLocalWorkspace = { localClicks++ },
            onAskAiWithFile = { _, _ -> },
          )
        }
      }
      composeRule.waitForIdle()

      composeRule.onNodeWithTag("cloud_free_plan_banner").assertIsDisplayed()
      composeRule.onNodeWithTag("cloud_quota_upgrade_banner").assertIsDisplayed()
      composeRule.onNodeWithTag("cloud_load_error_card").assertIsDisplayed()

      composeRule.onNodeWithTag("cloud_quota_upgrade_btn").performClick()
      composeRule.onNodeWithTag("cloud_error_local_button").performClick()
      composeRule.onNodeWithTag("cloud_error_upgrade_button").performClick()

      assertEquals(2, upgradeClicks)
      assertEquals(1, localClicks)
    } finally {
      vmStore.clear()
      runCatching { client.okHttpClient.dispatcher.cancelAll() }
      runCatching { client.okHttpClient.dispatcher.executorService.shutdownNow() }
      runCatching { client.okHttpClient.connectionPool.evictAll() }
    }
  }
}
