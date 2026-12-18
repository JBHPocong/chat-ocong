package com.example.core.network

import android.content.Context
import coil.ImageLoader
import coil.disk.DiskCache
import coil.memory.MemoryCache
import java.io.File
import java.util.concurrent.TimeUnit
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull
import okhttp3.Interceptor
import okhttp3.OkHttpClient

object OcongImageLoader {
  fun resolveAttachmentUrl(
    rawUrl: String?,
    baseUrl: String = ApiConfig.BASE_URL,
  ): String? {
    val trimmed = rawUrl?.trim().orEmpty()
    if (trimmed.isEmpty()) return null
    if (trimmed.startsWith("https://", ignoreCase = true) ||
      trimmed.startsWith("http://", ignoreCase = true) ||
      trimmed.startsWith("file://", ignoreCase = true) ||
      trimmed.startsWith("content://", ignoreCase = true)
    ) {
      return trimmed
    }
    if (trimmed.startsWith("data:", ignoreCase = true)) return null
    val normalizedBase = if (baseUrl.endsWith("/")) baseUrl else "$baseUrl/"
    val cleanRel = trimmed.removePrefix("/")
    return "$normalizedBase$cleanRel"
  }

  fun buildSameOriginAuthInterceptor(
    tokenHolder: TokenStoreHolder,
    authEventBus: AuthEventBus,
    baseUrl: String = ApiConfig.BASE_URL,
  ): Interceptor {
    val apiUrl = baseUrl.toHttpUrlOrNull()
    return Interceptor { chain ->
      val original = chain.request()
      val reqUrl = original.url
      val isSameApiHost =
        apiUrl != null &&
          reqUrl.scheme.equals(apiUrl.scheme, ignoreCase = true) &&
          reqUrl.host.equals(apiUrl.host, ignoreCase = true) &&
          reqUrl.port == apiUrl.port
      val token = tokenHolder.token

      val reqBuilder = original.newBuilder()
      if (isSameApiHost && !token.isNullOrBlank() && original.header("Authorization") == null) {
        reqBuilder.header("Authorization", "Bearer $token")
      }

      val response = chain.proceed(reqBuilder.build())

      if (isSameApiHost) {
        val refreshed = response.header("X-Refreshed-Token")?.trim()
        if (!refreshed.isNullOrBlank() && refreshed != token) {
          tokenHolder.token = refreshed
          authEventBus.emit(AuthSessionEvent.TokenRefreshed(refreshed))
        }
        if (response.code == 401 && !token.isNullOrBlank()) {
          authEventBus.emit(
            AuthSessionEvent.SessionExpired(
              message = "Sesi berakhir saat memuat gambar. Silakan login ulang.",
              failedToken = token,
            ),
          )
        }
      }
      response
    }
  }

  fun buildImageOkHttpClient(
    tokenHolder: TokenStoreHolder,
    authEventBus: AuthEventBus,
    baseUrl: String = ApiConfig.BASE_URL,
    extraInterceptor: Interceptor? = null,
  ): OkHttpClient =
    OkHttpClient.Builder()
      .connectTimeout(20, TimeUnit.SECONDS)
      .readTimeout(45, TimeUnit.SECONDS)
      .writeTimeout(30, TimeUnit.SECONDS)
      .followSslRedirects(false)
      .addInterceptor(buildSameOriginAuthInterceptor(tokenHolder, authEventBus, baseUrl))
      .apply {
        if (extraInterceptor != null) {
          addInterceptor(extraInterceptor)
        }
      }
      .build()

  fun createImageLoader(
    context: Context,
    tokenHolder: TokenStoreHolder,
    authEventBus: AuthEventBus,
    baseUrl: String = ApiConfig.BASE_URL,
    extraInterceptor: Interceptor? = null,
  ): ImageLoader {
    val okHttp = buildImageOkHttpClient(tokenHolder, authEventBus, baseUrl, extraInterceptor)
    return ImageLoader.Builder(context.applicationContext)
      .okHttpClient(okHttp)
      .memoryCache {
        MemoryCache.Builder(context.applicationContext)
          .maxSizePercent(0.20)
          .build()
      }
      .diskCache {
        DiskCache.Builder()
          .directory(File(context.applicationContext.cacheDir, "coil_image_cache"))
          .maxSizeBytes(64L * 1024L * 1024L)
          .build()
      }
      .crossfade(true)
      .build()
  }
}
