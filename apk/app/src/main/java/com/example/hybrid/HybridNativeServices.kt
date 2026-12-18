package com.example.hybrid

import android.Manifest
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.ContentValues
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Environment
import android.provider.MediaStore
import android.provider.OpenableColumns
import android.speech.RecognitionListener
import android.speech.RecognizerIntent
import android.speech.SpeechRecognizer
import android.util.Base64
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import com.example.MainActivity
import com.example.R
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.FileOutputStream
import java.util.Locale
import org.json.JSONObject

object HybridIntentParser {
  fun parse(intent: Intent?): IncomingHybridEvent? {
    if (intent == null) return null
    val action = intent.action.orEmpty()
    if (action == Intent.ACTION_VIEW) {
      val rawUrl = intent.dataString?.trim().orEmpty()
      if (rawUrl.isNotEmpty() && TrustedOriginGuard.isAllowedDeepLink(rawUrl)) {
        return IncomingHybridEvent.DeepLink(rawUrl)
      }
      return null
    }
    if (action == Intent.ACTION_SEND) {
      val subject = intent.getStringExtra(Intent.EXTRA_SUBJECT)?.take(300)
      val text = intent.getStringExtra(Intent.EXTRA_TEXT)?.take(50_000)
      val streamUri = getParcelableExtraCompat(intent, Intent.EXTRA_STREAM)
      val uris = if (streamUri != null) listOf(streamUri) else emptyList()
      if (!subject.isNullOrBlank() || !text.isNullOrBlank() || uris.isNotEmpty()) {
        return IncomingHybridEvent.IncomingShare(subject = subject, text = text, uris = uris)
      }
      return null
    }
    if (action == Intent.ACTION_SEND_MULTIPLE) {
      val subject = intent.getStringExtra(Intent.EXTRA_SUBJECT)?.take(300)
      val text = intent.getStringExtra(Intent.EXTRA_TEXT)?.take(50_000)
      val uris = getParcelableArrayListExtraCompat(intent, Intent.EXTRA_STREAM).take(10)
      if (!subject.isNullOrBlank() || !text.isNullOrBlank() || uris.isNotEmpty()) {
        return IncomingHybridEvent.IncomingShare(subject = subject, text = text, uris = uris)
      }
    }
    return null
  }

  @Suppress("DEPRECATION")
  private fun getParcelableExtraCompat(intent: Intent, key: String): Uri? {
    return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
      intent.getParcelableExtra(key, Uri::class.java)
    } else {
      intent.getParcelableExtra(key)
    }
  }

  @Suppress("DEPRECATION")
  private fun getParcelableArrayListExtraCompat(intent: Intent, key: String): List<Uri> {
    return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
      intent.getParcelableArrayListExtra(key, Uri::class.java).orEmpty()
    } else {
      intent.getParcelableArrayListExtra<Uri>(key).orEmpty()
    }
  }
}

object HybridUriReader {
  fun readAsBridgeFileJson(
    context: Context,
    uri: Uri,
    maxBytes: Int = HybridConfig.MAX_UPLOAD_BASE64_BYTES,
  ): JSONObject? {
    val resolver = context.applicationContext.contentResolver
    var displayName = "attachment"
    var reportedSize = -1L
    runCatching {
      resolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE), null, null, null)?.use { c ->
        if (c.moveToFirst()) {
          val nameIdx = c.getColumnIndex(OpenableColumns.DISPLAY_NAME)
          val sizeIdx = c.getColumnIndex(OpenableColumns.SIZE)
          if (nameIdx >= 0) {
            c.getString(nameIdx)?.takeIf { it.isNotBlank() }?.let { displayName = it }
          }
          if (sizeIdx >= 0 && !c.isNull(sizeIdx)) {
            reportedSize = c.getLong(sizeIdx)
          }
        }
      }
    }
    if (reportedSize > maxBytes.toLong()) return null

    val mimeType =
      resolver.getType(uri)?.takeIf { it.isNotBlank() }
        ?: TrustedOriginGuard.guessMimeType(displayName)

    val bytes =
      runCatching {
        resolver.openInputStream(uri)?.use { input ->
          val out = ByteArrayOutputStream()
          val buf = ByteArray(16 * 1024)
          var total = 0
          while (true) {
            val read = input.read(buf)
            if (read <= 0) break
            total += read
            if (total > maxBytes) return null
            out.write(buf, 0, read)
          }
          out.toByteArray()
        }
      }.getOrNull() ?: return null

    val safeName = TrustedOriginGuard.sanitizeDownloadFileName(displayName, "attachment.bin")
    val b64 = Base64.encodeToString(bytes, Base64.NO_WRAP)
    return JSONObject()
      .put("name", safeName)
      .put("mimeType", mimeType)
      .put("size", bytes.size)
      .put("dataBase64", b64)
  }
}

object HybridDownloadHelper {
  data class SavedDownload(
    val filename: String,
    val size: Int,
    val locationLabel: String,
    val contentUri: String? = null,
  )

  fun saveBase64ToDownloads(
    context: Context,
    rawFilename: String,
    rawMimeType: String?,
    base64Data: String,
  ): Result<SavedDownload> =
    runCatching {
      val cleanB64 = base64Data.substringAfter("base64,", base64Data).trim()
      require(cleanB64.isNotEmpty()) { "Data file kosong." }
      val bytes = Base64.decode(cleanB64, Base64.DEFAULT)
      require(bytes.size <= HybridConfig.MAX_UPLOAD_BASE64_BYTES) {
        "Ukuran file unduhan melebihi batas (16 MB)."
      }
      val filename = TrustedOriginGuard.sanitizeDownloadFileName(rawFilename, "chat-ocong-export.txt")
      val mime =
        rawMimeType?.substringBefore(';')?.trim()?.takeIf { it.isNotBlank() }
          ?: TrustedOriginGuard.guessMimeType(filename)

      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
        val resolver = context.applicationContext.contentResolver
        val values =
          ContentValues().apply {
            put(MediaStore.Downloads.DISPLAY_NAME, filename)
            put(MediaStore.Downloads.MIME_TYPE, mime)
            put(MediaStore.Downloads.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS + "/ChatOcong")
            put(MediaStore.Downloads.IS_PENDING, 1)
          }
        val uri = resolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values)
        if (uri != null) {
          try {
            resolver.openOutputStream(uri)?.use { it.write(bytes) }
              ?: error("Gagal membuka stream tujuan unduhan.")
            values.clear()
            values.put(MediaStore.Downloads.IS_PENDING, 0)
            resolver.update(uri, values, null, null)
          } catch (t: Throwable) {
            runCatching { resolver.delete(uri, null, null) }
            throw t
          }
          return@runCatching SavedDownload(
            filename = filename,
            size = bytes.size,
            locationLabel = "Downloads/ChatOcong/$filename",
            contentUri = uri.toString(),
          )
        }
      }

      val targetDir =
        context.applicationContext.getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS)
          ?: File(context.applicationContext.cacheDir, "downloads")
      targetDir.mkdirs()
      val outFile = File(targetDir, filename)
      FileOutputStream(outFile).use { it.write(bytes) }
      SavedDownload(
        filename = filename,
        size = bytes.size,
        locationLabel = outFile.name,
        contentUri = null,
      )
    }
}

object HybridNotificationHelper {
  const val CHANNEL_GENERAL = "chat_ocong_general"
  const val CHANNEL_UPDATES = "chat_ocong_updates"

  fun ensureChannels(context: Context) {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
    val nm = context.applicationContext.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
    val general =
      NotificationChannel(CHANNEL_GENERAL, "Notifikasi Chat Ocong", NotificationManager.IMPORTANCE_DEFAULT).apply {
        description = "Pemberitahuan umum, tugas selesai, dan unduhan."
      }
    val updates =
      NotificationChannel(CHANNEL_UPDATES, "Pembaruan Aplikasi", NotificationManager.IMPORTANCE_LOW).apply {
        description = "Informasi pembaruan UI dan versi APK Chat Ocong."
      }
    nm.createNotificationChannel(general)
    nm.createNotificationChannel(updates)
  }

  fun hasPermission(context: Context): Boolean {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) {
      return NotificationManagerCompat.from(context).areNotificationsEnabled()
    }
    return ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) ==
      PackageManager.PERMISSION_GRANTED
  }

  fun show(
    context: Context,
    title: String,
    body: String,
    channel: String = "general",
    deepLink: String? = null,
  ): Boolean {
    if (!hasPermission(context)) return false
    ensureChannels(context)
    val channelId = if (channel == "updates") CHANNEL_UPDATES else CHANNEL_GENERAL
    val tapIntent =
      Intent(context.applicationContext, MainActivity::class.java).apply {
        flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
        val cleanLink = deepLink?.trim().orEmpty()
        if (cleanLink.isNotEmpty() && TrustedOriginGuard.isAllowedDeepLink(cleanLink)) {
          action = Intent.ACTION_VIEW
          data = Uri.parse(cleanLink)
        }
      }
    val pendingIntent =
      PendingIntent.getActivity(
        context.applicationContext,
        (System.currentTimeMillis() and 0x7FFF).toInt(),
        tapIntent,
        PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
      )
    val notification =
      NotificationCompat.Builder(context.applicationContext, channelId)
        .setSmallIcon(R.mipmap.ic_launcher)
        .setContentTitle(title.take(120).ifBlank { "Chat Ocong" })
        .setContentText(body.take(500))
        .setStyle(NotificationCompat.BigTextStyle().bigText(body.take(1000)))
        .setPriority(NotificationCompat.PRIORITY_DEFAULT)
        .setAutoCancel(true)
        .setContentIntent(pendingIntent)
        .build()

    return runCatching {
      @Suppress("MissingPermission")
      NotificationManagerCompat.from(context.applicationContext)
        .notify((System.currentTimeMillis() and 0xFFFFFF).toInt(), notification)
      true
    }.getOrDefault(false)
  }
}

class HybridVoiceBridge(
  private val context: Context,
  private val onEmitEvent: (event: String, data: JSONObject) -> Unit,
) {
  private var recognizer: SpeechRecognizer? = null

  fun isAvailable(): Boolean = SpeechRecognizer.isRecognitionAvailable(context.applicationContext)

  fun start(rawLocale: String) {
    if (!isAvailable()) {
      onEmitEvent(
        "voice:error",
        JSONObject().put("code", "UNAVAILABLE").put("message", "Layanan pengenalan suara belum tersedia di perangkat ini."),
      )
      return
    }
    val sr =
      recognizer
        ?: SpeechRecognizer.createSpeechRecognizer(context.applicationContext).also { created ->
          created.setRecognitionListener(
            object : RecognitionListener {
              override fun onReadyForSpeech(params: Bundle?) {
                onEmitEvent("voice:state", JSONObject().put("listening", true))
              }

              override fun onBeginningOfSpeech() = Unit

              override fun onRmsChanged(rmsdB: Float) = Unit

              override fun onBufferReceived(buffer: ByteArray?) = Unit

              override fun onEndOfSpeech() {
                onEmitEvent("voice:state", JSONObject().put("listening", false))
              }

              override fun onError(error: Int) {
                onEmitEvent("voice:state", JSONObject().put("listening", false))
                val code =
                  when (error) {
                    SpeechRecognizer.ERROR_NO_MATCH, SpeechRecognizer.ERROR_CLIENT -> "CANCELLED"
                    SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS -> "PERMISSION_DENIED"
                    else -> "ERROR_$error"
                  }
                val msg =
                  when (error) {
                    SpeechRecognizer.ERROR_NO_MATCH, SpeechRecognizer.ERROR_CLIENT -> ""
                    SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS -> "Izin mikrofon diperlukan untuk input suara."
                    else -> "Gagal mengenali suara (kode $error)."
                  }
                onEmitEvent("voice:error", JSONObject().put("code", code).put("message", msg))
              }

              override fun onResults(results: Bundle?) {
                onEmitEvent("voice:state", JSONObject().put("listening", false))
                val text =
                  results?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)
                    ?.firstOrNull()
                    .orEmpty()
                    .trim()
                onEmitEvent("voice:result", JSONObject().put("text", text))
              }

              override fun onPartialResults(partialResults: Bundle?) {
                val text =
                  partialResults?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)
                    ?.firstOrNull()
                    .orEmpty()
                    .trim()
                if (text.isNotEmpty()) {
                  onEmitEvent("voice:partial", JSONObject().put("text", text))
                }
              }

              override fun onEvent(eventType: Int, params: Bundle?) = Unit
            },
          )
          recognizer = created
        }

    val locale = resolveLocaleTag(rawLocale)
    val intent =
      Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH).apply {
        putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
        putExtra(RecognizerIntent.EXTRA_LANGUAGE, locale)
        putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true)
        putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 1)
      }
    runCatching {
      onEmitEvent("voice:state", JSONObject().put("listening", true))
      sr.startListening(intent)
    }.onFailure { err ->
      onEmitEvent("voice:state", JSONObject().put("listening", false))
      onEmitEvent(
        "voice:error",
        JSONObject().put("code", "START_FAILED").put("message", err.message ?: "Tidak dapat memulai mikrofon."),
      )
    }
  }

  fun stop() {
    runCatching { recognizer?.stopListening() }
    onEmitEvent("voice:state", JSONObject().put("listening", false))
  }

  fun cancel() {
    runCatching { recognizer?.cancel() }
    onEmitEvent("voice:state", JSONObject().put("listening", false))
  }

  fun destroy() {
    runCatching { recognizer?.destroy() }
    recognizer = null
  }

  private fun resolveLocaleTag(raw: String): String {
    val clean = raw.trim().lowercase(Locale.ROOT)
    if (clean.isEmpty() || clean == "automatic" || clean == "auto") return "id-ID"
    return when (clean) {
      "id" -> "id-ID"
      "en" -> "en-US"
      "jv" -> "jv-ID"
      "su" -> "su-ID"
      "ms" -> "ms-MY"
      "ar" -> "ar-SA"
      "ja" -> "ja-JP"
      "ko" -> "ko-KR"
      "zh" -> "zh-CN"
      "es" -> "es-ES"
      "fr" -> "fr-FR"
      "de" -> "de-DE"
      "pt" -> "pt-BR"
      "ru" -> "ru-RU"
      "hi" -> "hi-IN"
      else -> raw.trim().take(16)
    }
  }
}
