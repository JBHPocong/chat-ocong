package com.example.core.network

import com.squareup.moshi.JsonClass

@JsonClass(generateAdapter = true)
data class UserDto(
  val id: Long,
  val email: String,
  val username: String? = null,
  val plan: String = "free",
  val avatarUrl: String = "",
  val authProvider: String = "local",
  val hasPassword: Boolean = true,
  val hasGoogle: Boolean = false,
  val premiumBlocked: Boolean = false,
  val premiumBlockedReason: String = "",
  val isAdmin: Boolean = false,
  val isAdminSession: Boolean = false,
  val created_at: String? = null,
) {
  val displayName: String
    get() = username?.takeIf { it.isNotBlank() } ?: email.substringBefore("@")

  val isProOrAdmin: Boolean
    get() = plan.equals("pro", ignoreCase = true) || isAdmin || isAdminSession

  val isGoogleLinked: Boolean
    get() =
      hasGoogle ||
        authProvider.equals("google", ignoreCase = true) ||
        authProvider.equals("local+google", ignoreCase = true)
}

@JsonClass(generateAdapter = true)
data class LoginRequest(
  val email: String,
  val password: String,
)

@JsonClass(generateAdapter = true)
data class SendOtpRequest(
  val email: String,
)

@JsonClass(generateAdapter = true)
data class SendOtpResponse(
  val ok: Boolean = false,
  val message: String = "",
  val resendAfterSeconds: Int = 60,
  val expiresInSeconds: Int = 600,
)

@JsonClass(generateAdapter = true)
data class RegisterRequest(
  val email: String,
  val password: String,
  val confirmPassword: String,
  val otp: String,
  val username: String? = null,
)

@JsonClass(generateAdapter = true)
data class AuthResponse(
  val token: String,
  val user: UserDto,
)

@JsonClass(generateAdapter = true)
data class GoogleUrlResponse(
  val url: String = "",
)

@JsonClass(generateAdapter = true)
data class GoogleLinkRequest(
  val linkToken: String,
  val password: String,
)

@JsonClass(generateAdapter = true)
data class GoogleLinkResponse(
  val ok: Boolean = false,
  val token: String = "",
  val user: UserDto? = null,
)

@JsonClass(generateAdapter = true)
data class GoogleNativeLoginRequest(
  val idToken: String,
  val mode: String = "login",
)

@JsonClass(generateAdapter = true)
data class GoogleNativeAuthResponse(
  val ok: Boolean = false,
  val isNewUser: Boolean = false,
  val requiresLink: Boolean = false,
  val linkToken: String = "",
  val email: String = "",
  val message: String = "",
  val error: String = "",
  val token: String = "",
  val user: UserDto? = null,
  val blocked: Boolean = false,
  val blockedReason: String = "",
)

@JsonClass(generateAdapter = true)
data class AdminAuthStatusResponse(
  val setupRequired: Boolean = false,
  val adminConfigured: Boolean = true,
)

@JsonClass(generateAdapter = true)
data class AdminSetupRequest(
  val email: String,
  val password: String,
  val confirmPassword: String,
)

@JsonClass(generateAdapter = true)
data class AdminLoginRequest(
  val email: String,
  val password: String,
)

@JsonClass(generateAdapter = true)
data class SendPasswordResetOtpRequest(
  val email: String,
)

@JsonClass(generateAdapter = true)
data class PasswordResetRequest(
  val email: String,
  val otp: String,
  val newPassword: String,
  val confirmPassword: String,
)

@JsonClass(generateAdapter = true)
data class PasswordResetResponse(
  val ok: Boolean = false,
  val message: String = "",
  val token: String = "",
  val user: UserDto? = null,
)

@JsonClass(generateAdapter = true)
data class LinkAccountGoogleRequest(
  val idToken: String,
)

@JsonClass(generateAdapter = true)
data class LinkAccountGoogleResponse(
  val ok: Boolean = false,
  val linked: Boolean = false,
  val message: String = "",
  val token: String = "",
  val user: UserDto? = null,
)

@JsonClass(generateAdapter = true)
data class MeResponse(
  val user: UserDto,
  val token: String? = null,
)

@JsonClass(generateAdapter = true)
data class LogoutResponse(
  val ok: Boolean = false,
  val message: String = "",
)

@JsonClass(generateAdapter = true)
data class BlockedStatusResponse(
  val blocked: Boolean = false,
  val reason: String = "",
  val appealStatus: String = "",
  val appealSubmittedAt: String? = null,
  val appealCount: Int = 0,
  val appealRejectedCount: Int = 0,
  val maxAppeals: Int = 3,
  val remainingAppeals: Int = 3,
  val permanentBlocked: Boolean = false,
)

@JsonClass(generateAdapter = true)
data class AppealRequest(
  val email: String,
  val message: String,
)

@JsonClass(generateAdapter = true)
data class AppealResponse(
  val ok: Boolean = false,
  val appealStatus: String = "",
  val appealCount: Int = 0,
  val appealRejectedCount: Int = 0,
  val maxAppeals: Int = 3,
  val remainingAppeals: Int = 3,
  val permanentBlocked: Boolean = false,
  val message: String = "",
)

@JsonClass(generateAdapter = true)
data class UserPreferencesDto(
  val enterToSend: Boolean = true,
  val fontSize: String = "medium",
  val codeFontSize: String = "13px",
  val aiLanguageMode: String = "auto",
  val aiLanguageCode: String = "id",
  val byokEnabled: Boolean = false,
  val byokProviderId: String = "openai",
  val byokModelId: String = "",
  val byokCustomEndpoint: String = "",
)

@JsonClass(generateAdapter = true)
data class SettingsResponse(
  val theme: String = "dark",
  val preferences: UserPreferencesDto = UserPreferencesDto(),
)

@JsonClass(generateAdapter = true)
data class UpdateSettingsRequest(
  val theme: String? = null,
  val preferences: UserPreferencesDto? = null,
)

@JsonClass(generateAdapter = true)
data class ApiErrorResponse(
  val error: String? = null,
  val blocked: Boolean? = null,
  val blockedReason: String? = null,
  val email: String? = null,
  val retryAfterSeconds: Int? = null,
  val setupRequired: Boolean? = null,
)
