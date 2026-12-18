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
import org.json.JSONArray
import org.json.JSONObject

sealed interface AgentSseEvent {
  data class Init(val runId: String) : AgentSseEvent

  data class Step(
    val step: Int,
    val title: String,
    val status: String,
    val iterations: Int,
    val maxIterations: Int,
  ) : AgentSseEvent

  data class Log(val ts: Long, val message: String) : AgentSseEvent

  data class Usage(
    val promptTokens: Int,
    val candidateTokens: Int,
    val totalTokens: Int,
    val iterations: Int,
  ) : AgentSseEvent

  data class Plan(
    val goalSummary: String,
    val steps: List<AgentPlanStepDto>,
    val riskNotes: String,
  ) : AgentSseEvent

  data class PatchReady(
    val runId: String,
    val summary: String,
    val warnings: List<String>,
    val patches: List<PatchOperationDto>,
    val plan: AgentPlanDto?,
    val usage: AgentUsageDto?,
    val iterations: Int,
  ) : AgentSseEvent

  data class Done(val ok: Boolean) : AgentSseEvent

  data class Error(val message: String) : AgentSseEvent
}

class AgentSseClient(
  baseClient: OkHttpClient,
  private val moshi: Moshi,
) {
  private val sseClient: OkHttpClient =
    baseClient.newBuilder()
      .readTimeout(0, TimeUnit.SECONDS)
      .writeTimeout(30, TimeUnit.SECONDS)
      .connectTimeout(25, TimeUnit.SECONDS)
      .build()

  private val reqAdapter = moshi.adapter(AgentRunRequest::class.java)

  fun streamAgentRun(requestPayload: AgentRunRequest): Flow<AgentSseEvent> =
    callbackFlow {
      val jsonBody = reqAdapter.toJson(requestPayload)
      val request =
        Request.Builder()
          .url("${ApiConfig.BASE_URL}api/agent/run")
          .post(jsonBody.toRequestBody("application/json; charset=utf-8".toMediaType()))
          .header("Accept", "text/event-stream")
          .header("Cache-Control", "no-cache")
          .build()

      val call = sseClient.newCall(request)
      val job =
        launch(Dispatchers.IO) {
          try {
            call.execute().use { response ->
              if (!response.isSuccessful) {
                val rawErr = runCatching { response.body?.string().orEmpty() }.getOrDefault("")
                val rawMsg = runCatching { JSONObject(rawErr).optString("error") }.getOrNull()
                val msg =
                  OcongErrorSanitizer.sanitizeUserVisibleError(
                    rawMsg,
                    "Agent run gagal (HTTP ${response.code}).",
                  )
                trySend(AgentSseEvent.Error(msg))
                close()
                return@use
              }

              val body = response.body
              if (body == null) {
                trySend(AgentSseEvent.Error("Respons streaming Agent kosong."))
                close()
                return@use
              }

              val source = body.source()
              var currentEvent = ""
              val dataBuffer = StringBuilder()

              suspend fun flushEvent() {
                if (dataBuffer.isNotEmpty()) {
                  val rawData = dataBuffer.toString().trim()
                  dataBuffer.setLength(0)
                  if (rawData.isNotEmpty() && rawData != "[DONE]") {
                    parseAgentSseEvent(currentEvent, rawData)?.let { send(it) }
                  }
                }
                currentEvent = ""
              }

              while (isActive && !source.exhausted()) {
                val line = source.readUtf8Line() ?: break
                when {
                  line.isBlank() -> flushEvent()
                  line.startsWith(":") -> Unit
                  line.startsWith("event:") -> currentEvent = line.removePrefix("event:").trim()
                  line.startsWith("data:") -> {
                    val payloadLine = line.removePrefix("data:").trimStart()
                    if (dataBuffer.isNotEmpty()) dataBuffer.append('\n')
                    dataBuffer.append(payloadLine)
                  }
                }
              }
              flushEvent()
              close()
            }
          } catch (e: IOException) {
            if (!call.isCanceled()) {
              trySend(
                AgentSseEvent.Error(
                  e.message ?: "Koneksi ke Agentic Coding terputus.",
                ),
              )
            }
            close()
          } catch (t: Throwable) {
            if (t is CancellationException) throw t
            if (!call.isCanceled()) {
              trySend(AgentSseEvent.Error(t.message ?: "Terjadi kesalahan pada Agentic Coding."))
            }
            close()
          }
        }

      awaitClose {
        call.cancel()
        job.cancel()
      }
    }

  companion object {
    private fun extractRiskNotes(obj: JSONObject): String {
      val arr = obj.optJSONArray("riskNotes")
      if (arr != null) {
        return (0 until arr.length())
          .mapNotNull { arr.optString(it).trim().takeIf { s -> s.isNotBlank() && s != "null" } }
          .joinToString("\n")
      }
      return obj.optString("riskNotes", "").takeIf { it.isNotBlank() && it != "null" }.orEmpty()
    }

    fun parseAgentSseEvent(eventName: String, rawJson: String): AgentSseEvent? {
      val obj = runCatching { JSONObject(rawJson) }.getOrNull() ?: return null
      val resolvedEvent =
        eventName.trim().lowercase().ifEmpty {
          obj.optString("type", "").trim().lowercase()
        }
      return when (resolvedEvent) {
        "init" -> AgentSseEvent.Init(runId = obj.optString("runId", ""))
        "step" ->
          AgentSseEvent.Step(
            step = obj.optInt("step", 1),
            title = obj.optString("title", "Memproses..."),
            status = obj.optString("status", "running"),
            iterations = obj.optInt("iterations", 0),
            maxIterations = obj.optInt("maxIterations", 10),
          )
        "log" ->
          AgentSseEvent.Log(
            ts = obj.optLong("ts", System.currentTimeMillis()),
            message = obj.optString("msg", "").ifBlank { obj.optString("message", "") },
          )
        "usage" -> {
          val u = obj.optJSONObject("usage")
          AgentSseEvent.Usage(
            promptTokens = u?.optInt("promptTokens", 0) ?: 0,
            candidateTokens = u?.optInt("candidateTokens", 0) ?: 0,
            totalTokens = u?.optInt("totalTokens", 0) ?: 0,
            iterations = obj.optInt("iterations", 0),
          )
        }
        "plan" -> {
          val arr = obj.optJSONArray("plan") ?: JSONArray()
          val steps =
            (0 until arr.length()).mapNotNull { i ->
              val item = arr.optJSONObject(i) ?: return@mapNotNull null
              AgentPlanStepDto(
                file = item.optString("file", ""),
                action = item.optString("action", "modify"),
                description = item.optString("description", ""),
              )
            }
          AgentSseEvent.Plan(
            goalSummary = obj.optString("goalSummary", ""),
            steps = steps,
            riskNotes = extractRiskNotes(obj),
          )
        }
        "patch_ready" -> {
          val warningsArr = obj.optJSONArray("warnings") ?: JSONArray()
          val warnings = (0 until warningsArr.length()).mapNotNull { warningsArr.optString(it).takeIf { s -> s.isNotBlank() } }
          val patchesArr = obj.optJSONArray("patches") ?: JSONArray()
          val patches =
            (0 until patchesArr.length()).mapNotNull { i ->
              val p = patchesArr.optJSONObject(i) ?: return@mapNotNull null
              val after =
                when {
                  p.has("afterContent") && !p.isNull("afterContent") -> p.optString("afterContent")
                  p.has("content") && !p.isNull("content") -> p.optString("content")
                  else -> null
                }
              val before =
                if (p.has("beforeContent") && !p.isNull("beforeContent")) p.optString("beforeContent") else null
              PatchOperationDto(
                action = p.optString("action", "modify"),
                path = p.optString("path", ""),
                newPath = p.optString("newPath").takeIf { it.isNotBlank() && it != "null" },
                content = after,
                afterContent = after,
                beforeContent = before,
                reason = p.optString("reason").takeIf { it.isNotBlank() && it != "null" },
              )
            }
          val planObj = obj.optJSONObject("plan")
          val planDto =
            planObj?.let { po ->
              val stepArr = po.optJSONArray("plan") ?: JSONArray()
              AgentPlanDto(
                goalSummary = po.optString("goalSummary", ""),
                plan =
                  (0 until stepArr.length()).mapNotNull { idx ->
                    val it = stepArr.optJSONObject(idx) ?: return@mapNotNull null
                    AgentPlanStepDto(
                      file = it.optString("file", ""),
                      action = it.optString("action", "modify"),
                      description = it.optString("description", ""),
                    )
                  },
                riskNotes = extractRiskNotes(po),
              )
            }
          val u = obj.optJSONObject("usage")
          val usageDto =
            u?.let {
              AgentUsageDto(
                promptTokens = it.optInt("promptTokens", 0),
                candidateTokens = it.optInt("candidateTokens", 0),
                totalTokens = it.optInt("totalTokens", 0),
              )
            }
          AgentSseEvent.PatchReady(
            runId = obj.optString("runId", ""),
            summary = obj.optString("summary", ""),
            warnings = warnings,
            patches = patches,
            plan = planDto,
            usage = usageDto,
            iterations = obj.optInt("iterations", 0),
          )
        }
        "done" -> AgentSseEvent.Done(ok = obj.optBoolean("ok", true))
        "error" ->
          AgentSseEvent.Error(
            message = obj.optString("error", "").ifBlank { obj.optString("message", "Agent mengalami kendala.") },
          )
        else -> null
      }
    }
  }
}
