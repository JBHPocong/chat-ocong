package com.example.core.network

import com.squareup.moshi.Moshi
import java.io.IOException
import java.util.concurrent.TimeUnit
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.channels.awaitClose
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.callbackFlow
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody

sealed interface ChatStreamEvent {
  data class Meta(
    val conversationId: String,
    val userMessageId: String?,
    val assistantMessageId: String,
    val temporary: Boolean,
    val provider: String,
    val autoExpandSources: Boolean = false,
  ) : ChatStreamEvent

  data class Chunk(val text: String) : ChatStreamEvent

  data class Status(val text: String) : ChatStreamEvent

  data class Sources(
    val sources: List<GroundingSourceDto>,
    val queries: List<String>,
  ) : ChatStreamEvent

  data class Done(
    val conversationId: String,
    val assistantMessageId: String,
    val fixedCode: String,
    val originalCode: String,
    val sources: List<GroundingSourceDto>,
    val queries: List<String>,
    val provider: String,
    val plan: String?,
    val warning: String,
    val autoExpandSources: Boolean = false,
  ) : ChatStreamEvent

  data class Error(
    val message: String,
    val isBlocked: Boolean = false,
    val blockedReason: String = "",
    val isUpgradeRequired: Boolean = false,
  ) : ChatStreamEvent
}

object SseLineParser {
  fun parseDataLine(
    rawLine: String,
    moshi: Moshi,
  ): ChatStreamEvent? {
    val line = rawLine.trim()
    if (!line.startsWith("data:")) return null
    val payload = line.removePrefix("data:").trim()
    if (payload.isEmpty() || payload == "[DONE]") return null

    val adapter = moshi.adapter(SseEventPayload::class.java)
    val evt = runCatching { adapter.fromJson(payload) }.getOrNull() ?: return null
    return when (evt.type) {
      "meta" ->
        ChatStreamEvent.Meta(
          conversationId = evt.conversationId.orEmpty(),
          userMessageId = evt.userMessageId,
          assistantMessageId = evt.assistantMessageId.orEmpty(),
          temporary = evt.temporary ?: false,
          provider = evt.provider ?: "groq",
          autoExpandSources = evt.autoExpandSources == true,
        )
      "chunk" -> {
        val text = evt.text.orEmpty()
        if (text.isEmpty()) null else ChatStreamEvent.Chunk(text)
      }
      "status" -> {
        val label = (evt.text ?: evt.message).orEmpty().trim()
        if (label.isEmpty()) null else ChatStreamEvent.Status(label)
      }
      "sources" ->
        ChatStreamEvent.Sources(
          sources = evt.sources.orEmpty(),
          queries = evt.queries.orEmpty(),
        )
      "done" ->
        ChatStreamEvent.Done(
          conversationId = evt.conversationId.orEmpty(),
          assistantMessageId = evt.assistantMessageId.orEmpty(),
          fixedCode = evt.fixedCode.orEmpty(),
          originalCode = evt.originalCode.orEmpty(),
          sources = evt.sources.orEmpty(),
          queries = evt.queries.orEmpty(),
          provider = evt.provider ?: "groq",
          plan = evt.plan,
          warning = evt.warning.orEmpty(),
          autoExpandSources = evt.autoExpandSources == true,
        )
      "error" ->
        ChatStreamEvent.Error(
          message =
            OcongErrorSanitizer.sanitizeUserVisibleError(
              evt.error,
              "Terjadi gangguan saat streaming.",
            ),
        )
      else -> null
    }
  }
}

class ChatSseClient(
  baseOkHttpClient: OkHttpClient,
  private val moshi: Moshi,
) {
  private val streamingClient: OkHttpClient =
    baseOkHttpClient
      .newBuilder()
      .connectTimeout(25, TimeUnit.SECONDS)
      .readTimeout(0, TimeUnit.SECONDS)
      .writeTimeout(90, TimeUnit.SECONDS)
      .build()

  private val requestAdapter = moshi.adapter(ChatStreamRequest::class.java)
  private val errorAdapter = moshi.adapter(ApiErrorResponse::class.java)

  fun streamChat(body: ChatStreamRequest): Flow<ChatStreamEvent> = callbackFlow {
    val json = requestAdapter.toJson(body)
    val request =
      Request.Builder()
        .url("${ApiConfig.BASE_URL}api/chat")
        .post(json.toRequestBody("application/json; charset=utf-8".toMediaType()))
        .header("Accept", "text/event-stream")
        .build()

    val call = streamingClient.newCall(request)

    val job =
      launch(Dispatchers.IO) {
        var streamOpened = false
        var receivedAnyEvent = false
        try {
          call.execute().use { response ->
            if (!response.isSuccessful) {
              val rawErr = runCatching { response.body?.string().orEmpty() }.getOrDefault("")
              val parsed = runCatching { errorAdapter.fromJson(rawErr) }.getOrNull()
              val fallback =
                if (response.code == 401) {
                  "Sesi login berakhir atau token tidak valid. Silakan login ulang."
                } else {
                  "Gagal mengirim pesan (${response.code})."
                }
              val msg =
                parsed?.error?.takeIf { it.isNotBlank() }?.let {
                  OcongErrorSanitizer.sanitizeUserVisibleError(it, fallback)
                } ?: fallback
              val blocked = response.code == 403 && parsed?.blocked == true
              val upgrade = response.code == 403 && !blocked
              trySend(
                ChatStreamEvent.Error(
                  message = msg,
                  isBlocked = blocked,
                  blockedReason = parsed?.blockedReason.orEmpty(),
                  isUpgradeRequired = upgrade,
                ),
              )
              close()
              return@use
            }

            val source = response.body?.source()
            if (source == null) {
              trySend(ChatStreamEvent.Error("Stream respons kosong dari server."))
              close()
              return@use
            }

            streamOpened = true
            while (isActive && !source.exhausted()) {
              val line = source.readUtf8Line() ?: break
              val event = SseLineParser.parseDataLine(line, moshi)
              if (event != null) {
                receivedAnyEvent = true
                trySend(event)
              }
            }
            close()
          }
        } catch (e: IOException) {
          if (call.isCanceled()) {
            close()
          } else {
            val errMsg =
              when {
                !streamOpened -> "Gagal terhubung ke server AI. Cek jaringan lalu coba lagi."
                receivedAnyEvent -> "Koneksi streaming terputus di tengah respons. Output parsial dipertahankan."
                else -> "Koneksi streaming terputus sebelum respons diterima. Cek jaringan lalu coba lagi."
              }
            trySend(ChatStreamEvent.Error(message = errMsg))
            close()
          }
        } catch (e: Throwable) {
          if (e is CancellationException) throw e
          trySend(ChatStreamEvent.Error(e.message ?: "Terjadi kesalahan saat streaming."))
          close()
        }
      }

    awaitClose {
      call.cancel()
      job.cancel()
    }
  }
}
