package com.example.core.byok

import com.example.core.security.ByokKeyVault
import java.util.concurrent.TimeUnit
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONArray
import org.json.JSONObject

data class ByokFetchModelsResult(
  val models: List<String>,
  val usedFallback: Boolean,
  val warningMessage: String? = null,
)

data class ByokConnectionTestResult(
  val ok: Boolean,
  val statusMessage: String,
  val httpStatus: Int? = null,
)

class ByokClientService(
  baseOkHttpClient: OkHttpClient = OkHttpClient(),
) {
  // Intentionally build an isolated OkHttpClient WITHOUT Chat Ocong auth interceptors
  // so Chat Ocong JWT is never sent to third-party BYOK endpoints.
  private val httpClient: OkHttpClient =
    OkHttpClient.Builder()
      .connectTimeout(15, TimeUnit.SECONDS)
      .readTimeout(25, TimeUnit.SECONDS)
      .writeTimeout(15, TimeUnit.SECONDS)
      .followRedirects(false)
      .followSslRedirects(false)
      .build()

  suspend fun fetchModels(
    provider: ByokProviderSpec,
    apiKey: String,
    customEndpoint: String = "",
  ): Result<ByokFetchModelsResult> =
    withContext(Dispatchers.IO) {
      val cleanKey = apiKey.trim()
      if (cleanKey.isEmpty()) {
        return@withContext Result.failure(IllegalArgumentException("API Key belum diisi."))
      }
      val baseUrl =
        resolveBaseUrl(provider, customEndpoint).getOrElse { err ->
          return@withContext Result.failure(err)
        }

      runCatching {
        val url = "$baseUrl/models"
        val reqBuilder = Request.Builder().url(url).get()
        applyAuthHeaders(reqBuilder, provider.authStyle, cleanKey)

        httpClient.newCall(reqBuilder.build()).execute().use { resp ->
          val bodyText = runCatching { resp.body?.string().orEmpty() }.getOrDefault("")
          if (!resp.isSuccessful) {
            if (resp.code == 401 || resp.code == 403) {
              throw IllegalStateException(
                "Autentikasi ditolak oleh ${provider.displayName} (HTTP ${resp.code}). Periksa API Key kamu.",
              )
            }
            if (resp.code == 404 || resp.code == 405) {
              return@use ByokFetchModelsResult(
                models = provider.curatedModels,
                usedFallback = true,
                warningMessage =
                  "Endpoint ${provider.displayName} tidak menyediakan daftar /models otomatis; menggunakan daftar model kurasi.",
              )
            }
            val msg = extractProviderError(bodyText, cleanKey)
            throw IllegalStateException(
              "Gagal mengambil model dari ${provider.displayName} (HTTP ${resp.code}): $msg",
            )
          }

          val parsed = parseModelsPayload(bodyText, provider.authStyle)
          if (parsed.isEmpty()) {
            ByokFetchModelsResult(
              models = provider.curatedModels,
              usedFallback = true,
              warningMessage =
                "Daftar model dari ${provider.displayName} kosong; menampilkan daftar model kurasi.",
            )
          } else {
            ByokFetchModelsResult(models = parsed, usedFallback = false)
          }
        }
      }.recoverCatching { err ->
        if (err is CancellationException) throw err
        val safeMsg = ByokKeyVault.redactSecrets(err.message ?: "Gagal menghubungi ${provider.displayName}.", listOf(cleanKey))
        if (err is IllegalStateException || err is IllegalArgumentException) {
          throw IllegalStateException(safeMsg)
        }
        throw IllegalStateException("Koneksi ke ${provider.displayName} gagal: $safeMsg")
      }
    }

  suspend fun testConnection(
    provider: ByokProviderSpec,
    apiKey: String,
    modelId: String,
    customEndpoint: String = "",
  ): ByokConnectionTestResult =
    withContext(Dispatchers.IO) {
      val cleanKey = apiKey.trim()
      if (cleanKey.isEmpty()) {
        return@withContext ByokConnectionTestResult(false, "API Key belum diisi.")
      }
      val baseUrl =
        resolveBaseUrl(provider, customEndpoint).getOrElse { err ->
          return@withContext ByokConnectionTestResult(
            false,
            err.message ?: "Endpoint tidak valid.",
          )
        }
      val cleanModel = modelId.trim().ifEmpty { provider.defaultModel }

      try {
        val req = buildTestRequest(provider, baseUrl, cleanKey, cleanModel)
        httpClient.newCall(req).execute().use { resp ->
          val bodyText = runCatching { resp.body?.string().orEmpty() }.getOrDefault("")
          when {
            resp.isSuccessful ->
              ByokConnectionTestResult(
                ok = true,
                statusMessage = "Terhubung ke ${provider.displayName} ($cleanModel).",
                httpStatus = resp.code,
              )
            resp.code == 401 || resp.code == 403 ->
              ByokConnectionTestResult(
                ok = false,
                statusMessage =
                  "Autentikasi ditolak oleh ${provider.displayName} (HTTP ${resp.code}). Periksa API Key.",
                httpStatus = resp.code,
              )
            else -> {
              val detail = extractProviderError(bodyText, cleanKey)
              ByokConnectionTestResult(
                ok = false,
                statusMessage =
                  "Provider ${provider.displayName} merespons HTTP ${resp.code}: $detail",
                httpStatus = resp.code,
              )
            }
          }
        }
      } catch (t: Throwable) {
        if (t is CancellationException) throw t
        val safeMsg = ByokKeyVault.redactSecrets(t.message ?: "Gagal terhubung.", listOf(cleanKey))
        ByokConnectionTestResult(
          ok = false,
          statusMessage = "Gagal terhubung ke ${provider.displayName}: $safeMsg",
        )
      }
    }

  private fun resolveBaseUrl(provider: ByokProviderSpec, customEndpoint: String): Result<String> {
    val candidate =
      if (provider.requiresCustomEndpoint || customEndpoint.isNotBlank()) {
        customEndpoint.trim()
      } else {
        provider.defaultBaseUrl
      }
    return when (val v = ByokUrlValidator.validateCustomEndpoint(candidate)) {
      is ByokUrlValidationResult.Valid -> Result.success(v.normalizedUrl)
      is ByokUrlValidationResult.Invalid -> Result.failure(IllegalArgumentException(v.reason))
    }
  }

  private fun applyAuthHeaders(
    builder: Request.Builder,
    style: ByokAuthStyle,
    apiKey: String,
  ) {
    when (style) {
      ByokAuthStyle.BEARER_OPENAI -> builder.header("Authorization", "Bearer $apiKey")
      ByokAuthStyle.GOOGLE_GEMINI -> builder.header("x-goog-api-key", apiKey)
      ByokAuthStyle.ANTHROPIC_HEADER -> {
        builder.header("x-api-key", apiKey)
        builder.header("anthropic-version", "2023-06-01")
      }
    }
  }

  private fun buildTestRequest(
    provider: ByokProviderSpec,
    baseUrl: String,
    apiKey: String,
    modelId: String,
  ): Request {
    val jsonMedia = "application/json; charset=utf-8".toMediaType()
    return when (provider.authStyle) {
      ByokAuthStyle.GOOGLE_GEMINI -> {
        val safeModel = modelId.removePrefix("models/").trim()
        require(safeModel.isNotEmpty() && safeModel.matches(Regex("^[A-Za-z0-9._:-]+$"))) {
          "Nama model Gemini tidak valid."
        }
        val payload =
          JSONObject().put(
            "contents",
            JSONArray().put(
              JSONObject().put("parts", JSONArray().put(JSONObject().put("text", "ping"))),
            ),
          ).put(
            "generationConfig",
            JSONObject().put("maxOutputTokens", 4),
          )
        Request.Builder()
          .url("$baseUrl/models/$safeModel:generateContent")
          .post(payload.toString().toRequestBody(jsonMedia))
          .apply { applyAuthHeaders(this, provider.authStyle, apiKey) }
          .build()
      }
      ByokAuthStyle.ANTHROPIC_HEADER -> {
        val payload =
          JSONObject()
            .put("model", modelId)
            .put("max_tokens", 8)
            .put(
              "messages",
              JSONArray().put(JSONObject().put("role", "user").put("content", "ping")),
            )
        Request.Builder()
          .url("$baseUrl/messages")
          .post(payload.toString().toRequestBody(jsonMedia))
          .apply { applyAuthHeaders(this, provider.authStyle, apiKey) }
          .build()
      }
      ByokAuthStyle.BEARER_OPENAI -> {
        val payload =
          JSONObject()
            .put("model", modelId)
            .put("max_tokens", 4)
            .put(
              "messages",
              JSONArray().put(JSONObject().put("role", "user").put("content", "ping")),
            )
        Request.Builder()
          .url("$baseUrl/chat/completions")
          .post(payload.toString().toRequestBody(jsonMedia))
          .apply { applyAuthHeaders(this, provider.authStyle, apiKey) }
          .build()
      }
    }
  }

  private fun extractProviderError(bodyText: String, secret: String): String {
    val raw =
      runCatching {
        val obj = JSONObject(bodyText)
        val errObj = obj.optJSONObject("error")
        errObj?.optString("message")?.takeIf { it.isNotBlank() }
          ?: obj.optString("message").takeIf { it.isNotBlank() }
          ?: obj.optString("error").takeIf { it.isNotBlank() }
      }.getOrNull()
        ?: bodyText.trim().take(160).ifEmpty { "Tidak ada detail error." }
    return ByokKeyVault.redactSecrets(raw, listOf(secret)).take(200)
  }

  companion object {
    fun parseModelsPayload(rawJson: String, style: ByokAuthStyle): List<String> {
      val trimmed = rawJson.trim()
      if (trimmed.isEmpty()) return emptyList()
      val ids = linkedSetOf<String>()

      if (trimmed.startsWith("[")) {
        val arr = runCatching { JSONArray(trimmed) }.getOrNull() ?: return emptyList()
        for (i in 0 until arr.length()) {
          val obj = arr.optJSONObject(i)
          val id = obj?.optString("id")?.trim().orEmpty()
          if (id.isNotEmpty()) ids += id
        }
        return ids.toList()
      }

      val obj = runCatching { JSONObject(trimmed) }.getOrNull() ?: return emptyList()
      when (style) {
        ByokAuthStyle.GOOGLE_GEMINI -> {
          val models = obj.optJSONArray("models") ?: JSONArray()
          for (i in 0 until models.length()) {
            val item = models.optJSONObject(i) ?: continue
            val name = item.optString("name", "").trim().removePrefix("models/")
            if (name.isNotEmpty()) ids += name
          }
        }
        ByokAuthStyle.BEARER_OPENAI, ByokAuthStyle.ANTHROPIC_HEADER -> {
          val data = obj.optJSONArray("data") ?: obj.optJSONArray("models") ?: JSONArray()
          for (i in 0 until data.length()) {
            val item = data.optJSONObject(i) ?: continue
            val id = item.optString("id", "").ifBlank { item.optString("name", "") }.trim()
            if (id.isNotEmpty()) ids += id
          }
        }
      }
      return ids.toList()
    }
  }
}
