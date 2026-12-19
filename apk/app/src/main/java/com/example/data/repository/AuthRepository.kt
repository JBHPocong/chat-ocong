package com.example.data.repository

import android.util.Log
import com.example.core.network.AdminAuthStatusResponse
import com.example.core.network.AdminLoginRequest
import com.example.core.network.AdminSetupRequest
import com.example.core.network.ApiCallException
import com.example.core.network.ApiConfig
import com.example.core.network.AppealRequest
import com.example.core.network.AppealResponse
import com.example.core.network.AuthEventBus
import com.example.core.network.AuthResponse
import com.example.core.network.AuthSessionEvent
import com.example.core.network.BlockedStatusResponse
import com.example.core.network.GoogleLinkRequest
import com.example.core.network.GoogleNativeLoginRequest
import com.example.core.network.LinkAccountGoogleRequest
import com.example.core.network.LoginRequest
import com.example.core.network.NetworkClient
import com.example.core.network.NetworkMonitor
import com.example.core.network.PasswordResetRequest
import com.example.core.network.PasswordResetResponse
import com.example.core.network.RegisterRequest
import com.example.core.network.SendOtpRequest
import com.example.core.network.SendOtpResponse
import com.example.core.network.SendPasswordResetOtpRequest
import com.example.core.network.SettingsResponse
import com.example.core.network.UpdateSettingsRequest
import com.example.core.network.UserDto
import com.example.core.network.UserPreferencesDto
import com.example.core.byok.ByokCatalog
import com.example.core.byok.ByokClientService
import com.example.core.byok.ByokConnectionTestResult
import com.example.core.byok.ByokFetchModelsResult
import com.example.core.byok.ByokUrlValidationResult
import com.example.core.byok.ByokUrlValidator
import com.example.core.language.AiLanguageCatalog
import com.example.core.security.ByokKeyVault
import com.example.data.local.SessionDataStore
import com.example.data.local.StoredSessionSnapshot
import com.example.hybrid.HybridSecureVault
import java.util.concurrent.ConcurrentHashMap
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import retrofit2.HttpException

sealed interface AuthCallResult<out T> {
  data class Success<T>(val data: T) : AuthCallResult<T>

  data class Blocked(
    val email: String?,
    val reason: String,
    val message: String,
  ) : AuthCallResult<Nothing>

  data class SetupRequired(val message: String) : AuthCallResult<Nothing>

  data class RateLimited(
    val message: String,
    val retryAfterSeconds: Int?,
  ) : AuthCallResult<Nothing>

  data class Failure(
    val message: String,
    val isOffline: Boolean = false,
  ) : AuthCallResult<Nothing>
}

sealed interface GoogleSignInResult {
  data class Authenticated(
    val user: UserDto,
    val isNewUser: Boolean = false,
  ) : GoogleSignInResult

  data class RequiresLink(
    val linkToken: String,
    val email: String,
    val message: String,
  ) : GoogleSignInResult

  data class Blocked(
    val email: String?,
    val reason: String,
    val message: String,
  ) : GoogleSignInResult

  data class Failure(
    val message: String,
    val isOffline: Boolean = false,
  ) : GoogleSignInResult
}

class AuthRepository(
  private val networkClient: NetworkClient,
  private val sessionDataStore: SessionDataStore,
  private val networkMonitor: NetworkMonitor,
  private val byokKeyVault: ByokKeyVault? = null,
  private val byokClientService: ByokClientService = ByokClientService(),
  private val secureVault: HybridSecureVault? = null,
  private val onSyncSessionCookie: ((String) -> Unit)? = null,
  private val onClearSessionCookies: (() -> Unit)? = null,
) {
  private val api = networkClient.api
  private val tokenHolder = networkClient.tokenHolder
  private val authEventBus: AuthEventBus = networkClient.authEventBus
  private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
  private val tokenMutex = Mutex()
  private val inMemoryByokKeys = ConcurrentHashMap<String, String>()

  val sessionFlow: Flow<StoredSessionSnapshot> = sessionDataStore.snapshotFlow
  val authEvents = authEventBus.events
  val isOnlineFlow = networkMonitor.isOnline

  fun close() {
    scope.cancel()
  }

  private fun resolveActiveToken(snapshot: StoredSessionSnapshot): String? =
    tokenHolder.token?.takeIf { it.isNotBlank() }
      ?: secureVault?.getNativeAuthToken()
      ?: snapshot.token?.takeIf { it.isNotBlank() }

  private fun clearLocalByokKeys() {
    inMemoryByokKeys.clear()
    byokKeyVault?.clearAllKeys(ByokCatalog.allIds())
  }

  init {
    scope.launch {
      authEventBus.events.collect { event ->
        when (event) {
          is AuthSessionEvent.TokenRefreshed -> {
            tokenMutex.withLock {
              if (secureVault != null) {
                secureVault.saveNativeAuthToken(event.newToken)
                sessionDataStore.updateTokenOnly("")
              } else {
                sessionDataStore.updateTokenOnly(event.newToken)
              }
              tokenHolder.token = event.newToken
            }
            onSyncSessionCookie?.invoke(event.newToken)
          }
          is AuthSessionEvent.SessionExpired -> {
            var cleared = false
            tokenMutex.withLock {
              val activeToken = tokenHolder.token ?: secureVault?.getNativeAuthToken()
              if (event.failedToken == null || activeToken == null || activeToken == event.failedToken) {
                tokenHolder.token = null
                secureVault?.clearNativeAuthToken()
                secureVault?.clearCachedUserJson()
                sessionDataStore.clearSession()
                cleared = true
                Log.w(TAG, "AuthEventBus SessionExpired applied; cleared TokenStoreHolder & SessionDataStore")
              } else {
                Log.d(TAG, "Ignored stale SessionExpired event for superseded token")
              }
            }
            if (cleared) {
              onClearSessionCookies?.invoke()
            }
          }
          is AuthSessionEvent.AccountBlocked -> {
            tokenMutex.withLock {
              val cachedEmail = sessionDataStore.getSnapshot().cachedUser?.email
              tokenHolder.token = null
              secureVault?.clearNativeAuthToken()
              secureVault?.clearCachedUserJson()
              sessionDataStore.saveBlockedLockout(event.email ?: cachedEmail, event.reason)
            }
            onClearSessionCookies?.invoke()
          }
        }
      }
    }
  }

  private suspend fun persistAuthenticatedSession(token: String, user: UserDto) {
    tokenMutex.withLock {
      if (secureVault != null) {
        secureVault.saveNativeAuthToken(token)
        sessionDataStore.saveSession("", user)
      } else {
        sessionDataStore.saveSession(token, user)
      }
      tokenHolder.token = token
    }
    onSyncSessionCookie?.invoke(token)
  }

  private suspend fun clearAuthenticatedSession() {
    tokenMutex.withLock {
      tokenHolder.token = null
      secureVault?.clearNativeAuthToken()
      secureVault?.clearCachedUserJson()
      sessionDataStore.clearSession()
    }
    onClearSessionCookies?.invoke()
  }

  private suspend fun lockBlockedSession(email: String?, reason: String) {
    tokenMutex.withLock {
      tokenHolder.token = null
      secureVault?.clearNativeAuthToken()
      secureVault?.clearCachedUserJson()
      sessionDataStore.saveBlockedLockout(email, reason)
    }
    onClearSessionCookies?.invoke()
  }

  suspend fun restoreTokenIntoMemory(): StoredSessionSnapshot =
    tokenMutex.withLock {
      val snapshot = sessionDataStore.getSnapshot()
      val resolved =
        if (secureVault != null) {
          val legacyToken = snapshot.token?.takeIf { it.isNotBlank() }
          if (legacyToken != null) {
            secureVault.saveNativeAuthToken(legacyToken)
            sessionDataStore.updateTokenOnly("")
          }
          secureVault.getNativeAuthToken() ?: legacyToken
        } else {
          snapshot.token?.takeIf { it.isNotBlank() }
        }
      tokenHolder.token = resolved
      if (resolved != snapshot.token) snapshot.copy(token = resolved) else snapshot
    }

  suspend fun validateSession(): AuthCallResult<UserDto> {
    val snapshot = restoreTokenIntoMemory()
    if (snapshot.token.isNullOrBlank()) {
      return AuthCallResult.Failure("Belum login.")
    }
    if (!networkMonitor.refresh()) {
      val cached = snapshot.cachedUser
      return if (cached != null) {
        AuthCallResult.Success(cached)
      } else {
        AuthCallResult.Failure("Sedang offline.", isOffline = true)
      }
    }
    return try {
      val me = api.getMe()
      if (me.user.premiumBlocked && !me.user.isAdminSession) {
        lockBlockedSession(me.user.email, me.user.premiumBlockedReason)
        return AuthCallResult.Blocked(
          email = me.user.email,
          reason = me.user.premiumBlockedReason,
          message = "Akun diblokir oleh Admin.",
        )
      }
      sessionDataStore.updateCachedUser(me.user)
      syncSettingsBestEffort()
      AuthCallResult.Success(me.user)
    } catch (t: Throwable) {
      mapException(t, emailHint = snapshot.cachedUser?.email)
    }
  }

  suspend fun login(email: String, password: String): AuthCallResult<AuthResponse> {
    val cleanEmail = email.trim().lowercase()
    return try {
      val res = api.login(LoginRequest(email = cleanEmail, password = password))
      persistAuthenticatedSession(res.token, res.user)
      syncSettingsBestEffort()
      AuthCallResult.Success(res)
    } catch (t: Throwable) {
      mapException(t, emailHint = cleanEmail)
    }
  }

  suspend fun sendRegisterOtp(email: String): AuthCallResult<SendOtpResponse> {
    val cleanEmail = email.trim().lowercase()
    return try {
      val res = api.sendRegisterOtp(SendOtpRequest(email = cleanEmail))
      AuthCallResult.Success(res)
    } catch (t: Throwable) {
      mapException(t, emailHint = cleanEmail)
    }
  }

  suspend fun register(
    email: String,
    password: String,
    confirmPassword: String,
    otp: String,
  ): AuthCallResult<AuthResponse> {
    val cleanEmail = email.trim().lowercase()
    val cleanOtp = otp.filter { it.isDigit() }
    return try {
      val res =
        api.register(
          RegisterRequest(
            email = cleanEmail,
            password = password,
            confirmPassword = confirmPassword,
            otp = cleanOtp,
          ),
        )
      persistAuthenticatedSession(res.token, res.user)
      syncSettingsBestEffort()
      AuthCallResult.Success(res)
    } catch (t: Throwable) {
      mapException(t, emailHint = cleanEmail)
    }
  }

  suspend fun signInWithGoogleIdToken(
    idToken: String,
    mode: String = "login",
    nativeEndpointEnabled: Boolean = ApiConfig.NATIVE_GOOGLE_ID_TOKEN_ENDPOINT_READY,
  ): GoogleSignInResult {
    val cleanToken = idToken.trim()
    if (cleanToken.isBlank()) {
      Log.w(TAG, "Stage 1 [GoogleNative]: Blank Google ID Token")
      return GoogleSignInResult.Failure("Token akun Google tidak valid.")
    }
    val tokenInspection = com.example.core.auth.GoogleCredentialHelper.inspectGoogleIdToken(cleanToken)
    if (tokenInspection.isAccessToken) {
      Log.w(TAG, "Stage 1 [GoogleNative]: Rejected OAuth Access Token instead of Google ID Token")
      return GoogleSignInResult.Failure(
        "Token yang diterima bukan Google ID Token yang valid (Access Token tidak diterima).",
      )
    }
    if (!networkMonitor.refresh()) {
      Log.w(TAG, "Stage 2 [GoogleNative]: Device offline before POST /api/auth/google/native")
      return GoogleSignInResult.Failure(
        message = "Tidak ada koneksi internet. Cek jaringan kamu lalu coba lagi.",
        isOffline = true,
      )
    }
    if (!nativeEndpointEnabled) {
      // Do not send tokens to an endpoint that does not exist on the Worker yet.
      return GoogleSignInResult.Failure(
        message = "Login Google belum dapat digunakan saat ini. Silakan masuk dengan email dan password.",
      )
    }

    Log.d(
      TAG,
      "Stage 2 [GoogleNative]: Sending POST api/auth/google/native (mode=$mode, idTokenLength=${cleanToken.length}, jwtSegments=${tokenInspection.segmentCount}, audMatchesWeb=${tokenInspection.aud == ApiConfig.GOOGLE_WEB_CLIENT_ID}, audMatchesAndroid=${tokenInspection.aud == ApiConfig.GOOGLE_ANDROID_CLIENT_ID}, hasAzp=${tokenInspection.azp != null})",
    )

    return try {
      val res = api.loginWithGoogleIdToken(GoogleNativeLoginRequest(idToken = cleanToken, mode = mode))
      Log.d(
        TAG,
        "Stage 3 [GoogleNative]: Worker HTTP 200 (ok=${res.ok}, isNewUser=${res.isNewUser}, requiresLink=${res.requiresLink}, blocked=${res.blocked}, hasChatOcongJwt=${res.token.isNotBlank()}, jwtSegments=${if (res.token.isBlank()) 0 else res.token.split('.').size}, hasUser=${res.user != null})",
      )

      if (res.blocked) {
        val blockedEmail = res.email.takeIf { it.isNotBlank() }
        lockBlockedSession(blockedEmail, res.blockedReason)
        return GoogleSignInResult.Blocked(
          email = blockedEmail,
          reason = res.blockedReason,
          message = res.error.ifBlank { "Akun diblokir oleh Admin." },
        )
      }
      if (res.requiresLink && res.linkToken.isNotBlank()) {
        Log.d(TAG, "Stage 3 [GoogleNative]: Worker requested manual password link (requiresLink=true)")
        return GoogleSignInResult.RequiresLink(
          linkToken = res.linkToken,
          email = res.email,
          message = res.message.ifBlank {
            "Email ini sudah terdaftar manual. Masukkan password akun Chat Ocong untuk menghubungkan Google."
          },
        )
      }
      val user = res.user
      val chatOcongJwt = res.token.trim()
      if (chatOcongJwt.isBlank() || user == null) {
        Log.w(TAG, "Stage 3 [GoogleNative]: Missing Chat Ocong JWT or user object in 200 response")
        return GoogleSignInResult.Failure(
          res.error.ifBlank { res.message.ifBlank { "Login Google gagal. Silakan coba lagi." } },
        )
      }
      if (chatOcongJwt == cleanToken) {
        Log.e(TAG, "Stage 3 [GoogleNative]: Security violation - server echoed Google ID Token instead of Chat Ocong JWT")
        return GoogleSignInResult.Failure("Server mengembalikan token sesi yang tidak valid.")
      }
      if (user.premiumBlocked && !user.isAdminSession) {
        lockBlockedSession(user.email, user.premiumBlockedReason)
        return GoogleSignInResult.Blocked(
          email = user.email,
          reason = user.premiumBlockedReason,
          message = "Akun diblokir oleh Admin.",
        )
      }

      persistAuthenticatedSession(chatOcongJwt, user)
      val storedToken = secureVault?.getNativeAuthToken() ?: sessionDataStore.getSnapshot().token
      val persistedTokenMatches = storedToken == chatOcongJwt && tokenHolder.token == chatOcongJwt
      Log.d(
        TAG,
        "Stage 4 [TokenStorage]: Saved Chat Ocong JWT to SessionDataStore & TokenStoreHolder (verifiedMatch=$persistedTokenMatches, jwtLength=${chatOcongJwt.length}, userId=${user.id})",
      )
      if (!persistedTokenMatches) {
        clearAuthenticatedSession()
        return GoogleSignInResult.Failure("Gagal menyimpan token sesi lokal. Silakan coba lagi.")
      }

      Log.d(TAG, "Stage 5 [VerifyMe]: Requesting GET api/me with Authorization: Bearer <Chat Ocong JWT>")
      val profileUser =
        try {
          val me = api.getMe()
          Log.d(TAG, "Stage 5 [VerifyMe]: GET api/me HTTP 200 (userId=${me.user.id}, plan=${me.user.plan})")
          if (me.user.premiumBlocked && !me.user.isAdminSession) {
            lockBlockedSession(me.user.email, me.user.premiumBlockedReason)
            return GoogleSignInResult.Blocked(
              email = me.user.email,
              reason = me.user.premiumBlockedReason,
              message = "Akun diblokir oleh Admin.",
            )
          }
          sessionDataStore.updateCachedUser(me.user)
          me.user
        } catch (t: Throwable) {
          val httpCode = (t as? HttpException)?.code()
          val mapped = mapException(t, emailHint = user.email)
          Log.e(
            TAG,
            "Stage 5 [VerifyMe]: GET api/me FAILED (httpStatus=$httpCode, type=${mapped::class.simpleName})",
          )
          when (mapped) {
            is AuthCallResult.Blocked ->
              return GoogleSignInResult.Blocked(
                email = mapped.email,
                reason = mapped.reason,
                message = mapped.message,
              )
            is AuthCallResult.Failure -> {
              clearAuthenticatedSession()
              return GoogleSignInResult.Failure(mapped.message, isOffline = mapped.isOffline)
            }
            is AuthCallResult.RateLimited -> {
              clearAuthenticatedSession()
              return GoogleSignInResult.Failure(mapped.message)
            }
            is AuthCallResult.SetupRequired -> {
              clearAuthenticatedSession()
              return GoogleSignInResult.Failure(mapped.message)
            }
            is AuthCallResult.Success -> user
          }
        }
      syncSettingsBestEffort()
      GoogleSignInResult.Authenticated(user = profileUser, isNewUser = res.isNewUser)
    } catch (t: Throwable) {
      val httpCode = (t as? HttpException)?.code()
      val mapped = mapException(t)
      val rawMsg =
        when (mapped) {
          is AuthCallResult.Blocked -> mapped.message
          is AuthCallResult.RateLimited -> mapped.message
          is AuthCallResult.Failure -> mapped.message
          is AuthCallResult.SetupRequired -> mapped.message
          is AuthCallResult.Success -> "Respons tidak valid."
        }
      Log.e(
        TAG,
        "Stage 3 [GoogleNative]: POST api/auth/google/native FAILED (httpStatus=$httpCode, type=${mapped::class.simpleName}, error=${sanitizeForLog(rawMsg)})",
      )
      when (mapped) {
        is AuthCallResult.Blocked ->
          GoogleSignInResult.Blocked(
            email = mapped.email,
            reason = mapped.reason,
            message = mapped.message,
          )
        is AuthCallResult.RateLimited -> GoogleSignInResult.Failure(mapped.message)
        is AuthCallResult.Failure -> {
          val friendlyMessage =
            if (httpCode == 401 &&
              (
                mapped.message.contains("Sesi lu habis", ignoreCase = true) ||
                  mapped.message.contains("Sesi login", ignoreCase = true) ||
                  mapped.message.contains("token tidak valid", ignoreCase = true)
                )
            ) {
              "Endpoint POST /api/auth/google/native belum aktif di Cloudflare Worker production (HTTP 401 dari middleware autentikasi). Deploy worker.js terbaru ke Cloudflare Workers lalu coba lagi."
            } else {
              mapped.message
            }
          GoogleSignInResult.Failure(friendlyMessage, isOffline = mapped.isOffline)
        }
        is AuthCallResult.SetupRequired -> GoogleSignInResult.Failure(mapped.message)
        is AuthCallResult.Success -> GoogleSignInResult.Failure("Respons tidak valid.")
      }
    }
  }

  suspend fun verifyGoogleLink(
    linkToken: String,
    password: String,
  ): AuthCallResult<UserDto> {
    return try {
      val res = api.linkGoogleAccount(GoogleLinkRequest(linkToken.trim(), password))
      val user = res.user ?: return AuthCallResult.Failure("Data user tidak valid dari server.")
      if (res.token.isBlank()) {
        return AuthCallResult.Failure("Token sesi tidak valid dari server.")
      }
      persistAuthenticatedSession(res.token, user)
      val profileUser =
        try {
          val me = api.getMe()
          if (me.user.premiumBlocked && !me.user.isAdminSession) {
            lockBlockedSession(me.user.email, me.user.premiumBlockedReason)
            return AuthCallResult.Blocked(
              email = me.user.email,
              reason = me.user.premiumBlockedReason,
              message = "Akun diblokir oleh Admin.",
            )
          }
          sessionDataStore.updateCachedUser(me.user)
          me.user
        } catch (t: Throwable) {
          when (val mapped = mapException(t, emailHint = user.email)) {
            is AuthCallResult.Blocked -> return mapped
            is AuthCallResult.Failure -> {
              clearAuthenticatedSession()
              return mapped
            }
            is AuthCallResult.RateLimited -> {
              clearAuthenticatedSession()
              return mapped
            }
            is AuthCallResult.SetupRequired -> {
              clearAuthenticatedSession()
              return mapped
            }
            else -> user
          }
        }
      syncSettingsBestEffort()
      AuthCallResult.Success(profileUser)
    } catch (t: Throwable) {
      mapException(t)
    }
  }

  suspend fun sendPasswordResetOtp(email: String): AuthCallResult<SendOtpResponse> {
    val cleanEmail = email.trim().lowercase()
    return try {
      val res = api.sendPasswordResetOtp(SendPasswordResetOtpRequest(email = cleanEmail))
      AuthCallResult.Success(res)
    } catch (t: Throwable) {
      mapException(t, emailHint = cleanEmail)
    }
  }

  suspend fun resetPasswordWithOtp(
    email: String,
    otp: String,
    newPassword: String,
    confirmPassword: String,
  ): AuthCallResult<PasswordResetResponse> {
    val cleanEmail = email.trim().lowercase()
    val cleanOtp = otp.filter { it.isDigit() }
    return try {
      val res =
        api.resetPasswordWithOtp(
          PasswordResetRequest(
            email = cleanEmail,
            otp = cleanOtp,
            newPassword = newPassword,
            confirmPassword = confirmPassword,
          ),
        )
      val user = res.user
      if (user != null && res.token.isNotBlank()) {
        persistAuthenticatedSession(res.token, user)
        syncSettingsBestEffort()
      }
      AuthCallResult.Success(res)
    } catch (t: Throwable) {
      mapException(t, emailHint = cleanEmail)
    }
  }

  suspend fun linkAccountGoogle(idToken: String): AuthCallResult<UserDto> {
    val cleanToken = idToken.trim()
    if (cleanToken.isBlank()) {
      return AuthCallResult.Failure("Token akun Google tidak valid.")
    }
    val tokenInspection = com.example.core.auth.GoogleCredentialHelper.inspectGoogleIdToken(cleanToken)
    if (tokenInspection.isAccessToken) {
      return AuthCallResult.Failure("Token yang diterima bukan Google ID Token yang valid.")
    }
    if (!networkMonitor.refresh()) {
      return AuthCallResult.Failure(
        message = "Tidak ada koneksi internet. Cek jaringan kamu lalu coba lagi.",
        isOffline = true,
      )
    }
    return try {
      val res = api.linkAccountGoogle(LinkAccountGoogleRequest(idToken = cleanToken))
      val user = res.user ?: return AuthCallResult.Failure("Data user tidak valid dari server.")
      if (res.token.isNotBlank()) {
        persistAuthenticatedSession(res.token, user)
      } else {
        sessionDataStore.updateCachedUser(user)
      }
      AuthCallResult.Success(user)
    } catch (t: Throwable) {
      mapException(t)
    }
  }

  suspend fun getAdminAuthStatus(): AuthCallResult<AdminAuthStatusResponse> {
    return try {
      AuthCallResult.Success(api.getAdminAuthStatus())
    } catch (t: Throwable) {
      mapException(t)
    }
  }

  suspend fun setupAdmin(
    email: String,
    password: String,
    confirmPassword: String,
  ): AuthCallResult<AuthResponse> {
    val cleanEmail = email.trim().lowercase()
    return try {
      val res = api.setupAdmin(AdminSetupRequest(cleanEmail, password, confirmPassword))
      persistAuthenticatedSession(res.token, res.user)
      syncSettingsBestEffort()
      AuthCallResult.Success(res)
    } catch (t: Throwable) {
      mapException(t, emailHint = cleanEmail)
    }
  }

  suspend fun loginAdmin(email: String, password: String): AuthCallResult<AuthResponse> {
    val cleanEmail = email.trim().lowercase()
    return try {
      val res = api.loginAdmin(AdminLoginRequest(cleanEmail, password))
      persistAuthenticatedSession(res.token, res.user)
      syncSettingsBestEffort()
      AuthCallResult.Success(res)
    } catch (t: Throwable) {
      mapException(t, emailHint = cleanEmail)
    }
  }

  suspend fun fetchBlockedStatus(email: String): AuthCallResult<BlockedStatusResponse> {
    return try {
      val status = api.getBlockedStatus(email.trim().lowercase())
      if (!status.blocked) {
        sessionDataStore.clearBlockedLockout()
      } else {
        sessionDataStore.saveBlockedLockout(email.trim().lowercase(), status.reason)
      }
      AuthCallResult.Success(status)
    } catch (t: Throwable) {
      mapException(t, emailHint = email)
    }
  }

  suspend fun submitAppeal(email: String, message: String): AuthCallResult<AppealResponse> {
    val cleanEmail = email.trim().lowercase()
    return try {
      val res = api.submitAppeal(AppealRequest(email = cleanEmail, message = message.trim()))
      AuthCallResult.Success(res)
    } catch (t: Throwable) {
      mapException(t, emailHint = cleanEmail)
    }
  }

  suspend fun clearBlockedLockoutLocal() {
    sessionDataStore.clearBlockedLockout()
  }

  suspend fun enterOfflineLocalMode() {
    sessionDataStore.setOfflineLocalMode(true)
  }

  suspend fun exitOfflineLocalMode() {
    sessionDataStore.setOfflineLocalMode(false)
  }

  suspend fun updateTheme(theme: String): AuthCallResult<SettingsResponse?> {
    sessionDataStore.saveTheme(theme)
    val snapshot = sessionDataStore.getSnapshot()
    val activeToken = resolveActiveToken(snapshot)
    if (!activeToken.isNullOrBlank() && tokenHolder.token.isNullOrBlank()) {
      tokenHolder.token = activeToken
    }
    if (activeToken.isNullOrBlank() || !networkMonitor.refresh()) {
      return AuthCallResult.Success(null)
    }
    return try {
      val updated =
        api.updateSettings(
          UpdateSettingsRequest(
            theme = theme,
            preferences =
              UserPreferencesDto(
                enterToSend = snapshot.enterToSend,
                fontSize = snapshot.fontSize,
                codeFontSize = snapshot.codeFontSize,
                aiLanguageMode = snapshot.aiLanguageMode,
                aiLanguageCode = snapshot.aiLanguageCode,
                byokEnabled = snapshot.byokEnabled,
                byokProviderId = snapshot.byokProviderId,
                byokModelId = snapshot.byokModelId,
                byokCustomEndpoint = snapshot.byokCustomEndpoint,
              ),
          ),
        )
      sessionDataStore.saveSettings(updated.theme, updated.preferences)
      AuthCallResult.Success(updated)
    } catch (t: Throwable) {
      mapException(t)
    }
  }

  suspend fun updatePreferences(preferences: UserPreferencesDto): AuthCallResult<SettingsResponse?> {
    val snapshot = sessionDataStore.getSnapshot()
    sessionDataStore.saveSettings(snapshot.themeMode, preferences)
    val activeToken = resolveActiveToken(snapshot)
    if (!activeToken.isNullOrBlank() && tokenHolder.token.isNullOrBlank()) {
      tokenHolder.token = activeToken
    }
    if (activeToken.isNullOrBlank() || !networkMonitor.refresh()) {
      return AuthCallResult.Success(null)
    }
    return try {
      val updated =
        api.updateSettings(
          UpdateSettingsRequest(
            theme = snapshot.themeMode,
            preferences = preferences,
          ),
        )
      sessionDataStore.saveSettings(updated.theme, updated.preferences)
      AuthCallResult.Success(updated)
    } catch (t: Throwable) {
      mapException(t)
    }
  }

  fun getByokConfiguredProviders(): Set<String> =
    if (byokKeyVault != null) {
      byokKeyVault.configuredProviderIds(ByokCatalog.allIds())
    } else {
      inMemoryByokKeys.filterValues { it.isNotBlank() }.keys.toSet()
    }

  fun getByokMaskedKeys(): Map<String, String> =
    ByokCatalog.allIds().mapNotNull { id ->
      val masked =
        if (byokKeyVault != null) {
          byokKeyVault.getMaskedKey(id)
        } else {
          inMemoryByokKeys[id]?.takeIf { it.isNotBlank() }?.let { ByokKeyVault.maskKey(it) }
        }
      masked?.let { id to it }
    }.toMap()

  fun getByokKeyOrNull(providerId: String): String? {
    val cleanId = providerId.trim().lowercase()
    return if (byokKeyVault != null) {
      byokKeyVault.getApiKey(cleanId)
    } else {
      inMemoryByokKeys[cleanId]
    }
  }

  fun saveByokKey(providerId: String, rawKey: String) {
    val cleanId = ByokCatalog.findById(providerId).id
    val trimmed = rawKey.trim()
    if (byokKeyVault != null) {
      byokKeyVault.saveApiKey(cleanId, trimmed)
    } else if (trimmed.isEmpty()) {
      inMemoryByokKeys.remove(cleanId)
    } else {
      inMemoryByokKeys[cleanId] = trimmed
    }
  }

  fun deleteByokKey(providerId: String) {
    val cleanId = ByokCatalog.findById(providerId).id
    if (byokKeyVault != null) {
      byokKeyVault.deleteApiKey(cleanId)
    } else {
      inMemoryByokKeys.remove(cleanId)
    }
  }

  suspend fun fetchByokModels(
    providerId: String,
    rawKeyDraft: String,
    customEndpoint: String,
  ): Result<ByokFetchModelsResult> {
    val provider = ByokCatalog.findById(providerId)
    val effectiveKey = rawKeyDraft.trim().ifEmpty { getByokKeyOrNull(provider.id).orEmpty() }
    return byokClientService.fetchModels(provider, effectiveKey, customEndpoint.trim())
  }

  suspend fun testByokConnection(
    providerId: String,
    rawKeyDraft: String,
    modelId: String,
    customEndpoint: String,
  ): ByokConnectionTestResult {
    val provider = ByokCatalog.findById(providerId)
    val effectiveKey = rawKeyDraft.trim().ifEmpty { getByokKeyOrNull(provider.id).orEmpty() }
    return byokClientService.testConnection(
      provider = provider,
      apiKey = effectiveKey,
      modelId = modelId.trim().ifEmpty { provider.defaultModel },
      customEndpoint = customEndpoint.trim(),
    )
  }

  fun validateByokEndpoint(customEndpoint: String): ByokUrlValidationResult =
    ByokUrlValidator.validateCustomEndpoint(customEndpoint)

  suspend fun updateByokPreferences(
    enabled: Boolean,
    providerId: String,
    modelId: String,
    customEndpoint: String,
  ): AuthCallResult<SettingsResponse?> {
    val snapshot = sessionDataStore.getSnapshot()
    val provider = ByokCatalog.findById(providerId)
    val prefs =
      UserPreferencesDto(
        enterToSend = snapshot.enterToSend,
        fontSize = snapshot.fontSize,
        codeFontSize = snapshot.codeFontSize,
        aiLanguageMode = snapshot.aiLanguageMode,
        aiLanguageCode = snapshot.aiLanguageCode,
        byokEnabled = enabled,
        byokProviderId = provider.id,
        byokModelId = modelId.trim().ifEmpty { provider.defaultModel },
        byokCustomEndpoint = customEndpoint.trim(),
      )
    return updatePreferences(prefs)
  }

  suspend fun updateAiLanguage(
    mode: String,
    code: String,
  ): AuthCallResult<SettingsResponse?> {
    val snapshot = sessionDataStore.getSnapshot()
    val normMode =
      if (mode.equals(AiLanguageCatalog.MODE_FIXED, ignoreCase = true)) {
        AiLanguageCatalog.MODE_FIXED
      } else {
        AiLanguageCatalog.MODE_AUTO
      }
    val normCode = code.trim().ifEmpty { AiLanguageCatalog.DEFAULT_CODE }
    val prefs =
      UserPreferencesDto(
        enterToSend = snapshot.enterToSend,
        fontSize = snapshot.fontSize,
        codeFontSize = snapshot.codeFontSize,
        aiLanguageMode = normMode,
        aiLanguageCode = normCode,
        byokEnabled = snapshot.byokEnabled,
        byokProviderId = snapshot.byokProviderId,
        byokModelId = snapshot.byokModelId,
        byokCustomEndpoint = snapshot.byokCustomEndpoint,
      )
    return updatePreferences(prefs)
  }

  suspend fun updateAccount(
    username: String? = null,
    currentPassword: String? = null,
    newPassword: String? = null,
  ): AuthCallResult<UserDto> {
    return try {
      val res =
        api.updateAccount(
          com.example.core.network.UpdateAccountRequest(
            username = username?.trim()?.takeIf { it.isNotEmpty() },
            currentPassword = currentPassword?.takeIf { it.isNotEmpty() },
            newPassword = newPassword?.takeIf { it.isNotEmpty() },
          ),
        )
      if (!res.token.isNullOrBlank()) {
        persistAuthenticatedSession(res.token, res.user)
      } else {
        sessionDataStore.updateCachedUser(res.user)
      }
      AuthCallResult.Success(res.user)
    } catch (t: Throwable) {
      mapException(t)
    }
  }

  suspend fun refreshProfile(): AuthCallResult<UserDto> {
    val snapshot = sessionDataStore.getSnapshot()
    val activeToken = resolveActiveToken(snapshot)
    if (!activeToken.isNullOrBlank() && tokenHolder.token.isNullOrBlank()) {
      tokenHolder.token = activeToken
    }
    if (activeToken.isNullOrBlank()) return AuthCallResult.Failure("Belum login.")
    if (!networkMonitor.refresh()) {
      return snapshot.cachedUser?.let { AuthCallResult.Success(it) }
        ?: AuthCallResult.Failure("Sedang offline.", isOffline = true)
    }
    return try {
      val me = api.getMe()
      sessionDataStore.updateCachedUser(me.user)
      AuthCallResult.Success(me.user)
    } catch (t: Throwable) {
      mapException(t, emailHint = snapshot.cachedUser?.email)
    }
  }

  suspend fun applyUpdatedUser(user: UserDto) {
    sessionDataStore.updateCachedUser(user)
  }

  suspend fun deleteAccount(): AuthCallResult<Unit> {
    return try {
      api.deleteAccount()
      clearAuthenticatedSession()
      clearLocalByokKeys()
      AuthCallResult.Success(Unit)
    } catch (t: Throwable) {
      mapException(t)
    }
  }

  suspend fun logout() {
    val activeToken = tokenHolder.token?.takeIf { it.isNotBlank() } ?: secureVault?.getNativeAuthToken()
    if (!activeToken.isNullOrBlank() && tokenHolder.token.isNullOrBlank()) {
      tokenHolder.token = activeToken
    }
    if (!activeToken.isNullOrBlank() && networkMonitor.refresh()) {
      try {
        api.logout()
      } catch (t: Throwable) {
        if (t is CancellationException) throw t
      }
    }
    clearAuthenticatedSession()
    clearLocalByokKeys()
  }

  private suspend fun syncSettingsBestEffort() {
    try {
      val remote = api.getSettings()
      sessionDataStore.saveSettings(remote.theme, remote.preferences)
    } catch (t: Throwable) {
      if (t is CancellationException) throw t
    }
  }

  private suspend fun mapException(
    t: Throwable,
    emailHint: String? = null,
  ): AuthCallResult<Nothing> {
    if (t is CancellationException) throw t
    return when (val classified = networkClient.classifyError(t)) {
      is ApiCallException.Blocked -> {
        val resolvedEmail = emailHint ?: classified.email
        lockBlockedSession(resolvedEmail, classified.reason)
        AuthCallResult.Blocked(
          email = resolvedEmail,
          reason = classified.reason,
          message = classified.message,
        )
      }
      is ApiCallException.SetupRequired -> AuthCallResult.SetupRequired(classified.message)
      is ApiCallException.RateLimited ->
        AuthCallResult.RateLimited(classified.message, classified.retryAfterSeconds)
      is ApiCallException.NetworkError ->
        AuthCallResult.Failure(classified.message, isOffline = true)
      is ApiCallException.HttpError -> AuthCallResult.Failure(classified.message)
    }
  }

  private fun sanitizeForLog(raw: String): String =
    raw.replace(Regex("[A-Za-z0-9_-]{20,}\\.[A-Za-z0-9_-]{10,}\\.[A-Za-z0-9_-]{10,}"), "<redacted-jwt>")
      .take(180)

  companion object {
    private const val TAG = "AuthRepository"
  }
}
