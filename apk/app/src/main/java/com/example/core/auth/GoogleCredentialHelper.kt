package com.example.core.auth

import android.app.Activity
import android.content.Context
import android.content.ContextWrapper
import android.content.pm.PackageManager
import android.os.Build
import android.util.Base64
import android.util.Log
import androidx.credentials.CredentialManager
import androidx.credentials.CredentialOption
import androidx.credentials.CustomCredential
import androidx.credentials.GetCredentialRequest
import androidx.credentials.exceptions.GetCredentialCancellationException
import androidx.credentials.exceptions.GetCredentialException
import androidx.credentials.exceptions.GetCredentialProviderConfigurationException
import androidx.credentials.exceptions.GetCredentialUnsupportedException
import androidx.credentials.exceptions.NoCredentialException
import com.example.core.network.ApiConfig
import com.google.android.libraries.identity.googleid.GetGoogleIdOption
import com.google.android.libraries.identity.googleid.GetSignInWithGoogleOption
import com.google.android.libraries.identity.googleid.GoogleIdTokenCredential
import com.google.android.libraries.identity.googleid.GoogleIdTokenParsingException
import java.security.MessageDigest
import kotlinx.coroutines.CancellationException
import org.json.JSONObject

sealed interface GoogleCredentialPickResult {
  data class Success(
    val idToken: String,
    val email: String? = null,
    val displayName: String? = null,
  ) : GoogleCredentialPickResult

  data object Cancelled : GoogleCredentialPickResult

  data class Unavailable(val message: String) : GoogleCredentialPickResult

  data class Error(val message: String) : GoogleCredentialPickResult
}

internal data class GoogleIdTokenClaimsSnapshot(
  val isAccessToken: Boolean,
  val isThreePartJwt: Boolean,
  val segmentCount: Int,
  val aud: String? = null,
  val azp: String? = null,
  val iss: String? = null,
  val expEpochSeconds: Long? = null,
  val emailVerified: Boolean? = null,
)

object GoogleCredentialHelper {
  private const val TAG = "GoogleCredentialHelper"

  const val ACTUAL_DEBUG_SHA1 = "19:5D:2A:5D:E2:6A:E6:1B:81:93:38:01:21:C8:8A:BC:28:6B:62:78"
  const val ACTUAL_APPLICATION_ID = "com.chatocong"

  /**
   * Resolves the OAuth 2.0 serverClientId required by Credential Manager.
   * Credential Manager MUST receive the Web Client ID so Play Services mints an OIDC ID Token
   * verifiable by the backend (with aud = Web Client ID and azp = Android Client ID).
   */
  internal fun resolveServerClientId(rawClientId: String): String {
    val cleanClientId = rawClientId.trim()
    if (cleanClientId.isBlank()) return ""
    if (cleanClientId == ApiConfig.GOOGLE_ANDROID_CLIENT_ID) {
      Log.w(
        TAG,
        "Android Client ID was passed as serverClientId. Redirecting to GOOGLE_WEB_CLIENT_ID for Credential Manager.",
      )
      return ApiConfig.GOOGLE_WEB_CLIENT_ID
    }
    return cleanClientId
  }

  internal fun inspectGoogleIdToken(idToken: String): GoogleIdTokenClaimsSnapshot {
    val clean = idToken.trim()
    if (clean.isBlank()) {
      return GoogleIdTokenClaimsSnapshot(
        isAccessToken = false,
        isThreePartJwt = false,
        segmentCount = 0,
      )
    }
    if (clean.startsWith("ya29.", ignoreCase = true)) {
      return GoogleIdTokenClaimsSnapshot(
        isAccessToken = true,
        isThreePartJwt = false,
        segmentCount = clean.split('.').size,
      )
    }
    val segments = clean.split('.')
    if (segments.size != 3 || segments.any { it.isBlank() }) {
      return GoogleIdTokenClaimsSnapshot(
        isAccessToken = false,
        isThreePartJwt = false,
        segmentCount = segments.size,
      )
    }

    val payloadJson =
      runCatching {
        val decoded =
          Base64.decode(
            segments[1],
            Base64.URL_SAFE or Base64.NO_WRAP or Base64.NO_PADDING,
          )
        JSONObject(String(decoded, Charsets.UTF_8))
      }.getOrNull()

    val aud = payloadJson?.optString("aud")?.trim()?.takeIf { it.isNotEmpty() }
    val azp = payloadJson?.optString("azp")?.trim()?.takeIf { it.isNotEmpty() }
    val iss = payloadJson?.optString("iss")?.trim()?.takeIf { it.isNotEmpty() }
    val expEpochSeconds =
      payloadJson
        ?.takeIf { it.has("exp") && !it.isNull("exp") }
        ?.optLong("exp", -1L)
        ?.takeIf { it > 0L }

    val emailVerified =
      if (payloadJson != null && payloadJson.has("email_verified") && !payloadJson.isNull("email_verified")) {
        val rawVerified: Any? = payloadJson.opt("email_verified")
        when (rawVerified) {
          null -> null
          is Boolean -> rawVerified
          is String ->
            when (rawVerified.trim().lowercase()) {
              "true" -> true
              "false" -> false
              else -> null
            }
          else -> null
        }
      } else {
        null
      }

    return GoogleIdTokenClaimsSnapshot(
      isAccessToken = false,
      isThreePartJwt = payloadJson != null,
      segmentCount = 3,
      aud = aud,
      azp = azp,
      iss = iss,
      expEpochSeconds = expEpochSeconds,
      emailVerified = emailVerified,
    )
  }

  internal fun validateObtainedIdToken(
    idToken: String,
    expectedServerClientId: String,
    nowEpochSeconds: Long = System.currentTimeMillis() / 1000L,
  ): String? {
    val clean = idToken.trim()
    if (clean.isBlank()) {
      return "Token Google tidak valid. Silakan coba lagi."
    }
    val claims = inspectGoogleIdToken(clean)
    if (claims.isAccessToken) {
      return "Token yang diterima adalah Access Token, bukan Google ID Token. Silakan coba lagi."
    }
    if (!claims.isThreePartJwt) {
      return "Format Google ID Token tidak valid. Silakan coba lagi."
    }

    val validAudiences =
      setOf(expectedServerClientId.trim(), ApiConfig.GOOGLE_WEB_CLIENT_ID, ApiConfig.GOOGLE_ANDROID_CLIENT_ID)
        .filter { it.isNotBlank() }
        .toSet()

    if (claims.aud != null && claims.aud !in validAudiences) {
      return "Audience Google ID Token tidak cocok dengan Client ID aplikasi."
    }
    if (claims.azp != null && claims.azp !in validAudiences) {
      return "Authorized party (azp) Google ID Token tidak cocok dengan aplikasi."
    }
    if (claims.iss != null &&
      claims.iss != "https://accounts.google.com" &&
      claims.iss != "accounts.google.com"
    ) {
      return "Penerbit Google ID Token tidak valid."
    }
    if (claims.expEpochSeconds != null && claims.expEpochSeconds <= nowEpochSeconds) {
      return "Google ID Token sudah kedaluwarsa. Silakan coba lagi."
    }
    if (claims.emailVerified == false) {
      return "Email akun Google belum terverifikasi oleh Google."
    }
    return null
  }

  suspend fun requestGoogleIdToken(
    context: Context,
    serverClientId: String,
  ): GoogleCredentialPickResult {
    val effectiveClientId = resolveServerClientId(serverClientId)
    if (effectiveClientId.isBlank()) {
      return GoogleCredentialPickResult.Unavailable(
        "Login Google belum tersedia saat ini. Silakan masuk dengan email dan password.",
      )
    }

    val activity = context.findActivity()
      ?: return GoogleCredentialPickResult.Unavailable(
        "Pemilih akun Google tidak dapat dibuka di layar ini.",
      )

    val credentialManager = CredentialManager.create(activity)

    // Primary option: GetSignInWithGoogleOption is designed specifically for explicit user button clicks.
    val signInWithGoogleOption = GetSignInWithGoogleOption.Builder(effectiveClientId).build()
    val primaryAttempt =
      executeCredentialRequest(
        credentialManager = credentialManager,
        activity = activity,
        option = signInWithGoogleOption,
        expectedServerClientId = effectiveClientId,
      )

    if (primaryAttempt is AttemptOutcome.Resolved) {
      return primaryAttempt.result
    }

    // Fallback: GetGoogleIdOption (filterByAuthorizedAccounts = false) with Web Client ID as serverClientId.
    val googleIdOption =
      GetGoogleIdOption.Builder()
        .setFilterByAuthorizedAccounts(false)
        .setServerClientId(effectiveClientId)
        .setAutoSelectEnabled(false)
        .build()

    val fallbackAttempt =
      executeCredentialRequest(
        credentialManager = credentialManager,
        activity = activity,
        option = googleIdOption,
        expectedServerClientId = effectiveClientId,
      )

    return when (fallbackAttempt) {
      is AttemptOutcome.Resolved -> fallbackAttempt.result
      is AttemptOutcome.FallbackEligible -> {
        val primaryResult = (primaryAttempt as AttemptOutcome.FallbackEligible).result
        if (primaryResult is GoogleCredentialPickResult.Error) primaryResult else fallbackAttempt.result
      }
    }
  }

  internal fun signingSha1DiagnosticLabel(context: Context? = null): String {
    val buildSha1 = runCatching { com.example.BuildConfig.SIGNING_SHA1 }.getOrNull()?.trim().orEmpty()
    if (buildSha1.isNotBlank()) return buildSha1

    val runtimeSha1 = context?.let(::readAppSigningCertificateSha1)
    if (!runtimeSha1.isNullOrBlank()) return runtimeSha1

    val isDebug = runCatching { com.example.BuildConfig.DEBUG }.getOrDefault(false)
    return if (isDebug) "sertifikat signing Debug APK" else "sertifikat signing Release APK (alias chatocong)"
  }

  @Suppress("DEPRECATION")
  private fun readAppSigningCertificateSha1(context: Context): String? {
    return runCatching {
      val pm = context.packageManager
      val pkgName = context.packageName
      val certBytes: ByteArray? =
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
          val info = pm.getPackageInfo(pkgName, PackageManager.GET_SIGNING_CERTIFICATES)
          info.signingInfo?.apkContentsSigners?.firstOrNull()?.toByteArray()
            ?: info.signingInfo?.signingCertificateHistory?.firstOrNull()?.toByteArray()
        } else {
          val info = pm.getPackageInfo(pkgName, PackageManager.GET_SIGNATURES)
          info.signatures?.firstOrNull()?.toByteArray()
        }
      certBytes?.let { bytes ->
        val digest = MessageDigest.getInstance("SHA-1").digest(bytes)
        digest.joinToString(":") { b -> "%02X".format(b) }
      }
    }.getOrNull()
  }

  internal fun classifyCredentialCancellation(
    errorMessage: CharSequence?,
    cause: Throwable? = null,
    context: Context? = null,
  ): GoogleCredentialPickResult {
    val raw = errorMessage?.toString()?.trim().orEmpty()
    val lower = raw.lowercase()

    if (
      lower.contains("network") ||
        lower.contains("timeout") ||
        lower.contains("unable to resolve") ||
        lower.contains("connection")
    ) {
      return GoogleCredentialPickResult.Error(
        "Koneksi ke layanan Google terganggu. Cek internet kamu lalu coba lagi.",
      )
    }

    if (
      lower.contains("28444") ||
        lower.contains("28434") ||
        lower.contains("developer") ||
        lower.contains("console") ||
        lower.contains("whitelisted") ||
        lower.contains("not configured") ||
        lower.contains("client") ||
        lower.contains("sha") ||
        lower.contains("10:") ||
        lower.contains("matching credential")
    ) {
      val sha1Label = signingSha1DiagnosticLabel(context)
      return GoogleCredentialPickResult.Error(
        "Konfigurasi Google Login Android (OAuth Client ID / SHA-1 $sha1Label / Consent) belum sesuai: $raw",
      )
    }

    if (
      lower.contains("reauth") ||
        lower.contains("sign-in required") ||
        (lower.contains("account") && (lower.contains("fail") || lower.contains("error")))
    ) {
      val sha1Label = signingSha1DiagnosticLabel(context)
      return GoogleCredentialPickResult.Error(
        "Verifikasi akun Google ditolak ($raw). Pastikan SHA-1 APK ($sha1Label) terdaftar pada Android OAuth Client di Google Cloud Console dan akun Gmail terdaftar di Test Users jika status Consent Screen adalah Testing.",
      )
    }

    // Google Play Services returns Activity.RESULT_CANCELED (code 0) when an internal authorization
    // failure occurs (such as SHA-1 mismatch or OAuth consent screen failure after user selects an account).
    // In that case, CredentialManager synthesizes "activity is cancelled by the user.".
    if (
      lower == "activity is cancelled by the user." ||
      lower == "activity is cancelled by the user" ||
      lower.contains("activity is cancelled by the user")
    ) {
      val sha1Label = signingSha1DiagnosticLabel(context)
      return GoogleCredentialPickResult.Error(
        "Otorisasi akun Google gagal diselesaikan oleh Google Play Services. Pastikan SHA-1 APK ($sha1Label) terdaftar di Android Client ID Google Cloud Console dan akun Gmail masuk di Test Users.",
      )
    }

    val isExplicitUserCancel =
      (raw.isBlank() && cause == null) ||
        (
          (
            lower.contains("user cancel") ||
              lower.contains("cancelled by user") ||
              lower.contains("canceled by user") ||
              lower.contains("user dismissed") ||
              lower.contains("16: the user canceled")
          ) &&
            !lower.contains("error") &&
            !lower.contains("failed") &&
            !lower.contains("reauth")
        )

    if (isExplicitUserCancel) {
      return GoogleCredentialPickResult.Cancelled
    }

    val detail = raw.ifBlank { cause?.message?.trim().orEmpty() }.ifBlank { "layanan Google tidak merespons" }
    return GoogleCredentialPickResult.Error(
      "Autentikasi Google gagal diselesaikan ($detail).",
    )
  }

  private sealed interface AttemptOutcome {
    data class Resolved(val result: GoogleCredentialPickResult) : AttemptOutcome

    data class FallbackEligible(val result: GoogleCredentialPickResult) : AttemptOutcome
  }

  private suspend fun executeCredentialRequest(
    credentialManager: CredentialManager,
    activity: Activity,
    option: CredentialOption,
    expectedServerClientId: String,
  ): AttemptOutcome {
    return try {
      val request =
        GetCredentialRequest.Builder()
          .addCredentialOption(option)
          .build()

      val response = credentialManager.getCredential(request = request, context = activity)
      val credential = response.credential

      if (credential is CustomCredential &&
        credential.type == GoogleIdTokenCredential.TYPE_GOOGLE_ID_TOKEN_CREDENTIAL
      ) {
        val googleIdCredential = GoogleIdTokenCredential.createFrom(credential.data)
        val idToken = googleIdCredential.idToken.trim()
        val validationError = validateObtainedIdToken(idToken, expectedServerClientId)
        if (validationError != null) {
          Log.w(TAG, "Stage 1 [AccountPicker]: Rejected invalid Google credential payload")
          AttemptOutcome.Resolved(GoogleCredentialPickResult.Error(validationError))
        } else {
          val claims = inspectGoogleIdToken(idToken)
          Log.d(
            TAG,
            "Stage 1 [AccountPicker]: Google ID Token obtained via ${option::class.java.simpleName} " +
              "(length=${idToken.length}, jwtSegments=${claims.segmentCount}, " +
              "audMatchesWebClient=${claims.aud == ApiConfig.GOOGLE_WEB_CLIENT_ID}, " +
              "audMatchesAndroidClient=${claims.aud == ApiConfig.GOOGLE_ANDROID_CLIENT_ID}, " +
              "hasAzp=${claims.azp != null}, " +
              "azpMatchesAndroidClient=${claims.azp == ApiConfig.GOOGLE_ANDROID_CLIENT_ID}, " +
              "hasEmail=${!googleIdCredential.id.isNullOrBlank()})",
          )
          AttemptOutcome.Resolved(
            GoogleCredentialPickResult.Success(
              idToken = idToken,
              email = googleIdCredential.id,
              displayName = googleIdCredential.displayName,
            ),
          )
        }
      } else {
        AttemptOutcome.Resolved(
          GoogleCredentialPickResult.Error("Jenis kredensial Google tidak dikenali."),
        )
      }
    } catch (e: CancellationException) {
      // Never convert coroutine structured concurrency cancellation into user cancel or Error.
      throw e
    } catch (e: GetCredentialCancellationException) {
      Log.w(
        TAG,
        "GetCredentialCancellationException (${option::class.java.simpleName}): msg='${e.errorMessage}', cause=${e.cause?.javaClass?.simpleName}",
        e,
      )
      val classified = classifyCredentialCancellation(e.errorMessage, e.cause, activity)
      AttemptOutcome.Resolved(classified)
    } catch (e: NoCredentialException) {
      Log.w(TAG, "NoCredentialException (${option::class.java.simpleName}): ${e.errorMessage}")
      AttemptOutcome.FallbackEligible(
        GoogleCredentialPickResult.Unavailable(
          "Pemilih akun Google tidak dapat menampilkan akun di perangkat ini. Pastikan akun Google & kunci layar aktif, lalu coba lagi atau masuk dengan email dan password.",
        ),
      )
    } catch (e: GetCredentialProviderConfigurationException) {
      Log.w(TAG, "ProviderConfigException (${option::class.java.simpleName}): ${e.errorMessage}")
      AttemptOutcome.FallbackEligible(
        GoogleCredentialPickResult.Unavailable(
          "Layanan akun Google tidak tersedia di perangkat ini.",
        ),
      )
    } catch (e: GetCredentialUnsupportedException) {
      Log.w(TAG, "UnsupportedException (${option::class.java.simpleName}): ${e.errorMessage}")
      AttemptOutcome.FallbackEligible(
        GoogleCredentialPickResult.Unavailable(
          "Perangkat ini belum mendukung pemilih akun Google.",
        ),
      )
    } catch (_: GoogleIdTokenParsingException) {
      AttemptOutcome.Resolved(
        GoogleCredentialPickResult.Error("Gagal membaca token akun Google. Silakan coba lagi."),
      )
    } catch (e: GetCredentialException) {
      val detail = e.errorMessage?.toString()?.trim().orEmpty()
      Log.w(TAG, "GetCredentialException (${option::class.java.simpleName}, ${e.type}): $detail", e)
      val classified = classifyCredentialCancellation(detail, e.cause, activity)
      AttemptOutcome.Resolved(classified)
    } catch (e: Throwable) {
      Log.w(TAG, "Unexpected error (${option::class.java.simpleName}): ${e.message}", e)
      AttemptOutcome.Resolved(
        GoogleCredentialPickResult.Error(
          "Terjadi gangguan saat memilih akun Google. Silakan coba lagi.",
        ),
      )
    }
  }

  private tailrec fun Context.findActivity(): Activity? =
    when (this) {
      is Activity -> this
      is ContextWrapper -> baseContext.findActivity()
      else -> null
    }
}
