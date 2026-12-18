package com.example.ui.auth

import com.example.core.network.UserDto

enum class AuthTab {
  LOGIN,
  REGISTER,
}

enum class AppDestination {
  LOADING,
  AUTH,
  BLOCKED,
  SHELL,
}

data class BlockedUiState(
  val email: String = "",
  val reason: String = "",
  val appealStatus: String = "",
  val appealCount: Int = 0,
  val appealRejectedCount: Int = 0,
  val maxAppeals: Int = 3,
  val remainingAppeals: Int = 3,
  val permanentBlocked: Boolean = false,
  val appealInput: String = "",
  val isAppealFormVisible: Boolean = false,
  val isLoadingStatus: Boolean = false,
  val isSubmittingAppeal: Boolean = false,
  val feedbackMessage: String? = null,
  val isFeedbackError: Boolean = false,
)

data class GoogleLinkDialogState(
  val isVisible: Boolean = false,
  val email: String = "",
  val linkToken: String = "",
  val password: String = "",
  val isSubmitting: Boolean = false,
  val errorMessage: String? = null,
)

data class ForgotPasswordDialogState(
  val isVisible: Boolean = false,
  val email: String = "",
  val otp: String = "",
  val newPassword: String = "",
  val confirmPassword: String = "",
  val newPasswordVisible: Boolean = false,
  val confirmPasswordVisible: Boolean = false,
  val isSendingOtp: Boolean = false,
  val isSubmitting: Boolean = false,
  val otpCooldownSeconds: Int = 0,
  val otpStatusHint: String? = null,
  val errorMessage: String? = null,
)

data class AuthUiState(
  val destination: AppDestination = AppDestination.LOADING,
  val isOnline: Boolean = true,
  val isDarkTheme: Boolean = true,
  val enterToSend: Boolean = true,
  val fontSize: String = "medium",
  val codeFontSize: String = "13px",
  val currentUser: UserDto? = null,
  val isOfflineLocalMode: Boolean = false,
  val selectedTab: AuthTab = AuthTab.LOGIN,
  val isAdminMode: Boolean = false,
  val adminSetupRequired: Boolean = false,
  val isCheckingAdminStatus: Boolean = false,
  val authError: String? = null,
  val infoBanner: String? = null,
  val isSubmitting: Boolean = false,
  // Login form
  val loginEmail: String = "",
  val loginPassword: String = "",
  val loginPasswordVisible: Boolean = false,
  // Register form
  val regEmail: String = "",
  val regPassword: String = "",
  val regConfirmPassword: String = "",
  val regOtp: String = "",
  val regPasswordVisible: Boolean = false,
  val regConfirmVisible: Boolean = false,
  val isSendingOtp: Boolean = false,
  val otpStatusHint: String? = null,
  val otpCooldownSeconds: Int = 0,
  // Admin form
  val adminEmail: String = "",
  val adminPassword: String = "",
  val adminConfirmPassword: String = "",
  val adminPasswordVisible: Boolean = false,
  val adminConfirmVisible: Boolean = false,
  // Google Sign-In & Account Link
  val isSigningInWithGoogle: Boolean = false,
  val isLinkingGoogleFromSettings: Boolean = false,
  val googleLinkDialog: GoogleLinkDialogState = GoogleLinkDialogState(),
  val forgotPasswordDialog: ForgotPasswordDialogState = ForgotPasswordDialogState(),
  // AI Multilingual & BYOK (13 Provider)
  val aiLanguageMode: String = "auto",
  val aiLanguageCode: String = "id",
  val byokEnabled: Boolean = false,
  val byokProviderId: String = "openai",
  val byokModelId: String = "",
  val byokCustomEndpoint: String = "",
  val byokConfiguredProviders: Set<String> = emptySet(),
  val byokMaskedKeys: Map<String, String> = emptyMap(),
  val byokAvailableModels: List<String> = emptyList(),
  val isFetchingByokModels: Boolean = false,
  val isTestingByok: Boolean = false,
  val byokStatusMessage: String? = null,
  val byokStatusIsError: Boolean = false,
  val byokConfigSavedVersion: Int = 0,
  // Blocked & Appeal
  val blockedState: BlockedUiState = BlockedUiState(),
)
