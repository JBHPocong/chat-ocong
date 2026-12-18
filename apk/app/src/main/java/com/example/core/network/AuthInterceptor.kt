package com.example.core.network

import android.util.Log
import com.squareup.moshi.Moshi
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull
import okhttp3.Interceptor
import okhttp3.Response

class TokenStoreHolder {
  @Volatile var token: String? = null
}

class AuthInterceptor(
  private val tokenHolder: TokenStoreHolder,
  private val authEventBus: AuthEventBus,
  private val moshi: Moshi,
  apiBaseUrl: String = ApiConfig.BASE_URL,
) : Interceptor {

  private val expectedApiUrl = apiBaseUrl.toHttpUrlOrNull()
  private val errorAdapter by lazy { moshi.adapter(ApiErrorResponse::class.java) }

  override fun intercept(chain: Interceptor.Chain): Response {
    val originalRequest = chain.request()
    val requestUrl = originalRequest.url
    val isSameApiOrigin =
      expectedApiUrl != null &&
        requestUrl.scheme.equals(expectedApiUrl.scheme, ignoreCase = true) &&
        requestUrl.host.equals(expectedApiUrl.host, ignoreCase = true) &&
        requestUrl.port == expectedApiUrl.port
    if (!isSameApiOrigin) {
      return chain.proceed(originalRequest)
    }

    val path = requestUrl.encodedPath
    val currentToken = tokenHolder.token

    val isPublicAuthRoute =
      path == "/api/login" ||
        path == "/api/register" ||
        path == "/api/register/send-otp" ||
        path == "/api/admin/auth-status" ||
        path == "/api/admin/login" ||
        path == "/api/admin/setup" ||
        path == "/api/auth/google/url" ||
        path == "/api/auth/google/native" ||
        path == "/api/auth/google/link" ||
        path == "/api/auth/password/send-otp" ||
        path == "/api/auth/password/reset" ||
        path == "/api/blocked-status" ||
        path == "/api/appeal"

    val attachBearer = !isPublicAuthRoute && !currentToken.isNullOrBlank()
    val requestBuilder = originalRequest.newBuilder()
    if (originalRequest.header("Accept") == null) {
      requestBuilder.header("Accept", "application/json")
    }
    // Note: Do NOT attach an Origin header; Worker isOriginAllowed() explicitly allows empty Origin for native apps.
    if (attachBearer) {
      requestBuilder.header("Authorization", "Bearer $currentToken")
    }

    val isDiagRoute =
      path.startsWith("/api/auth/") ||
        path == "/api/me" ||
        path == "/api/login" ||
        path == "/api/register"

    if (isDiagRoute) {
      Log.d(
        TAG,
        "HTTP ${originalRequest.method} $path | isPublic=$isPublicAuthRoute | attachBearer=$attachBearer | hasToken=${!currentToken.isNullOrBlank()} | contentType=${originalRequest.body?.contentType()}",
      )
    }

    val response = chain.proceed(requestBuilder.build())

    val refreshedToken = response.header("X-Refreshed-Token")?.trim()
    if (!refreshedToken.isNullOrBlank() && refreshedToken != currentToken) {
      tokenHolder.token = refreshedToken
      authEventBus.emit(AuthSessionEvent.TokenRefreshed(refreshedToken))
    }

    if (isDiagRoute) {
      Log.d(
        TAG,
        "HTTP ${originalRequest.method} $path -> status=${response.code} | hasRefreshedToken=${!refreshedToken.isNullOrBlank()}",
      )
    }

    if (response.code == 401 && !isPublicAuthRoute && !currentToken.isNullOrBlank()) {
      val bodyStr = response.peekBody(4096).string()
      val msg =
        OcongErrorSanitizer.sanitizeUserVisibleError(
          parseErrorPayload(bodyStr)?.error,
          "Sesi berakhir atau token tidak valid. Silakan login ulang.",
        )
      Log.w(TAG, "HTTP 401 on protected route $path -> sanitizedError=${sanitizeForLog(msg)}")
      authEventBus.emit(AuthSessionEvent.SessionExpired(message = msg, failedToken = currentToken))
    } else if (response.code == 403 && !isPublicAuthRoute) {
      val bodyStr = response.peekBody(4096).string()
      val parsed = parseErrorPayload(bodyStr)
      if (parsed?.blocked == true) {
        authEventBus.emit(
          AuthSessionEvent.AccountBlocked(
            email = parsed.email?.takeIf { it.isNotBlank() },
            reason = parsed.blockedReason.orEmpty(),
            message = parsed.error ?: "Akun diblokir oleh Admin.",
          ),
        )
      }
    }

    return response
  }

  private fun parseErrorPayload(raw: String): ApiErrorResponse? {
    if (raw.isBlank()) return null
    return runCatching { errorAdapter.fromJson(raw) }.getOrNull()
  }

  private fun sanitizeForLog(raw: String): String =
    raw.replace(Regex("[A-Za-z0-9_-]{20,}\\.[A-Za-z0-9_-]{10,}\\.[A-Za-z0-9_-]{10,}"), "<redacted-jwt>")
      .take(180)

  companion object {
    private const val TAG = "AuthInterceptor"
  }
}
