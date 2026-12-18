package com.example

import android.content.Context
import android.content.Intent
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.FilledTonalButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.core.splashscreen.SplashScreen.Companion.installSplashScreen
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewmodel.compose.viewModel
import androidx.navigation.compose.NavHost
import androidx.navigation.compose.composable
import androidx.navigation.compose.rememberNavController
import coil.Coil
import com.example.core.byok.ByokClientService
import com.example.core.media.MediaAttachmentHelper
import com.example.core.network.NetworkClient
import com.example.core.network.NetworkMonitor
import com.example.core.network.OcongImageLoader
import com.example.core.security.ByokKeyVault
import com.example.core.update.ApkInstaller
import com.example.core.update.AppUpdateUiState
import com.example.core.update.InstallLaunchPreparation
import com.example.data.local.LocalProjectFileStore
import com.example.data.local.SessionDataStore
import com.example.data.local.db.ChatOcongDatabase
import com.example.data.repository.AdminRepository
import com.example.data.repository.AppUpdateRepository
import com.example.data.repository.AuthRepository
import com.example.data.repository.BillingRepository
import com.example.data.repository.ChatRepository
import com.example.data.repository.CloudWorkspaceRepository
import com.example.data.repository.LocalProjectRepository
import com.example.hybrid.HybridConfig
import com.example.hybrid.HybridCookieSync
import com.example.hybrid.HybridIntentParser
import com.example.hybrid.HybridSecureVault
import com.example.hybrid.HybridWebViewScreen
import com.example.hybrid.IncomingHybridEvent
import com.example.hybrid.RemoteUiUpdateManager
import com.example.hybrid.TrustedOriginGuard
import com.example.ui.admin.AdminUiState
import com.example.ui.admin.AdminViewModel
import com.example.ui.auth.AppDestination
import com.example.ui.auth.AuthScreen
import com.example.ui.auth.AuthViewModel
import com.example.ui.auth.BlockedScreen
import com.example.ui.billing.BillingQrisUiState
import com.example.ui.billing.PremiumQrisViewModel
import com.example.ui.chat.ChatUiState
import com.example.ui.chat.ChatViewModel
import com.example.ui.home.StageOneShellScreen
import com.example.ui.theme.ChatOcongTheme
import com.example.ui.theme.LocalOcongColors
import com.example.ui.update.AppUpdateViewModel
import com.example.ui.update.InstallPromptEvent
import com.example.ui.update.MandatoryUpdateDialog
import com.example.ui.update.ReleaseNotesDialog
import com.example.ui.workspace.CloudWorkspaceUiState
import com.example.ui.workspace.CloudWorkspaceViewModel
import com.example.ui.workspace.LocalWorkspaceUiState
import com.example.ui.workspace.LocalWorkspaceViewModel
import java.util.concurrent.TimeUnit
import okhttp3.OkHttpClient

object Routes {
  const val HYBRID = "hybrid"
  const val LOADING = "loading"
  const val AUTH = "auth"
  const val BLOCKED = "blocked"
  const val SHELL = "shell"
}

private class OcongAppContainer(appContext: Context) {
  val networkClient by lazy { NetworkClient() }
  val networkMonitor by lazy { NetworkMonitor(appContext) }
  val sessionDataStore by lazy { SessionDataStore(appContext, networkClient.moshi) }
  val byokKeyVault by lazy { ByokKeyVault(appContext) }
  val byokClientService by lazy { ByokClientService() }
  val hybridSecureVault by lazy { HybridSecureVault(appContext) }
  val authRepository by lazy {
    AuthRepository(
      networkClient = networkClient,
      sessionDataStore = sessionDataStore,
      networkMonitor = networkMonitor,
      byokKeyVault = byokKeyVault,
      byokClientService = byokClientService,
      secureVault = hybridSecureVault,
      onSyncSessionCookie = { HybridCookieSync.setSessionCookie(it) },
      onClearSessionCookies = { HybridCookieSync.clearSessionCookies() },
    )
  }
  val chatDatabase by lazy { ChatOcongDatabase.getInstance(appContext) }
  val chatRepository by lazy {
    ChatRepository(
      networkClient = networkClient,
      chatDao = chatDatabase.chatDao(),
      networkMonitor = networkMonitor,
      attachmentCacheDir = MediaAttachmentHelper.attachmentCacheDir(appContext),
    )
  }
  val localFileStore by lazy { LocalProjectFileStore(appContext) }
  val localProjectRepository by lazy {
    LocalProjectRepository(
      dao = chatDatabase.localProjectDao(),
      fileStore = localFileStore,
      networkClient = networkClient,
      networkMonitor = networkMonitor,
    )
  }
  val cloudWorkspaceRepository by lazy { CloudWorkspaceRepository(networkClient = networkClient) }
  val billingRepository by lazy { BillingRepository(networkClient = networkClient) }
  val adminRepository by lazy { AdminRepository(networkClient = networkClient) }
  val appUpdateRepository by lazy {
    AppUpdateRepository(
      context = appContext,
      sessionDataStore = sessionDataStore,
      networkMonitor = networkMonitor,
      moshi = networkClient.moshi,
    )
  }
  private val remoteUiHttpClient by lazy {
    OkHttpClient.Builder()
      .connectTimeout(20, TimeUnit.SECONDS)
      .readTimeout(45, TimeUnit.SECONDS)
      .followSslRedirects(false)
      .build()
  }
  val remoteUiUpdateManager by lazy {
    RemoteUiUpdateManager(
      context = appContext,
      okHttpClient = remoteUiHttpClient,
    )
  }

  companion object {
    @Volatile private var instance: OcongAppContainer? = null

    fun getInstance(context: Context): OcongAppContainer =
      instance
        ?: synchronized(this) {
          instance ?: OcongAppContainer(context.applicationContext).also { instance = it }
        }
  }
}

class MainActivity : ComponentActivity() {
  private val container by lazy { OcongAppContainer.getInstance(applicationContext) }
  private val networkClient get() = container.networkClient
  private val networkMonitor get() = container.networkMonitor
  private val sessionDataStore get() = container.sessionDataStore
  private val authRepository get() = container.authRepository
  private val chatRepository get() = container.chatRepository
  private val localProjectRepository get() = container.localProjectRepository
  private val cloudWorkspaceRepository get() = container.cloudWorkspaceRepository
  private val billingRepository get() = container.billingRepository
  private val adminRepository get() = container.adminRepository
  private val appUpdateRepository get() = container.appUpdateRepository
  private val hybridSecureVault get() = container.hybridSecureVault
  private val remoteUiUpdateManager get() = container.remoteUiUpdateManager

  private var pendingGitHubOAuthCallbackError: String? = null
  private var pendingGitHubOAuthForceRefresh: Boolean = false
  private var useLegacyNativeUi by mutableStateOf(false)
  private var hybridDarkThemeOverride by mutableStateOf<Boolean?>(null)
  private var pendingHybridEvents by mutableStateOf<List<IncomingHybridEvent>>(emptyList())

  private fun captureIncomingIntent(incomingIntent: Intent?) {
    if (incomingIntent == null) return
    if (incomingIntent.getBooleanExtra(HybridConfig.EXTRA_FORCE_NATIVE_UI, false)) {
      useLegacyNativeUi = true
    }
    val parsedHybrid = HybridIntentParser.parse(incomingIntent)
    if (parsedHybrid is IncomingHybridEvent.DeepLink && TrustedOriginGuard.isNativeFallbackDeepLink(parsedHybrid.url)) {
      useLegacyNativeUi = true
      incomingIntent.data = null
      return
    }
    if (parsedHybrid != null) {
      pendingHybridEvents = pendingHybridEvents + parsedHybrid
    }

    val data = incomingIntent.data ?: return
    if (data.scheme == "chatocong" && data.host == "github-oauth-callback") {
      val status = data.getQueryParameter("status").orEmpty()
      if (status == "error") {
        pendingGitHubOAuthCallbackError =
          data.getQueryParameter("message")?.takeIf { it.isNotBlank() }
            ?: "Otorisasi GitHub gagal atau dibatalkan."
        pendingGitHubOAuthForceRefresh = true
      } else {
        pendingGitHubOAuthCallbackError = null
        pendingGitHubOAuthForceRefresh = true
      }
      incomingIntent.data = null
    }
  }

  override fun onNewIntent(intent: Intent) {
    super.onNewIntent(intent)
    setIntent(intent)
    captureIncomingIntent(intent)
  }

  override fun onSaveInstanceState(outState: Bundle) {
    super.onSaveInstanceState(outState)
    outState.putBoolean(KEY_USE_LEGACY_NATIVE_UI, useLegacyNativeUi)
  }

  override fun onCreate(savedInstanceState: Bundle?) {
    installSplashScreen()
    super.onCreate(savedInstanceState)
    useLegacyNativeUi = savedInstanceState?.getBoolean(KEY_USE_LEGACY_NATIVE_UI, false) == true
    captureIncomingIntent(intent)
    Coil.setImageLoader {
      OcongImageLoader.createImageLoader(
        context = applicationContext,
        tokenHolder = networkClient.tokenHolder,
        authEventBus = networkClient.authEventBus,
      )
    }
    enableEdgeToEdge()
    setContent {
      val authViewModel: AuthViewModel =
        viewModel(factory = AuthViewModel.Factory(authRepository))
      val chatViewModel: ChatViewModel =
        viewModel(factory = ChatViewModel.Factory(chatRepository, authRepository))
      val billingViewModel: PremiumQrisViewModel =
        viewModel(factory = PremiumQrisViewModel.Factory(billingRepository))
      val adminViewModel: AdminViewModel =
        viewModel(factory = AdminViewModel.Factory(adminRepository))
      val localWorkspaceViewModel: LocalWorkspaceViewModel =
        viewModel(factory = LocalWorkspaceViewModel.Factory(localProjectRepository))
      val cloudWorkspaceViewModel: CloudWorkspaceViewModel =
        viewModel(factory = CloudWorkspaceViewModel.Factory(cloudWorkspaceRepository))
      val appUpdateViewModel: AppUpdateViewModel =
        viewModel(factory = AppUpdateViewModel.Factory(appUpdateRepository))

      val uiState by authViewModel.uiState.collectAsStateWithLifecycle()
      val chatUiState by chatViewModel.uiState.collectAsStateWithLifecycle()
      val billingUiState by billingViewModel.uiState.collectAsStateWithLifecycle()
      val adminUiState by adminViewModel.uiState.collectAsStateWithLifecycle()
      val localUiState by localWorkspaceViewModel.uiState.collectAsStateWithLifecycle()
      val cloudUiState by cloudWorkspaceViewModel.uiState.collectAsStateWithLifecycle()
      val appUpdateUiState by appUpdateViewModel.uiState.collectAsStateWithLifecycle()

      val context = LocalContext.current
      val lifecycleOwner = LocalLifecycleOwner.current

      val installApkLauncher =
        rememberLauncherForActivityResult(ActivityResultContracts.StartActivityForResult()) {
          appUpdateViewModel.onInstallerReturned()
        }

      val unknownSourcesLauncher =
        rememberLauncherForActivityResult(ActivityResultContracts.StartActivityForResult()) {
          appUpdateViewModel.onAppForegrounded(ApkInstaller.canRequestPackageInstalls(context))
        }

      DisposableEffect(lifecycleOwner) {
        val observer =
          LifecycleEventObserver { _, event ->
            when (event) {
              Lifecycle.Event.ON_STOP -> appUpdateViewModel.onAppBackgrounded()
              Lifecycle.Event.ON_RESUME -> {
                appUpdateViewModel.onAppForegrounded(ApkInstaller.canRequestPackageInstalls(context))
                val ghError = pendingGitHubOAuthCallbackError
                val ghForceRefresh = pendingGitHubOAuthForceRefresh
                pendingGitHubOAuthCallbackError = null
                pendingGitHubOAuthForceRefresh = false
                cloudWorkspaceViewModel.onAppResumedFromGitHubOAuth(
                  callbackError = ghError,
                  forceRefresh = ghForceRefresh,
                )
                localWorkspaceViewModel.onAppResumedFromGitHubOAuth(
                  callbackError = ghError,
                  forceRefresh = ghForceRefresh,
                )
              }
              else -> Unit
            }
          }
        lifecycleOwner.lifecycle.addObserver(observer)
        onDispose { lifecycleOwner.lifecycle.removeObserver(observer) }
      }

      LaunchedEffect(appUpdateViewModel) {
        appUpdateViewModel.installEvents.collect { event ->
          when (event) {
            is InstallPromptEvent.RequestUnknownSourcesPermission -> {
              runCatching {
                unknownSourcesLauncher.launch(ApkInstaller.buildUnknownSourcesSettingsIntent(context))
              }.onFailure { err ->
                appUpdateViewModel.onInstallerReturned(
                  "Gagal membuka pengaturan izin instalasi Android: ${err.message ?: "error"}",
                )
              }
            }
            is InstallPromptEvent.LaunchInstaller -> {
              when (val prep = ApkInstaller.prepareInstall(context, event.apkFile)) {
                is InstallLaunchPreparation.ReadyIntent -> {
                  runCatching {
                    installApkLauncher.launch(prep.intent)
                  }.onFailure { err ->
                    appUpdateViewModel.onInstallerReturned(
                      "Gagal membuka Package Installer Android: ${err.message ?: "error"}",
                    )
                  }
                }
                is InstallLaunchPreparation.PermissionRequired -> {
                  runCatching {
                    unknownSourcesLauncher.launch(prep.settingsIntent)
                  }.onFailure { err ->
                    appUpdateViewModel.onInstallerReturned(
                      "Izin instalasi dari sumber aplikasi diperlukan di Pengaturan Android.",
                    )
                  }
                }
                is InstallLaunchPreparation.InvalidFile -> {
                  appUpdateViewModel.onInstallerReturned(prep.message)
                }
              }
            }
          }
        }
      }

      LaunchedEffect(
        uiState.currentUser?.id,
        uiState.currentUser?.plan,
        uiState.currentUser?.isAdmin,
        uiState.currentUser?.isAdminSession,
      ) {
        val currentUserId = uiState.currentUser?.id
        val isAdmin = uiState.currentUser?.isAdmin == true || uiState.currentUser?.isAdminSession == true
        cloudWorkspaceViewModel.onUserSessionChanged(
          userId = currentUserId,
          isProOrAdmin = uiState.currentUser?.isProOrAdmin == true,
        )
        localWorkspaceViewModel.onUserSessionChanged(currentUserId ?: 0L)
        adminViewModel.onUserSessionChanged(userId = currentUserId, isAdmin = isAdmin)
      }

      val effectiveDarkTheme = hybridDarkThemeOverride ?: uiState.isDarkTheme
      ChatOcongTheme(
        darkTheme = effectiveDarkTheme,
        aiLanguageMode = uiState.aiLanguageMode,
        aiLanguageCode = uiState.aiLanguageCode,
      ) {
        if (!useLegacyNativeUi) {
          HybridWebViewScreen(
            isDarkTheme = effectiveDarkTheme,
            onThemeChanged = { dark -> hybridDarkThemeOverride = dark },
            networkClient = networkClient,
            networkMonitor = networkMonitor,
            sessionDataStore = sessionDataStore,
            secureVault = hybridSecureVault,
            authRepository = authRepository,
            localProjectRepository = localProjectRepository,
            remoteUiUpdateManager = remoteUiUpdateManager,
            appUpdateViewModel = appUpdateViewModel,
            pendingEvents = pendingHybridEvents,
            onConsumePendingEvents = { pendingHybridEvents = emptyList() },
            onOpenNativeFallback = { openLocal ->
              val vaultToken = hybridSecureVault.getNativeAuthToken()
              val token = vaultToken ?: HybridCookieSync.readSessionTokenInternal()
              if (!token.isNullOrBlank()) {
                if (vaultToken.isNullOrBlank()) {
                  hybridSecureVault.saveNativeAuthToken(token)
                }
                networkClient.tokenHolder.token = token
              }
              if (openLocal && token.isNullOrBlank()) {
                authViewModel.enterOfflineLocalMode()
              } else {
                authViewModel.syncSessionFromStorage()
              }
              useLegacyNativeUi = true
            },
          )
          if (appUpdateUiState.isReleaseNotesVisible) {
            ReleaseNotesDialog(
              state = appUpdateUiState,
              onDismiss = appUpdateViewModel::closeReleaseNotes,
              onUpdateNow = {
                appUpdateViewModel.startUpdateOrInstall(ApkInstaller.canRequestPackageInstalls(context))
              },
            )
          }
          if (appUpdateUiState.availableUpdate?.isRequired == true && !appUpdateUiState.isMandatoryPromptDismissedTemporarily) {
            MandatoryUpdateDialog(
              state = appUpdateUiState,
              onUpdateNow = {
                appUpdateViewModel.startUpdateOrInstall(ApkInstaller.canRequestPackageInstalls(context))
              },
              onCancelDownload = appUpdateViewModel::cancelDownload,
              onMinimizeToBanner = appUpdateViewModel::dismissMandatoryPromptTemporarily,
            )
          }
        } else {
          Box(modifier = Modifier.fillMaxSize()) {
            ChatOcongNavRoot(
              uiState = uiState,
              chatUiState = chatUiState,
              billingUiState = billingUiState,
              adminUiState = adminUiState,
              localUiState = localUiState,
              cloudUiState = cloudUiState,
              appUpdateUiState = appUpdateUiState,
              viewModel = authViewModel,
              chatViewModel = chatViewModel,
              billingViewModel = billingViewModel,
              adminViewModel = adminViewModel,
              localWorkspaceViewModel = localWorkspaceViewModel,
              cloudWorkspaceViewModel = cloudWorkspaceViewModel,
              appUpdateViewModel = appUpdateViewModel,
              onTriggerUpdateNow = {
                appUpdateViewModel.startUpdateOrInstall(ApkInstaller.canRequestPackageInstalls(context))
              },
            )
            FilledTonalButton(
              onClick = { useLegacyNativeUi = false },
              modifier = Modifier.align(Alignment.BottomEnd).navigationBarsPadding().padding(end = 16.dp, bottom = 76.dp),
            ) {
              Text("Mode Hybrid")
            }
          }
        }
      }
    }
  }

  companion object {
    private const val KEY_USE_LEGACY_NATIVE_UI = "use_legacy_native_ui"
  }
}

@Composable
private fun ChatOcongNavRoot(
  uiState: com.example.ui.auth.AuthUiState,
  chatUiState: ChatUiState,
  billingUiState: BillingQrisUiState,
  adminUiState: AdminUiState,
  localUiState: LocalWorkspaceUiState,
  cloudUiState: CloudWorkspaceUiState,
  appUpdateUiState: AppUpdateUiState,
  viewModel: AuthViewModel,
  chatViewModel: ChatViewModel,
  billingViewModel: PremiumQrisViewModel,
  adminViewModel: AdminViewModel,
  localWorkspaceViewModel: LocalWorkspaceViewModel,
  cloudWorkspaceViewModel: CloudWorkspaceViewModel,
  appUpdateViewModel: AppUpdateViewModel,
  onTriggerUpdateNow: () -> Unit,
) {
  val navController = rememberNavController()
  val targetRoute =
    when (uiState.destination) {
      AppDestination.LOADING -> Routes.LOADING
      AppDestination.AUTH -> Routes.AUTH
      AppDestination.BLOCKED -> Routes.BLOCKED
      AppDestination.SHELL -> Routes.SHELL
    }

  LaunchedEffect(targetRoute) {
    val currentRoute = navController.currentDestination?.route
    if (currentRoute != targetRoute) {
      navController.navigate(targetRoute) {
        popUpTo(0) { inclusive = true }
        launchSingleTop = true
      }
    }
  }

  NavHost(
    navController = navController,
    startDestination = Routes.LOADING,
  ) {
    composable(Routes.LOADING) {
      LoadingSplashScreen()
    }
    composable(Routes.AUTH) {
      AuthScreen(
        uiState = uiState,
        onSelectTab = viewModel::selectTab,
        onToggleAdminMode = viewModel::toggleAdminMode,
        onLoginEmailChange = viewModel::onLoginEmailChange,
        onLoginPasswordChange = viewModel::onLoginPasswordChange,
        onToggleLoginPasswordVisible = viewModel::toggleLoginPasswordVisible,
        onSubmitLogin = viewModel::submitLogin,
        onRegEmailChange = viewModel::onRegEmailChange,
        onRegPasswordChange = viewModel::onRegPasswordChange,
        onRegConfirmChange = viewModel::onRegConfirmChange,
        onRegOtpChange = viewModel::onRegOtpChange,
        onToggleRegPasswordVisible = viewModel::toggleRegPasswordVisible,
        onToggleRegConfirmVisible = viewModel::toggleRegConfirmVisible,
        onSendOtp = viewModel::sendRegisterOtp,
        onSubmitRegister = viewModel::submitRegister,
        onAdminEmailChange = viewModel::onAdminEmailChange,
        onAdminPasswordChange = viewModel::onAdminPasswordChange,
        onAdminConfirmChange = viewModel::onAdminConfirmChange,
        onToggleAdminPasswordVisible = viewModel::toggleAdminPasswordVisible,
        onToggleAdminConfirmVisible = viewModel::toggleAdminConfirmVisible,
        onSubmitAdminAuth = viewModel::submitAdminAuth,
        onGoogleSignInStarted = viewModel::onGoogleSignInStarted,
        onGoogleCredentialResult = viewModel::handleGoogleCredentialResult,
        onGoogleSignInUnavailable = viewModel::onGoogleSignInUnavailable,
        onDismissGoogleLinkDialog = viewModel::dismissGoogleLinkDialog,
        onGoogleLinkTokenChange = viewModel::onGoogleLinkTokenChange,
        onGoogleLinkPasswordChange = viewModel::onGoogleLinkPasswordChange,
        onSubmitGoogleLink = viewModel::submitGoogleLink,
        onToggleTheme = viewModel::toggleTheme,
        onOpenForgotPasswordDialog = viewModel::openForgotPasswordDialog,
        onDismissForgotPasswordDialog = viewModel::dismissForgotPasswordDialog,
        onForgotEmailChange = viewModel::onForgotEmailChange,
        onForgotOtpChange = viewModel::onForgotOtpChange,
        onForgotNewPasswordChange = viewModel::onForgotNewPasswordChange,
        onForgotConfirmPasswordChange = viewModel::onForgotConfirmPasswordChange,
        onToggleForgotNewPasswordVisible = viewModel::toggleForgotNewPasswordVisible,
        onToggleForgotConfirmVisible = viewModel::toggleForgotConfirmVisible,
        onSendForgotOtp = viewModel::sendForgotPasswordOtp,
        onSubmitForgotPassword = viewModel::submitForgotPassword,
      )
    }
    composable(Routes.BLOCKED) {
      BlockedScreen(
        blockedState = uiState.blockedState,
        isOnline = uiState.isOnline,
        onEmailChange = viewModel::onBlockedEmailChange,
        onAppealInputChange = viewModel::onAppealInputChange,
        onToggleAppealForm = viewModel::showAppealForm,
        onSubmitAppeal = viewModel::submitAppeal,
        onRefreshStatus = { viewModel.refreshBlockedStatus() },
        onBackToLogin = viewModel::backToLoginFromBlocked,
        onEnterOfflineLocalMode = viewModel::enterOfflineLocalMode,
      )
    }
    composable(Routes.SHELL) {
      StageOneShellScreen(
        uiState = uiState,
        authViewModel = viewModel,
        chatUiState = chatUiState,
        chatViewModel = chatViewModel,
        billingUiState = billingUiState,
        billingViewModel = billingViewModel,
        adminUiState = adminUiState,
        adminViewModel = adminViewModel,
        localUiState = localUiState,
        localViewModel = localWorkspaceViewModel,
        cloudUiState = cloudUiState,
        cloudViewModel = cloudWorkspaceViewModel,
        onToggleTheme = viewModel::toggleTheme,
        onLogout = viewModel::logout,
        appUpdateState = appUpdateUiState,
        onCheckUpdateManual = appUpdateViewModel::checkForUpdatesManual,
        onUpdateNow = onTriggerUpdateNow,
        onCancelUpdateDownload = appUpdateViewModel::cancelDownload,
        onOpenUpdateReleaseNotes = appUpdateViewModel::openReleaseNotes,
        onDismissOptionalUpdateBanner = appUpdateViewModel::dismissOptionalUpdateBanner,
        onAccountSectionOpened = appUpdateViewModel::onSettingsOpened,
      )
    }
  }

  if (appUpdateUiState.isReleaseNotesVisible) {
    ReleaseNotesDialog(
      state = appUpdateUiState,
      onDismiss = appUpdateViewModel::closeReleaseNotes,
      onUpdateNow = onTriggerUpdateNow,
    )
  }

  if (appUpdateUiState.availableUpdate?.isRequired == true && !appUpdateUiState.isMandatoryPromptDismissedTemporarily) {
    MandatoryUpdateDialog(
      state = appUpdateUiState,
      onUpdateNow = onTriggerUpdateNow,
      onCancelDownload = appUpdateViewModel::cancelDownload,
      onMinimizeToBanner = appUpdateViewModel::dismissMandatoryPromptTemporarily,
    )
  }
}

@Composable
private fun LoadingSplashScreen() {
  val ocongColors = LocalOcongColors.current
  Box(
    modifier = Modifier.fillMaxSize().background(ocongColors.bgMain),
    contentAlignment = Alignment.Center,
  ) {
    Column(
      horizontalAlignment = Alignment.CenterHorizontally,
      verticalArrangement = Arrangement.spacedBy(16.dp),
    ) {
      Image(
        painter = painterResource(id = R.drawable.ic_ocong_brand_logo),
        contentDescription = stringResource(R.string.cd_app_logo),
        modifier = Modifier.size(96.dp).clip(RoundedCornerShape(24.dp)),
      )
      Text(
        text = stringResource(R.string.app_name),
        style = MaterialTheme.typography.titleLarge,
        fontWeight = FontWeight.Bold,
        color = ocongColors.textPrimary,
      )
      CircularProgressIndicator(
        modifier = Modifier.size(30.dp),
        color = ocongColors.accent,
        strokeWidth = 3.dp,
      )
      Text(
        text = "Memeriksa sesi Chat Ocong...",
        style = MaterialTheme.typography.bodyMedium,
        color = ocongColors.textSecondary,
      )
    }
  }
}
