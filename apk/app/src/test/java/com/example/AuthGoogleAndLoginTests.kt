package com.example

import android.content.Context
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.test.core.app.ApplicationProvider
import com.example.core.auth.GoogleCredentialHelper
import com.example.core.auth.GoogleCredentialPickResult
import com.example.core.network.NetworkClient
import com.example.core.network.NetworkMonitor
import com.example.data.local.SessionDataStore
import com.example.data.repository.AuthRepository
import com.example.data.repository.GoogleSignInResult
import com.example.ui.auth.AppDestination
import com.example.ui.auth.AuthScreen
import com.example.ui.auth.AuthTab
import com.example.ui.auth.AuthUiState
import com.example.ui.auth.AuthViewModel
import com.example.ui.theme.ChatOcongTheme
import java.io.IOException
import java.util.concurrent.CopyOnWriteArrayList
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import okhttp3.Interceptor
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.Protocol
import okhttp3.Response
import okhttp3.ResponseBody.Companion.toResponseBody
import okio.Buffer
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [36], qualifiers = "w411dp-h891dp-xxhdpi")
class AuthGoogleAndLoginTests {

  @get:Rule
  val composeRule = createComposeRule()

  private lateinit var context: Context
  private val trackedVmStore = androidx.lifecycle.ViewModelStore()
  private val trackedRepos = mutableListOf<AuthRepository>()
  private val trackedMonitors = mutableListOf<NetworkMonitor>()
  private val trackedClients = mutableListOf<NetworkClient>()
  private var vmCounter = 0

  private fun trackClient(client: NetworkClient): NetworkClient = client.also { trackedClients += it }
  private fun trackMonitor(monitor: NetworkMonitor): NetworkMonitor = monitor.also { trackedMonitors += it }
  private fun trackRepo(repo: AuthRepository): AuthRepository = repo.also { trackedRepos += it }
  private fun trackVm(vm: AuthViewModel): AuthViewModel = vm.also { trackedVmStore.put("auth_${vmCounter++}", it) }

  private class FakeNetworkMonitor(
    context: Context,
    initialOnline: Boolean = true,
  ) : NetworkMonitor(context) {
    private val mutableOnline = MutableStateFlow(initialOnline)
    override val isOnline: StateFlow<Boolean> = mutableOnline.asStateFlow()

    var onlineValue: Boolean = initialOnline
      set(value) {
        field = value
        mutableOnline.value = value
      }

    override fun refresh(): Boolean {
      mutableOnline.value = onlineValue
      return onlineValue
    }
  }

  private data class RecordedHttpCall(
    val method: String,
    val path: String,
    val body: String,
    val authHeader: String?,
  )

  private class FakeBackendInterceptor(
    private val headersHandler: (RecordedHttpCall) -> Map<String, String> = { emptyMap() },
    private val handler: (RecordedHttpCall) -> Pair<Int, String>,
  ) : Interceptor {
    val calls = CopyOnWriteArrayList<RecordedHttpCall>()
    var throwNetworkError: IOException? = null

    override fun intercept(chain: Interceptor.Chain): Response {
      val request = chain.request()
      val buffer = Buffer()
      request.body?.writeTo(buffer)
      val bodyStr = buffer.readUtf8()
      val call =
        RecordedHttpCall(
          method = request.method,
          path = request.url.encodedPath,
          body = bodyStr,
          authHeader = request.header("Authorization"),
        )
      calls.add(call)

      throwNetworkError?.let { throw it }

      val (code, jsonBody) = handler(call)
      val extraHeaders = headersHandler(call)
      val builder =
        Response.Builder()
          .request(request)
          .protocol(Protocol.HTTP_1_1)
          .code(code)
          .message(if (code in 200..299) "OK" else "Error")
          .body(jsonBody.toResponseBody("application/json; charset=utf-8".toMediaType()))
      extraHeaders.forEach { (k, v) -> builder.header(k, v) }
      return builder.build()
    }
  }

  private fun createStack(
    online: Boolean = true,
    headersHandler: (RecordedHttpCall) -> Map<String, String> = { emptyMap() },
    handler: (RecordedHttpCall) -> Pair<Int, String> = { 404 to """{"error":"Not found"}""" },
  ): Triple<AuthViewModel, SessionDataStore, FakeBackendInterceptor> {
    val interceptor = FakeBackendInterceptor(headersHandler = headersHandler, handler = handler)
    val client =
      trackClient(
        NetworkClient(
          baseUrl = "https://mock.chatocong.test/",
          extraInterceptor = interceptor,
        ),
      )
    val store = SessionDataStore(context, client.moshi)
    val monitor = trackMonitor(FakeNetworkMonitor(context, online))
    val repo = trackRepo(AuthRepository(client, store, monitor))
    val vm = trackVm(AuthViewModel(repo))
    return Triple(vm, store, interceptor)
  }

  private suspend fun awaitCondition(predicate: suspend () -> Boolean) {
    withTimeout(5_000L) {
      while (!predicate()) {
        Shadows.shadowOf(android.os.Looper.getMainLooper()).idle()
        delay(15L)
      }
    }
  }

  @Before
  fun setUp() {
    context = ApplicationProvider.getApplicationContext()
    val client = trackClient(NetworkClient())
    val store = SessionDataStore(context, client.moshi)
    runBlocking {
      withTimeout(10_000L) {
        store.clearBlockedLockout()
        store.clearSession()
      }
    }
  }

  @After
  fun tearDown() {
    trackedVmStore.clear()
    trackedRepos.forEach { runCatching { it.close() } }
    trackedRepos.clear()
    trackedMonitors.forEach { runCatching { it.unregister() } }
    trackedMonitors.clear()
    val client = trackClient(NetworkClient())
    val store = SessionDataStore(context, client.moshi)
    runBlocking {
      withTimeout(10_000L) {
        store.clearBlockedLockout()
        store.clearSession()
      }
    }
    trackedClients.forEach { c ->
      runCatching { c.okHttpClient.dispatcher.cancelAll() }
      runCatching { c.okHttpClient.dispatcher.executorService.shutdownNow() }
      runCatching { c.okHttpClient.connectionPool.evictAll() }
    }
    trackedClients.clear()
  }

  @Test
  fun loginScreen_hidesOfflineLocalCardAndFocusesOnAuthElements() {
    var switchedToRegister = false
    composeRule.setContent {
      ChatOcongTheme(darkTheme = true) {
        AuthScreen(
          uiState = AuthUiState(isOnline = true, selectedTab = AuthTab.LOGIN),
          onSelectTab = { if (it == AuthTab.REGISTER) switchedToRegister = true },
          onToggleAdminMode = {},
          onLoginEmailChange = {},
          onLoginPasswordChange = {},
          onToggleLoginPasswordVisible = {},
          onSubmitLogin = {},
          onRegEmailChange = {},
          onRegPasswordChange = {},
          onRegConfirmChange = {},
          onRegOtpChange = {},
          onToggleRegPasswordVisible = {},
          onToggleRegConfirmVisible = {},
          onSendOtp = {},
          onSubmitRegister = {},
          onAdminEmailChange = {},
          onAdminPasswordChange = {},
          onAdminConfirmChange = {},
          onToggleAdminPasswordVisible = {},
          onToggleAdminConfirmVisible = {},
          onSubmitAdminAuth = {},
          onDismissGoogleLinkDialog = {},
          onGoogleLinkTokenChange = {},
          onGoogleLinkPasswordChange = {},
          onSubmitGoogleLink = {},
          onToggleTheme = {},
        )
      }
    }
    composeRule.waitForIdle()

    // Elemen offline/local project tidak boleh ada di halaman login
    composeRule.onNodeWithText("Local Project & Mode Offline").assertDoesNotExist()
    composeRule
      .onNodeWithText("Kelola & edit project lokal di perangkat Android tanpa harus online")
      .assertDoesNotExist()
    composeRule.onNodeWithTag("local_project_offline_button").assertDoesNotExist()
    composeRule.onNodeWithText("Buka Local Project (Offline)").assertDoesNotExist()

    // Elemen utama login tetap tampil & berfungsi
    composeRule.onNodeWithTag("login_email_input").assertIsDisplayed()
    composeRule.onNodeWithTag("login_password_input").assertIsDisplayed()
    composeRule.onNodeWithTag("login_submit_button").assertIsDisplayed()
    composeRule.onNodeWithTag("google_login_button").assertIsDisplayed()
    composeRule.onNodeWithText("Belum punya akun?").assertIsDisplayed()
    composeRule.onNodeWithTag("go_register_button").assertIsDisplayed().performClick()
    assertTrue(switchedToRegister)
  }

  @Test
  fun googleLoginButton_launchesNativePickerWhenReady_andShowsNoTechnicalPkceDialog() {
    var pickerInvocationCount = 0
    var receivedToken: String? = null

    composeRule.setContent {
      ChatOcongTheme(darkTheme = true) {
        AuthScreen(
          uiState = AuthUiState(isOnline = true, selectedTab = AuthTab.LOGIN),
          onSelectTab = {},
          onToggleAdminMode = {},
          onLoginEmailChange = {},
          onLoginPasswordChange = {},
          onToggleLoginPasswordVisible = {},
          onSubmitLogin = {},
          onRegEmailChange = {},
          onRegPasswordChange = {},
          onRegConfirmChange = {},
          onRegOtpChange = {},
          onToggleRegPasswordVisible = {},
          onToggleRegConfirmVisible = {},
          onSendOtp = {},
          onSubmitRegister = {},
          onAdminEmailChange = {},
          onAdminPasswordChange = {},
          onAdminConfirmChange = {},
          onToggleAdminPasswordVisible = {},
          onToggleAdminConfirmVisible = {},
          onSubmitAdminAuth = {},
          onGoogleCredentialResult = { res, _ ->
            if (res is GoogleCredentialPickResult.Success) {
              receivedToken = res.idToken
            }
          },
          onDismissGoogleLinkDialog = {},
          onGoogleLinkTokenChange = {},
          onGoogleLinkPasswordChange = {},
          onSubmitGoogleLink = {},
          onToggleTheme = {},
          isNativeGoogleReady = true,
          googleServerClientId = "test-web-client-id.apps.googleusercontent.com",
          requestGoogleIdToken = { _, clientId ->
            assertEquals("test-web-client-id.apps.googleusercontent.com", clientId)
            pickerInvocationCount += 1
            GoogleCredentialPickResult.Success(
              idToken = "mock-google-id-token",
              email = "user@gmail.com",
            )
          },
        )
      }
    }
    composeRule.waitForIdle()
    composeRule.onNodeWithTag("google_login_button").performClick()
    composeRule.waitForIdle()

    assertEquals(1, pickerInvocationCount)
    assertEquals("mock-google-id-token", receivedToken)
    composeRule.onNodeWithText("Autentikasi Google Chat Ocong").assertDoesNotExist()
    composeRule.onNodeWithText("PKCE", substring = true).assertDoesNotExist()
  }

  @Test
  fun googleLoginButton_whenBackendNotReady_showsSimpleFallbackMessageWithoutPkceDialog() {
    var unavailableMsg: String? = null

    composeRule.setContent {
      ChatOcongTheme(darkTheme = true) {
        AuthScreen(
          uiState = AuthUiState(isOnline = true, selectedTab = AuthTab.LOGIN),
          onSelectTab = {},
          onToggleAdminMode = {},
          onLoginEmailChange = {},
          onLoginPasswordChange = {},
          onToggleLoginPasswordVisible = {},
          onSubmitLogin = {},
          onRegEmailChange = {},
          onRegPasswordChange = {},
          onRegConfirmChange = {},
          onRegOtpChange = {},
          onToggleRegPasswordVisible = {},
          onToggleRegConfirmVisible = {},
          onSendOtp = {},
          onSubmitRegister = {},
          onAdminEmailChange = {},
          onAdminPasswordChange = {},
          onAdminConfirmChange = {},
          onToggleAdminPasswordVisible = {},
          onToggleAdminConfirmVisible = {},
          onSubmitAdminAuth = {},
          onGoogleSignInUnavailable = { unavailableMsg = it },
          onDismissGoogleLinkDialog = {},
          onGoogleLinkTokenChange = {},
          onGoogleLinkPasswordChange = {},
          onSubmitGoogleLink = {},
          onToggleTheme = {},
          isNativeGoogleReady = false,
        )
      }
    }
    composeRule.waitForIdle()
    composeRule.onNodeWithTag("google_login_button").performClick()
    composeRule.waitForIdle()

    val msg = requireNotNull(unavailableMsg)
    assertFalse(msg.contains("PKCE", ignoreCase = true))
    assertFalse(msg.contains("worker", ignoreCase = true))
    composeRule.onNodeWithText("Autentikasi Google Chat Ocong").assertDoesNotExist()
  }

  @Test
  fun googleCredentialHelper_handlesMissingClientIdAndNonActivitySafely() = runBlocking {
    val blankRes = GoogleCredentialHelper.requestGoogleIdToken(context, "")
    assertTrue(blankRes is GoogleCredentialPickResult.Unavailable)

    val nonActivityRes =
      GoogleCredentialHelper.requestGoogleIdToken(context, "12345.apps.googleusercontent.com")
    assertTrue(nonActivityRes is GoogleCredentialPickResult.Unavailable)

    val activityCancelledErr =
      GoogleCredentialHelper.classifyCredentialCancellation("activity is cancelled by the user.")
    assertTrue(activityCancelledErr is GoogleCredentialPickResult.Error)
    assertTrue((activityCancelledErr as GoogleCredentialPickResult.Error).message.contains("SHA-1"))

    assertEquals(
      GoogleCredentialPickResult.Cancelled,
      GoogleCredentialHelper.classifyCredentialCancellation(null),
    )
    assertEquals(
      GoogleCredentialPickResult.Cancelled,
      GoogleCredentialHelper.classifyCredentialCancellation("The user canceled the operation"),
    )

    val configErr =
      GoogleCredentialHelper.classifyCredentialCancellation(
        "16: [28444] Developer console is not set up correctly.",
      )
    assertTrue(configErr is GoogleCredentialPickResult.Error)
    assertTrue((configErr as GoogleCredentialPickResult.Error).message.contains("SHA-1"))

    val reauthErr =
      GoogleCredentialHelper.classifyCredentialCancellation("16: Account reauth failed.")
    assertTrue(reauthErr is GoogleCredentialPickResult.Error)
    assertTrue((reauthErr as GoogleCredentialPickResult.Error).message.contains("Verifikasi akun"))

    val netErr =
      GoogleCredentialHelper.classifyCredentialCancellation("7: A network error occurred.")
    assertTrue(netErr is GoogleCredentialPickResult.Error)
    assertTrue((netErr as GoogleCredentialPickResult.Error).message.contains("Koneksi"))

    val otherErr =
      GoogleCredentialHelper.classifyCredentialCancellation("16: Internal failure")
    assertTrue(otherErr is GoogleCredentialPickResult.Error)
  }

  @Test
  fun googleSignIn_registeredUser_exchangesIdTokenForJwtLoadsMeAndEntersApp() = runBlocking {
    val (vm, store, interceptor) =
      createStack(online = true) { call ->
        when (call.path) {
          "/api/auth/google/native" ->
            200 to
              """
              {
                "ok": true,
                "isNewUser": false,
                "token": "jwt_registered_user_123",
                "user": {
                  "id": 10,
                  "email": "terdaftar@gmail.com",
                  "username": "terdaftar",
                  "plan": "free",
                  "authProvider": "google",
                  "hasPassword": false
                }
              }
              """.trimIndent()
          "/api/me" ->
            200 to
              """
              {
                "user": {
                  "id": 10,
                  "email": "terdaftar@gmail.com",
                  "username": "terdaftar-verified",
                  "plan": "free",
                  "authProvider": "google",
                  "hasPassword": false
                }
              }
              """.trimIndent()
          "/api/settings" ->
            200 to """{"theme":"dark","preferences":{"enterToSend":true,"fontSize":"medium","codeFontSize":"13px"}}"""
          else -> 404 to """{"error":"Not found"}"""
        }
      }

    awaitCondition { vm.uiState.value.destination == AppDestination.AUTH }

    vm.handleGoogleCredentialResult(
      pickResult = GoogleCredentialPickResult.Success(idToken = "id_tok_registered"),
      mode = "login",
      nativeEndpointEnabled = true,
    )

    awaitCondition { vm.uiState.value.destination == AppDestination.SHELL }

    assertEquals("terdaftar@gmail.com", vm.uiState.value.currentUser?.email)
    assertEquals("terdaftar-verified", vm.uiState.value.currentUser?.username)
    assertEquals("jwt_registered_user_123", store.getSnapshot().token)
    assertTrue(interceptor.calls.any { it.path == "/api/auth/google/native" && it.body.contains("id_tok_registered") })
    assertTrue(interceptor.calls.any { it.path == "/api/me" && it.authHeader == "Bearer jwt_registered_user_123" })
  }

  @Test
  fun googleSignIn_newUser_createsSessionLoadsMeAndEntersApp() = runBlocking {
    val (vm, store, interceptor) =
      createStack(online = true) { call ->
        when (call.path) {
          "/api/auth/google/native" ->
            200 to
              """
              {
                "ok": true,
                "isNewUser": true,
                "token": "jwt_new_user_456",
                "user": {
                  "id": 25,
                  "email": "barudaftar@gmail.com",
                  "username": "barudaftar",
                  "plan": "free",
                  "authProvider": "google",
                  "hasPassword": false
                }
              }
              """.trimIndent()
          "/api/me" ->
            200 to
              """
              {
                "user": {
                  "id": 25,
                  "email": "barudaftar@gmail.com",
                  "username": "barudaftar",
                  "plan": "free",
                  "authProvider": "google",
                  "hasPassword": false
                }
              }
              """.trimIndent()
          "/api/settings" ->
            200 to """{"theme":"dark","preferences":{"enterToSend":true,"fontSize":"medium","codeFontSize":"13px"}}"""
          else -> 404 to """{"error":"Not found"}"""
        }
      }

    awaitCondition { vm.uiState.value.destination == AppDestination.AUTH }

    vm.handleGoogleCredentialResult(
      pickResult = GoogleCredentialPickResult.Success(idToken = "id_tok_new"),
      mode = "register",
      nativeEndpointEnabled = true,
    )

    awaitCondition { vm.uiState.value.destination == AppDestination.SHELL }

    assertEquals("barudaftar@gmail.com", vm.uiState.value.currentUser?.email)
    assertEquals("jwt_new_user_456", store.getSnapshot().token)
    assertTrue(interceptor.calls.any { it.path == "/api/me" && it.authHeader == "Bearer jwt_new_user_456" })
  }

  @Test
  fun googleSignIn_accountLinking_opensLinkDialogAndCompletesWithValidJwt() = runBlocking {
    val (vm, store, interceptor) =
      createStack(online = true) { call ->
        when (call.path) {
          "/api/auth/google/native" ->
            200 to
              """
              {
                "ok": false,
                "requiresLink": true,
                "email": "manual@gmail.com",
                "linkToken": "link_tok_789",
                "message": "Email sudah terdaftar. Verifikasi password untuk menautkan Google."
              }
              """.trimIndent()
          "/api/auth/google/link" -> {
            assertTrue(call.body.contains("link_tok_789"))
            assertTrue(call.body.contains("Password123"))
            200 to
              """
              {
                "ok": true,
                "token": "jwt_linked_999",
                "user": {
                  "id": 30,
                  "email": "manual@gmail.com",
                  "username": "manual",
                  "plan": "pro",
                  "authProvider": "local+google",
                  "hasPassword": true
                }
              }
              """.trimIndent()
          }
          "/api/me" ->
            200 to
              """
              {
                "user": {
                  "id": 30,
                  "email": "manual@gmail.com",
                  "username": "manual",
                  "plan": "pro",
                  "authProvider": "local+google",
                  "hasPassword": true
                }
              }
              """.trimIndent()
          "/api/settings" ->
            200 to """{"theme":"dark","preferences":{"enterToSend":true,"fontSize":"medium","codeFontSize":"13px"}}"""
          else -> 404 to """{"error":"Not found"}"""
        }
      }

    awaitCondition { vm.uiState.value.destination == AppDestination.AUTH }

    vm.handleGoogleCredentialResult(
      pickResult = GoogleCredentialPickResult.Success(idToken = "id_tok_existing_email"),
      mode = "login",
      nativeEndpointEnabled = true,
    )

    awaitCondition { vm.uiState.value.googleLinkDialog.isVisible }

    assertEquals(AppDestination.AUTH, vm.uiState.value.destination)
    assertEquals("manual@gmail.com", vm.uiState.value.googleLinkDialog.email)
    assertEquals("link_tok_789", vm.uiState.value.googleLinkDialog.linkToken)
    assertNull(store.getSnapshot().token)

    vm.onGoogleLinkPasswordChange("Password123")
    vm.submitGoogleLink()

    awaitCondition { vm.uiState.value.destination == AppDestination.SHELL }

    assertFalse(vm.uiState.value.googleLinkDialog.isVisible)
    assertEquals("jwt_linked_999", store.getSnapshot().token)
    assertTrue(interceptor.calls.any { it.path == "/api/auth/google/link" })
    assertTrue(interceptor.calls.any { it.path == "/api/me" && it.authHeader == "Bearer jwt_linked_999" })
  }

  @Test
  fun googleSignIn_cancelledPicker_resetsLoadingWithoutCallingBackend() = runBlocking {
    val (vm, store, interceptor) = createStack(online = true)
    awaitCondition { vm.uiState.value.destination == AppDestination.AUTH }

    vm.onGoogleSignInStarted()
    assertTrue(vm.uiState.value.isSigningInWithGoogle)

    vm.handleGoogleCredentialResult(
      pickResult = GoogleCredentialPickResult.Cancelled,
      mode = "login",
      nativeEndpointEnabled = true,
    )

    assertFalse(vm.uiState.value.isSigningInWithGoogle)
    assertEquals(AppDestination.AUTH, vm.uiState.value.destination)
    assertEquals("Pemilihan akun Google dibatalkan.", vm.uiState.value.authError)
    assertNull(store.getSnapshot().token)
    assertTrue(interceptor.calls.isEmpty())
  }

  @Test
  fun googleSignIn_disconnectedInternet_failsCleanlyWithoutSavingSession() = runBlocking {
    val (vm, store, interceptor) = createStack(online = false)
    awaitCondition { vm.uiState.value.destination == AppDestination.AUTH }

    vm.handleGoogleCredentialResult(
      pickResult = GoogleCredentialPickResult.Success(idToken = "id_tok_offline"),
      mode = "login",
      nativeEndpointEnabled = true,
    )

    awaitCondition { !vm.uiState.value.isSigningInWithGoogle && vm.uiState.value.authError != null }

    assertEquals(AppDestination.AUTH, vm.uiState.value.destination)
    assertNull(vm.uiState.value.currentUser)
    assertNull(store.getSnapshot().token)
    assertTrue(interceptor.calls.isEmpty())
  }

  @Test
  fun googleSignIn_invalidTokenExpiredTokenAndUnreadyEndpointGuard_neverClaimSuccess() = runBlocking {
    // 0) Verifikasi konfigurasi production Android sudah aktif & sesuai GOOGLE_CLIENT_ID Worker
    assertTrue(com.example.core.network.ApiConfig.NATIVE_GOOGLE_ID_TOKEN_ENDPOINT_READY)
    assertEquals(
      "490492976996-lfjolc5n6j0u1ftq18k28oefgondu8j7.apps.googleusercontent.com",
      BuildConfig.GOOGLE_CLIENT_ID,
    )
    assertEquals(
      "490492976996-lfjolc5n6j0u1ftq18k28oefgondu8j7.apps.googleusercontent.com",
      BuildConfig.GOOGLE_WEB_CLIENT_ID,
    )
    assertEquals(
      "490492976996-f9j2cdltlghl5bvrm582qb870c8tacm9.apps.googleusercontent.com",
      BuildConfig.GOOGLE_ANDROID_CLIENT_ID,
    )
    assertEquals(
      "490492976996-lfjolc5n6j0u1ftq18k28oefgondu8j7.apps.googleusercontent.com",
      com.example.core.network.ApiConfig.GOOGLE_CLIENT_ID,
    )
    assertEquals(
      "490492976996-lfjolc5n6j0u1ftq18k28oefgondu8j7.apps.googleusercontent.com",
      com.example.core.network.ApiConfig.GOOGLE_WEB_CLIENT_ID,
    )
    assertEquals(
      "490492976996-f9j2cdltlghl5bvrm582qb870c8tacm9.apps.googleusercontent.com",
      com.example.core.network.ApiConfig.GOOGLE_ANDROID_CLIENT_ID,
    )

    // 1) Guard ketika backend Worker belum siap: tidak boleh mengirim token ke endpoint yang belum ada
    val interceptorGuard = FakeBackendInterceptor { 200 to "{}" }
    val clientGuard =
      trackClient(NetworkClient(baseUrl = "https://mock.chatocong.test/", extraInterceptor = interceptorGuard))
    val storeGuard = SessionDataStore(context, clientGuard.moshi)
    val repoGuard = trackRepo(AuthRepository(clientGuard, storeGuard, trackMonitor(FakeNetworkMonitor(context, true))))

    val unreadyResult =
      repoGuard.signInWithGoogleIdToken(
        idToken = "valid_looking_token",
        nativeEndpointEnabled = false,
      )
    assertTrue(unreadyResult is GoogleSignInResult.Failure)
    assertTrue(interceptorGuard.calls.isEmpty())
    assertNull(storeGuard.getSnapshot().token)

    // 2) Token tidak valid ditolak backend (HTTP 401)
    val (vm, store, _) =
      createStack(online = true) { call ->
        if (call.path == "/api/auth/google/native") {
          401 to """{"error":"Token identitas Google tidak valid."}"""
        } else {
          404 to """{"error":"Not found"}"""
        }
      }
    awaitCondition { vm.uiState.value.destination == AppDestination.AUTH }

    vm.handleGoogleCredentialResult(
      pickResult = GoogleCredentialPickResult.Success(idToken = "tampered_token"),
      mode = "login",
      nativeEndpointEnabled = true,
    )

    awaitCondition { !vm.uiState.value.isSigningInWithGoogle && vm.uiState.value.authError != null }
    assertEquals(AppDestination.AUTH, vm.uiState.value.destination)
    assertEquals("Token identitas Google tidak valid.", vm.uiState.value.authError)
    assertNull(store.getSnapshot().token)

    // 3) Token kedaluwarsa ditolak backend (HTTP 401)
    val (vmExpired, storeExpired, _) =
      createStack(online = true) { call ->
        if (call.path == "/api/auth/google/native") {
          401 to """{"error":"Token Google sudah kedaluwarsa."}"""
        } else {
          404 to """{"error":"Not found"}"""
        }
      }
    awaitCondition { vmExpired.uiState.value.destination == AppDestination.AUTH }

    vmExpired.handleGoogleCredentialResult(
      pickResult = GoogleCredentialPickResult.Success(idToken = "expired_token"),
      mode = "login",
      nativeEndpointEnabled = true,
    )

    awaitCondition { !vmExpired.uiState.value.isSigningInWithGoogle && vmExpired.uiState.value.authError != null }
    assertEquals(AppDestination.AUTH, vmExpired.uiState.value.destination)
    assertEquals("Token Google sudah kedaluwarsa.", vmExpired.uiState.value.authError)
    assertNull(storeExpired.getSnapshot().token)

    // 4) Respons 200 tanpa JWT valid -> tetap ditolak
    val (vmNoJwt, storeNoJwt, _) =
      createStack(online = true) {
        200 to """{"ok":true,"token":"","user":null}"""
      }
    awaitCondition { vmNoJwt.uiState.value.destination == AppDestination.AUTH }

    vmNoJwt.handleGoogleCredentialResult(
      pickResult = GoogleCredentialPickResult.Success(idToken = "token_no_jwt"),
      mode = "login",
      nativeEndpointEnabled = true,
    )
    awaitCondition { !vmNoJwt.uiState.value.isSigningInWithGoogle && vmNoJwt.uiState.value.authError != null }
    assertEquals(AppDestination.AUTH, vmNoJwt.uiState.value.destination)
    assertNull(storeNoJwt.getSnapshot().token)
  }

  @Test
  fun googleSignIn_blockedAccount_transitionsToBlockedScreenWithoutJwt() = runBlocking {
    val (vm, store, _) =
      createStack(online = true) { call ->
        when (call.path) {
          "/api/auth/google/native" ->
            403 to
              """
              {
                "ok": false,
                "blocked": true,
                "blockedReason": "Spam / Pelanggaran",
                "email": "blocked@gmail.com",
                "error": "Akun lu telah diblokir oleh Admin."
              }
              """.trimIndent()
          "/api/blocked-status" ->
            200 to
              """
              {
                "blocked": true,
                "reason": "Spam / Pelanggaran",
                "appealStatus": "",
                "appealCount": 0,
                "appealRejectedCount": 0,
                "maxAppeals": 3,
                "remainingAppeals": 3,
                "permanentBlocked": false
              }
              """.trimIndent()
          else -> 404 to """{"error":"Not found"}"""
        }
      }

    awaitCondition { vm.uiState.value.destination == AppDestination.AUTH }

    vm.handleGoogleCredentialResult(
      pickResult = GoogleCredentialPickResult.Success(idToken = "id_tok_blocked"),
      mode = "login",
      nativeEndpointEnabled = true,
    )

    awaitCondition { vm.uiState.value.destination == AppDestination.BLOCKED }
    assertNull(store.getSnapshot().token)
    assertEquals("blocked@gmail.com", vm.uiState.value.blockedState.email)
    assertEquals("Spam / Pelanggaran", vm.uiState.value.blockedState.reason)
  }

  @Test
  fun googleSignIn_logoutAndRelogin_clearsSessionAndAuthenticatesAgain() = runBlocking {
    var loginCount = 0
    val (vm, store, interceptor) =
      createStack(online = true) { call ->
        when (call.path) {
          "/api/auth/google/native" -> {
            loginCount += 1
            200 to
              """
              {
                "ok": true,
                "isNewUser": false,
                "token": "jwt_session_$loginCount",
                "user": {
                  "id": 10,
                  "email": "terdaftar@gmail.com",
                  "username": "terdaftar",
                  "plan": "free",
                  "authProvider": "google",
                  "hasPassword": false
                }
              }
              """.trimIndent()
          }
          "/api/me" ->
            200 to
              """
              {
                "user": {
                  "id": 10,
                  "email": "terdaftar@gmail.com",
                  "username": "terdaftar",
                  "plan": "free",
                  "authProvider": "google",
                  "hasPassword": false
                }
              }
              """.trimIndent()
          "/api/logout" -> 200 to """{"ok":true,"message":"Logged out"}"""
          "/api/settings" ->
            200 to """{"theme":"dark","preferences":{"enterToSend":true,"fontSize":"medium","codeFontSize":"13px"}}"""
          else -> 404 to """{"error":"Not found"}"""
        }
      }

    awaitCondition { vm.uiState.value.destination == AppDestination.AUTH }

    // Login pertama
    vm.handleGoogleCredentialResult(
      pickResult = GoogleCredentialPickResult.Success(idToken = "id_tok_1"),
      mode = "login",
      nativeEndpointEnabled = true,
    )
    awaitCondition { vm.uiState.value.destination == AppDestination.SHELL }
    assertEquals("jwt_session_1", store.getSnapshot().token)

    // Logout
    vm.logout()
    awaitCondition { vm.uiState.value.destination == AppDestination.AUTH && store.getSnapshot().token == null }
    assertNull(vm.uiState.value.currentUser)
    assertTrue(interceptor.calls.any { it.path == "/api/logout" && it.authHeader == "Bearer jwt_session_1" })

    // Login ulang
    vm.handleGoogleCredentialResult(
      pickResult = GoogleCredentialPickResult.Success(idToken = "id_tok_2"),
      mode = "login",
      nativeEndpointEnabled = true,
    )
    awaitCondition { vm.uiState.value.destination == AppDestination.SHELL }
    assertEquals("jwt_session_2", store.getSnapshot().token)
    assertEquals("terdaftar@gmail.com", vm.uiState.value.currentUser?.email)
  }

  @Test
  fun googleSignIn_workerMissingNativeRoute401Middleware_surfacesClearDiagnosticWithoutLoop() = runBlocking {
    val (vm, store, interceptor) =
      createStack(online = true) { call ->
        when (call.path) {
          "/api/auth/google/native" ->
            401 to """{"error":"Sesi lu habis atau token nggak valid. Login ulang sono, bacot!"}"""
          else -> 404 to """{"error":"Not found"}"""
        }
      }

    awaitCondition { vm.uiState.value.destination == AppDestination.AUTH }

    vm.handleGoogleCredentialResult(
      pickResult = GoogleCredentialPickResult.Success(idToken = "google.id.token"),
      mode = "login",
      nativeEndpointEnabled = true,
    )

    awaitCondition { !vm.uiState.value.isSigningInWithGoogle && vm.uiState.value.authError != null }

    assertEquals(AppDestination.AUTH, vm.uiState.value.destination)
    assertNull(store.getSnapshot().token)
    assertTrue(vm.uiState.value.authError.orEmpty().contains("/api/auth/google/native"))
    assertEquals(1, interceptor.calls.count { it.path == "/api/auth/google/native" })
    assertNull(interceptor.calls.first { it.path == "/api/auth/google/native" }.authHeader)
    assertFalse(interceptor.calls.any { it.path == "/api/me" })
  }

  @Test
  fun googleSignIn_stalePriorTokenDoesNotPolluteNativeCallOrOverwriteNewJwt() = runBlocking {
    val interceptor =
      FakeBackendInterceptor { call ->
        when (call.path) {
          "/api/me" ->
            if (call.authHeader == "Bearer fresh_chat_ocong_jwt") {
              200 to
                """
                {
                  "user": {
                    "id": 42,
                    "email": "user@gmail.com",
                    "username": "user",
                    "plan": "free",
                    "authProvider": "google",
                    "hasPassword": false
                  }
                }
                """.trimIndent()
            } else {
              401 to """{"error":"Sesi lu habis atau token nggak valid. Login ulang sono, bacot!"}"""
            }
          "/api/auth/google/native" ->
            200 to
              """
              {
                "ok": true,
                "isNewUser": false,
                "token": "fresh_chat_ocong_jwt",
                "user": {
                  "id": 42,
                  "email": "user@gmail.com",
                  "username": "user",
                  "plan": "free",
                  "authProvider": "google",
                  "hasPassword": false
                }
              }
              """.trimIndent()
          "/api/settings" ->
            200 to """{"theme":"dark","preferences":{"enterToSend":true,"fontSize":"medium","codeFontSize":"13px"}}"""
          else -> 404 to """{"error":"Not found"}"""
        }
      }

    val client = trackClient(NetworkClient(baseUrl = "https://mock.chatocong.test/", extraInterceptor = interceptor))
    val store = SessionDataStore(context, client.moshi)
    store.updateTokenOnly("stale_expired_jwt")
    val repo = trackRepo(AuthRepository(client, store, trackMonitor(FakeNetworkMonitor(context, true))))
    val vm = trackVm(AuthViewModel(repo))

    awaitCondition { vm.uiState.value.destination == AppDestination.AUTH }

    vm.handleGoogleCredentialResult(
      pickResult = GoogleCredentialPickResult.Success(idToken = "google.id.token.part3"),
      mode = "login",
      nativeEndpointEnabled = true,
    )

    awaitCondition { vm.uiState.value.destination == AppDestination.SHELL }

    val nativeCall = interceptor.calls.first { it.path == "/api/auth/google/native" }
    assertNull(nativeCall.authHeader)
    val verifiedMeCall = interceptor.calls.last { it.path == "/api/me" }
    assertEquals("Bearer fresh_chat_ocong_jwt", verifiedMeCall.authHeader)
    assertEquals("fresh_chat_ocong_jwt", client.tokenHolder.token)
    assertEquals("fresh_chat_ocong_jwt", store.getSnapshot().token)
  }

  @Test
  fun googleSignIn_whenGetMeRejectsJwt_neverEntersShellAndClearsSession() = runBlocking {
    val (vm, store, interceptor) =
      createStack(online = true) { call ->
        when (call.path) {
          "/api/auth/google/native" ->
            200 to
              """
              {
                "ok": true,
                "isNewUser": false,
                "token": "issued_jwt_rejected_by_me",
                "user": {
                  "id": 99,
                  "email": "user@gmail.com",
                  "username": "user",
                  "plan": "free",
                  "authProvider": "google",
                  "hasPassword": false
                }
              }
              """.trimIndent()
          "/api/me" ->
            401 to """{"error":"Sesi lu habis atau token nggak valid. Login ulang sono, bacot!"}"""
          else -> 404 to """{"error":"Not found"}"""
        }
      }

    awaitCondition { vm.uiState.value.destination == AppDestination.AUTH }

    vm.handleGoogleCredentialResult(
      pickResult = GoogleCredentialPickResult.Success(idToken = "google.id.token"),
      mode = "login",
      nativeEndpointEnabled = true,
    )

    awaitCondition { !vm.uiState.value.isSigningInWithGoogle && vm.uiState.value.authError != null }

    assertEquals(AppDestination.AUTH, vm.uiState.value.destination)
    assertNull(vm.uiState.value.currentUser)
    assertNull(store.getSnapshot().token)
    assertTrue(interceptor.calls.any { it.path == "/api/me" && it.authHeader == "Bearer issued_jwt_rejected_by_me" })
  }

  private fun buildMockJwt(payloadJson: String): String {
    val encoderFlags = android.util.Base64.URL_SAFE or android.util.Base64.NO_WRAP or android.util.Base64.NO_PADDING
    val headerB64 = android.util.Base64.encodeToString("""{"alg":"RS256","typ":"JWT"}""".toByteArray(), encoderFlags)
    val payloadB64 = android.util.Base64.encodeToString(payloadJson.toByteArray(), encoderFlags)
    return "$headerB64.$payloadB64.mock_signature_part"
  }

  @Test
  fun googleCredentialHelper_resolveServerClientId_alwaysUsesWebClientId() {
    val webId = com.example.core.network.ApiConfig.GOOGLE_WEB_CLIENT_ID
    val androidId = com.example.core.network.ApiConfig.GOOGLE_ANDROID_CLIENT_ID

    assertEquals("490492976996-lfjolc5n6j0u1ftq18k28oefgondu8j7.apps.googleusercontent.com", webId)
    assertEquals("490492976996-f9j2cdltlghl5bvrm582qb870c8tacm9.apps.googleusercontent.com", androidId)
    assertEquals(webId, GoogleCredentialHelper.resolveServerClientId(webId))
    assertEquals(webId, GoogleCredentialHelper.resolveServerClientId(androidId))
    assertEquals("", GoogleCredentialHelper.resolveServerClientId("   "))
  }

  @Test
  fun googleCredentialHelper_validateObtainedIdToken_checksJwtFormatAudienceExpiryAndVerifiedEmail() {
    val webId = com.example.core.network.ApiConfig.GOOGLE_WEB_CLIENT_ID
    val androidId = com.example.core.network.ApiConfig.GOOGLE_ANDROID_CLIENT_ID
    val nowSec = 1_800_000_000L

    val validToken =
      buildMockJwt(
        """{"iss":"https://accounts.google.com","aud":"$webId","azp":"$androidId","sub":"1001","email":"user@gmail.com","email_verified":true,"exp":${nowSec + 3600}}""",
      )
    assertNull(GoogleCredentialHelper.validateObtainedIdToken(validToken, webId, nowSec))

    // Reject OAuth Access Token (ya29.)
    val accessTokenErr =
      GoogleCredentialHelper.validateObtainedIdToken("ya29.a0AfH6SMB_example_access_token", webId, nowSec)
    assertNotNull(accessTokenErr)
    assertTrue(accessTokenErr!!.contains("Access Token"))

    // Reject wrong audience
    val wrongAudToken =
      buildMockJwt(
        """{"iss":"https://accounts.google.com","aud":"wrong-client-id.apps.googleusercontent.com","sub":"1001","email_verified":true,"exp":${nowSec + 3600}}""",
      )
    val wrongAudErr = GoogleCredentialHelper.validateObtainedIdToken(wrongAudToken, webId, nowSec)
    assertNotNull(wrongAudErr)
    assertTrue(wrongAudErr!!.contains("Audience"))

    // Reject expired ID Token
    val expiredToken =
      buildMockJwt(
        """{"iss":"https://accounts.google.com","aud":"$webId","azp":"$androidId","sub":"1001","email_verified":true,"exp":${nowSec - 10}}""",
      )
    val expiredErr = GoogleCredentialHelper.validateObtainedIdToken(expiredToken, webId, nowSec)
    assertNotNull(expiredErr)
    assertTrue(expiredErr!!.contains("kedaluwarsa"))

    // Reject unverified email
    val unverifiedEmailToken =
      buildMockJwt(
        """{"iss":"https://accounts.google.com","aud":"$webId","azp":"$androidId","sub":"1001","email_verified":false,"exp":${nowSec + 3600}}""",
      )
    val unverifiedErr = GoogleCredentialHelper.validateObtainedIdToken(unverifiedEmailToken, webId, nowSec)
    assertNotNull(unverifiedErr)
    assertTrue(unverifiedErr!!.contains("terverifikasi"))
  }

  @Test
  fun googleSignIn_accessTokenYa29_rejectedBeforeCallingBackend() = runBlocking {
    val (vm, store, interceptor) =
      createStack(online = true) { 200 to "{}" }
    awaitCondition { vm.uiState.value.destination == AppDestination.AUTH }

    vm.handleGoogleCredentialResult(
      pickResult = GoogleCredentialPickResult.Success(idToken = "ya29.a0AfB_test_oauth_access_token"),
      mode = "login",
      nativeEndpointEnabled = true,
    )

    awaitCondition { !vm.uiState.value.isSigningInWithGoogle && vm.uiState.value.authError != null }

    assertEquals(AppDestination.AUTH, vm.uiState.value.destination)
    assertTrue(vm.uiState.value.authError.orEmpty().contains("Access Token"))
    assertTrue(interceptor.calls.isEmpty())
    assertNull(store.getSnapshot().token)
  }

  @Test
  fun googleSignIn_wrongAudienceUnverifiedEmailAndRefreshHeader_handledEndToEnd() = runBlocking {
    // 1) Wrong audience 401 from /api/auth/google/native
    val (vmWrongAud, storeWrongAud, _) =
      createStack(online = true) { call ->
        if (call.path == "/api/auth/google/native") {
          401 to """{"ok":false,"error":"Token Google tidak cocok dengan Client ID aplikasi."}"""
        } else {
          404 to """{"error":"Not found"}"""
        }
      }
    awaitCondition { vmWrongAud.uiState.value.destination == AppDestination.AUTH }
    vmWrongAud.handleGoogleCredentialResult(
      pickResult = GoogleCredentialPickResult.Success(idToken = "hdr.payload.sig"),
      mode = "login",
      nativeEndpointEnabled = true,
    )
    awaitCondition { !vmWrongAud.uiState.value.isSigningInWithGoogle && vmWrongAud.uiState.value.authError != null }
    assertEquals("Token Google tidak cocok dengan Client ID aplikasi.", vmWrongAud.uiState.value.authError)
    assertNull(storeWrongAud.getSnapshot().token)

    // 2) Unverified email 401 from /api/auth/google/native
    val (vmUnverified, storeUnverified, _) =
      createStack(online = true) { call ->
        if (call.path == "/api/auth/google/native") {
          401 to """{"ok":false,"error":"Email akun Google lu belum terverifikasi oleh Google."}"""
        } else {
          404 to """{"error":"Not found"}"""
        }
      }
    awaitCondition { vmUnverified.uiState.value.destination == AppDestination.AUTH }
    vmUnverified.handleGoogleCredentialResult(
      pickResult = GoogleCredentialPickResult.Success(idToken = "hdr.payload.sig"),
      mode = "login",
      nativeEndpointEnabled = true,
    )
    awaitCondition { !vmUnverified.uiState.value.isSigningInWithGoogle && vmUnverified.uiState.value.authError != null }
    assertEquals("Email akun Google lu belum terverifikasi oleh Google.", vmUnverified.uiState.value.authError)
    assertNull(storeUnverified.getSnapshot().token)

    // 3) Valid login + X-Refreshed-Token header on /api/me persists refreshed JWT
    val webId = com.example.core.network.ApiConfig.GOOGLE_WEB_CLIENT_ID
    val androidId = com.example.core.network.ApiConfig.GOOGLE_ANDROID_CLIENT_ID
    val validGoogleIdToken =
      buildMockJwt(
        """{"iss":"https://accounts.google.com","aud":"$webId","azp":"$androidId","sub":"999","email":"valid@gmail.com","email_verified":true,"exp":1999999999}""",
      )

    val interceptor =
      FakeBackendInterceptor(
        headersHandler = { call ->
          if (call.path == "/api/me") mapOf("X-Refreshed-Token" to "jwt_refreshed_by_worker") else emptyMap()
        },
        handler = { call ->
          when (call.path) {
            "/api/auth/google/native" ->
              200 to
                """
                {
                  "ok": true,
                  "isNewUser": false,
                  "token": "jwt_initial_from_google",
                  "user": {
                    "id": 77,
                    "email": "valid@gmail.com",
                    "username": "validuser",
                    "plan": "pro",
                    "authProvider": "google",
                    "hasPassword": false
                  }
                }
                """.trimIndent()
            "/api/me" ->
              200 to
                """
                {
                  "user": {
                    "id": 77,
                    "email": "valid@gmail.com",
                    "username": "validuser",
                    "plan": "pro",
                    "authProvider": "google",
                    "hasPassword": false
                  }
                }
                """.trimIndent()
            "/api/settings" ->
              200 to """{"theme":"dark","preferences":{"enterToSend":true,"fontSize":"medium","codeFontSize":"13px"}}"""
            else -> 404 to """{"error":"Not found"}"""
          }
        },
      )
    val client = trackClient(NetworkClient(baseUrl = "https://mock.chatocong.test/", extraInterceptor = interceptor))
    val store = SessionDataStore(context, client.moshi)
    val repo = trackRepo(AuthRepository(client, store, trackMonitor(FakeNetworkMonitor(context, true))))
    val vm = trackVm(AuthViewModel(repo))

    awaitCondition { vm.uiState.value.destination == AppDestination.AUTH }
    vm.handleGoogleCredentialResult(
      pickResult = GoogleCredentialPickResult.Success(idToken = validGoogleIdToken),
      mode = "login",
      nativeEndpointEnabled = true,
    )
    awaitCondition { vm.uiState.value.destination == AppDestination.SHELL }
    awaitCondition { store.getSnapshot().token == "jwt_refreshed_by_worker" }

    assertEquals("jwt_refreshed_by_worker", client.tokenHolder.token)
    assertEquals("jwt_refreshed_by_worker", store.getSnapshot().token)
    val settingsCall = interceptor.calls.firstOrNull { it.path == "/api/settings" }
    assertEquals("Bearer jwt_refreshed_by_worker", settingsCall?.authHeader)
  }

  @Test
  fun dualLogin_forgotPasswordOtpFlow_createsPasswordForGoogleUser_andLogsInSameUser() = runBlocking {
    val (vm, store, interceptor) =
      createStack(online = true) { call ->
        when (call.path) {
          "/api/auth/password/send-otp" ->
            200 to """{"ok":true,"message":"Kode OTP dikirim ke gmailuser@gmail.com.","resendAfterSeconds":60,"expiresInSeconds":600}"""
          "/api/auth/password/reset" ->
            200 to
              """
              {
                "ok": true,
                "message": "Password berhasil disimpan.",
                "token": "jwt_after_pw_reset",
                "user": {
                  "id": 42,
                  "email": "gmailuser@gmail.com",
                  "username": "gmailuser",
                  "plan": "pro",
                  "authProvider": "local+google",
                  "hasPassword": true,
                  "hasGoogle": true
                }
              }
              """.trimIndent()
          "/api/settings" ->
            200 to """{"theme":"dark","preferences":{"enterToSend":true,"fontSize":"medium","codeFontSize":"13px"}}"""
          else -> 404 to """{"error":"Not found"}"""
        }
      }

    awaitCondition { vm.uiState.value.destination == AppDestination.AUTH }
    vm.openForgotPasswordDialog("gmailuser@gmail.com")
    assertTrue(vm.uiState.value.forgotPasswordDialog.isVisible)

    vm.sendForgotPasswordOtp()
    awaitCondition { !vm.uiState.value.forgotPasswordDialog.isSendingOtp && vm.uiState.value.forgotPasswordDialog.otpCooldownSeconds > 0 }
    assertTrue(vm.uiState.value.forgotPasswordDialog.otpStatusHint.orEmpty().contains("Kode OTP"))

    vm.onForgotOtpChange("654321")
    vm.onForgotNewPasswordChange("StrongPass123")
    vm.onForgotConfirmPasswordChange("StrongPass123")
    vm.submitForgotPassword()

    awaitCondition { vm.uiState.value.destination == AppDestination.SHELL }
    assertEquals(42L, vm.uiState.value.currentUser?.id)
    assertEquals("pro", vm.uiState.value.currentUser?.plan)
    assertTrue(vm.uiState.value.currentUser?.hasPassword == true)
    assertTrue(vm.uiState.value.currentUser?.isGoogleLinked == true)
    assertEquals("jwt_after_pw_reset", store.getSnapshot().token)

    val otpCall = interceptor.calls.firstOrNull { it.path == "/api/auth/password/send-otp" }
    val resetCall = interceptor.calls.firstOrNull { it.path == "/api/auth/password/reset" }
    assertNull(otpCall?.authHeader)
    assertNull(resetCall?.authHeader)
  }

  @Test
  fun dualLogin_settingsLinkGoogle_attachesBearerToken_andUpdatesUserMethods() = runBlocking {
    val webId = com.example.core.network.ApiConfig.GOOGLE_WEB_CLIENT_ID
    val androidId = com.example.core.network.ApiConfig.GOOGLE_ANDROID_CLIENT_ID
    val validGoogleIdToken =
      buildMockJwt(
        """{"iss":"https://accounts.google.com","aud":"$webId","azp":"$androidId","sub":"g-sub-55","email":"emailuser@gmail.com","email_verified":true,"exp":1999999999}""",
      )

    val interceptor =
      FakeBackendInterceptor(
        handler = { call ->
          when (call.path) {
            "/api/login" ->
              200 to
                """
                {
                  "token": "jwt_local_session",
                  "user": {
                    "id": 55,
                    "email": "emailuser@gmail.com",
                    "username": "emailuser",
                    "plan": "free",
                    "authProvider": "local",
                    "hasPassword": true,
                    "hasGoogle": false
                  }
                }
                """.trimIndent()
            "/api/account/google/link" ->
              200 to
                """
                {
                  "ok": true,
                  "linked": true,
                  "message": "Akun Google berhasil dihubungkan.",
                  "token": "jwt_after_settings_google_link",
                  "user": {
                    "id": 55,
                    "email": "emailuser@gmail.com",
                    "username": "emailuser",
                    "plan": "free",
                    "authProvider": "local+google",
                    "hasPassword": true,
                    "hasGoogle": true
                  }
                }
                """.trimIndent()
            "/api/settings" ->
              200 to """{"theme":"dark","preferences":{"enterToSend":true,"fontSize":"medium","codeFontSize":"13px"}}"""
            else -> 404 to """{"error":"Not found"}"""
          }
        },
      )

    val client = trackClient(NetworkClient(baseUrl = "https://mock.chatocong.test/", extraInterceptor = interceptor))
    val store = SessionDataStore(context, client.moshi)
    val repo = trackRepo(AuthRepository(client, store, trackMonitor(FakeNetworkMonitor(context, true))))
    val vm = trackVm(AuthViewModel(repo))

    awaitCondition { vm.uiState.value.destination == AppDestination.AUTH }
    vm.onLoginEmailChange("emailuser@gmail.com")
    vm.onLoginPasswordChange("OldPass123")
    vm.submitLogin()
    awaitCondition { vm.uiState.value.destination == AppDestination.SHELL }
    assertFalse(vm.uiState.value.currentUser?.isGoogleLinked == true)

    var linkOutcome: Result<String>? = null
    vm.linkGoogleFromSettings(
      pickResult = GoogleCredentialPickResult.Success(idToken = validGoogleIdToken),
      onResult = { linkOutcome = it },
    )
    awaitCondition { linkOutcome != null }
    assertTrue(linkOutcome!!.isSuccess)
    assertEquals(55L, vm.uiState.value.currentUser?.id)
    assertTrue(vm.uiState.value.currentUser?.hasPassword == true)
    assertTrue(vm.uiState.value.currentUser?.isGoogleLinked == true)
    assertEquals("jwt_after_settings_google_link", store.getSnapshot().token)

    val linkCall = interceptor.calls.firstOrNull { it.path == "/api/account/google/link" }
    assertEquals("Bearer jwt_local_session", linkCall?.authHeader)
  }
}
