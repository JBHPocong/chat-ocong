package com.example.hybrid

import android.Manifest
import android.annotation.SuppressLint
import android.app.Activity
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.net.Uri
import android.os.Build
import android.view.ViewGroup
import android.webkit.DownloadListener
import android.webkit.JsPromptResult
import android.webkit.JsResult
import android.webkit.PermissionRequest
import android.webkit.RenderProcessGoneDetail
import android.webkit.URLUtil
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Toast
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.displayCutoutPadding
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.FullscreenExit
import androidx.compose.material3.Button
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.compose.ui.zIndex
import androidx.core.content.ContextCompat
import androidx.core.view.WindowCompat
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.example.BuildConfig
import com.example.R
import com.example.core.media.MediaAttachmentHelper
import com.example.core.network.NetworkClient
import com.example.core.network.NetworkMonitor
import com.example.core.update.ApkInstaller
import com.example.core.update.AppUpdateStatus
import com.example.data.local.SessionDataStore
import com.example.data.repository.AuthRepository
import com.example.data.repository.LocalProjectRepository
import com.example.ui.chat.CameraCaptureKind
import com.example.ui.chat.CameraXCaptureDialog
import com.example.ui.chat.resolveExternalCameraActivity
import com.example.ui.update.AppUpdateViewModel
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicReference
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject

@SuppressLint("SetJavaScriptEnabled")
@Composable
fun HybridWebViewScreen(
  isDarkTheme: Boolean,
  onThemeChanged: (Boolean) -> Unit,
  networkClient: NetworkClient,
  networkMonitor: NetworkMonitor,
  sessionDataStore: SessionDataStore,
  secureVault: HybridSecureVault,
  authRepository: AuthRepository,
  localProjectRepository: LocalProjectRepository,
  remoteUiUpdateManager: RemoteUiUpdateManager,
  appUpdateViewModel: AppUpdateViewModel,
  pendingEvents: List<IncomingHybridEvent>,
  onConsumePendingEvents: () -> Unit,
  onOpenNativeFallback: (openLocalWorkspace: Boolean) -> Unit,
) {
  val context = LocalContext.current
  val activity = context as? Activity
  val lifecycleOwner = LocalLifecycleOwner.current
  val scope = rememberCoroutineScope()
  val isOnline by networkMonitor.isOnline.collectAsStateWithLifecycle()

  val appUpdateState by appUpdateViewModel.uiState.collectAsStateWithLifecycle()

  var isUiReady by remember { mutableStateOf(false) }
  var isSplashDismissed by remember { mutableStateOf(false) }
  var isVersionPrepared by remember { mutableStateOf(false) }
  var isPageFinished by remember { mutableStateOf(false) }
  var renderCrashMessage by remember { mutableStateOf<String?>(null) }
  var webViewGeneration by remember { mutableStateOf(0) }
  var currentDark by remember { mutableStateOf(isDarkTheme) }
  var isWebPreviewFullscreen by remember { mutableStateOf(false) }
  var lastBackPressAt by remember { mutableLongStateOf(0L) }

  var activeCameraMode by remember { mutableStateOf<CameraCaptureKind?>(null) }
  val cameraCallbackRef = remember { AtomicReference<((Uri?, String?, String?) -> Unit)?>(null) }
  val pendingExternalCameraUriRef = remember { AtomicReference<Uri?>(null) }
  val photoPickerCallbackRef = remember { AtomicReference<((List<Uri>) -> Unit)?>(null) }
  val filePickerCallbackRef = remember { AtomicReference<((List<Uri>) -> Unit)?>(null) }
  val directoryTreeCallbackRef = remember { AtomicReference<((Uri?) -> Unit)?>(null) }
  val webFileChooserCallbackRef = remember { AtomicReference<ValueCallback<Array<Uri>>?>(null) }
  val pendingVoicePermCallbackRef = remember { AtomicReference<((Boolean) -> Unit)?>(null) }
  val pendingCameraPermKindRef = remember { AtomicReference<CameraCaptureKind?>(null) }
  val pendingNotifPermCallbackRef = remember { AtomicReference<((Boolean) -> Unit)?>(null) }
  val pendingBackTimeoutJobRef = remember { AtomicReference<Job?>(null) }
  val pendingBackRequestIdRef = remember { AtomicReference<String?>(null) }
  val bootWatchdogJobRef = remember { AtomicReference<Job?>(null) }
  val isForegroundRef = remember { AtomicBoolean(true) }
  val preferLocalBundleRef = remember { AtomicBoolean(!networkMonitor.refresh()) }
  val currentUiSourceRef = remember {
    AtomicReference(
      if (preferLocalBundleRef.get()) remoteUiUpdateManager.getEffectiveUiSource()
      else UiSource.REMOTE_LIVE,
    )
  }
  val webViewHolder = remember { AtomicReference<WebView?>(null) }
  val voiceBridgeHolder = remember { AtomicReference<HybridVoiceBridge?>(null) }
  val bridgeHostHolder = remember { AtomicReference<HybridBridgeHost?>(null) }

  LaunchedEffect(isDarkTheme) { currentDark = isDarkTheme }

  LaunchedEffect(currentDark, activity) {
    val window = activity?.window ?: return@LaunchedEffect
    val controller = WindowCompat.getInsetsController(window, window.decorView)
    controller.isAppearanceLightStatusBars = !currentDark
    controller.isAppearanceLightNavigationBars = !currentDark
  }

  val takePictureLauncher =
    rememberLauncherForActivityResult(ActivityResultContracts.TakePicture()) { saved ->
      val uri = pendingExternalCameraUriRef.getAndSet(null)
      val cb = cameraCallbackRef.getAndSet(null)
      cb?.invoke(if (saved) uri else null, null, null)
    }

  val captureVideoLauncher =
    rememberLauncherForActivityResult(ActivityResultContracts.CaptureVideo()) { saved ->
      val uri = pendingExternalCameraUriRef.getAndSet(null)
      val cb = cameraCallbackRef.getAndSet(null)
      cb?.invoke(if (saved) uri else null, null, null)
    }

  val cameraPermissionLauncher =
    rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
      val kind = pendingCameraPermKindRef.getAndSet(null)
      if (granted && kind != null) {
        activeCameraMode = kind
      } else {
        cameraCallbackRef.getAndSet(null)?.invoke(null, "Izin kamera diperlukan untuk mengambil foto/video.", "PERMISSION_DENIED")
      }
    }

  val recordAudioPermissionLauncher =
    rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
      pendingVoicePermCallbackRef.getAndSet(null)?.invoke(granted)
    }

  val notificationPermissionLauncher =
    rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
      pendingNotifPermCallbackRef.getAndSet(null)?.invoke(granted)
    }

  val singlePhotoLauncher =
    rememberLauncherForActivityResult(ActivityResultContracts.PickVisualMedia()) { uri ->
      photoPickerCallbackRef.getAndSet(null)?.invoke(if (uri != null) listOf(uri) else emptyList())
      webFileChooserCallbackRef.getAndSet(null)?.onReceiveValue(if (uri != null) arrayOf(uri) else null)
    }

  val multiPhotoLauncher =
    rememberLauncherForActivityResult(ActivityResultContracts.PickMultipleVisualMedia(10)) { uris ->
      photoPickerCallbackRef.getAndSet(null)?.invoke(uris)
      webFileChooserCallbackRef.getAndSet(null)?.onReceiveValue(if (uris.isNotEmpty()) uris.toTypedArray() else null)
    }

  val singleDocumentLauncher =
    rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()) { uri ->
      filePickerCallbackRef.getAndSet(null)?.invoke(if (uri != null) listOf(uri) else emptyList())
      webFileChooserCallbackRef.getAndSet(null)?.onReceiveValue(if (uri != null) arrayOf(uri) else null)
    }

  val multiDocumentLauncher =
    rememberLauncherForActivityResult(ActivityResultContracts.OpenMultipleDocuments()) { uris ->
      filePickerCallbackRef.getAndSet(null)?.invoke(uris)
      webFileChooserCallbackRef.getAndSet(null)?.onReceiveValue(if (uris.isNotEmpty()) uris.toTypedArray() else null)
    }

  val openDirectoryTreeLauncher =
    rememberLauncherForActivityResult(ActivityResultContracts.OpenDocumentTree()) { uri ->
      directoryTreeCallbackRef.getAndSet(null)?.invoke(uri)
    }

  fun performFallbackBack() {
    if (isWebPreviewFullscreen) {
      isWebPreviewFullscreen = false
      bridgeHostHolder.get()?.emitEvent("app:exit-preview-fullscreen", JSONObject())
      return
    }
    val wv = webViewHolder.get()
    if (wv != null && wv.canGoBack()) {
      wv.goBack()
      return
    }
    val now = System.currentTimeMillis()
    if (now - lastBackPressAt < 2000L) {
      activity?.finish()
    } else {
      lastBackPressAt = now
      Toast.makeText(context, "Tekan sekali lagi untuk keluar", Toast.LENGTH_SHORT).show()
    }
  }

  fun scheduleBootWatchdog() {
    bootWatchdogJobRef.getAndSet(null)?.cancel()
    if (!preferLocalBundleRef.get() || remoteUiUpdateManager.getActiveVersion() == null) return
    val job =
      scope.launch {
        delay(HybridConfig.UI_BOOT_READY_TIMEOUT_MS)
        if (!isUiReady) {
          remoteUiUpdateManager.rollbackToPreviousOrFallback()
          currentUiSourceRef.set(remoteUiUpdateManager.getEffectiveUiSource())
          webViewHolder.get()?.let { wv ->
            bridgeHostHolder.get()?.rotateNonce()
            wv.loadUrl("${HybridConfig.OFFICIAL_WEB_ORIGIN}/")
          }
        }
      }
    bootWatchdogJobRef.set(job)
  }

  fun runRemoteUiUpdateCheck(onDone: ((UiUpdateCheckResult) -> Unit)? = null) {
    scope.launch {
      val result = remoteUiUpdateManager.checkAndStageUpdate()
      when (result) {
        is UiUpdateCheckResult.ReadyToApply -> {
          bridgeHostHolder.get()?.emitEvent(
            "ui:update-ready",
            JSONObject().put("version", result.version),
          )
        }
        is UiUpdateCheckResult.RequiresApkUpdate -> {
          appUpdateViewModel.checkOnStartup()
          bridgeHostHolder.get()?.emitEvent(
            "apk:update-status",
            JSONObject()
              .put("required", true)
              .put("minNativeVersionCode", result.minNativeVersionCode)
              .put("minNativeVersionName", result.minNativeVersionName),
          )
        }
        else -> Unit
      }
      onDone?.invoke(result)
    }
  }

  val notifyHostThemeChanged = onThemeChanged
  val switchToNativeFallback = onOpenNativeFallback

  val uiDelegate =
    remember(context, activity) {
      object : HybridHostUiDelegate {
        override fun requestCameraCapture(mode: String, onResult: (Uri?, String?, String?) -> Unit) {
          cameraCallbackRef.set(onResult)
          val kind = if (mode == "video") CameraCaptureKind.VIDEO else CameraCaptureKind.PHOTO
          val granted =
            ContextCompat.checkSelfPermission(context, Manifest.permission.CAMERA) ==
              PackageManager.PERMISSION_GRANTED
          if (granted) {
            activeCameraMode = kind
          } else {
            pendingCameraPermKindRef.set(kind)
            cameraPermissionLauncher.launch(Manifest.permission.CAMERA)
          }
        }

        override fun requestPhotoPicker(multiple: Boolean, mediaType: String, onResult: (List<Uri>) -> Unit) {
          photoPickerCallbackRef.set(onResult)
          val visualType =
            when (mediaType) {
              "video" -> ActivityResultContracts.PickVisualMedia.VideoOnly
              "all" -> ActivityResultContracts.PickVisualMedia.ImageAndVideo
              else -> ActivityResultContracts.PickVisualMedia.ImageOnly
            }
          val req = PickVisualMediaRequest(visualType)
          if (multiple) multiPhotoLauncher.launch(req) else singlePhotoLauncher.launch(req)
        }

        override fun requestFilePicker(multiple: Boolean, accept: String, onResult: (List<Uri>) -> Unit) {
          filePickerCallbackRef.set(onResult)
          val mimeTypes =
            accept.split(',').map { it.trim() }.filter { it.contains('/') }.ifEmpty { listOf("*/*") }.toTypedArray()
          if (multiple) multiDocumentLauncher.launch(mimeTypes) else singleDocumentLauncher.launch(mimeTypes)
        }

        override fun requestOpenDirectoryTree(onResult: (Uri?) -> Unit) {
          directoryTreeCallbackRef.set(onResult)
          runCatching { openDirectoryTreeLauncher.launch(null) }
            .onFailure {
              directoryTreeCallbackRef.getAndSet(null)?.invoke(null)
            }
        }

        override fun requestVoiceStart(locale: String, onPermissionResult: (Boolean) -> Unit) {
          val granted =
            ContextCompat.checkSelfPermission(context, Manifest.permission.RECORD_AUDIO) ==
              PackageManager.PERMISSION_GRANTED
          if (granted) {
            voiceBridgeHolder.get()?.start(locale)
            onPermissionResult(true)
          } else {
            pendingVoicePermCallbackRef.set { ok ->
              if (ok) voiceBridgeHolder.get()?.start(locale)
              onPermissionResult(ok)
            }
            recordAudioPermissionLauncher.launch(Manifest.permission.RECORD_AUDIO)
          }
        }

        override fun requestVoiceStop() {
          voiceBridgeHolder.get()?.stop()
        }

        override fun requestVoiceCancel() {
          voiceBridgeHolder.get()?.cancel()
        }

        override fun isVoiceAvailable(): Boolean = voiceBridgeHolder.get()?.isAvailable() == true

        override fun requestNotificationPermission(onResult: (Boolean) -> Unit) {
          if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) {
            onResult(HybridNotificationHelper.hasPermission(context))
            return
          }
          if (HybridNotificationHelper.hasPermission(context)) {
            onResult(true)
            return
          }
          pendingNotifPermCallbackRef.set(onResult)
          notificationPermissionLauncher.launch(Manifest.permission.POST_NOTIFICATIONS)
        }

        override fun onThemeChanged(theme: String) {
          val dark = theme != "light"
          currentDark = dark
          notifyHostThemeChanged(dark)
          scope.launch(Dispatchers.IO) { sessionDataStore.saveTheme(if (dark) "dark" else "light") }
        }

        override fun onUiReady(uiVersion: String) {
          isUiReady = true
          isSplashDismissed = true
          bootWatchdogJobRef.getAndSet(null)?.cancel()
          scope.launch(Dispatchers.IO) { remoteUiUpdateManager.confirmActiveVersionBooted() }
        }

        override fun onApplyUiUpdate() {
          val applied = remoteUiUpdateManager.applyPendingUpdateNow()
          if (applied) {
            preferLocalBundleRef.set(true)
            currentUiSourceRef.set(UiSource.CACHED_REMOTE)
          }
          isUiReady = false
          isSplashDismissed = false
          webViewHolder.get()?.let { wv ->
            bridgeHostHolder.get()?.rotateNonce()
            wv.loadUrl("${HybridConfig.OFFICIAL_WEB_ORIGIN}/")
            scheduleBootWatchdog()
          }
        }

        override fun onCheckUiUpdate(onDone: (UiUpdateCheckResult) -> Unit) {
          runRemoteUiUpdateCheck(onDone)
        }

        override fun onOpenNativeFallback(openLocalWorkspace: Boolean) {
          switchToNativeFallback(openLocalWorkspace)
        }

        override fun onBackHandled(requestId: String, handled: Boolean) {
          if (pendingBackRequestIdRef.get() != requestId) return
          pendingBackRequestIdRef.set(null)
          pendingBackTimeoutJobRef.getAndSet(null)?.cancel()
          if (!handled) performFallbackBack()
        }

        override fun onPreviewFullscreenChanged(active: Boolean) {
          isWebPreviewFullscreen = active
        }

        override fun onInstallApkUpdate() {
          val current = appUpdateViewModel.uiState.value
          if (current.availableUpdate != null) {
            appUpdateViewModel.startUpdateOrInstall(ApkInstaller.canRequestPackageInstalls(context))
          } else if (current.status == AppUpdateStatus.UP_TO_DATE || current.status == AppUpdateStatus.ERROR) {
            runCatching {
              context.startActivity(
                Intent(Intent.ACTION_VIEW, Uri.parse(HybridConfig.OFFICIAL_APK_RELEASE_URL)).apply {
                  addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                },
              )
            }
          } else if (current.status != AppUpdateStatus.CHECKING) {
            appUpdateViewModel.checkForUpdatesManual()
          }
        }

        override fun isForegrounded(): Boolean = isForegroundRef.get()

        override fun getUiSource(): UiSource = currentUiSourceRef.get()

        override fun getActivityContext(): Context = activity ?: context
      }
    }

  val bridgeHost =
    remember {
      HybridBridgeHost(
        context = context.applicationContext,
        scope = scope,
        secureVault = secureVault,
        sessionDataStore = sessionDataStore,
        networkClient = networkClient,
        authRepository = authRepository,
        localProjectRepository = localProjectRepository,
        remoteUiUpdateManager = remoteUiUpdateManager,
        appUpdateViewModel = appUpdateViewModel,
        uiDelegate = uiDelegate,
      ).also { host ->
        bridgeHostHolder.set(host)
        voiceBridgeHolder.set(HybridVoiceBridge(context.applicationContext) { evt, data -> host.emitEvent(evt, data) })
      }
    }

  LaunchedEffect(Unit) {
    HybridNotificationHelper.ensureChannels(context)
    try {
      withContext(Dispatchers.IO) { remoteUiUpdateManager.prepareVersionForLaunch() }
    } finally {
      isVersionPrepared = true
    }
    if (isOnline) {
      delay(1500L)
      runRemoteUiUpdateCheck()
    }
  }

  // Ensure splash overlay never hangs indefinitely on slow networks without disarming the boot watchdog.
  LaunchedEffect(webViewGeneration) {
    delay(4500L)
    if (!isSplashDismissed) isSplashDismissed = true
  }

  LaunchedEffect(
    appUpdateState.status,
    appUpdateState.availableUpdate?.metadata?.versionCode,
    appUpdateState.isError,
    appUpdateState.statusMessage,
  ) {
    if (appUpdateState.status == AppUpdateStatus.IDLE && appUpdateState.statusMessage.isNullOrBlank()) {
      return@LaunchedEffect
    }
    val payload =
      JSONObject()
        .put("status", appUpdateState.status.name.lowercase())
        .put("hasUpdate", appUpdateState.availableUpdate != null)
        .put("isRequired", appUpdateState.availableUpdate?.isRequired == true)
        .put("latestVersionName", appUpdateState.availableUpdate?.metadata?.versionName.orEmpty())
        .put("latestVersionCode", appUpdateState.availableUpdate?.metadata?.versionCode ?: 0)
        .put("isError", appUpdateState.isError)
        .put("message", appUpdateState.statusMessage.orEmpty())
    bridgeHost.emitEvent("apk:update-status", payload)
  }

  LaunchedEffect(isOnline) {
    bridgeHost.emitEvent("network:changed", JSONObject().put("online", isOnline))
    if (isOnline && preferLocalBundleRef.get()) {
      runRemoteUiUpdateCheck()
    }
  }

  LaunchedEffect(pendingEvents, isUiReady, isPageFinished) {
    if (pendingEvents.isEmpty() || (!isUiReady && !isPageFinished)) return@LaunchedEffect
    for (evt in pendingEvents) {
      when (evt) {
        is IncomingHybridEvent.DeepLink -> {
          bridgeHost.emitEvent("app:deep-link", JSONObject().put("url", evt.url))
        }
        is IncomingHybridEvent.IncomingShare -> {
          scope.launch(Dispatchers.IO) {
            val filesArr = JSONArray()
            for (uri in evt.uris.take(10)) {
              HybridUriReader.readAsBridgeFileJson(context, uri)?.let { filesArr.put(it) }
            }
            bridgeHost.emitEvent(
              "share:incoming",
              JSONObject()
                .put("subject", evt.subject.orEmpty())
                .put("text", evt.text.orEmpty())
                .put("files", filesArr),
            )
          }
        }
      }
    }
    onConsumePendingEvents()
  }

  DisposableEffect(lifecycleOwner) {
    val observer =
      LifecycleEventObserver { _, event ->
        when (event) {
          Lifecycle.Event.ON_RESUME -> {
            isForegroundRef.set(true)
            webViewHolder.get()?.onResume()
            bridgeHost.emitEvent("app:resume", JSONObject().put("online", networkMonitor.refresh()))
          }
          Lifecycle.Event.ON_PAUSE -> {
            isForegroundRef.set(false)
            webViewHolder.get()?.onPause()
          }
          else -> Unit
        }
      }
    lifecycleOwner.lifecycle.addObserver(observer)
    onDispose {
      lifecycleOwner.lifecycle.removeObserver(observer)
      voiceBridgeHolder.get()?.destroy()
      bootWatchdogJobRef.getAndSet(null)?.cancel()
      pendingBackTimeoutJobRef.getAndSet(null)?.cancel()
      webFileChooserCallbackRef.getAndSet(null)?.onReceiveValue(null)
      bridgeHost.detachWebView()
      webViewHolder.getAndSet(null)?.apply {
        removeJavascriptInterface(HybridConfig.JS_HOST_INTERFACE_NAME)
        destroy()
      }
    }
  }

  BackHandler(enabled = renderCrashMessage == null) {
    val reqId = "back_${System.currentTimeMillis()}"
    pendingBackRequestIdRef.set(reqId)
    pendingBackTimeoutJobRef.getAndSet(null)?.cancel()
    pendingBackTimeoutJobRef.set(
      scope.launch {
        delay(450L)
        if (pendingBackRequestIdRef.get() == reqId) {
          pendingBackRequestIdRef.set(null)
          performFallbackBack()
        }
      },
    )
    bridgeHost.emitEvent("app:back-pressed", JSONObject().put("requestId", reqId))
  }

  val containerBg = if (currentDark) Color(0xFF0F1117) else Color(0xFFF8FAFC)

  Box(
    modifier =
      Modifier
        .fillMaxSize()
        .background(containerBg)
        .statusBarsPadding()
        .navigationBarsPadding()
        .imePadding(),
  ) {
    if (renderCrashMessage == null && isVersionPrepared) {
      AndroidView(
        modifier = Modifier.fillMaxSize(),
        factory = { ctx ->
          if (BuildConfig.DEBUG) {
            WebView.setWebContentsDebuggingEnabled(true)
          }
          WebView(ctx).apply {
            layoutParams =
              ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT,
              )
            setBackgroundColor(if (currentDark) 0xFF0F1117.toInt() else 0xFFF8FAFC.toInt())
            overScrollMode = WebView.OVER_SCROLL_NEVER

            with(settings) {
              javaScriptEnabled = true
              domStorageEnabled = true
              databaseEnabled = true
              cacheMode = WebSettings.LOAD_DEFAULT
              mediaPlaybackRequiresUserGesture = false
              javaScriptCanOpenWindowsAutomatically = false
              setSupportMultipleWindows(true)
              allowFileAccess = false
              allowContentAccess = false
              @Suppress("DEPRECATION")
              allowFileAccessFromFileURLs = false
              @Suppress("DEPRECATION")
              allowUniversalAccessFromFileURLs = false
              mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
              if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                safeBrowsingEnabled = true
              }
              useWideViewPort = true
              loadWithOverviewMode = true
              setSupportZoom(false)
              builtInZoomControls = false
              displayZoomControls = false
              textZoom = 100
              @Suppress("DEPRECATION")
              savePassword = false
              @Suppress("DEPRECATION")
              saveFormData = false
            }

            HybridCookieSync.configureWebViewCookies(this)
            bridgeHost.attachWebView(this)
            addJavascriptInterface(bridgeHost, HybridConfig.JS_HOST_INTERFACE_NAME)

            setDownloadListener(
              DownloadListener { url, _, contentDisposition, mimeType, _ ->
                if (url.startsWith("https://") && TrustedOriginGuard.isAllowedExternalUrl(url)) {
                  val suggested = URLUtil.guessFileName(url, contentDisposition, mimeType)
                  Toast.makeText(ctx, "Membuka unduhan: $suggested", Toast.LENGTH_SHORT).show()
                  runCatching {
                    ctx.startActivity(
                      Intent(Intent.ACTION_VIEW, Uri.parse(url)).apply {
                        addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                      },
                    )
                  }
                }
              },
            )

            webChromeClient =
              object : WebChromeClient() {
                override fun onShowFileChooser(
                  webView: WebView?,
                  filePathCallback: ValueCallback<Array<Uri>>?,
                  fileChooserParams: FileChooserParams?,
                ): Boolean {
                  webFileChooserCallbackRef.getAndSet(filePathCallback)?.onReceiveValue(null)
                  val acceptTypes = fileChooserParams?.acceptTypes?.filter { it.isNotBlank() }.orEmpty()
                  val isMultiple = fileChooserParams?.mode == FileChooserParams.MODE_OPEN_MULTIPLE
                  val imagesOnly = acceptTypes.isNotEmpty() && acceptTypes.all { it.startsWith("image/") }
                  val videosOnly = acceptTypes.isNotEmpty() && acceptTypes.all { it.startsWith("video/") }
                  val mediaOnly = acceptTypes.isNotEmpty() && acceptTypes.all { it.startsWith("image/") || it.startsWith("video/") }
                  return runCatching {
                    when {
                      mediaOnly -> {
                        val visual =
                          when {
                            imagesOnly -> ActivityResultContracts.PickVisualMedia.ImageOnly
                            videosOnly -> ActivityResultContracts.PickVisualMedia.VideoOnly
                            else -> ActivityResultContracts.PickVisualMedia.ImageAndVideo
                          }
                        val req = PickVisualMediaRequest(visual)
                        if (isMultiple) multiPhotoLauncher.launch(req) else singlePhotoLauncher.launch(req)
                      }
                      else -> {
                        val mimes = acceptTypes.filter { it.contains('/') }.ifEmpty { listOf("*/*") }.toTypedArray()
                        if (isMultiple) multiDocumentLauncher.launch(mimes) else singleDocumentLauncher.launch(mimes)
                      }
                    }
                    true
                  }.getOrElse {
                    webFileChooserCallbackRef.getAndSet(null)?.onReceiveValue(null)
                    false
                  }
                }

                override fun onCreateWindow(
                  view: WebView?,
                  isDialog: Boolean,
                  isUserGesture: Boolean,
                  resultMsg: android.os.Message?,
                ): Boolean {
                  val targetUrl = view?.hitTestResult?.extra?.trim().orEmpty()
                  if (TrustedOriginGuard.isAllowedExternalUrl(targetUrl)) {
                    runCatching {
                      ctx.startActivity(
                        Intent(Intent.ACTION_VIEW, Uri.parse(targetUrl)).apply {
                          addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                        },
                      )
                    }
                  }
                  return false
                }

                override fun onPermissionRequest(request: PermissionRequest?) {
                  if (request == null) return
                  val originUrl = request.origin?.toString().orEmpty()
                  if (!TrustedOriginGuard.isTrustedWebUrl(originUrl, BuildConfig.DEBUG)) {
                    request.deny()
                    return
                  }
                  val allowed = ArrayList<String>()
                  for (res in request.resources) {
                    if (res == PermissionRequest.RESOURCE_AUDIO_CAPTURE &&
                      ContextCompat.checkSelfPermission(ctx, Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED
                    ) {
                      allowed.add(res)
                    }
                    if (res == PermissionRequest.RESOURCE_VIDEO_CAPTURE &&
                      ContextCompat.checkSelfPermission(ctx, Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED
                    ) {
                      allowed.add(res)
                    }
                  }
                  if (allowed.isNotEmpty()) request.grant(allowed.toTypedArray()) else request.deny()
                }

                override fun onJsAlert(view: WebView?, url: String?, message: String?, result: JsResult?): Boolean {
                  result?.cancel()
                  return true
                }

                override fun onJsConfirm(view: WebView?, url: String?, message: String?, result: JsResult?): Boolean {
                  result?.cancel()
                  return true
                }

                override fun onJsPrompt(
                  view: WebView?,
                  url: String?,
                  message: String?,
                  defaultValue: String?,
                  result: JsPromptResult?,
                ): Boolean {
                  result?.cancel()
                  return true
                }
              }

            webViewClient =
              object : WebViewClient() {
                override fun shouldOverrideUrlLoading(view: WebView?, request: WebResourceRequest?): Boolean {
                  val url = request?.url?.toString().orEmpty()
                  if (url.isEmpty()) return true
                  if (request?.isForMainFrame == false) return false
                  if (TrustedOriginGuard.isTrustedWebUrl(url, BuildConfig.DEBUG)) {
                    return false
                  }
                  if (TrustedOriginGuard.isAllowedExternalUrl(url)) {
                    runCatching {
                      ctx.startActivity(
                        Intent(Intent.ACTION_VIEW, Uri.parse(url)).apply {
                          addCategory(Intent.CATEGORY_BROWSABLE)
                          addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                        },
                      )
                    }
                  }
                  return true
                }

                override fun shouldInterceptRequest(view: WebView?, request: WebResourceRequest?): WebResourceResponse? {
                  if (request == null || !request.method.equals("GET", ignoreCase = true)) return null
                  val reqUri = request.url ?: return null
                  val reqUrl = reqUri.toString()
                  if (!TrustedOriginGuard.isTrustedWebUrl(reqUrl, BuildConfig.DEBUG)) return null
                  val path = reqUri.path.orEmpty()
                  if (path.startsWith("/api/") || path.startsWith("/.netlify/") || path == "/ui-manifest.json") {
                    return null
                  }
                  if (!preferLocalBundleRef.get()) return null
                  val asset = remoteUiUpdateManager.resolveCachedOrBundledAsset(path) ?: return null
                  if (request.isForMainFrame) {
                    currentUiSourceRef.set(asset.source)
                  }
                  return remoteUiUpdateManager.toWebResourceResponse(asset)
                }

                override fun onPageStarted(view: WebView?, url: String?, favicon: Bitmap?) {
                  super.onPageStarted(view, url, favicon)
                  isPageFinished = false
                  if (view != null && TrustedOriginGuard.isTrustedWebUrl(url, BuildConfig.DEBUG)) {
                    bridgeHost.rotateNonce()
                    bridgeHost.injectRuntimeFlag(view)
                  }
                }

                override fun onPageCommitVisible(view: WebView?, url: String?) {
                  super.onPageCommitVisible(view, url)
                  if (view != null && TrustedOriginGuard.isTrustedWebUrl(url, BuildConfig.DEBUG)) {
                    bridgeHost.injectHandshake(view, currentDark)
                  }
                }

                override fun onPageFinished(view: WebView?, url: String?) {
                  super.onPageFinished(view, url)
                  isPageFinished = true
                  if (view != null && TrustedOriginGuard.isTrustedWebUrl(url, BuildConfig.DEBUG)) {
                    bridgeHost.injectHandshake(view, currentDark)
                  }
                }

                override fun onReceivedError(view: WebView?, request: WebResourceRequest?, error: WebResourceError?) {
                  super.onReceivedError(view, request, error)
                  if (request?.isForMainFrame != true) return
                  if (!preferLocalBundleRef.get()) {
                    preferLocalBundleRef.set(true)
                    currentUiSourceRef.set(remoteUiUpdateManager.getEffectiveUiSource())
                    view?.post { view.loadUrl("${HybridConfig.OFFICIAL_WEB_ORIGIN}/") }
                    scheduleBootWatchdog()
                  }
                }

                override fun onReceivedHttpError(
                  view: WebView?,
                  request: WebResourceRequest?,
                  errorResponse: WebResourceResponse?,
                ) {
                  super.onReceivedHttpError(view, request, errorResponse)
                  if (request?.isForMainFrame != true) return
                  val status = errorResponse?.statusCode ?: 0
                  if (status >= 500 && !preferLocalBundleRef.get()) {
                    preferLocalBundleRef.set(true)
                    currentUiSourceRef.set(remoteUiUpdateManager.getEffectiveUiSource())
                    view?.post { view.loadUrl("${HybridConfig.OFFICIAL_WEB_ORIGIN}/") }
                    scheduleBootWatchdog()
                  }
                }

                override fun onRenderProcessGone(view: WebView?, detail: RenderProcessGoneDetail?): Boolean {
                  if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    webViewHolder.set(null)
                    bridgeHost.detachWebView()
                    runCatching {
                      (view?.parent as? ViewGroup)?.removeView(view)
                      view?.destroy()
                    }
                    renderCrashMessage = "Renderer tampilan berhenti tak terduga. Ketuk Muat Ulang untuk memulihkan."
                    return true
                  }
                  return false
                }
              }

            webViewHolder.set(this)
            loadUrl("${HybridConfig.OFFICIAL_WEB_ORIGIN}/")
            scheduleBootWatchdog()
          }
        },
        update = { wv ->
          wv.setBackgroundColor(if (currentDark) 0xFF0F1117.toInt() else 0xFFF8FAFC.toInt())
        },
      )
    } else {
      Column(
        modifier = Modifier.fillMaxSize().padding(28.dp),
        verticalArrangement = Arrangement.Center,
        horizontalAlignment = Alignment.CenterHorizontally,
      ) {
        Text(
          text = "Chat Ocong perlu dimuat ulang",
          style = MaterialTheme.typography.titleLarge,
          fontWeight = FontWeight.Bold,
          color = if (currentDark) Color(0xFFF3F4F6) else Color(0xFF0F172A),
          textAlign = TextAlign.Center,
        )
        Text(
          text = renderCrashMessage.orEmpty(),
          style = MaterialTheme.typography.bodyMedium,
          color = if (currentDark) Color(0xFF9CA3AF) else Color(0xFF475569),
          textAlign = TextAlign.Center,
          modifier = Modifier.padding(top = 8.dp, bottom = 20.dp),
        )
        Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
          Button(
            onClick = {
              preferLocalBundleRef.set(!networkMonitor.refresh())
              renderCrashMessage = null
              isUiReady = false
              isSplashDismissed = false
              webViewGeneration++
            },
          ) {
            Text("Muat Ulang")
          }
          OutlinedButton(onClick = { onOpenNativeFallback(true) }) {
            Text("Mode Native")
          }
        }
      }
    }

    if (isWebPreviewFullscreen && renderCrashMessage == null) {
      Surface(
        onClick = {
          isWebPreviewFullscreen = false
          bridgeHostHolder.get()?.emitEvent("app:exit-preview-fullscreen", JSONObject())
        },
        shape = RoundedCornerShape(10.dp),
        color = if (currentDark) Color(0xF01C2030) else Color(0xF5FFFFFF),
        shadowElevation = 8.dp,
        border = BorderStroke(1.dp, Color(0xB36366F1)),
        modifier =
          Modifier
            .align(Alignment.TopEnd)
            .zIndex(30f)
            .statusBarsPadding()
            .displayCutoutPadding()
            .padding(top = 8.dp, end = 10.dp)
            .heightIn(min = 44.dp)
            .testTag("hybrid_preview_exit_fullscreen_overlay"),
      ) {
        Row(
          modifier = Modifier.padding(horizontal = 12.dp, vertical = 8.dp),
          verticalAlignment = Alignment.CenterVertically,
          horizontalArrangement = Arrangement.spacedBy(6.dp),
        ) {
          Icon(
            imageVector = Icons.Filled.FullscreenExit,
            contentDescription = "Keluar Fullscreen Preview",
            tint = Color(0xFF818CF8),
            modifier = Modifier.size(18.dp),
          )
          Text(
            text = "Keluar Fullscreen",
            style = MaterialTheme.typography.labelMedium,
            fontWeight = FontWeight.SemiBold,
            color = if (currentDark) Color(0xFFF3F4F6) else Color(0xFF0F172A),
            maxLines = 1,
          )
        }
      }
    }

    if (!isSplashDismissed && !isUiReady && renderCrashMessage == null) {
      Box(
        modifier = Modifier.fillMaxSize().background(containerBg),
        contentAlignment = Alignment.Center,
      ) {
        Column(
          horizontalAlignment = Alignment.CenterHorizontally,
          verticalArrangement = Arrangement.spacedBy(16.dp),
        ) {
          Image(
            painter = painterResource(id = R.drawable.ic_ocong_brand_logo),
            contentDescription = stringResource(R.string.cd_app_logo),
            modifier = Modifier.size(88.dp).clip(RoundedCornerShape(22.dp)),
          )
          CircularProgressIndicator(
            modifier = Modifier.size(28.dp),
            color = Color(0xFF6366F1),
            strokeWidth = 3.dp,
          )
          Text(
            text = "Memuat Chat Ocong...",
            style = MaterialTheme.typography.bodyMedium,
            color = if (currentDark) Color(0xFF9CA3AF) else Color(0xFF475569),
          )
        }
      }
    }

    val camMode = activeCameraMode
    if (camMode != null) {
      val canExternal = remember(camMode) { resolveExternalCameraActivity(context, camMode == CameraCaptureKind.VIDEO) != null }
      CameraXCaptureDialog(
        initialKind = camMode,
        canLaunchExternalCamera = canExternal,
        onSwitchToExternalCamera = { requestedKind ->
          activeCameraMode = null
          val isVideo = requestedKind == CameraCaptureKind.VIDEO
          val uri = MediaAttachmentHelper.createTempCameraUri(context, isVideo)
          pendingExternalCameraUriRef.set(uri)
          if (isVideo) captureVideoLauncher.launch(uri) else takePictureLauncher.launch(uri)
        },
        onMediaCaptured = { uri ->
          activeCameraMode = null
          cameraCallbackRef.getAndSet(null)?.invoke(uri, null, null)
        },
        onError = { err ->
          activeCameraMode = null
          cameraCallbackRef.getAndSet(null)?.invoke(null, err, "CAMERA_ERROR")
        },
        onDismiss = {
          activeCameraMode = null
          cameraCallbackRef.getAndSet(null)?.invoke(null, null, null)
        },
      )
    }
  }
}
