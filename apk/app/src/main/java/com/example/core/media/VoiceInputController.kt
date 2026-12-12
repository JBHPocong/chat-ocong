package com.example.core.media

import android.Manifest
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Bundle
import android.speech.RecognitionListener
import android.speech.RecognizerIntent
import android.speech.SpeechRecognizer
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.LocalContext
import androidx.core.content.ContextCompat

class VoiceInputState(
  val isListening: Boolean,
  val toggleListening: () -> Unit,
)

@Composable
fun rememberVoiceInputController(
  onTranscriptResult: (String) -> Unit,
  onStatusMessage: (String) -> Unit,
): VoiceInputState {
  val context = LocalContext.current
  val currentOnResult by rememberUpdatedState(onTranscriptResult)
  val currentOnStatus by rememberUpdatedState(onStatusMessage)
  var isListening by remember { mutableStateOf(false) }
  var recognizerRef by remember { mutableStateOf<SpeechRecognizer?>(null) }

  fun stopInternal() {
    runCatching { recognizerRef?.stopListening() }
    isListening = false
  }

  fun startSpeechInternal() {
    if (!SpeechRecognizer.isRecognitionAvailable(context)) {
      currentOnStatus("Layanan pengenalan suara belum tersedia di perangkat ini.")
      isListening = false
      return
    }
    val sr =
      recognizerRef
        ?: SpeechRecognizer.createSpeechRecognizer(context).also { created ->
          created.setRecognitionListener(
            object : RecognitionListener {
              override fun onReadyForSpeech(params: Bundle?) {
                isListening = true
              }

              override fun onBeginningOfSpeech() = Unit

              override fun onRmsChanged(rmsdB: Float) = Unit

              override fun onBufferReceived(buffer: ByteArray?) = Unit

              override fun onEndOfSpeech() {
                isListening = false
              }

              override fun onError(error: Int) {
                isListening = false
                if (error != SpeechRecognizer.ERROR_CLIENT && error != SpeechRecognizer.ERROR_NO_MATCH) {
                  currentOnStatus("Gagal mengenali suara (kode $error).")
                }
              }

              override fun onResults(results: Bundle?) {
                isListening = false
                val matches = results?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)
                val best = matches?.firstOrNull().orEmpty().trim()
                if (best.isNotEmpty()) {
                  currentOnResult(best)
                }
              }

              override fun onPartialResults(partialResults: Bundle?) = Unit

              override fun onEvent(eventType: Int, params: Bundle?) = Unit
            },
          )
          recognizerRef = created
        }

    val intent =
      Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH).apply {
        putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
        putExtra(RecognizerIntent.EXTRA_LANGUAGE, "id-ID")
        putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 1)
      }
    runCatching {
      isListening = true
      sr.startListening(intent)
    }.onFailure { err ->
      isListening = false
      currentOnStatus(err.message ?: "Tidak dapat memulai mikrofon.")
    }
  }

  val permissionLauncher =
    rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
      if (granted) {
        startSpeechInternal()
      } else {
        currentOnStatus("Izin mikrofon diperlukan untuk dikte suara.")
      }
    }

  DisposableEffect(Unit) {
    onDispose {
      runCatching { recognizerRef?.destroy() }
      recognizerRef = null
    }
  }

  return remember(isListening) {
    VoiceInputState(
      isListening = isListening,
      toggleListening = {
        if (isListening) {
          stopInternal()
        } else {
          val granted =
            ContextCompat.checkSelfPermission(context, Manifest.permission.RECORD_AUDIO) ==
              PackageManager.PERMISSION_GRANTED
          if (granted) {
            startSpeechInternal()
          } else {
            permissionLauncher.launch(Manifest.permission.RECORD_AUDIO)
          }
        }
      },
    )
  }
}
