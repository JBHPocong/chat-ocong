package com.example.ui.auth

import android.util.Log
import androidx.lifecycle.ViewModel
import androidx.lifecycle.ViewModelProvider
import androidx.lifecycle.viewModelScope
import com.example.core.auth.GoogleCredentialPickResult
import com.example.core.byok.ByokCatalog
import com.example.core.byok.ByokUrlValidationResult
import com.example.core.language.AiLanguageCatalog
import com.example.core.network.ApiConfig
import com.example.core.network.AuthSessionEvent
import com.example.core.network.UserPreferencesDto
import com.example.data.repository.AuthCallResult
import com.example.data.repository.AuthRepository
import com.example.data.repository.GoogleSignInResult
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch

class AuthViewModel(
  private val repository: AuthRepository,
) : ViewModel() {

  private val _uiState = MutableStateFlow(AuthUiState())
  val uiState: StateFlow<AuthUiState> = _uiState.asStateFlow()

  private var otpCooldownJob: Job? = null
  private var forgotOtpCooldownJob: Job? = null
  private var byokModelsFetchJob: Job? = null
  private var byokModelsFetchSeq: Long = 0L
  private var byokTestJob: Job? = null
  private var byokTestSeq: Long = 0L

  init {
    observeConnectivity()
    observeSessionData()
    observeAuthEvents()
    bootstrapSession()
  }

  private fun observeConnectivity() {
    viewModelScope.launch {
      repository.isOnlineFlow.collect { online ->
        _uiState.update { it.copy(isOnline = online) }
      }
    }
  }

  private fun observeSessionData() {
    viewModelScope.launch {
      repository.sessionFlow.collect { snapshot ->
        val provider = ByokCatalog.findById(snapshot.byokProviderId)
        val configured = repository.getByokConfiguredProviders()
        val masked = repository.getByokMaskedKeys()
        _uiState.update { state ->
          state.copy(
            isDarkTheme = snapshot.themeMode != "light",
            enterToSend = snapshot.enterToSend,
            fontSize = snapshot.fontSize,
            codeFontSize = snapshot.codeFontSize,
            aiLanguageMode = snapshot.aiLanguageMode,
            aiLanguageCode = snapshot.aiLanguageCode,
            byokEnabled = snapshot.byokEnabled,
            byokProviderId = provider.id,
            byokModelId = snapshot.byokModelId.ifBlank { provider.defaultModel },
            byokCustomEndpoint = if (provider.requiresCustomEndpoint) snapshot.byokCustomEndpoint else "",
            byokConfiguredProviders = configured,
            byokMaskedKeys = masked,
            byokAvailableModels =
              if (state.byokProviderId == provider.id) {
                state.byokAvailableModels.ifEmpty { provider.curatedModels }
              } else {
                provider.curatedModels
              },
            currentUser = snapshot.cachedUser,
            isOfflineLocalMode = snapshot.offlineLocalMode,
          )
        }
      }
    }
  }

  private fun observeAuthEvents() {
    viewModelScope.launch {
      repository.authEvents.collect { event ->
        when (event) {
          is AuthSessionEvent.TokenRefreshed -> Unit
          is AuthSessionEvent.SessionExpired -> {
            Log.w(TAG, "AuthEvent SessionExpired received while isSigningInWithGoogle=${_uiState.value.isSigningInWithGoogle}")
            if (!_uiState.value.isSigningInWithGoogle) {
              _uiState.update {
                it.copy(
                  destination = AppDestination.AUTH,
                  currentUser = null,
                  isOfflineLocalMode = false,
                  authError = event.message,
                )
              }
            }
          }
          is AuthSessionEvent.AccountBlocked -> {
            val email = event.email ?: _uiState.value.currentUser?.email.orEmpty()
            _uiState.update {
              it.copy(
                destination = AppDestination.BLOCKED,
                currentUser = null,
                isOfflineLocalMode = false,
                blockedState =
                  BlockedUiState(
                    email = email,
                    reason = event.reason.ifBlank { "Spam / Pelanggaran Aturan" },
                  ),
              )
            }
            if (email.isNotBlank()) {
              refreshBlockedStatus(email)
            }
          }
        }
      }
    }
  }

  fun syncSessionFromStorage() {
    bootstrapSession()
  }

  private fun bootstrapSession() {
    viewModelScope.launch {
      val snapshot = repository.restoreTokenIntoMemory()
      if (snapshot.blockedLockout != null) {
        val lockout = snapshot.blockedLockout
        _uiState.update {
          it.copy(
            destination = AppDestination.BLOCKED,
            isDarkTheme = snapshot.themeMode != "light",
            blockedState =
              BlockedUiState(
                email = lockout.email.orEmpty(),
                reason = lockout.reason.ifBlank { "Spam / Pelanggaran Aturan" },
              ),
          )
        }
        if (!lockout.email.isNullOrBlank()) {
          refreshBlockedStatus(lockout.email)
        }
        return@launch
      }

      if (snapshot.offlineLocalMode && snapshot.token.isNullOrBlank()) {
        _uiState.update {
          it.copy(
            destination = AppDestination.SHELL,
            isDarkTheme = snapshot.themeMode != "light",
            isOfflineLocalMode = true,
          )
        }
        return@launch
      }

      if (snapshot.token.isNullOrBlank()) {
        _uiState.update {
          it.copy(
            destination = AppDestination.AUTH,
            isDarkTheme = snapshot.themeMode != "light",
          )
        }
        return@launch
      }

      when (val result = repository.validateSession()) {
        is AuthCallResult.Success -> {
          _uiState.update {
            it.copy(
              destination = AppDestination.SHELL,
              currentUser = result.data,
              isOfflineLocalMode = false,
            )
          }
        }
        is AuthCallResult.Blocked -> {
          _uiState.update {
            it.copy(
              destination = AppDestination.BLOCKED,
              currentUser = null,
              blockedState =
                BlockedUiState(
                  email = result.email.orEmpty(),
                  reason = result.reason.ifBlank { "Spam / Pelanggaran Aturan" },
                ),
            )
          }
          if (!result.email.isNullOrBlank()) {
            refreshBlockedStatus(result.email)
          }
        }
        is AuthCallResult.Failure -> {
          if (result.isOffline && snapshot.cachedUser != null) {
            _uiState.update {
              it.copy(
                destination = AppDestination.SHELL,
                currentUser = snapshot.cachedUser,
                isOfflineLocalMode = true,
                infoBanner = "Mode offline aktif menggunakan profil terakhir.",
              )
            }
          } else {
            _uiState.update {
              it.copy(
                destination = AppDestination.AUTH,
                currentUser = null,
                authError = result.message.takeIf { msg -> msg != "Belum login." },
              )
            }
          }
        }
        is AuthCallResult.RateLimited -> {
          _uiState.update {
            it.copy(
              destination = if (snapshot.cachedUser != null) AppDestination.SHELL else AppDestination.AUTH,
              currentUser = snapshot.cachedUser,
              infoBanner = result.message,
            )
          }
        }
        is AuthCallResult.SetupRequired -> Unit
      }
    }
  }

  fun openForgotPasswordDialog(prefillEmail: String = "") {
    val resolvedEmail = prefillEmail.ifBlank { _uiState.value.loginEmail }.trim()
    _uiState.update {
      it.copy(
        forgotPasswordDialog =
          ForgotPasswordDialogState(
            isVisible = true,
            email = resolvedEmail,
          ),
      )
    }
  }

  fun dismissForgotPasswordDialog() {
    forgotOtpCooldownJob?.cancel()
    _uiState.update { it.copy(forgotPasswordDialog = ForgotPasswordDialogState()) }
  }

  fun onForgotEmailChange(value: String) {
    _uiState.update {
      it.copy(forgotPasswordDialog = it.forgotPasswordDialog.copy(email = value, errorMessage = null))
    }
  }

  fun onForgotOtpChange(value: String) {
    val digitsOnly = value.filter { it.isDigit() }.take(6)
    _uiState.update {
      it.copy(forgotPasswordDialog = it.forgotPasswordDialog.copy(otp = digitsOnly, errorMessage = null))
    }
  }

  fun onForgotNewPasswordChange(value: String) {
    _uiState.update {
      it.copy(forgotPasswordDialog = it.forgotPasswordDialog.copy(newPassword = value, errorMessage = null))
    }
  }

  fun onForgotConfirmPasswordChange(value: String) {
    _uiState.update {
      it.copy(forgotPasswordDialog = it.forgotPasswordDialog.copy(confirmPassword = value, errorMessage = null))
    }
  }

  fun toggleForgotNewPasswordVisible() {
    _uiState.update {
      it.copy(
        forgotPasswordDialog =
          it.forgotPasswordDialog.copy(newPasswordVisible = !it.forgotPasswordDialog.newPasswordVisible),
      )
    }
  }

  fun toggleForgotConfirmVisible() {
    _uiState.update {
      it.copy(
        forgotPasswordDialog =
          it.forgotPasswordDialog.copy(confirmPasswordVisible = !it.forgotPasswordDialog.confirmPasswordVisible),
      )
    }
  }

  fun sendForgotPasswordOtp() {
    val dlg = _uiState.value.forgotPasswordDialog
    if (dlg.isSendingOtp || dlg.otpCooldownSeconds > 0) return
    val email = dlg.email.trim().lowercase()
    if (!isValidEmail(email)) {
      _uiState.update {
        it.copy(
          forgotPasswordDialog = dlg.copy(errorMessage = "Masukkan Gmail / Email yang valid terlebih dahulu."),
        )
      }
      return
    }
    viewModelScope.launch {
      _uiState.update {
        it.copy(
          forgotPasswordDialog = it.forgotPasswordDialog.copy(isSendingOtp = true, errorMessage = null),
        )
      }
      when (val res = repository.sendPasswordResetOtp(email)) {
        is AuthCallResult.Success -> {
          _uiState.update {
            it.copy(
              forgotPasswordDialog =
                it.forgotPasswordDialog.copy(
                  isSendingOtp = false,
                  otpStatusHint = res.data.message,
                ),
            )
          }
          startForgotOtpCooldown(res.data.resendAfterSeconds.coerceAtLeast(1))
        }
        is AuthCallResult.Blocked -> {
          _uiState.update { it.copy(forgotPasswordDialog = ForgotPasswordDialogState()) }
          handleBlockedTransition(res.email ?: email, res.reason)
        }
        is AuthCallResult.RateLimited -> {
          val wait = res.retryAfterSeconds ?: 60
          _uiState.update {
            it.copy(
              forgotPasswordDialog =
                it.forgotPasswordDialog.copy(isSendingOtp = false, errorMessage = res.message),
            )
          }
          startForgotOtpCooldown(wait)
        }
        is AuthCallResult.Failure -> {
          _uiState.update {
            it.copy(
              forgotPasswordDialog =
                it.forgotPasswordDialog.copy(isSendingOtp = false, errorMessage = res.message),
            )
          }
        }
        is AuthCallResult.SetupRequired -> Unit
      }
    }
  }

  fun submitForgotPassword() {
    val dlg = _uiState.value.forgotPasswordDialog
    val email = dlg.email.trim().lowercase()
    val otp = dlg.otp.trim()
    val newPassword = dlg.newPassword
    val confirm = dlg.confirmPassword

    when {
      !isValidEmail(email) -> {
        _uiState.update {
          it.copy(forgotPasswordDialog = dlg.copy(errorMessage = "Format Email / Gmail tidak valid."))
        }
        return
      }
      !Regex("^\\d{6}$").matches(otp) -> {
        _uiState.update {
          it.copy(forgotPasswordDialog = dlg.copy(errorMessage = "Masukkan 6 digit kode OTP yang dikirim ke email."))
        }
        return
      }
      !isStrongPassword(newPassword) -> {
        _uiState.update {
          it.copy(
            forgotPasswordDialog =
              dlg.copy(errorMessage = "Password baru minimal 8 karakter dan wajib kombinasi huruf + angka."),
          )
        }
        return
      }
      newPassword != confirm -> {
        _uiState.update {
          it.copy(forgotPasswordDialog = dlg.copy(errorMessage = "Konfirmasi password baru tidak cocok."))
        }
        return
      }
    }

    viewModelScope.launch {
      _uiState.update {
        it.copy(forgotPasswordDialog = it.forgotPasswordDialog.copy(isSubmitting = true, errorMessage = null))
      }
      when (val res = repository.resetPasswordWithOtp(email, otp, newPassword, confirm)) {
        is AuthCallResult.Success -> {
          forgotOtpCooldownJob?.cancel()
          val updatedUser = res.data.user
          val token = res.data.token
          if (updatedUser != null && token.isNotBlank()) {
            _uiState.update {
              it.copy(
                forgotPasswordDialog = ForgotPasswordDialogState(),
                destination = AppDestination.SHELL,
                currentUser = updatedUser,
                isOfflineLocalMode = false,
                loginEmail = email,
                loginPassword = "",
                authError = null,
                infoBanner = null,
              )
            }
          } else {
            _uiState.update {
              it.copy(
                forgotPasswordDialog = ForgotPasswordDialogState(),
                loginEmail = email,
                loginPassword = "",
                infoBanner = res.data.message.ifBlank { "Password berhasil disimpan. Silakan login." },
              )
            }
          }
        }
        is AuthCallResult.Blocked -> {
          _uiState.update { it.copy(forgotPasswordDialog = ForgotPasswordDialogState()) }
          handleBlockedTransition(res.email ?: email, res.reason)
        }
        is AuthCallResult.RateLimited -> {
          _uiState.update {
            it.copy(
              forgotPasswordDialog = it.forgotPasswordDialog.copy(isSubmitting = false, errorMessage = res.message),
            )
          }
        }
        is AuthCallResult.Failure -> {
          _uiState.update {
            it.copy(
              forgotPasswordDialog = it.forgotPasswordDialog.copy(isSubmitting = false, errorMessage = res.message),
            )
          }
        }
        is AuthCallResult.SetupRequired -> Unit
      }
    }
  }

  fun linkGoogleFromSettings(
    pickResult: GoogleCredentialPickResult,
    onResult: (Result<String>) -> Unit,
  ) {
    when (pickResult) {
      is GoogleCredentialPickResult.Cancelled -> {
        _uiState.update { it.copy(isLinkingGoogleFromSettings = false) }
        onResult(Result.failure(Exception("Pemilihan akun Google dibatalkan.")))
      }
      is GoogleCredentialPickResult.Unavailable -> {
        _uiState.update { it.copy(isLinkingGoogleFromSettings = false) }
        onResult(Result.failure(Exception(pickResult.message)))
      }
      is GoogleCredentialPickResult.Error -> {
        _uiState.update { it.copy(isLinkingGoogleFromSettings = false) }
        onResult(Result.failure(Exception(pickResult.message)))
      }
      is GoogleCredentialPickResult.Success -> {
        viewModelScope.launch {
          _uiState.update { it.copy(isLinkingGoogleFromSettings = true) }
          when (val res = repository.linkAccountGoogle(pickResult.idToken)) {
            is AuthCallResult.Success -> {
              _uiState.update {
                it.copy(
                  isLinkingGoogleFromSettings = false,
                  currentUser = res.data,
                )
              }
              onResult(Result.success("Akun Google berhasil dihubungkan! Kedua metode login kini aktif."))
            }
            is AuthCallResult.Blocked -> {
              _uiState.update { it.copy(isLinkingGoogleFromSettings = false) }
              handleBlockedTransition(res.email.orEmpty(), res.reason)
            }
            is AuthCallResult.RateLimited -> {
              _uiState.update { it.copy(isLinkingGoogleFromSettings = false) }
              onResult(Result.failure(Exception(res.message)))
            }
            is AuthCallResult.Failure -> {
              _uiState.update { it.copy(isLinkingGoogleFromSettings = false) }
              onResult(Result.failure(Exception(res.message)))
            }
            is AuthCallResult.SetupRequired -> {
              _uiState.update { it.copy(isLinkingGoogleFromSettings = false) }
            }
          }
        }
      }
    }
  }

  fun selectTab(tab: AuthTab) {
    _uiState.update {
      it.copy(
        selectedTab = tab,
        isAdminMode = false,
        authError = null,
        infoBanner = null,
      )
    }
  }

  fun toggleAdminMode(enable: Boolean) {
    _uiState.update {
      it.copy(
        isAdminMode = enable,
        authError = null,
        infoBanner = null,
      )
    }
    if (enable) {
      checkAdminAuthStatus()
    }
  }

  private fun checkAdminAuthStatus() {
    viewModelScope.launch {
      _uiState.update { it.copy(isCheckingAdminStatus = true) }
      when (val res = repository.getAdminAuthStatus()) {
        is AuthCallResult.Success -> {
          _uiState.update {
            it.copy(
              isCheckingAdminStatus = false,
              adminSetupRequired = res.data.setupRequired,
            )
          }
        }
        is AuthCallResult.Failure -> {
          _uiState.update {
            it.copy(
              isCheckingAdminStatus = false,
              authError = res.message,
            )
          }
        }
        else -> _uiState.update { it.copy(isCheckingAdminStatus = false) }
      }
    }
  }

  fun onLoginEmailChange(value: String) =
    _uiState.update { it.copy(loginEmail = value, authError = null) }

  fun onLoginPasswordChange(value: String) =
    _uiState.update { it.copy(loginPassword = value, authError = null) }

  fun toggleLoginPasswordVisible() =
    _uiState.update { it.copy(loginPasswordVisible = !it.loginPasswordVisible) }

  fun onRegEmailChange(value: String) =
    _uiState.update { it.copy(regEmail = value, authError = null) }

  fun onRegPasswordChange(value: String) =
    _uiState.update { it.copy(regPassword = value, authError = null) }

  fun onRegConfirmChange(value: String) =
    _uiState.update { it.copy(regConfirmPassword = value, authError = null) }

  fun onRegOtpChange(value: String) {
    val digitsOnly = value.filter { it.isDigit() }.take(6)
    _uiState.update { it.copy(regOtp = digitsOnly, authError = null) }
  }

  fun toggleRegPasswordVisible() =
    _uiState.update { it.copy(regPasswordVisible = !it.regPasswordVisible) }

  fun toggleRegConfirmVisible() =
    _uiState.update { it.copy(regConfirmVisible = !it.regConfirmVisible) }

  fun onAdminEmailChange(value: String) =
    _uiState.update { it.copy(adminEmail = value, authError = null) }

  fun onAdminPasswordChange(value: String) =
    _uiState.update { it.copy(adminPassword = value, authError = null) }

  fun onAdminConfirmChange(value: String) =
    _uiState.update { it.copy(adminConfirmPassword = value, authError = null) }

  fun toggleAdminPasswordVisible() =
    _uiState.update { it.copy(adminPasswordVisible = !it.adminPasswordVisible) }

  fun toggleAdminConfirmVisible() =
    _uiState.update { it.copy(adminConfirmVisible = !it.adminConfirmVisible) }

  fun submitLogin() {
    val state = _uiState.value
    val email = state.loginEmail.trim().lowercase()
    val password = state.loginPassword
    if (!isValidEmail(email) || password.isEmpty()) {
      _uiState.update { it.copy(authError = "Isi email dan password dengan benar.") }
      return
    }
    viewModelScope.launch {
      _uiState.update { it.copy(isSubmitting = true, authError = null, infoBanner = null) }
      when (val res = repository.login(email, password)) {
        is AuthCallResult.Success -> {
          _uiState.update {
            it.copy(
              isSubmitting = false,
              destination = AppDestination.SHELL,
              currentUser = res.data.user,
              isOfflineLocalMode = false,
              loginPassword = "",
            )
          }
        }
        is AuthCallResult.Blocked -> handleBlockedTransition(res.email ?: email, res.reason)
        is AuthCallResult.RateLimited ->
          _uiState.update { it.copy(isSubmitting = false, authError = res.message) }
        is AuthCallResult.Failure ->
          _uiState.update { it.copy(isSubmitting = false, authError = res.message) }
        is AuthCallResult.SetupRequired -> Unit
      }
    }
  }

  fun sendRegisterOtp() {
    val state = _uiState.value
    if (state.isSendingOtp || state.otpCooldownSeconds > 0) return
    val email = state.regEmail.trim().lowercase()
    if (!isValidEmail(email)) {
      _uiState.update { it.copy(authError = "Masukkan format Gmail/email yang valid sebelum kirim OTP.") }
      return
    }
    viewModelScope.launch {
      _uiState.update { it.copy(isSendingOtp = true, authError = null) }
      when (val res = repository.sendRegisterOtp(email)) {
        is AuthCallResult.Success -> {
          _uiState.update {
            it.copy(
              isSendingOtp = false,
              otpStatusHint = res.data.message,
            )
          }
          startOtpCooldown(res.data.resendAfterSeconds.coerceAtLeast(1))
        }
        is AuthCallResult.Blocked -> handleBlockedTransition(res.email ?: email, res.reason)
        is AuthCallResult.RateLimited -> {
          val wait = res.retryAfterSeconds ?: 60
          _uiState.update { it.copy(isSendingOtp = false, authError = res.message) }
          startOtpCooldown(wait)
        }
        is AuthCallResult.Failure ->
          _uiState.update { it.copy(isSendingOtp = false, authError = res.message) }
        is AuthCallResult.SetupRequired -> Unit
      }
    }
  }

  fun submitRegister() {
    val state = _uiState.value
    val email = state.regEmail.trim().lowercase()
    val password = state.regPassword
    val confirm = state.regConfirmPassword
    val otp = state.regOtp.trim()

    when {
      !isValidEmail(email) -> {
        _uiState.update { it.copy(authError = "Format Gmail/email tidak valid.") }
        return
      }
      !isStrongPassword(password) -> {
        _uiState.update {
          it.copy(authError = "Password minimal 8 karakter dan wajib kombinasi huruf + angka.")
        }
        return
      }
      password != confirm -> {
        _uiState.update { it.copy(authError = "Konfirmasi password tidak cocok.") }
        return
      }
      !Regex("^\\d{6}$").matches(otp) -> {
        _uiState.update { it.copy(authError = "Masukkan 6 digit kode OTP yang dikirim ke Gmail.") }
        return
      }
    }

    viewModelScope.launch {
      _uiState.update { it.copy(isSubmitting = true, authError = null, infoBanner = null) }
      when (val res = repository.register(email, password, confirm, otp)) {
        is AuthCallResult.Success -> {
          _uiState.update {
            it.copy(
              isSubmitting = false,
              destination = AppDestination.SHELL,
              currentUser = res.data.user,
              isOfflineLocalMode = false,
              regPassword = "",
              regConfirmPassword = "",
              regOtp = "",
            )
          }
        }
        is AuthCallResult.Blocked -> handleBlockedTransition(res.email ?: email, res.reason)
        is AuthCallResult.RateLimited ->
          _uiState.update { it.copy(isSubmitting = false, authError = res.message) }
        is AuthCallResult.Failure ->
          _uiState.update { it.copy(isSubmitting = false, authError = res.message) }
        is AuthCallResult.SetupRequired -> Unit
      }
    }
  }

  fun submitAdminAuth() {
    val state = _uiState.value
    val email = state.adminEmail.trim().lowercase()
    val password = state.adminPassword
    val confirm = state.adminConfirmPassword

    if (!isValidEmail(email) || password.isEmpty()) {
      _uiState.update { it.copy(authError = "Isi email dan password Admin dengan benar.") }
      return
    }
    if (state.adminSetupRequired) {
      if (!isStrongPassword(password)) {
        _uiState.update {
          it.copy(authError = "Password Admin minimal 8 karakter dan wajib ada huruf + angka.")
        }
        return
      }
      if (password != confirm) {
        _uiState.update { it.copy(authError = "Konfirmasi password Admin tidak cocok.") }
        return
      }
    }

    viewModelScope.launch {
      _uiState.update { it.copy(isSubmitting = true, authError = null) }
      val result =
        if (state.adminSetupRequired) {
          repository.setupAdmin(email, password, confirm)
        } else {
          repository.loginAdmin(email, password)
        }

      when (result) {
        is AuthCallResult.Success -> {
          _uiState.update {
            it.copy(
              isSubmitting = false,
              destination = AppDestination.SHELL,
              currentUser = result.data.user,
              isOfflineLocalMode = false,
              adminPassword = "",
              adminConfirmPassword = "",
            )
          }
        }
        is AuthCallResult.SetupRequired -> {
          _uiState.update {
            it.copy(
              isSubmitting = false,
              adminSetupRequired = true,
              authError = result.message,
            )
          }
        }
        is AuthCallResult.RateLimited ->
          _uiState.update { it.copy(isSubmitting = false, authError = result.message) }
        is AuthCallResult.Failure ->
          _uiState.update { it.copy(isSubmitting = false, authError = result.message) }
        is AuthCallResult.Blocked -> handleBlockedTransition(result.email ?: email, result.reason)
      }
    }
  }

  fun onGoogleSignInStarted() {
    _uiState.update {
      it.copy(
        isSigningInWithGoogle = true,
        authError = null,
        infoBanner = null,
      )
    }
  }

  fun onGoogleSignInUnavailable(
    message: String =
      "Login Google belum dapat digunakan saat ini. Silakan masuk dengan email dan password.",
  ) {
    _uiState.update {
      it.copy(
        isSigningInWithGoogle = false,
        authError = message,
      )
    }
  }

  fun handleGoogleCredentialResult(
    pickResult: GoogleCredentialPickResult,
    mode: String,
    nativeEndpointEnabled: Boolean = ApiConfig.NATIVE_GOOGLE_ID_TOKEN_ENDPOINT_READY,
  ) {
    when (pickResult) {
      is GoogleCredentialPickResult.Cancelled -> {
        _uiState.update {
          it.copy(
            isSigningInWithGoogle = false,
            authError = "Pemilihan akun Google dibatalkan.",
          )
        }
      }
      is GoogleCredentialPickResult.Unavailable -> {
        _uiState.update {
          it.copy(
            isSigningInWithGoogle = false,
            authError = pickResult.message,
          )
        }
      }
      is GoogleCredentialPickResult.Error -> {
        _uiState.update {
          it.copy(
            isSigningInWithGoogle = false,
            authError = pickResult.message,
          )
        }
      }
      is GoogleCredentialPickResult.Success -> {
        viewModelScope.launch {
          _uiState.update {
            it.copy(
              isSigningInWithGoogle = true,
              authError = null,
              infoBanner = null,
            )
          }
          when (
            val res =
              repository.signInWithGoogleIdToken(
                idToken = pickResult.idToken,
                mode = mode,
                nativeEndpointEnabled = nativeEndpointEnabled,
              )
          ) {
            is GoogleSignInResult.Authenticated -> {
              Log.d(TAG, "Stage 6 [Navigation]: /api/me verified -> navigating to SHELL (isNewUser=${res.isNewUser}, userId=${res.user.id})")
              _uiState.update {
                it.copy(
                  isSigningInWithGoogle = false,
                  destination = AppDestination.SHELL,
                  currentUser = res.user,
                  isOfflineLocalMode = false,
                )
              }
            }
            is GoogleSignInResult.RequiresLink -> {
              Log.d(TAG, "Stage 3 [GoogleLink]: Opening password link dialog")
              _uiState.update {
                it.copy(
                  isSigningInWithGoogle = false,
                  googleLinkDialog =
                    GoogleLinkDialogState(
                      isVisible = true,
                      email = res.email,
                      linkToken = res.linkToken,
                    ),
                )
              }
            }
            is GoogleSignInResult.Blocked -> {
              Log.w(TAG, "Stage 3 [GoogleBlocked]: Account blocked -> navigating to BLOCKED")
              _uiState.update { it.copy(isSigningInWithGoogle = false) }
              handleBlockedTransition(res.email.orEmpty(), res.reason)
            }
            is GoogleSignInResult.Failure -> {
              Log.w(TAG, "Stage 3/5 [GoogleFailure]: Staying on AUTH screen (${res.message.take(120)})")
              _uiState.update {
                it.copy(
                  isSigningInWithGoogle = false,
                  authError = res.message,
                )
              }
            }
          }
        }
      }
    }
  }

  fun dismissGoogleLinkDialog() {
    _uiState.update { it.copy(googleLinkDialog = GoogleLinkDialogState()) }
  }

  fun onGoogleLinkTokenChange(value: String) {
    _uiState.update {
      it.copy(googleLinkDialog = it.googleLinkDialog.copy(linkToken = value, errorMessage = null))
    }
  }

  fun onGoogleLinkPasswordChange(value: String) {
    _uiState.update {
      it.copy(googleLinkDialog = it.googleLinkDialog.copy(password = value, errorMessage = null))
    }
  }

  fun submitGoogleLink() {
    val dialog = _uiState.value.googleLinkDialog
    if (dialog.linkToken.isBlank() || dialog.password.isEmpty()) {
      _uiState.update {
        it.copy(
          googleLinkDialog =
            dialog.copy(errorMessage = "Masukkan linkToken dan password akun Chat Ocong."),
        )
      }
      return
    }
    viewModelScope.launch {
      _uiState.update {
        it.copy(googleLinkDialog = dialog.copy(isSubmitting = true, errorMessage = null))
      }
      when (val res = repository.verifyGoogleLink(dialog.linkToken, dialog.password)) {
        is AuthCallResult.Success -> {
          _uiState.update {
            it.copy(
              googleLinkDialog = GoogleLinkDialogState(),
              destination = AppDestination.SHELL,
              currentUser = res.data,
              isOfflineLocalMode = false,
            )
          }
        }
        is AuthCallResult.Blocked -> {
          _uiState.update { it.copy(googleLinkDialog = GoogleLinkDialogState()) }
          handleBlockedTransition(res.email.orEmpty(), res.reason)
        }
        is AuthCallResult.Failure -> {
          _uiState.update {
            it.copy(
              googleLinkDialog = dialog.copy(isSubmitting = false, errorMessage = res.message),
            )
          }
        }
        is AuthCallResult.RateLimited -> {
          _uiState.update {
            it.copy(
              googleLinkDialog = dialog.copy(isSubmitting = false, errorMessage = res.message),
            )
          }
        }
        is AuthCallResult.SetupRequired -> Unit
      }
    }
  }

  fun enterOfflineLocalMode() {
    viewModelScope.launch {
      repository.enterOfflineLocalMode()
      _uiState.update {
        it.copy(
          destination = AppDestination.SHELL,
          isOfflineLocalMode = true,
          authError = null,
          infoBanner = "Mode Local Project Offline aktif. Data chat & cloud akun tidak diakses.",
        )
      }
    }
  }

  fun toggleTheme() {
    val nextTheme = if (_uiState.value.isDarkTheme) "light" else "dark"
    viewModelScope.launch { repository.updateTheme(nextTheme) }
  }

  fun setThemeMode(theme: String) {
    viewModelScope.launch { repository.updateTheme(if (theme == "light") "light" else "dark") }
  }

  private fun buildPreferences(
    enterToSend: Boolean = _uiState.value.enterToSend,
    fontSize: String = _uiState.value.fontSize,
    codeFontSize: String = _uiState.value.codeFontSize,
    aiLanguageMode: String = _uiState.value.aiLanguageMode,
    aiLanguageCode: String = _uiState.value.aiLanguageCode,
    byokEnabled: Boolean = _uiState.value.byokEnabled,
    byokProviderId: String = _uiState.value.byokProviderId,
    byokModelId: String = _uiState.value.byokModelId,
    byokCustomEndpoint: String = _uiState.value.byokCustomEndpoint,
  ): UserPreferencesDto =
    UserPreferencesDto(
      enterToSend = enterToSend,
      fontSize = fontSize,
      codeFontSize = codeFontSize,
      aiLanguageMode = aiLanguageMode,
      aiLanguageCode = aiLanguageCode,
      byokEnabled = byokEnabled,
      byokProviderId = byokProviderId,
      byokModelId = byokModelId,
      byokCustomEndpoint = byokCustomEndpoint,
    )

  fun updateFontSize(fontSize: String) {
    viewModelScope.launch {
      repository.updatePreferences(buildPreferences(fontSize = fontSize))
    }
  }

  fun updateCodeFontSize(codeFontSize: String) {
    viewModelScope.launch {
      repository.updatePreferences(buildPreferences(codeFontSize = codeFontSize))
    }
  }

  fun updateEnterToSend(enterToSend: Boolean) {
    viewModelScope.launch {
      repository.updatePreferences(buildPreferences(enterToSend = enterToSend))
    }
  }

  fun updateAiLanguage(
    mode: String,
    code: String,
    onSaved: ((String, String) -> Unit)? = null,
  ) {
    val normMode =
      if (mode.equals(AiLanguageCatalog.MODE_FIXED, ignoreCase = true)) {
        AiLanguageCatalog.MODE_FIXED
      } else {
        AiLanguageCatalog.MODE_AUTO
      }
    val trimmedCode = code.trim()
    val isAutoAlias =
      trimmedCode.isEmpty() ||
        trimmedCode.equals("automatic", ignoreCase = true) ||
        trimmedCode.equals("auto", ignoreCase = true) ||
        trimmedCode.equals("default", ignoreCase = true)
    val normCode = if (isAutoAlias) AiLanguageCatalog.DEFAULT_CODE else trimmedCode
    _uiState.update { it.copy(aiLanguageMode = normMode, aiLanguageCode = normCode) }
    viewModelScope.launch {
      repository.updateAiLanguage(normMode, normCode)
      onSaved?.invoke(normMode, normCode)
    }
  }

  fun selectByokProvider(providerId: String) {
    val provider = ByokCatalog.findById(providerId)
    val state = _uiState.value
    val nextModel =
      if (state.byokProviderId == provider.id && state.byokModelId.isNotBlank()) {
        state.byokModelId
      } else {
        provider.defaultModel
      }
    val nextCustomEndpoint = if (provider.requiresCustomEndpoint) state.byokCustomEndpoint else ""
    byokModelsFetchSeq++
    byokModelsFetchJob?.cancel()
    byokModelsFetchJob = null
    byokTestSeq++
    byokTestJob?.cancel()
    byokTestJob = null
    _uiState.update {
      it.copy(
        byokProviderId = provider.id,
        byokModelId = nextModel,
        byokCustomEndpoint = nextCustomEndpoint,
        byokAvailableModels = provider.curatedModels,
        isFetchingByokModels = false,
        isTestingByok = false,
        byokStatusMessage = null,
        byokStatusIsError = false,
      )
    }
    viewModelScope.launch {
      repository.updateByokPreferences(
        enabled = state.byokEnabled,
        providerId = provider.id,
        modelId = nextModel,
        customEndpoint = nextCustomEndpoint,
      )
    }
  }

  fun toggleByokEnabled(enabled: Boolean) {
    val state = _uiState.value
    if (enabled && state.byokProviderId !in repository.getByokConfiguredProviders()) {
      _uiState.update {
        it.copy(
          byokStatusMessage =
            "Simpan API Key untuk ${ByokCatalog.findById(state.byokProviderId).displayName} terlebih dahulu sebelum mengaktifkan BYOK.",
          byokStatusIsError = true,
        )
      }
      return
    }
    _uiState.update {
      it.copy(
        byokEnabled = enabled,
        byokStatusMessage =
          if (enabled) {
            "Mode BYOK diaktifkan (tersimpan terenkripsi di perangkat; eksekusi server chat mengikuti dukungan Worker)."
          } else {
            "Mode BYOK dinonaktifkan."
          },
        byokStatusIsError = false,
      )
    }
    viewModelScope.launch {
      repository.updateByokPreferences(
        enabled = enabled,
        providerId = state.byokProviderId,
        modelId = state.byokModelId,
        customEndpoint = state.byokCustomEndpoint,
      )
    }
  }

  fun saveByokConfig(
    providerId: String,
    rawApiKeyOrBlankToKeep: String,
    modelId: String,
    customEndpoint: String,
    enabled: Boolean,
  ) {
    val provider = ByokCatalog.findById(providerId)
    val cleanEndpoint = if (provider.requiresCustomEndpoint) customEndpoint.trim() else ""
    if (provider.requiresCustomEndpoint) {
      when (val validation = repository.validateByokEndpoint(cleanEndpoint)) {
        is ByokUrlValidationResult.Invalid -> {
          _uiState.update {
            it.copy(
              byokStatusMessage = validation.reason,
              byokStatusIsError = true,
            )
          }
          return
        }
        is ByokUrlValidationResult.Valid -> Unit
      }
    }

    val draftKey = rawApiKeyOrBlankToKeep.trim()
    if (draftKey.isNotEmpty()) {
      val saveError = runCatching { repository.saveByokKey(provider.id, draftKey) }.exceptionOrNull()
      if (saveError != null) {
        _uiState.update {
          it.copy(
            byokStatusMessage = saveError.message ?: "Gagal menyimpan API Key ke Android Keystore.",
            byokStatusIsError = true,
          )
        }
        return
      }
    }
    val hasKey = !repository.getByokKeyOrNull(provider.id).isNullOrBlank()
    if (enabled && !hasKey) {
      _uiState.update {
        it.copy(
          byokStatusMessage = "API Key ${provider.displayName} masih kosong.",
          byokStatusIsError = true,
        )
      }
      return
    }

    val finalModel = modelId.trim().ifEmpty { provider.defaultModel }
    val configured = repository.getByokConfiguredProviders()
    val masked = repository.getByokMaskedKeys()
    _uiState.update {
      it.copy(
        byokEnabled = enabled,
        byokProviderId = provider.id,
        byokModelId = finalModel,
        byokCustomEndpoint = cleanEndpoint,
        byokConfiguredProviders = configured,
        byokMaskedKeys = masked,
        byokStatusMessage =
          "Konfigurasi ${provider.displayName} ($finalModel) disimpan terenkripsi via Android Keystore.",
        byokStatusIsError = false,
        byokConfigSavedVersion = it.byokConfigSavedVersion + 1,
      )
    }
    viewModelScope.launch {
      repository.updateByokPreferences(
        enabled = enabled,
        providerId = provider.id,
        modelId = finalModel,
        customEndpoint = cleanEndpoint,
      )
    }
  }

  fun deleteByokKey(providerId: String) {
    val provider = ByokCatalog.findById(providerId)
    repository.deleteByokKey(provider.id)
    val configured = repository.getByokConfiguredProviders()
    val masked = repository.getByokMaskedKeys()
    val state = _uiState.value
    val nextEnabled = if (state.byokProviderId == provider.id) false else state.byokEnabled
    _uiState.update {
      it.copy(
        byokEnabled = nextEnabled,
        byokConfiguredProviders = configured,
        byokMaskedKeys = masked,
        byokStatusMessage = "API Key ${provider.displayName} dihapus dari Keystore.",
        byokStatusIsError = false,
      )
    }
    viewModelScope.launch {
      repository.updateByokPreferences(
        enabled = nextEnabled,
        providerId = state.byokProviderId,
        modelId = state.byokModelId,
        customEndpoint = state.byokCustomEndpoint,
      )
    }
  }

  fun fetchByokModels(
    providerId: String,
    rawApiKeyDraft: String,
    customEndpoint: String,
  ) {
    val provider = ByokCatalog.findById(providerId)
    val effectiveEndpoint = if (provider.requiresCustomEndpoint) customEndpoint.trim() else ""
    val requestSeq = ++byokModelsFetchSeq
    byokModelsFetchJob?.cancel()
    byokModelsFetchJob =
      viewModelScope.launch {
        _uiState.update {
          it.copy(
            isFetchingByokModels = true,
            byokStatusMessage = null,
            byokStatusIsError = false,
          )
        }
        val res = repository.fetchByokModels(provider.id, rawApiKeyDraft, effectiveEndpoint)
        if (requestSeq != byokModelsFetchSeq || _uiState.value.byokProviderId != provider.id) {
          return@launch
        }
        res.fold(
          onSuccess = { fetched ->
            val currentModel = _uiState.value.byokModelId
            val nextModel =
              if (currentModel in fetched.models) {
                currentModel
              } else {
                fetched.models.firstOrNull() ?: provider.defaultModel
              }
            _uiState.update {
              if (requestSeq != byokModelsFetchSeq || it.byokProviderId != provider.id) {
                it
              } else {
                it.copy(
                  isFetchingByokModels = false,
                  byokAvailableModels = fetched.models,
                  byokModelId = nextModel,
                  byokStatusMessage =
                    fetched.warningMessage
                      ?: "Berhasil mengambil ${fetched.models.size} model dari ${provider.displayName}.",
                  byokStatusIsError = fetched.usedFallback,
                )
              }
            }
          },
          onFailure = { err ->
            _uiState.update {
              if (requestSeq != byokModelsFetchSeq || it.byokProviderId != provider.id) {
                it
              } else {
                it.copy(
                  isFetchingByokModels = false,
                  byokAvailableModels = provider.curatedModels,
                  byokStatusMessage = err.message ?: "Gagal mengambil daftar model.",
                  byokStatusIsError = true,
                )
              }
            }
          },
        )
      }
  }

  fun testByokConnection(
    providerId: String,
    rawApiKeyDraft: String,
    modelId: String,
    customEndpoint: String,
  ) {
    val provider = ByokCatalog.findById(providerId)
    val effectiveEndpoint = if (provider.requiresCustomEndpoint) customEndpoint.trim() else ""
    val requestSeq = ++byokTestSeq
    byokTestJob?.cancel()
    byokTestJob =
      viewModelScope.launch {
        _uiState.update {
          it.copy(
            isTestingByok = true,
            byokStatusMessage = null,
            byokStatusIsError = false,
          )
        }
        val result = repository.testByokConnection(provider.id, rawApiKeyDraft, modelId, effectiveEndpoint)
        if (requestSeq != byokTestSeq || _uiState.value.byokProviderId != provider.id) {
          return@launch
        }
        _uiState.update {
          if (requestSeq != byokTestSeq || it.byokProviderId != provider.id) {
            it
          } else {
            it.copy(
              isTestingByok = false,
              byokStatusMessage = result.statusMessage,
              byokStatusIsError = !result.ok,
            )
          }
        }
      }
  }

  fun clearByokStatus() {
    _uiState.update { it.copy(byokStatusMessage = null, byokStatusIsError = false) }
  }

  fun updateUsername(
    username: String,
    onResult: (Result<String>) -> Unit,
  ) {
    val clean = username.trim()
    if (clean.length < 2) {
      onResult(Result.failure(Exception("Username minimal 2 karakter.")))
      return
    }
    viewModelScope.launch {
      when (val res = repository.updateAccount(username = clean)) {
        is AuthCallResult.Success -> onResult(Result.success("Username diperbarui."))
        is AuthCallResult.Failure -> onResult(Result.failure(Exception(res.message)))
        is AuthCallResult.RateLimited -> onResult(Result.failure(Exception(res.message)))
        is AuthCallResult.Blocked -> {
          onResult(Result.failure(Exception(res.reason.ifBlank { "Akun sedang diblokir." })))
          handleBlockedTransition(res.email.orEmpty(), res.reason)
        }
        is AuthCallResult.SetupRequired ->
          onResult(Result.failure(Exception("Pengaturan akun admin diperlukan terlebih dahulu.")))
      }
    }
  }

  fun updatePassword(
    currentPassword: String,
    newPassword: String,
    onResult: (Result<String>) -> Unit,
  ) {
    val hasPassword = _uiState.value.currentUser?.hasPassword ?: true
    if (hasPassword && currentPassword.isEmpty()) {
      onResult(Result.failure(Exception("Masukkan password saat ini.")))
      return
    }
    if (!isStrongPassword(newPassword)) {
      onResult(Result.failure(Exception("Password baru minimal 8 karakter dengan huruf dan angka.")))
      return
    }
    viewModelScope.launch {
      when (
        val res =
          repository.updateAccount(
            currentPassword = if (hasPassword) currentPassword else null,
            newPassword = newPassword,
          )
      ) {
        is AuthCallResult.Success -> onResult(Result.success("Password berhasil disimpan."))
        is AuthCallResult.Failure -> onResult(Result.failure(Exception(res.message)))
        is AuthCallResult.RateLimited -> onResult(Result.failure(Exception(res.message)))
        is AuthCallResult.Blocked -> {
          onResult(Result.failure(Exception(res.reason.ifBlank { "Akun sedang diblokir." })))
          handleBlockedTransition(res.email.orEmpty(), res.reason)
        }
        is AuthCallResult.SetupRequired ->
          onResult(Result.failure(Exception("Pengaturan akun admin diperlukan terlebih dahulu.")))
      }
    }
  }

  fun deleteAccount(
    onDeleted: suspend () -> Unit,
    onError: (String) -> Unit,
  ) {
    viewModelScope.launch {
      when (val res = repository.deleteAccount()) {
        is AuthCallResult.Success -> {
          onDeleted()
          _uiState.update {
            it.copy(
              destination = AppDestination.AUTH,
              currentUser = null,
              isOfflineLocalMode = false,
              infoBanner = "Akun kamu telah dihapus permanen.",
            )
          }
        }
        is AuthCallResult.Failure -> onError(res.message)
        is AuthCallResult.RateLimited -> onError(res.message)
        is AuthCallResult.Blocked -> handleBlockedTransition(res.email.orEmpty(), res.reason)
        is AuthCallResult.SetupRequired -> Unit
      }
    }
  }

  fun refreshCurrentUser() {
    viewModelScope.launch {
      when (val res = repository.refreshProfile()) {
        is AuthCallResult.Success -> _uiState.update { it.copy(currentUser = res.data) }
        is AuthCallResult.Blocked -> handleBlockedTransition(res.email.orEmpty(), res.reason)
        else -> Unit
      }
    }
  }

  fun applyProUserLocally(user: com.example.core.network.UserDto) {
    viewModelScope.launch {
      repository.applyUpdatedUser(user)
      _uiState.update { it.copy(currentUser = user) }
    }
  }

  fun logout() {
    viewModelScope.launch {
      repository.logout()
      _uiState.update {
        it.copy(
          destination = AppDestination.AUTH,
          currentUser = null,
          isOfflineLocalMode = false,
          authError = null,
          infoBanner = null,
        )
      }
    }
  }

  fun backToLoginFromBlocked() {
    viewModelScope.launch {
      repository.clearBlockedLockoutLocal()
      _uiState.update {
        it.copy(
          destination = AppDestination.AUTH,
          blockedState = BlockedUiState(),
          authError = null,
        )
      }
    }
  }

  fun showAppealForm(visible: Boolean) {
    _uiState.update {
      it.copy(
        blockedState =
          it.blockedState.copy(
            isAppealFormVisible = visible,
            feedbackMessage = null,
          ),
      )
    }
  }

  fun onBlockedEmailChange(email: String) {
    _uiState.update {
      it.copy(blockedState = it.blockedState.copy(email = email, feedbackMessage = null))
    }
  }

  fun onAppealInputChange(input: String) {
    _uiState.update {
      it.copy(
        blockedState =
          it.blockedState.copy(
            appealInput = input.take(500),
            feedbackMessage = null,
          ),
      )
    }
  }

  fun refreshBlockedStatus(explicitEmail: String? = null) {
    val email = (explicitEmail ?: _uiState.value.blockedState.email).trim().lowercase()
    if (!isValidEmail(email)) return
    viewModelScope.launch {
      _uiState.update { it.copy(blockedState = it.blockedState.copy(isLoadingStatus = true)) }
      when (val res = repository.fetchBlockedStatus(email)) {
        is AuthCallResult.Success -> {
          val status = res.data
          if (!status.blocked) {
            _uiState.update {
              it.copy(
                destination = AppDestination.AUTH,
                blockedState = BlockedUiState(),
                infoBanner = "Pemblokiran akun $email telah dibuka. Silakan masuk kembali.",
              )
            }
          } else {
            _uiState.update { state ->
              state.copy(
                blockedState =
                  state.blockedState.copy(
                    email = email,
                    reason = status.reason.ifBlank { state.blockedState.reason },
                    appealStatus = status.appealStatus,
                    appealCount = status.appealCount,
                    appealRejectedCount = status.appealRejectedCount,
                    maxAppeals = status.maxAppeals,
                    remainingAppeals = status.remainingAppeals,
                    permanentBlocked = status.permanentBlocked,
                    isLoadingStatus = false,
                  ),
              )
            }
          }
        }
        is AuthCallResult.Failure -> {
          _uiState.update {
            it.copy(
              blockedState =
                it.blockedState.copy(
                  isLoadingStatus = false,
                  feedbackMessage = res.message,
                  isFeedbackError = true,
                ),
            )
          }
        }
        else ->
          _uiState.update { it.copy(blockedState = it.blockedState.copy(isLoadingStatus = false)) }
      }
    }
  }

  fun submitAppeal() {
    val blk = _uiState.value.blockedState
    val email = blk.email.trim().lowercase()
    val message = blk.appealInput.trim()

    if (!isValidEmail(email)) {
      _uiState.update {
        it.copy(
          blockedState =
            blk.copy(
              feedbackMessage = "Masukkan email akun yang diblokir dengan benar.",
              isFeedbackError = true,
            ),
        )
      }
      return
    }
    if (message.length < 10) {
      _uiState.update {
        it.copy(
          blockedState =
            blk.copy(
              feedbackMessage = "Isi alasan banding minimal 10 karakter agar Admin bisa meninjau.",
              isFeedbackError = true,
            ),
        )
      }
      return
    }

    viewModelScope.launch {
      _uiState.update {
        it.copy(
          blockedState = blk.copy(isSubmittingAppeal = true, feedbackMessage = null),
        )
      }
      when (val res = repository.submitAppeal(email, message)) {
        is AuthCallResult.Success -> {
          val data = res.data
          _uiState.update { state ->
            state.copy(
              blockedState =
                state.blockedState.copy(
                  isSubmittingAppeal = false,
                  isAppealFormVisible = false,
                  appealInput = "",
                  appealStatus = data.appealStatus,
                  appealCount = data.appealCount,
                  appealRejectedCount = data.appealRejectedCount,
                  maxAppeals = data.maxAppeals,
                  remainingAppeals = data.remainingAppeals,
                  permanentBlocked = data.permanentBlocked,
                  feedbackMessage = data.message,
                  isFeedbackError = false,
                ),
            )
          }
        }
        is AuthCallResult.RateLimited -> {
          _uiState.update { state ->
            state.copy(
              blockedState =
                state.blockedState.copy(
                  isSubmittingAppeal = false,
                  feedbackMessage = res.message,
                  isFeedbackError = true,
                ),
            )
          }
        }
        is AuthCallResult.Failure -> {
          _uiState.update { state ->
            state.copy(
              blockedState =
                state.blockedState.copy(
                  isSubmittingAppeal = false,
                  feedbackMessage = res.message,
                  isFeedbackError = true,
                ),
            )
          }
        }
        else -> {
          _uiState.update { state ->
            state.copy(blockedState = state.blockedState.copy(isSubmittingAppeal = false))
          }
        }
      }
    }
  }

  private fun handleBlockedTransition(email: String, reason: String) {
    _uiState.update {
      it.copy(
        isSubmitting = false,
        isSendingOtp = false,
        destination = AppDestination.BLOCKED,
        currentUser = null,
        blockedState =
          BlockedUiState(
            email = email,
            reason = reason.ifBlank { "Spam / Pelanggaran Aturan" },
          ),
      )
    }
    if (email.isNotBlank()) {
      refreshBlockedStatus(email)
    }
  }

  private fun startOtpCooldown(seconds: Int) {
    otpCooldownJob?.cancel()
    otpCooldownJob =
      viewModelScope.launch {
        var remaining = seconds
        while (remaining > 0) {
          _uiState.update { it.copy(otpCooldownSeconds = remaining) }
          delay(1000L)
          remaining -= 1
        }
        _uiState.update { it.copy(otpCooldownSeconds = 0) }
      }
  }

  private fun startForgotOtpCooldown(seconds: Int) {
    forgotOtpCooldownJob?.cancel()
    forgotOtpCooldownJob =
      viewModelScope.launch {
        var remaining = seconds
        while (remaining > 0) {
          _uiState.update {
            it.copy(forgotPasswordDialog = it.forgotPasswordDialog.copy(otpCooldownSeconds = remaining))
          }
          delay(1000L)
          remaining -= 1
        }
        _uiState.update {
          it.copy(forgotPasswordDialog = it.forgotPasswordDialog.copy(otpCooldownSeconds = 0))
        }
      }
  }

  private fun isValidEmail(email: String): Boolean {
    return Regex("^[^\\s@]+@[^\\s@]+\\.[^\\s@]{2,}$").matches(email) && email.length <= 160
  }

  private fun isStrongPassword(password: String): Boolean {
    if (password.length !in 8..128) return false
    return password.any { it in 'a'..'z' || it in 'A'..'Z' } && password.any { it in '0'..'9' }
  }

  class Factory(
    private val repository: AuthRepository,
  ) : ViewModelProvider.Factory {
    @Suppress("UNCHECKED_CAST")
    override fun <T : ViewModel> create(modelClass: Class<T>): T {
      return AuthViewModel(repository) as T
    }
  }

  companion object {
    private const val TAG = "AuthViewModel"
  }
}
