package com.example.core.network

import com.example.BuildConfig
import com.squareup.moshi.Moshi
import com.squareup.moshi.kotlin.reflect.KotlinJsonAdapterFactory
import java.io.IOException
import java.util.concurrent.TimeUnit
import okhttp3.OkHttpClient
import okhttp3.logging.HttpLoggingInterceptor
import retrofit2.HttpException
import retrofit2.Retrofit
import retrofit2.converter.moshi.MoshiConverterFactory

sealed interface ApiCallException {
  data class Blocked(
    val message: String,
    val reason: String,
    val email: String? = null,
  ) : ApiCallException

  data class SetupRequired(
    val message: String,
  ) : ApiCallException

  data class RateLimited(
    val message: String,
    val retryAfterSeconds: Int?,
  ) : ApiCallException

  data class HttpError(
    val code: Int,
    val message: String,
  ) : ApiCallException

  data class NetworkError(
    val message: String,
  ) : ApiCallException
}

class NetworkClient(
  val tokenHolder: TokenStoreHolder = TokenStoreHolder(),
  val authEventBus: AuthEventBus = AuthEventBus(),
  baseUrl: String = ApiConfig.BASE_URL,
  extraInterceptor: okhttp3.Interceptor? = null,
) {
  val moshi: Moshi = Moshi.Builder().addLast(KotlinJsonAdapterFactory()).build()

  private val errorAdapter = moshi.adapter(ApiErrorResponse::class.java)

  val okHttpClient: OkHttpClient =
    OkHttpClient.Builder()
      .connectTimeout(25, TimeUnit.SECONDS)
      .readTimeout(90, TimeUnit.SECONDS)
      .writeTimeout(90, TimeUnit.SECONDS)
      .followSslRedirects(false)
      .addInterceptor(AuthInterceptor(tokenHolder, authEventBus, moshi, baseUrl))
      .apply {
        if (extraInterceptor != null) {
          addInterceptor(extraInterceptor)
        }
        if (BuildConfig.DEBUG) {
          addInterceptor(
            HttpLoggingInterceptor().apply { level = HttpLoggingInterceptor.Level.BASIC },
          )
        }
      }
      .build()

  private val retrofit: Retrofit =
    Retrofit.Builder()
      .baseUrl(baseUrl)
      .client(okHttpClient)
      .addConverterFactory(MoshiConverterFactory.create(moshi))
      .build()

  val api: ChatOcongApi = retrofit.create(ChatOcongApi::class.java)

  fun classifyError(throwable: Throwable): ApiCallException {
    return when (throwable) {
      is HttpException -> {
        val code = throwable.code()
        val rawBody =
          runCatching { throwable.response()?.errorBody()?.string().orEmpty() }.getOrDefault("")
        val parsed = runCatching { errorAdapter.fromJson(rawBody) }.getOrNull()
        val fallback =
          if (code == 401) "Sesi login berakhir atau token tidak valid. Silakan login ulang."
          else "Permintaan gagal (HTTP $code)."
        val msg =
          parsed?.error?.takeIf { it.isNotBlank() }?.let {
            OcongErrorSanitizer.sanitizeUserVisibleError(it, fallback)
          } ?: fallback
        when {
          code == 403 && parsed?.blocked == true ->
            ApiCallException.Blocked(
              message = msg,
              reason = parsed.blockedReason.orEmpty(),
              email = parsed.email?.takeIf { it.isNotBlank() },
            )
          code == 403 && parsed?.setupRequired == true ->
            ApiCallException.SetupRequired(message = msg)
          code == 429 ->
            ApiCallException.RateLimited(
              message = msg,
              retryAfterSeconds = parsed?.retryAfterSeconds,
            )
          else -> ApiCallException.HttpError(code = code, message = msg)
        }
      }
      is IOException ->
        ApiCallException.NetworkError(
          "Tidak bisa terhubung ke server Chat Ocong. Cek koneksi internet kamu atau gunakan Local Project.",
        )
      else ->
        ApiCallException.HttpError(
          code = -1,
          message = throwable.message ?: "Terjadi kesalahan tidak terduga.",
        )
    }
  }
}
