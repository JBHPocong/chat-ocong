package com.example.ui.chat

import android.Manifest
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.provider.MediaStore
import androidx.activity.compose.BackHandler
import androidx.camera.core.Camera
import androidx.camera.core.CameraSelector
import androidx.camera.core.ImageCapture
import androidx.camera.core.ImageCaptureException
import androidx.camera.core.Preview
import androidx.camera.lifecycle.ProcessCameraProvider
import androidx.camera.video.FallbackStrategy
import androidx.camera.video.FileOutputOptions
import androidx.camera.video.Quality
import androidx.camera.video.QualitySelector
import androidx.camera.video.Recorder
import androidx.camera.video.Recording
import androidx.camera.video.VideoCapture
import androidx.camera.video.VideoRecordEvent
import androidx.camera.view.PreviewView
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.CameraAlt
import androidx.compose.material.icons.filled.Cameraswitch
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.ErrorOutline
import androidx.compose.material.icons.filled.FiberManualRecord
import androidx.compose.material.icons.filled.FlashAuto
import androidx.compose.material.icons.filled.FlashOff
import androidx.compose.material.icons.filled.FlashOn
import androidx.compose.material.icons.filled.OpenInNew
import androidx.compose.material.icons.filled.Stop
import androidx.compose.material.icons.filled.Videocam
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import androidx.core.content.ContextCompat
import androidx.lifecycle.compose.LocalLifecycleOwner
import com.example.core.media.MediaAttachmentHelper
import com.example.ui.theme.LocalOcongColors
import java.util.concurrent.Executors

enum class CameraCaptureKind {
  PHOTO,
  VIDEO,
}

/**
 * Pure implicit camera Intent with NO hardcoded ROM camera package name.
 */
fun buildImplicitCameraIntent(isVideo: Boolean): Intent =
  Intent(if (isVideo) MediaStore.ACTION_VIDEO_CAPTURE else MediaStore.ACTION_IMAGE_CAPTURE)

fun resolveExternalCameraActivity(context: Context, isVideo: Boolean): ComponentName? =
  runCatching {
    buildImplicitCameraIntent(isVideo).resolveActivity(context.packageManager)
  }.getOrNull()

@Composable
fun CameraXCaptureDialog(
  initialKind: CameraCaptureKind,
  canLaunchExternalCamera: Boolean,
  onSwitchToExternalCamera: (CameraCaptureKind) -> Unit,
  onMediaCaptured: (Uri) -> Unit,
  onError: (String) -> Unit,
  onDismiss: () -> Unit,
) {
  val context = LocalContext.current
  val lifecycleOwner = LocalLifecycleOwner.current
  val ocongColors = LocalOcongColors.current
  val mainExecutor = remember(context) { ContextCompat.getMainExecutor(context) }
  val cameraExecutor = remember { Executors.newSingleThreadExecutor() }

  var captureKind by remember(initialKind) { mutableStateOf(initialKind) }
  var lensFacing by remember { mutableIntStateOf(CameraSelector.LENS_FACING_BACK) }
  var flashMode by remember { mutableIntStateOf(ImageCapture.FLASH_MODE_AUTO) }
  var hasBackCamera by remember { mutableStateOf(true) }
  var hasFrontCamera by remember { mutableStateOf(false) }
  var hasFlashUnit by remember { mutableStateOf(false) }
  var cameraError by remember { mutableStateOf<String?>(null) }
  var isInitializing by remember { mutableStateOf(true) }
  var isCapturing by remember { mutableStateOf(false) }
  var isRecording by remember { mutableStateOf(false) }
  var recordingSeconds by remember { mutableIntStateOf(0) }
  var retryNonce by remember { mutableIntStateOf(0) }

  var cameraProvider by remember { mutableStateOf<ProcessCameraProvider?>(null) }
  var boundCamera by remember { mutableStateOf<Camera?>(null) }
  var imageCapture by remember { mutableStateOf<ImageCapture?>(null) }
  var videoCapture by remember { mutableStateOf<VideoCapture<Recorder>?>(null) }
  var activeRecording by remember { mutableStateOf<Recording?>(null) }

  val previewView = remember(context) {
    PreviewView(context).apply {
      implementationMode = PreviewView.ImplementationMode.COMPATIBLE
      scaleType = PreviewView.ScaleType.FILL_CENTER
    }
  }

  DisposableEffect(Unit) {
    onDispose {
      runCatching { activeRecording?.stop() }
      runCatching { cameraProvider?.unbindAll() }
      cameraExecutor.shutdownNow()
    }
  }

  LaunchedEffect(retryNonce) {
    isInitializing = true
    cameraError = null
    runCatching {
      val future = ProcessCameraProvider.getInstance(context)
      future.addListener(
        {
          runCatching {
            val provider = future.get()
            cameraProvider = provider
            hasBackCamera = provider.hasCamera(CameraSelector.DEFAULT_BACK_CAMERA)
            hasFrontCamera = provider.hasCamera(CameraSelector.DEFAULT_FRONT_CAMERA)
            if (!hasBackCamera && hasFrontCamera) {
              lensFacing = CameraSelector.LENS_FACING_FRONT
            } else if (!hasBackCamera && !hasFrontCamera) {
              cameraError = "Tidak ada sensor kamera yang tersedia di perangkat ini."
            }
            isInitializing = false
          }.onFailure { err ->
            isInitializing = false
            cameraError = err.message ?: "Gagal menginisialisasi hardware kamera."
          }
        },
        mainExecutor,
      )
    }.onFailure { err ->
      isInitializing = false
      cameraError = err.message ?: "CameraX tidak dapat dimulai di perangkat ini."
    }
  }

  LaunchedEffect(cameraProvider, previewView, lensFacing, captureKind, retryNonce) {
    val provider = cameraProvider ?: return@LaunchedEffect
    if (!hasBackCamera && !hasFrontCamera) return@LaunchedEffect
    if (isRecording) return@LaunchedEffect

    runCatching {
      val selector = CameraSelector.Builder().requireLensFacing(lensFacing).build()
      val previewUseCase = Preview.Builder().build().also {
        it.surfaceProvider = previewView.surfaceProvider
      }
      val imageUseCase =
        ImageCapture.Builder()
          .setCaptureMode(ImageCapture.CAPTURE_MODE_MINIMIZE_LATENCY)
          .setFlashMode(flashMode)
          .build()
      val recorder =
        Recorder.Builder()
          .setQualitySelector(
            QualitySelector.from(
              Quality.HD,
              FallbackStrategy.lowerQualityOrHigherThan(Quality.SD),
            ),
          )
          .build()
      val videoUseCase = VideoCapture.withOutput(recorder)

      provider.unbindAll()
      val camera =
        try {
          provider.bindToLifecycle(
            lifecycleOwner,
            selector,
            previewUseCase,
            imageUseCase,
            videoUseCase,
          )
        } catch (_: Throwable) {
          // Some custom ROM / Camera2 HAL hardware rejects 3 simultaneous streams
          provider.unbindAll()
          if (captureKind == CameraCaptureKind.PHOTO) {
            provider.bindToLifecycle(lifecycleOwner, selector, previewUseCase, imageUseCase)
          } else {
            provider.bindToLifecycle(lifecycleOwner, selector, previewUseCase, videoUseCase)
          }
        }

      boundCamera = camera
      imageCapture = imageUseCase
      videoCapture = videoUseCase
      hasFlashUnit = camera.cameraInfo.hasFlashUnit()
      cameraError = null
    }.onFailure { err ->
      cameraError = err.message ?: "Gagal membuka sesi kamera."
    }
  }

  LaunchedEffect(flashMode, imageCapture, boundCamera, captureKind) {
    imageCapture?.flashMode = flashMode
    val cam = boundCamera
    if (cam != null && cam.cameraInfo.hasFlashUnit()) {
      val enableTorch = captureKind == CameraCaptureKind.VIDEO && flashMode == ImageCapture.FLASH_MODE_ON
      runCatching { cam.cameraControl.enableTorch(enableTorch) }
    }
  }

  fun closeSafely() {
    if (isRecording) {
      runCatching { activeRecording?.stop() }
      activeRecording = null
      isRecording = false
    }
    onDismiss()
  }

  fun capturePhotoNow() {
    val capture = imageCapture
    if (capture == null) {
      onError("Kamera foto belum siap. Tunggu sebentar lalu coba lagi.")
      return
    }
    if (isCapturing || isRecording) return
    val file = MediaAttachmentHelper.createTempCaptureFile(context, isVideo = false)
    val outputOptions = ImageCapture.OutputFileOptions.Builder(file).build()
    isCapturing = true

    capture.takePicture(
      outputOptions,
      cameraExecutor,
      object : ImageCapture.OnImageSavedCallback {
        override fun onImageSaved(outputFileResults: ImageCapture.OutputFileResults) {
          mainExecutor.execute {
            isCapturing = false
            if (file.exists() && file.length() > 0L) {
              val uri = MediaAttachmentHelper.getUriForTempFile(context, file)
              onMediaCaptured(uri)
            } else {
              file.delete()
              onError("Hasil foto kosong. Silakan ambil ulang.")
            }
          }
        }

        override fun onError(exception: ImageCaptureException) {
          mainExecutor.execute {
            file.delete()
            isCapturing = false
            onError("Gagal mengambil foto: ${exception.message ?: "Kesalahan kamera"}")
          }
        }
      },
    )
  }

  fun toggleVideoRecordingNow() {
    if (isRecording) {
      runCatching { activeRecording?.stop() }
      return
    }
    val vc = videoCapture
    if (vc == null) {
      onError("Kamera video belum siap.")
      return
    }
    val file = MediaAttachmentHelper.createTempCaptureFile(context, isVideo = true)
    val fileOutput = FileOutputOptions.Builder(file).build()
    val hasAudio =
      ContextCompat.checkSelfPermission(context, Manifest.permission.RECORD_AUDIO) ==
        PackageManager.PERMISSION_GRANTED

    runCatching {
      var pending = vc.output.prepareRecording(context, fileOutput)
      if (hasAudio) {
        pending = pending.withAudioEnabled()
      }
      recordingSeconds = 0
      activeRecording =
        pending.start(mainExecutor) { event ->
          when (event) {
            is VideoRecordEvent.Start -> {
              isRecording = true
            }
            is VideoRecordEvent.Status -> {
              val secs = (event.recordingStats.recordedDurationNanos / 1_000_000_000L).toInt()
              recordingSeconds = secs
            }
            is VideoRecordEvent.Finalize -> {
              isRecording = false
              activeRecording = null
              if (!event.hasError() && file.exists() && file.length() > 0L) {
                val uri = MediaAttachmentHelper.getUriForTempFile(context, file)
                onMediaCaptured(uri)
              } else {
                file.delete()
                if (event.error != VideoRecordEvent.Finalize.ERROR_NONE) {
                  onError("Gagal merekam video (kode ${event.error}).")
                }
              }
            }
          }
        }
    }.onFailure { err ->
      file.delete()
      isRecording = false
      activeRecording = null
      onError("Gagal memulai rekaman video: ${err.message ?: "Kesalahan perekaman"}")
    }
  }

  Dialog(
    onDismissRequest = { closeSafely() },
    properties = DialogProperties(usePlatformDefaultWidth = false, decorFitsSystemWindows = false),
  ) {
    BackHandler { closeSafely() }

    BoxWithConstraints(
      modifier =
        Modifier
          .fillMaxSize()
          .background(Color.Black)
          .safeDrawingPadding()
          .testTag("camerax_capture_dialog"),
    ) {
      val isLandscape = maxWidth > maxHeight

      if (cameraError == null) {
        AndroidView(
          factory = { previewView },
          modifier = Modifier.fillMaxSize().testTag("camerax_preview_view"),
        )
      }

      if (cameraError != null) {
        Box(
          modifier = Modifier.fillMaxSize().padding(24.dp),
          contentAlignment = Alignment.Center,
        ) {
          Surface(
            shape = RoundedCornerShape(18.dp),
            color = ocongColors.bgElevated,
            border = BorderStroke(1.dp, ocongColors.border),
            modifier = Modifier.fillMaxWidth().testTag("camerax_error_card"),
          ) {
            Column(
              modifier = Modifier.padding(20.dp),
              horizontalAlignment = Alignment.CenterHorizontally,
              verticalArrangement = Arrangement.spacedBy(12.dp),
            ) {
              Icon(
                Icons.Filled.ErrorOutline,
                contentDescription = null,
                tint = ocongColors.danger,
                modifier = Modifier.size(36.dp),
              )
              Text(
                text = "Kamera Tidak Dapat Diakses",
                style = MaterialTheme.typography.titleMedium,
                fontWeight = FontWeight.Bold,
                color = ocongColors.textPrimary,
                textAlign = TextAlign.Center,
              )
              Text(
                text = cameraError.orEmpty(),
                style = MaterialTheme.typography.bodySmall,
                color = ocongColors.textSecondary,
                textAlign = TextAlign.Center,
              )
              Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                OutlinedButton(
                  onClick = { closeSafely() },
                  modifier = Modifier.heightIn(min = 48.dp),
                ) {
                  Text("Tutup")
                }
                Button(
                  onClick = { retryNonce += 1 },
                  modifier = Modifier.heightIn(min = 48.dp),
                ) {
                  Text("Coba Lagi")
                }
              }
            }
          }
        }
      } else if (isInitializing) {
        Box(modifier = Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
          CircularProgressIndicator(color = ocongColors.accent)
        }
      }

      // Adaptive Controls HUD
      if (isLandscape) {
        // Landscape: Top-left close/status, Right vertical action rail
        Row(
          modifier = Modifier.fillMaxSize().padding(12.dp),
          horizontalArrangement = Arrangement.SpaceBetween,
          verticalAlignment = Alignment.CenterVertically,
        ) {
          Column(
            modifier = Modifier.fillMaxHeight(),
            verticalArrangement = Arrangement.SpaceBetween,
            horizontalAlignment = Alignment.Start,
          ) {
            Row(
              horizontalArrangement = Arrangement.spacedBy(8.dp),
              verticalAlignment = Alignment.CenterVertically,
            ) {
              CameraHudIconButton(
                icon = Icons.Filled.Close,
                contentDescription = "Tutup kamera",
                tag = "camerax_close_button",
                onClick = { closeSafely() },
              )
              if (hasFlashUnit) {
                CameraHudIconButton(
                  icon = flashIconFor(flashMode),
                  contentDescription = "Mode flash",
                  tag = "camerax_flash_button",
                  onClick = { flashMode = nextFlashMode(flashMode) },
                )
              }
              if (hasBackCamera && hasFrontCamera && !isRecording) {
                CameraHudIconButton(
                  icon = Icons.Filled.Cameraswitch,
                  contentDescription = "Ganti kamera depan atau belakang",
                  tag = "camerax_flip_button",
                  onClick = {
                    lensFacing =
                      if (lensFacing == CameraSelector.LENS_FACING_BACK) CameraSelector.LENS_FACING_FRONT
                      else CameraSelector.LENS_FACING_BACK
                  },
                )
              }
            }

            if (isRecording) {
              RecordingTimerBadge(seconds = recordingSeconds)
            } else if (canLaunchExternalCamera) {
              Surface(
                onClick = {
                  closeSafely()
                  onSwitchToExternalCamera(captureKind)
                },
                shape = RoundedCornerShape(999.dp),
                color = Color.Black.copy(alpha = 0.6f),
                border = BorderStroke(1.dp, Color.White.copy(alpha = 0.25f)),
                modifier = Modifier.heightIn(min = 48.dp).testTag("camerax_external_fallback_button"),
              ) {
                Row(
                  modifier = Modifier.padding(horizontal = 12.dp, vertical = 8.dp),
                  verticalAlignment = Alignment.CenterVertically,
                  horizontalArrangement = Arrangement.spacedBy(6.dp),
                ) {
                  Icon(Icons.Filled.OpenInNew, contentDescription = null, tint = Color.White, modifier = Modifier.size(16.dp))
                  Text("Kamera Sistem", style = MaterialTheme.typography.labelMedium, color = Color.White)
                }
              }
            }
          }

          Column(
            modifier = Modifier.fillMaxHeight(),
            verticalArrangement = Arrangement.Center,
            horizontalAlignment = Alignment.CenterHorizontally,
          ) {
            CameraModeToggleRow(
              captureKind = captureKind,
              enabled = !isRecording && !isCapturing,
              onSelect = { captureKind = it },
            )
            Spacer(modifier = Modifier.height(14.dp))
            CameraShutterButton(
              captureKind = captureKind,
              isRecording = isRecording,
              isBusy = isCapturing || cameraError != null,
              onClick = {
                if (captureKind == CameraCaptureKind.PHOTO) capturePhotoNow()
                else toggleVideoRecordingNow()
              },
            )
          }
        }
      } else {
        // Portrait: Top bar + Bottom shutter bar
        Column(
          modifier = Modifier.fillMaxSize().padding(14.dp),
          verticalArrangement = Arrangement.SpaceBetween,
        ) {
          Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically,
          ) {
            CameraHudIconButton(
              icon = Icons.Filled.Close,
              contentDescription = "Tutup kamera",
              tag = "camerax_close_button",
              onClick = { closeSafely() },
            )

            Row(
              horizontalArrangement = Arrangement.spacedBy(8.dp),
              verticalAlignment = Alignment.CenterVertically,
            ) {
              if (isRecording) {
                RecordingTimerBadge(seconds = recordingSeconds)
              } else if (canLaunchExternalCamera) {
                Surface(
                  onClick = {
                    closeSafely()
                    onSwitchToExternalCamera(captureKind)
                  },
                  shape = RoundedCornerShape(999.dp),
                  color = Color.Black.copy(alpha = 0.6f),
                  border = BorderStroke(1.dp, Color.White.copy(alpha = 0.25f)),
                  modifier = Modifier.heightIn(min = 48.dp).testTag("camerax_external_fallback_button"),
                ) {
                  Row(
                    modifier = Modifier.padding(horizontal = 12.dp, vertical = 8.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(5.dp),
                  ) {
                    Icon(Icons.Filled.OpenInNew, contentDescription = null, tint = Color.White, modifier = Modifier.size(16.dp))
                    Text("Sistem", style = MaterialTheme.typography.labelMedium, color = Color.White)
                  }
                }
              }
              if (hasFlashUnit) {
                CameraHudIconButton(
                  icon = flashIconFor(flashMode),
                  contentDescription = "Mode flash",
                  tag = "camerax_flash_button",
                  onClick = { flashMode = nextFlashMode(flashMode) },
                )
              }
              if (hasBackCamera && hasFrontCamera && !isRecording) {
                CameraHudIconButton(
                  icon = Icons.Filled.Cameraswitch,
                  contentDescription = "Ganti kamera depan atau belakang",
                  tag = "camerax_flip_button",
                  onClick = {
                    lensFacing =
                      if (lensFacing == CameraSelector.LENS_FACING_BACK) CameraSelector.LENS_FACING_FRONT
                      else CameraSelector.LENS_FACING_BACK
                  },
                )
              }
            }
          }

          Column(
            modifier = Modifier.fillMaxWidth().padding(bottom = 12.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(14.dp),
          ) {
            CameraModeToggleRow(
              captureKind = captureKind,
              enabled = !isRecording && !isCapturing,
              onSelect = { captureKind = it },
            )
            CameraShutterButton(
              captureKind = captureKind,
              isRecording = isRecording,
              isBusy = isCapturing || cameraError != null,
              onClick = {
                if (captureKind == CameraCaptureKind.PHOTO) capturePhotoNow()
                else toggleVideoRecordingNow()
              },
            )
            Text(
              text =
                when {
                  isCapturing -> "Menyimpan foto..."
                  isRecording -> "Ketuk tombol merah untuk menghentikan rekaman"
                  captureKind == CameraCaptureKind.VIDEO -> "Ketuk untuk mulai merekam video ke lampiran"
                  else -> "Ketuk untuk mengambil foto langsung ke Chat Ocong"
                },
              style = MaterialTheme.typography.labelSmall,
              color = Color.White.copy(alpha = 0.85f),
              textAlign = TextAlign.Center,
            )
          }
        }
      }
    }
  }
}

@Composable
private fun CameraHudIconButton(
  icon: androidx.compose.ui.graphics.vector.ImageVector,
  contentDescription: String,
  tag: String,
  onClick: () -> Unit,
) {
  Surface(
    shape = CircleShape,
    color = Color.Black.copy(alpha = 0.58f),
    border = BorderStroke(1.dp, Color.White.copy(alpha = 0.22f)),
    modifier = Modifier.size(48.dp),
  ) {
    IconButton(
      onClick = onClick,
      modifier = Modifier.fillMaxSize().testTag(tag),
    ) {
      Icon(icon, contentDescription = contentDescription, tint = Color.White)
    }
  }
}

@Composable
private fun CameraModeToggleRow(
  captureKind: CameraCaptureKind,
  enabled: Boolean,
  onSelect: (CameraCaptureKind) -> Unit,
) {
  val ocongColors = LocalOcongColors.current
  Surface(
    shape = RoundedCornerShape(999.dp),
    color = Color.Black.copy(alpha = 0.62f),
    border = BorderStroke(1.dp, Color.White.copy(alpha = 0.22f)),
  ) {
    Row(
      modifier = Modifier.padding(4.dp),
      horizontalArrangement = Arrangement.spacedBy(4.dp),
      verticalAlignment = Alignment.CenterVertically,
    ) {
      val photoSelected = captureKind == CameraCaptureKind.PHOTO
      Button(
        onClick = { onSelect(CameraCaptureKind.PHOTO) },
        enabled = enabled,
        shape = RoundedCornerShape(999.dp),
        colors =
          ButtonDefaults.buttonColors(
            containerColor = if (photoSelected) ocongColors.accent else Color.Transparent,
            contentColor = Color.White,
          ),
        contentPadding = PaddingValues(horizontal = 14.dp, vertical = 6.dp),
        modifier = Modifier.heightIn(min = 48.dp).semantics(mergeDescendants = true) {}.testTag("camerax_mode_photo"),
      ) {
        Icon(Icons.Filled.CameraAlt, contentDescription = null, modifier = Modifier.size(16.dp))
        Spacer(modifier = Modifier.width(6.dp))
        Text("Foto", style = MaterialTheme.typography.labelMedium, fontWeight = FontWeight.SemiBold)
      }

      val videoSelected = captureKind == CameraCaptureKind.VIDEO
      Button(
        onClick = { onSelect(CameraCaptureKind.VIDEO) },
        enabled = enabled,
        shape = RoundedCornerShape(999.dp),
        colors =
          ButtonDefaults.buttonColors(
            containerColor = if (videoSelected) ocongColors.accent else Color.Transparent,
            contentColor = Color.White,
          ),
        contentPadding = PaddingValues(horizontal = 14.dp, vertical = 6.dp),
        modifier = Modifier.heightIn(min = 48.dp).semantics(mergeDescendants = true) {}.testTag("camerax_mode_video"),
      ) {
        Icon(Icons.Filled.Videocam, contentDescription = null, modifier = Modifier.size(16.dp))
        Spacer(modifier = Modifier.width(6.dp))
        Text("Video", style = MaterialTheme.typography.labelMedium, fontWeight = FontWeight.SemiBold)
      }
    }
  }
}

@Composable
private fun CameraShutterButton(
  captureKind: CameraCaptureKind,
  isRecording: Boolean,
  isBusy: Boolean,
  onClick: () -> Unit,
) {
  Surface(
    onClick = onClick,
    enabled = !isBusy,
    shape = CircleShape,
    color = Color.Transparent,
    border = BorderStroke(3.dp, Color.White),
    modifier = Modifier.size(72.dp).testTag("camerax_shutter_button"),
  ) {
    Box(
      contentAlignment = Alignment.Center,
      modifier = Modifier.fillMaxSize().padding(5.dp),
    ) {
      when {
        isBusy -> CircularProgressIndicator(color = Color.White, modifier = Modifier.size(28.dp), strokeWidth = 2.5.dp)
        captureKind == CameraCaptureKind.VIDEO && isRecording -> {
          Surface(shape = RoundedCornerShape(8.dp), color = Color(0xFFEF4444), modifier = Modifier.size(30.dp)) {
            Box(contentAlignment = Alignment.Center) {
              Icon(Icons.Filled.Stop, contentDescription = "Hentikan rekaman", tint = Color.White, modifier = Modifier.size(20.dp))
            }
          }
        }
        captureKind == CameraCaptureKind.VIDEO -> {
          Surface(shape = CircleShape, color = Color(0xFFEF4444), modifier = Modifier.fillMaxSize()) {
            Box(contentAlignment = Alignment.Center) {
              Icon(Icons.Filled.FiberManualRecord, contentDescription = "Mulai rekaman", tint = Color.White, modifier = Modifier.size(24.dp))
            }
          }
        }
        else -> {
          Surface(shape = CircleShape, color = Color.White, modifier = Modifier.fillMaxSize()) {
            Box(contentAlignment = Alignment.Center) {
              Icon(Icons.Filled.CameraAlt, contentDescription = "Ambil foto", tint = Color(0xFF111827), modifier = Modifier.size(26.dp))
            }
          }
        }
      }
    }
  }
}

@Composable
private fun RecordingTimerBadge(seconds: Int) {
  val mm = (seconds / 60).toString().padStart(2, '0')
  val ss = (seconds % 60).toString().padStart(2, '0')
  Surface(
    shape = RoundedCornerShape(999.dp),
    color = Color(0xCC991B1B),
    border = BorderStroke(1.dp, Color(0xFFF87171)),
  ) {
    Row(
      modifier = Modifier.padding(horizontal = 10.dp, vertical = 6.dp),
      verticalAlignment = Alignment.CenterVertically,
      horizontalArrangement = Arrangement.spacedBy(6.dp),
    ) {
      Box(modifier = Modifier.size(8.dp).background(Color.White, CircleShape))
      Text(
        text = "REC $mm:$ss",
        style = MaterialTheme.typography.labelSmall,
        fontWeight = FontWeight.Bold,
        color = Color.White,
      )
    }
  }
}

private fun flashIconFor(mode: Int) =
  when (mode) {
    ImageCapture.FLASH_MODE_ON -> Icons.Filled.FlashOn
    ImageCapture.FLASH_MODE_OFF -> Icons.Filled.FlashOff
    else -> Icons.Filled.FlashAuto
  }

private fun nextFlashMode(mode: Int): Int =
  when (mode) {
    ImageCapture.FLASH_MODE_AUTO -> ImageCapture.FLASH_MODE_ON
    ImageCapture.FLASH_MODE_ON -> ImageCapture.FLASH_MODE_OFF
    else -> ImageCapture.FLASH_MODE_AUTO
  }
