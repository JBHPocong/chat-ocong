package com.example

import android.content.Context
import android.content.Intent
import android.provider.Settings
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.test.core.app.ApplicationProvider
import com.example.core.network.ApiConfig
import com.example.core.network.NetworkMonitor
import com.example.core.network.UserDto
import com.example.core.update.ApkArchiveInfo
import com.example.core.update.ApkArchiveInspector
import com.example.core.update.ApkInstaller
import com.example.core.update.ApkSecurityValidator
import com.example.core.update.ApkUpdateDownloader
import com.example.core.update.ApkVerificationResult
import com.example.core.update.AppUpdateMetadata
import com.example.core.update.AppUpdateStatus
import com.example.core.update.AppUpdateUiState
import com.example.core.update.InstallLaunchPreparation
import com.example.core.update.UpdateAvailability
import com.example.core.update.UrlValidationResult
import com.example.data.local.SessionDataStore
import com.example.data.repository.AppUpdateRepository
import com.example.data.repository.DownloadAndVerifyOutcome
import com.example.data.repository.UpdateCheckOutcome
import com.example.ui.theme.ChatOcongTheme
import com.example.ui.update.AppUpdateSettingsCard
import com.example.ui.update.AppUpdateViewModel
import com.example.ui.update.InstallPromptEvent
import com.example.ui.update.MandatoryUpdateDialog
import com.example.ui.update.ReleaseNotesDialog
import com.example.ui.update.ShellUpdateBanner
import com.squareup.moshi.Moshi
import com.squareup.moshi.kotlin.reflect.KotlinJsonAdapterFactory
import java.io.File
import java.net.SocketTimeoutException
import java.net.UnknownHostException
import java.security.MessageDigest
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.test.UnconfinedTestDispatcher
import kotlinx.coroutines.test.resetMain
import kotlinx.coroutines.test.setMain
import kotlinx.coroutines.withTimeout
import okhttp3.Interceptor
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Protocol
import okhttp3.Request
import okhttp3.Response
import okhttp3.ResponseBody.Companion.toResponseBody
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@OptIn(ExperimentalCoroutinesApi::class)
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [36], qualifiers = "w411dp-h891dp-xxhdpi")
class AppUpdateTests {

  @get:Rule
  val composeRule = createComposeRule()

  private val mainDispatcher = UnconfinedTestDispatcher()
  private lateinit var context: Context
  private lateinit var moshi: Moshi
  private lateinit var sessionDataStore: SessionDataStore
  private lateinit var tempCacheDir: File
  private val trackedVmStore = androidx.lifecycle.ViewModelStore()
  private val trackedMonitors = mutableListOf<NetworkMonitor>()
  private val trackedClients = mutableListOf<OkHttpClient>()
  private var vmCounter = 0

  private fun trackMonitor(monitor: NetworkMonitor): NetworkMonitor =
    monitor.also { trackedMonitors += it }

  private fun trackClient(client: OkHttpClient): OkHttpClient =
    client.also { trackedClients += it }

  private fun trackVm(vm: AppUpdateViewModel): AppUpdateViewModel =
    vm.also { trackedVmStore.put("update_${vmCounter++}", it) }

  private fun inertHttpClient(): OkHttpClient =
    buildInterceptorClient { req -> jsonResponse(req, 503, """{"error":"unexpected network call in test"}""") }

  private val validSigningHex =
    "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"

  private class FakeNetworkMonitor(
    context: Context,
    var online: Boolean = true,
  ) : NetworkMonitor(context) {
    override fun refresh(): Boolean = online
  }

  private class FakeArchiveInspector(
    private val archiveInfoProvider: (File) -> ApkArchiveInfo?,
    private val installedDigests: Set<String>,
  ) : ApkArchiveInspector {
    override fun inspectArchive(apkFile: File): ApkArchiveInfo? = archiveInfoProvider(apkFile)

    override fun getInstalledSigningSha256(packageName: String): Set<String> = installedDigests
  }

  private class FakeUpdateRepository(
    context: Context,
    sessionDataStore: SessionDataStore,
    networkMonitor: NetworkMonitor,
    moshi: Moshi,
    cacheDir: File,
    var checkHandler: (forceRefresh: Boolean, minIntervalMs: Long, nowMs: Long) -> UpdateCheckOutcome = { _, _, now ->
      UpdateCheckOutcome.UpToDate(1, "1.0", now)
    },
    var downloadHandler: (UpdateAvailability, (Long, Long, Int) -> Unit) -> DownloadAndVerifyOutcome = { _, _ ->
      DownloadAndVerifyOutcome.Failed("not configured")
    },
    var verifyFileHandler: (File, UpdateAvailability) -> ApkVerificationResult = { _, _ ->
      ApkVerificationResult.Invalid("not valid")
    },
  ) : AppUpdateRepository(
    context = context,
    sessionDataStore = sessionDataStore,
    networkMonitor = networkMonitor,
    moshi = moshi,
    httpClient =
      OkHttpClient.Builder()
        .addInterceptor(
          Interceptor { chain ->
            Response.Builder()
              .request(chain.request())
              .protocol(Protocol.HTTP_1_1)
              .code(503)
              .message("OfflineFake")
              .body("""{"error":"unexpected network call in FakeUpdateRepository"}""".toResponseBody("application/json".toMediaType()))
              .build()
          },
        )
        .build(),
    cacheDirProvider = { cacheDir },
    installedVersionCodeProvider = { 1 },
    installedVersionNameProvider = { "1.0" },
    installedPackageNameProvider = { "com.chatocong" },
  ) {
    var checkCallCount = 0

    override suspend fun checkForUpdate(
      forceRefresh: Boolean,
      minIntervalMs: Long,
      nowMs: Long,
    ): UpdateCheckOutcome {
      checkCallCount++
      return checkHandler(forceRefresh, minIntervalMs, nowMs)
    }

    override suspend fun downloadAndVerifyUpdate(
      availability: UpdateAvailability,
      onProgress: (Long, Long, Int) -> Unit,
    ): DownloadAndVerifyOutcome {
      return downloadHandler(availability, onProgress)
    }
  }

  @Before
  fun setUp() {
    clearFileProviderCache()
    Dispatchers.setMain(mainDispatcher)
    context = ApplicationProvider.getApplicationContext()
    moshi = Moshi.Builder().addLast(KotlinJsonAdapterFactory()).build()
    sessionDataStore = SessionDataStore(context, moshi)
    tempCacheDir = createTempDirCompat("ocong_update_test")
    runBlocking {
      withTimeout(10_000L) {
        sessionDataStore.saveUpdateCheckCache(0L, null)
        sessionDataStore.saveDismissedUpdateVersion(0)
        sessionDataStore.clearSession()
      }
    }
  }

  @After
  fun tearDown() {
    trackedVmStore.clear()
    trackedMonitors.forEach { runCatching { it.unregister() } }
    trackedMonitors.clear()
    trackedClients.forEach { client ->
      runCatching { client.dispatcher.cancelAll() }
      runCatching { client.dispatcher.executorService.shutdownNow() }
      runCatching { client.connectionPool.evictAll() }
    }
    trackedClients.clear()
    clearFileProviderCache()
    Dispatchers.resetMain()
    tempCacheDir.deleteRecursively()
  }

  private fun clearFileProviderCache() {
    runCatching {
      androidx.core.content.FileProvider::class.java.declaredFields
        .filter {
          java.lang.reflect.Modifier.isStatic(it.modifiers) &&
            MutableMap::class.java.isAssignableFrom(it.type)
        }
        .forEach { field ->
          field.isAccessible = true
          (field.get(null) as? MutableMap<*, *>)?.clear()
        }
    }
  }

  private suspend fun awaitUntil(timeoutMs: Long = 5_000L, predicate: suspend () -> Boolean) {
    withTimeout(timeoutMs) {
      while (!predicate()) {
        org.robolectric.Shadows.shadowOf(android.os.Looper.getMainLooper()).idle()
        delay(10L)
      }
    }
  }

  private fun createTempDirCompat(prefix: String): File {
    val dir = File(context.cacheDir, "${prefix}_${System.nanoTime()}")
    dir.mkdirs()
    return dir
  }

  private fun sha256Hex(bytes: ByteArray): String {
    return MessageDigest.getInstance("SHA-256").digest(bytes).joinToString("") { "%02x".format(it) }
  }

  private fun buildInterceptorClient(handler: (Request) -> Response): OkHttpClient {
    return trackClient(
      OkHttpClient.Builder()
        .addInterceptor(
          Interceptor { chain -> handler(chain.request()) },
        )
        .build(),
    )
  }

  private fun jsonResponse(
    request: Request,
    code: Int,
    json: String,
    headers: Map<String, String> = emptyMap(),
  ): Response {
    val builder =
      Response.Builder()
        .request(request)
        .protocol(Protocol.HTTP_1_1)
        .code(code)
        .message("OK")
        .body(json.toResponseBody("application/json".toMediaType()))
    headers.forEach { (k, v) -> builder.header(k, v) }
    return builder.build()
  }

  private fun binaryResponse(
    request: Request,
    code: Int,
    bytes: ByteArray,
    contentType: String = "application/vnd.android.package-archive",
  ): Response {
    return Response.Builder()
      .request(request)
      .protocol(Protocol.HTTP_1_1)
      .code(code)
      .message("OK")
      .header("Content-Type", contentType)
      .body(bytes.toResponseBody(contentType.toMediaType()))
      .build()
  }

  private fun redirectResponse(request: Request, code: Int, location: String): Response {
    return Response.Builder()
      .request(request)
      .protocol(Protocol.HTTP_1_1)
      .code(code)
      .message("Found")
      .header("Location", location)
      .body(ByteArray(0).toResponseBody(null))
      .build()
  }

  // Test 1 & 2: URL & metadata security validation
  @Test
  fun urlValidator_rejectsHttpUntrustedCredentialsAndNonApk_acceptsOfficialGithubRelease() {
    assertTrue(
      ApkSecurityValidator.validateApkDownloadUrl("http://github.com/JBHPocong/chat-ocong/releases/download/v1.0.1/app.apk")
        is UrlValidationResult.Invalid,
    )
    assertTrue(
      ApkSecurityValidator.validateApkDownloadUrl("https://evil.example.com/chat-ocong-v1.0.1.apk")
        is UrlValidationResult.Invalid,
    )
    assertTrue(
      ApkSecurityValidator.validateApkDownloadUrl("https://user:pass@github.com/JBHPocong/chat-ocong/releases/download/v1.0.1/app.apk")
        is UrlValidationResult.Invalid,
    )
    assertTrue(
      ApkSecurityValidator.validateApkDownloadUrl("https://github.com/JBHPocong/chat-ocong/releases/download/v1.0.1/payload.zip")
        is UrlValidationResult.Invalid,
    )
    assertTrue(
      ApkSecurityValidator.validateApkDownloadUrl("https://github.com/SomeoneElse/other-repo/releases/download/v1.0.1/app.apk")
        is UrlValidationResult.Invalid,
    )
    assertTrue(
      ApkSecurityValidator.validateApkDownloadUrl("https://github.com/JBHPocong/chat-ocong/releases/../raw/app.apk")
        is UrlValidationResult.Invalid,
    )

    val okGithub =
      ApkSecurityValidator.validateApkDownloadUrl(
        "https://github.com/JBHPocong/chat-ocong/releases/download/v1.0.1/chat-ocong-v1.0.1.apk",
      )
    assertTrue(okGithub is UrlValidationResult.Valid)

    val okCdn =
      ApkSecurityValidator.validateApkDownloadUrl(
        "https://objects.githubusercontent.com/github-production-release-asset/123/chat-ocong-v1.0.1.apk",
      )
    assertTrue(okCdn is UrlValidationResult.Valid)
  }

  // Test 3: Same versionCode & newer versionCode (including ambiguous versionName like 1.0.9 vs 1.0.10)
  @Test
  fun repository_detectsNewerVersionByVersionCode_andSuppressesSameOrOlderVersionCode() = runBlocking {
    val fakeApkBytes = "FAKE-APK-BYTES-V2".toByteArray()
    val fakeSha = sha256Hex(fakeApkBytes)
    val networkMonitor = trackMonitor(FakeNetworkMonitor(context, online = true))
    var remoteVersionCode = 1
    var remoteVersionName = "1.0"

    val client =
      buildInterceptorClient { req ->
        val json =
          """
          {
            "versionCode": $remoteVersionCode,
            "versionName": "$remoteVersionName",
            "downloadUrl": "https://github.com/JBHPocong/chat-ocong/releases/download/v$remoteVersionName/chat-ocong-v$remoteVersionName.apk",
            "releaseNotes": "Perbaikan stabilitas",
            "fileSize": ${fakeApkBytes.size},
            "sha256": "$fakeSha",
            "releaseDate": "2026-12-01T00:00:00Z",
            "minimumSupportedVersionCode": 1,
            "updateRequired": false,
            "packageName": "com.chatocong",
            "signingSha256": "$validSigningHex"
          }
          """.trimIndent()
        jsonResponse(req, 200, json)
      }

    val repo =
      AppUpdateRepository(
        context = context,
        sessionDataStore = sessionDataStore,
        networkMonitor = networkMonitor,
        moshi = moshi,
        httpClient = client,
        archiveInspector = FakeArchiveInspector({ null }, setOf(validSigningHex)),
        cacheDirProvider = { tempCacheDir },
        installedVersionCodeProvider = { 9 },
        installedVersionNameProvider = { "1.0.9" },
        installedPackageNameProvider = { "com.chatocong" },
      )

    // Same or lower versionCode -> UpToDate
    remoteVersionCode = 9
    remoteVersionName = "1.0.9"
    val sameOutcome = repo.checkForUpdate(forceRefresh = true, nowMs = 1_000L)
    assertTrue(sameOutcome is UpdateCheckOutcome.UpToDate)

    // Ambiguous versionName string ("1.0.10" < "1.0.9" lexicographically) but versionCode = 10 > 9 -> UpdateAvailable
    remoteVersionCode = 10
    remoteVersionName = "1.0.10"
    val newerOutcome = repo.checkForUpdate(forceRefresh = true, nowMs = 2_000L)
    assertTrue(newerOutcome is UpdateCheckOutcome.UpdateAvailable)
    val avail = (newerOutcome as UpdateCheckOutcome.UpdateAvailable).availability
    assertEquals(10, avail.metadata.versionCode)
    assertEquals("1.0.10", avail.metadata.versionName)
    assertFalse(avail.isRequired)
  }

  // Test 4: Throttling / caching + GitHub Releases API fallback
  @Test
  fun repository_respectsCacheInterval_andFallsBackToGithubReleasesApiOn404() = runBlocking {
    val fakeApkBytes = "SIGNED-APK-CONTENT".toByteArray()
    val fakeSha = sha256Hex(fakeApkBytes)
    val networkMonitor = trackMonitor(FakeNetworkMonitor(context, online = true))
    var networkHits = 0

    val client =
      buildInterceptorClient { req ->
        networkHits++
        when (req.url.toString()) {
          ApiConfig.UPDATE_METADATA_URL -> jsonResponse(req, 404, """{"message":"Not Found"}""")
          ApiConfig.GITHUB_LATEST_RELEASE_API_URL -> {
            val apiJson =
              """
              {
                "tag_name": "v1.0.2",
                "name": "Chat Ocong v1.0.2",
                "body": "Fitur baru dan perbaikan.\nversionCode: 3\nsha256: $fakeSha",
                "published_at": "2026-12-05T10:00:00Z",
                "draft": false,
                "prerelease": false,
                "assets": [
                  {
                    "name": "chat-ocong-v1.0.2.apk",
                    "browser_download_url": "https://github.com/JBHPocong/chat-ocong/releases/download/v1.0.2/chat-ocong-v1.0.2.apk",
                    "size": ${fakeApkBytes.size},
                    "content_type": "application/vnd.android.package-archive"
                  }
                ]
              }
              """.trimIndent()
            jsonResponse(req, 200, apiJson)
          }
          else -> jsonResponse(req, 404, "{}")
        }
      }

    val repo =
      AppUpdateRepository(
        context = context,
        sessionDataStore = sessionDataStore,
        networkMonitor = networkMonitor,
        moshi = moshi,
        httpClient = client,
        archiveInspector = FakeArchiveInspector({ null }, setOf(validSigningHex)),
        cacheDirProvider = { tempCacheDir },
        installedVersionCodeProvider = { 1 },
        installedVersionNameProvider = { "1.0" },
        installedPackageNameProvider = { "com.chatocong" },
      )

    val first = repo.checkForUpdate(forceRefresh = false, minIntervalMs = AppUpdateRepository.AUTO_CHECK_INTERVAL_MS, nowMs = 10_000L)
    assertTrue(first is UpdateCheckOutcome.UpdateAvailable)
    assertEquals(2, networkHits) // primary 404 + fallback API 200
    assertEquals(3, (first as UpdateCheckOutcome.UpdateAvailable).availability.metadata.versionCode)

    // Within 6 hours -> served from cache with zero additional network hits
    val cached = repo.checkForUpdate(forceRefresh = false, minIntervalMs = AppUpdateRepository.AUTO_CHECK_INTERVAL_MS, nowMs = 60_000L)
    assertTrue(cached is UpdateCheckOutcome.UpdateAvailable)
    assertTrue((cached as UpdateCheckOutcome.UpdateAvailable).fromCache)
    assertEquals(2, networkHits)

    // Force refresh -> hits network again
    val forced = repo.checkForUpdate(forceRefresh = true, minIntervalMs = 0L, nowMs = 65_000L)
    assertTrue(forced is UpdateCheckOutcome.UpdateAvailable)
    assertFalse((forced as UpdateCheckOutcome.UpdateAvailable).fromCache)
    assertEquals(4, networkHits)
  }

  // Test 5: Offline handling preserves user data & does not crash or spam
  @Test
  fun repository_handlesOfflineGracefullyWithoutDestroyingSessionData() = runBlocking {
    val existingUser =
      UserDto(
        id = 42L,
        email = "user@chatocong.id",
        username = "ocongdev",
        plan = "pro",
        authProvider = "email",
      )
    sessionDataStore.saveSession("jwt-token-aman", existingUser)

    val networkMonitor = trackMonitor(FakeNetworkMonitor(context, online = false))
    var networkCalled = false
    val client = buildInterceptorClient { req ->
      networkCalled = true
      jsonResponse(req, 200, "{}")
    }

    val repo =
      AppUpdateRepository(
        context = context,
        sessionDataStore = sessionDataStore,
        networkMonitor = networkMonitor,
        moshi = moshi,
        httpClient = client,
        archiveInspector = FakeArchiveInspector({ null }, setOf(validSigningHex)),
        cacheDirProvider = { tempCacheDir },
        installedVersionCodeProvider = { 1 },
        installedVersionNameProvider = { "1.0" },
        installedPackageNameProvider = { "com.chatocong" },
      )

    val outcome = repo.checkForUpdate(forceRefresh = true, nowMs = 10_000L)
    assertTrue(outcome is UpdateCheckOutcome.Offline)
    assertFalse(networkCalled)

    val snapshotAfter = sessionDataStore.getSnapshot()
    assertEquals("jwt-token-aman", snapshotAfter.token)
    assertEquals("user@chatocong.id", snapshotAfter.cachedUser?.email)
  }

  // Test 6 & 7: Security verification (SHA-256, size, packageName, versionCode, signing key)
  @Test
  fun securityValidator_rejectsTamperedChecksumWrongSizeWrongPackageDowngradeAndWrongSigner() {
    val apkBytes = "VALID-SIGNED-APK-BINARY-PAYLOAD".toByteArray()
    val validSha = sha256Hex(apkBytes)
    val apkFile = File(tempCacheDir, "test-update.apk").apply { writeBytes(apkBytes) }

    val baseMeta =
      AppUpdateMetadata(
        versionCode = 2,
        versionName = "1.0.1",
        downloadUrl = "https://github.com/JBHPocong/chat-ocong/releases/download/v1.0.1/chat-ocong-v1.0.1.apk",
        releaseNotes = "Update keamanan",
        fileSize = apkBytes.size.toLong(),
        sha256 = validSha,
        releaseDate = "2026-12-01T00:00:00Z",
        minimumSupportedVersionCode = 1,
        updateRequired = false,
        packageName = "com.chatocong",
        signingSha256 = validSigningHex,
      )

    val validInspector =
      FakeArchiveInspector(
        archiveInfoProvider = {
          ApkArchiveInfo(
            packageName = "com.chatocong",
            versionCode = 2,
            versionName = "1.0.1",
            signingSha256Digests = setOf(validSigningHex),
          )
        },
        installedDigests = setOf(validSigningHex),
      )

    // 1. Valid
    assertTrue(
      ApkSecurityValidator.verifyDownloadedApk(apkFile, baseMeta, "com.chatocong", 1, validInspector)
        is ApkVerificationResult.Valid,
    )

    // 2. Tampered SHA-256
    val badShaMeta = baseMeta.copy(sha256 = "b".repeat(64))
    val shaFail = ApkSecurityValidator.verifyDownloadedApk(apkFile, badShaMeta, "com.chatocong", 1, validInspector)
    assertTrue(shaFail is ApkVerificationResult.Invalid)
    assertTrue((shaFail as ApkVerificationResult.Invalid).reason.contains("SHA-256", ignoreCase = true))

    // 3. Mismatched file size
    val badSizeMeta = baseMeta.copy(fileSize = apkBytes.size.toLong() + 10L)
    val sizeFail = ApkSecurityValidator.verifyDownloadedApk(apkFile, badSizeMeta, "com.chatocong", 1, validInspector)
    assertTrue(sizeFail is ApkVerificationResult.Invalid)
    assertTrue((sizeFail as ApkVerificationResult.Invalid).reason.contains("Ukuran", ignoreCase = true))

    // 4. Wrong package name inside APK
    val wrongPkgInspector =
      FakeArchiveInspector(
        archiveInfoProvider = { ApkArchiveInfo("com.evil.clone", 2, "1.0.1", setOf(validSigningHex)) },
        installedDigests = setOf(validSigningHex),
      )
    val pkgFail = ApkSecurityValidator.verifyDownloadedApk(apkFile, baseMeta, "com.chatocong", 1, wrongPkgInspector)
    assertTrue(pkgFail is ApkVerificationResult.Invalid)
    assertTrue((pkgFail as ApkVerificationResult.Invalid).reason.contains("Package name", ignoreCase = true))

    // 5. Downgrade / equal versionCode inside APK
    val downgradeInspector =
      FakeArchiveInspector(
        archiveInfoProvider = { ApkArchiveInfo("com.chatocong", 1, "1.0", setOf(validSigningHex)) },
        installedDigests = setOf(validSigningHex),
      )
    val downgradeFail = ApkSecurityValidator.verifyDownloadedApk(apkFile, baseMeta, "com.chatocong", 1, downgradeInspector)
    assertTrue(downgradeFail is ApkVerificationResult.Invalid)

    // 6. Incompatible signing key
    val wrongSignerHex = "c".repeat(64)
    val wrongSignerInspector =
      FakeArchiveInspector(
        archiveInfoProvider = { ApkArchiveInfo("com.chatocong", 2, "1.0.1", setOf(wrongSignerHex)) },
        installedDigests = setOf(validSigningHex),
      )
    val sigFail = ApkSecurityValidator.verifyDownloadedApk(apkFile, baseMeta, "com.chatocong", 1, wrongSignerInspector)
    assertTrue(sigFail is ApkVerificationResult.Invalid)
    assertTrue((sigFail as ApkVerificationResult.Invalid).reason.contains("signing key", ignoreCase = true))
  }

  // Test 8: Download over HTTPS redirect, progress reporting, failure cleanup, and keeping old APK until installed
  @Test
  fun downloaderAndRepository_tracksProgressFollowsTrustedRedirectAndDeletesCorruptApk() = runBlocking {
    val payload = ByteArray(96 * 1024) { (it % 127).toByte() }
    val validSha = sha256Hex(payload)
    val networkMonitor = trackMonitor(FakeNetworkMonitor(context, online = true))

    val downloadUrl = "https://github.com/JBHPocong/chat-ocong/releases/download/v1.0.1/chat-ocong-v1.0.1.apk"
    val cdnUrl = "https://objects.githubusercontent.com/github-production-release-asset/chat-ocong-v1.0.1.apk"

    val client =
      buildInterceptorClient { req ->
        when (req.url.toString()) {
          downloadUrl -> redirectResponse(req, 302, cdnUrl)
          cdnUrl -> binaryResponse(req, 200, payload)
          else -> jsonResponse(req, 404, "{}")
        }
      }

    val validInspector =
      FakeArchiveInspector(
        archiveInfoProvider = { ApkArchiveInfo("com.chatocong", 2, "1.0.1", setOf(validSigningHex)) },
        installedDigests = setOf(validSigningHex),
      )

    val repo =
      AppUpdateRepository(
        context = context,
        sessionDataStore = sessionDataStore,
        networkMonitor = networkMonitor,
        moshi = moshi,
        httpClient = client,
        archiveInspector = validInspector,
        cacheDirProvider = { tempCacheDir },
        installedVersionCodeProvider = { 1 },
        installedVersionNameProvider = { "1.0" },
        installedPackageNameProvider = { "com.chatocong" },
      )

    val goodMeta =
      AppUpdateMetadata(
        versionCode = 2,
        versionName = "1.0.1",
        downloadUrl = downloadUrl,
        releaseNotes = "Rilis baru",
        fileSize = payload.size.toLong(),
        sha256 = validSha,
        releaseDate = "2026-12-01T00:00:00Z",
        minimumSupportedVersionCode = 1,
        updateRequired = false,
        packageName = "com.chatocong",
        signingSha256 = validSigningHex,
      )
    val avail = UpdateAvailability(1, "1.0", goodMeta, isRequired = false)

    val progressEvents = mutableListOf<Int>()
    val result = repo.downloadAndVerifyUpdate(avail) { _, _, pct -> progressEvents += pct }
    assertTrue(result is DownloadAndVerifyOutcome.Verified)
    val verifiedFile = (result as DownloadAndVerifyOutcome.Verified).apkFile
    assertTrue(verifiedFile.exists())
    assertTrue(progressEvents.contains(100))

    // Now test tampered checksum: repository MUST reject and delete downloaded file
    val badShaAvail = avail.copy(metadata = goodMeta.copy(sha256 = "f".repeat(64)))
    val failedResult = repo.downloadAndVerifyUpdate(badShaAvail) { _, _, _ -> }
    assertTrue(failedResult is DownloadAndVerifyOutcome.Failed)
    assertFalse(verifiedFile.exists())

    // Test untrusted redirect rejection
    val evilClient =
      buildInterceptorClient { req ->
        redirectResponse(req, 302, "https://attacker.invalid/malware.apk")
      }
    val evilDownload =
      ApkUpdateDownloader.downloadApk(
        httpClient = evilClient,
        downloadUrl = downloadUrl,
        expectedFileSize = payload.size.toLong(),
        cacheDir = tempCacheDir,
        versionCode = 3,
      ) { _, _, _ -> }
    assertTrue(evilDownload is com.example.core.update.ApkDownloadResult.Failure)

    // Test obsolete cleanup keeps future APK (v4) and removes installed/old APKs (v1, v2) and .part
    val v1File = ApkUpdateDownloader.targetApkFile(tempCacheDir, 1).apply { writeText("old") }
    val v2File = ApkUpdateDownloader.targetApkFile(tempCacheDir, 2).apply { writeText("current") }
    val v4File = ApkUpdateDownloader.targetApkFile(tempCacheDir, 4).apply { writeText("next") }
    val partFile = File(v4File.parentFile, "${v4File.name}.part").apply { writeText("partial") }

    ApkUpdateDownloader.cleanupObsoleteUpdateApks(tempCacheDir, installedVersionCode = 2)
    assertFalse(v1File.exists())
    assertFalse(v2File.exists())
    assertFalse(partFile.exists())
    assertTrue(v4File.exists())
  }

  // Test 9: AppUpdateViewModel triggers (startup, 30m inactivity resume, settings, manual, dismiss, mandatory)
  @Test
  fun viewModel_triggersChecksCorrectly_handlesDismissalAndMandatoryAndPermissionFlow() = runBlocking {
    var fakeClockMs = 1_000_000L
    val networkMonitor = trackMonitor(FakeNetworkMonitor(context, online = true))
    val optionalMeta =
      AppUpdateMetadata(
        versionCode = 2,
        versionName = "1.0.1",
        downloadUrl = "https://github.com/JBHPocong/chat-ocong/releases/download/v1.0.1/chat-ocong-v1.0.1.apk",
        releaseNotes = "Changelog v1.0.1",
        fileSize = 1024L,
        sha256 = "a".repeat(64),
        packageName = "com.chatocong",
      )
    val optionalAvail = UpdateAvailability(1, "1.0", optionalMeta, isRequired = false)

    val repo =
      FakeUpdateRepository(
        context = context,
        sessionDataStore = sessionDataStore,
        networkMonitor = networkMonitor,
        moshi = moshi,
        cacheDir = tempCacheDir,
        checkHandler = { _, _, now -> UpdateCheckOutcome.UpdateAvailable(optionalAvail, checkedAtMs = now) },
      )

    val vm = trackVm(AppUpdateViewModel(repository = repo, clockMs = { fakeClockMs }))
    awaitUntil { repo.checkCallCount == 1 && vm.uiState.value.shouldShowShellBanner }
    assertEquals(1, repo.checkCallCount) // startup check
    assertTrue(vm.uiState.value.shouldShowShellBanner)

    // Background + short resume (< 30 min) -> does NOT trigger another check
    vm.onAppBackgrounded()
    fakeClockMs += 5 * 60 * 1000L
    vm.onAppForegrounded(canRequestInstalls = true)
    delay(80L)
    assertEquals(1, repo.checkCallCount)

    // Background + long inactivity (>= 30 min) -> triggers automatic re-check
    vm.onAppBackgrounded()
    fakeClockMs += AppUpdateRepository.INACTIVITY_RECHECK_THRESHOLD_MS + 1_000L
    vm.onAppForegrounded(canRequestInstalls = true)
    awaitUntil { repo.checkCallCount == 2 }
    assertEquals(2, repo.checkCallCount)

    // Opening Settings triggers check
    vm.onSettingsOpened()
    awaitUntil { repo.checkCallCount == 3 }
    assertEquals(3, repo.checkCallCount)

    // Manual button check forces refresh and sets manual feedback
    vm.checkForUpdatesManual()
    awaitUntil { repo.checkCallCount == 4 && vm.uiState.value.showManualFeedback }
    assertEquals(4, repo.checkCallCount)
    assertTrue(vm.uiState.value.showManualFeedback)

    // Dismissing optional update hides banner persistently for that versionCode
    vm.dismissOptionalUpdateBanner()
    awaitUntil {
      !vm.uiState.value.shouldShowShellBanner &&
        sessionDataStore.getSnapshot().updateDismissedVersionCode == 2
    }
    assertFalse(vm.uiState.value.shouldShowShellBanner)
    assertTrue(vm.uiState.value.hasUpdateAvailable)
    assertEquals(2, sessionDataStore.getSnapshot().updateDismissedVersionCode)

    // Mandatory update cannot be dismissed permanently
    val mandatoryAvail =
      UpdateAvailability(
        installedVersionCode = 1,
        installedVersionName = "1.0",
        metadata = optionalMeta.copy(versionCode = 5, versionName = "2.0.0", updateRequired = true),
        isRequired = true,
      )
    repo.checkHandler = { _, _, now -> UpdateCheckOutcome.UpdateAvailable(mandatoryAvail, checkedAtMs = now) }
    vm.checkForUpdatesManual()
    awaitUntil { repo.checkCallCount == 5 && vm.uiState.value.availableUpdate?.isRequired == true }
    assertTrue(vm.uiState.value.availableUpdate?.isRequired == true)
    vm.dismissOptionalUpdateBanner()
    delay(50L)
    assertTrue(vm.uiState.value.shouldShowShellBanner)
  }

  // Test 10: Android 8+ Permission & PackageInstaller FileProvider Intent preparation
  @Test
  fun apkInstaller_requestsUnknownSourcesWhenDenied_andBuildsFileProviderViewIntentWhenAllowed() {
    val updatesDir = ApkUpdateDownloader.updatesCacheDir(tempCacheDir)
    // Put dummy APK inside real context.cacheDir/updates/ so FileProvider resolves <cache-path path="updates/"/>
    val realUpdatesDir = ApkUpdateDownloader.updatesCacheDir(context.cacheDir)
    val realApkFile = File(realUpdatesDir, "chat-ocong-v2.apk").apply { writeBytes("APK".toByteArray()) }

    try {
      val deniedPrep = ApkInstaller.prepareInstall(context, realApkFile, canRequestInstalls = false)
      assertTrue(deniedPrep is InstallLaunchPreparation.PermissionRequired)
      val settingsIntent = (deniedPrep as InstallLaunchPreparation.PermissionRequired).settingsIntent
      assertEquals(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, settingsIntent.action)
      assertEquals("package:${context.packageName}", settingsIntent.dataString)

      val allowedPrep = ApkInstaller.prepareInstall(context, realApkFile, canRequestInstalls = true)
      assertTrue(allowedPrep is InstallLaunchPreparation.ReadyIntent)
      val viewIntent = (allowedPrep as InstallLaunchPreparation.ReadyIntent).intent
      assertEquals(Intent.ACTION_VIEW, viewIntent.action)
      assertEquals("application/vnd.android.package-archive", viewIntent.type)
      assertTrue((viewIntent.flags and Intent.FLAG_GRANT_READ_URI_PERMISSION) != 0)
      assertNotNull(viewIntent.data)
      assertTrue(viewIntent.data.toString().contains("${context.packageName}.fileprovider"))
    } finally {
      realApkFile.delete()
      updatesDir.deleteRecursively()
    }
  }

  // Test 11: ViewModel install permission return flow emits LaunchInstaller event once granted
  @Test
  fun viewModel_downloadThenPermissionGrant_triggersInstallEvent() = runBlocking {
    val realUpdatesDir = ApkUpdateDownloader.updatesCacheDir(context.cacheDir)
    val apkFile = File(realUpdatesDir, "chat-ocong-v2.apk").apply { writeBytes("APK-VERIFIED".toByteArray()) }
    val events = mutableListOf<InstallPromptEvent>()
    var collectJob: kotlinx.coroutines.Job? = null
    try {
      val networkMonitor = trackMonitor(FakeNetworkMonitor(context, online = true))
      val avail =
        UpdateAvailability(
          installedVersionCode = 1,
          installedVersionName = "1.0",
          metadata =
            AppUpdateMetadata(
              versionCode = 2,
              versionName = "1.0.1",
              downloadUrl = "https://github.com/JBHPocong/chat-ocong/releases/download/v1.0.1/chat-ocong-v1.0.1.apk",
              sha256 = sha256Hex("APK-VERIFIED".toByteArray()),
              fileSize = "APK-VERIFIED".toByteArray().size.toLong(),
            ),
          isRequired = false,
        )

      val installerRepo =
        object : AppUpdateRepository(
          context = context,
          sessionDataStore = sessionDataStore,
          networkMonitor = networkMonitor,
          moshi = moshi,
          httpClient = inertHttpClient(),
          archiveInspector =
            FakeArchiveInspector(
              { ApkArchiveInfo("com.chatocong", 2, "1.0.1", setOf(validSigningHex)) },
              setOf(validSigningHex),
            ),
          cacheDirProvider = { context.cacheDir },
          installedVersionCodeProvider = { 1 },
          installedVersionNameProvider = { "1.0" },
          installedPackageNameProvider = { "com.chatocong" },
        ) {
          override suspend fun checkForUpdate(forceRefresh: Boolean, minIntervalMs: Long, nowMs: Long) =
            UpdateCheckOutcome.UpdateAvailable(avail, checkedAtMs = nowMs)

          override suspend fun downloadAndVerifyUpdate(
            availability: UpdateAvailability,
            onProgress: (Long, Long, Int) -> Unit,
          ): DownloadAndVerifyOutcome {
            onProgress(12L, 12L, 100)
            return DownloadAndVerifyOutcome.Verified(apkFile)
          }
        }

      val vm = trackVm(AppUpdateViewModel(installerRepo))
      collectJob =
        kotlinx.coroutines.CoroutineScope(mainDispatcher).launch {
          vm.installEvents.collect { events += it }
        }

      awaitUntil { vm.uiState.value.availableUpdate != null }
      vm.startUpdateOrInstall(canRequestInstalls = false)
      awaitUntil {
        vm.uiState.value.status == AppUpdateStatus.WAITING_INSTALL_PERMISSION &&
          events.any { it is InstallPromptEvent.RequestUnknownSourcesPermission }
      }
      assertEquals(AppUpdateStatus.WAITING_INSTALL_PERMISSION, vm.uiState.value.status)
      assertTrue(events.any { it is InstallPromptEvent.RequestUnknownSourcesPermission })

      // User returns from Android settings after granting install permission
      vm.onAppForegrounded(canRequestInstalls = true)
      awaitUntil { events.any { it is InstallPromptEvent.LaunchInstaller } }
      val launchEvent = events.filterIsInstance<InstallPromptEvent.LaunchInstaller>().lastOrNull()
      assertNotNull(launchEvent)
      assertEquals(apkFile.absolutePath, launchEvent!!.apkFile.absolutePath)
    } finally {
      collectJob?.cancel()
      apkFile.delete()
    }
  }

  private fun sampleUpdateState(isRequired: Boolean = false): AppUpdateUiState {
    val meta =
      AppUpdateMetadata(
        versionCode = 2,
        versionName = "1.0.1",
        downloadUrl = "https://github.com/JBHPocong/chat-ocong/releases/download/v1.0.1/chat-ocong-v1.0.1.apk",
        releaseNotes = "• Perbaikan streaming SSE\n• Optimasi performa workspace",
        fileSize = 24L * 1024L * 1024L,
        sha256 = "0123456789abcdef".repeat(4),
        releaseDate = "2026-12-10T08:00:00Z",
        minimumSupportedVersionCode = 1,
        updateRequired = isRequired,
      )
    return AppUpdateUiState(
      installedVersionCode = 1,
      installedVersionName = "1.0",
      status = AppUpdateStatus.AVAILABLE,
      availableUpdate = UpdateAvailability(1, "1.0", meta, isRequired = isRequired),
      lastCheckedAtMs = 1_700_000_000_000L,
    )
  }

  // Test 12a: Shell update banner UI
  @Test
  fun composeUi_shellUpdateBanner_displaysBadgeAndHandlesActions() {
    val state = sampleUpdateState(isRequired = false)
    var updateClicked = false
    var notesClicked = false
    var dismissedClicked = false

    composeRule.setContent {
      ChatOcongTheme {
        ShellUpdateBanner(
          state = state,
          onUpdateNow = { updateClicked = true },
          onCancelDownload = {},
          onOpenReleaseNotes = { notesClicked = true },
          onDismissOptional = { dismissedClicked = true },
        )
      }
    }

    composeRule.onNodeWithText("Update Tersedia").assertIsDisplayed()
    composeRule.onNodeWithText("v1.0 → v1.0.1").assertIsDisplayed()
    composeRule.onNodeWithTag("shell_update_now_btn").performClick()
    composeRule.onNodeWithTag("shell_update_notes_btn").performClick()
    composeRule.onNodeWithTag("shell_update_dismiss_btn").performClick()
    assertTrue(updateClicked)
    assertTrue(notesClicked)
    assertTrue(dismissedClicked)
  }

  // Test 12b: Settings update card UI
  @Test
  fun composeUi_settingsCard_displaysBadgeAndManualCheckButton() {
    val state = sampleUpdateState(isRequired = false)
    var manualCheckClicked = false

    composeRule.setContent {
      ChatOcongTheme {
        AppUpdateSettingsCard(
          state = state,
          isOnline = true,
          onCheckManual = { manualCheckClicked = true },
          onUpdateNow = {},
          onCancelDownload = {},
          onOpenReleaseNotes = {},
        )
      }
    }
    composeRule.onNodeWithTag("settings_update_badge").assertIsDisplayed()
    composeRule.onNodeWithTag("settings_check_update_btn").performClick()
    assertTrue(manualCheckClicked)
  }

  // Test 12c: Release notes dialog UI
  @Test
  fun composeUi_releaseNotesDialog_displaysNotesAndTriggersUpdate() {
    val state = sampleUpdateState(isRequired = false).copy(isReleaseNotesVisible = true)
    var releaseNotesUpdateClicked = false

    composeRule.setContent {
      ChatOcongTheme {
        ReleaseNotesDialog(
          state = state,
          onDismiss = {},
          onUpdateNow = { releaseNotesUpdateClicked = true },
        )
      }
    }
    composeRule.onNodeWithText("Catatan Rilis v1.0.1").assertIsDisplayed()
    composeRule.onNodeWithTag("release_notes_update_btn").performClick()
    assertTrue(releaseNotesUpdateClicked)
  }

  // Test 12d: Mandatory update dialog UI
  @Test
  fun composeUi_mandatoryUpdateDialog_displaysRequiredNoticeSafely() {
    val mandatoryState = sampleUpdateState(isRequired = true)
    composeRule.setContent {
      ChatOcongTheme {
        MandatoryUpdateDialog(
          state = mandatoryState,
          onUpdateNow = {},
          onCancelDownload = {},
          onMinimizeToBanner = {},
        )
      }
    }
    composeRule.onNodeWithText("Pembaruan Wajib Tersedia").assertIsDisplayed()
    composeRule.onNodeWithTag("mandatory_update_now_btn").assertIsDisplayed()
  }

  private fun buildRepository(
    client: OkHttpClient,
    installedCode: Int = 10300,
    installedName: String = "1.3",
  ): AppUpdateRepository {
    return AppUpdateRepository(
      context = context,
      sessionDataStore = sessionDataStore,
      networkMonitor = trackMonitor(FakeNetworkMonitor(context, online = true)),
      moshi = moshi,
      httpClient = client,
      archiveInspector = FakeArchiveInspector({ null }, setOf(validSigningHex)),
      cacheDirProvider = { tempCacheDir },
      installedVersionCodeProvider = { installedCode },
      installedVersionNameProvider = { installedName },
      installedPackageNameProvider = { "com.chatocong" },
    )
  }

  @Test
  fun repository_distinguishesPrivateRepo404_emptyPublicRepo_andPrereleaseOnly() = runBlocking {
    var listCode = 404
    var listBody = """{"message":"Not Found"}"""
    val client =
      buildInterceptorClient { req ->
        when (req.url.toString()) {
          ApiConfig.UPDATE_METADATA_URL -> jsonResponse(req, 404, """{"message":"Not Found"}""")
          ApiConfig.GITHUB_LATEST_RELEASE_API_URL -> jsonResponse(req, 404, """{"message":"Not Found"}""")
          ApiConfig.GITHUB_RELEASES_LIST_API_URL -> jsonResponse(req, listCode, listBody)
          else -> jsonResponse(req, 404, "{}")
        }
      }
    val repo = buildRepository(client)

    // 1. Both /releases/latest and /releases return 404 -> private/inaccessible repo
    val privateOutcome = repo.checkForUpdate(forceRefresh = true, nowMs = 1_000L)
    assertTrue(privateOutcome is UpdateCheckOutcome.Failure)
    val privateFailure = privateOutcome as UpdateCheckOutcome.Failure
    assertFalse(privateFailure.isNetworkError)
    assertTrue(privateFailure.message.contains("tidak dapat diakses secara publik", ignoreCase = true))
    assertTrue(privateFailure.message.contains("private", ignoreCase = true))

    // 2. /releases returns 200 [] -> truly no public releases yet
    listCode = 200
    listBody = "[]"
    val emptyOutcome = repo.checkForUpdate(forceRefresh = true, nowMs = 2_000L)
    assertTrue(emptyOutcome is UpdateCheckOutcome.Failure)
    val emptyFailure = emptyOutcome as UpdateCheckOutcome.Failure
    assertFalse(emptyFailure.isNetworkError)
    assertEquals("Belum ada rilis APK publik yang ditemukan.", emptyFailure.message)

    // 3. /releases contains only prerelease -> clear prerelease message
    listBody = """[{"tag_name":"v1.4-beta1","draft":false,"prerelease":true,"assets":[]}]"""
    val preOutcome = repo.checkForUpdate(forceRefresh = true, nowMs = 3_000L)
    assertTrue(preOutcome is UpdateCheckOutcome.Failure)
    val preFailure = preOutcome as UpdateCheckOutcome.Failure
    assertFalse(preFailure.isNetworkError)
    assertTrue(preFailure.message.contains("prarilis", ignoreCase = true))
  }

  @Test
  fun repository_recoversStableReleaseWithoutLatestBadge_andHandlesNullJsonFields() = runBlocking {
    val fakeSha = sha256Hex("V1.4-PAYLOAD".toByteArray())
    val assetMetaUrl = "https://github.com/JBHPocong/chat-ocong/releases/download/v1.4/update-metadata.json"
    val client =
      buildInterceptorClient { req ->
        when (req.url.toString()) {
          ApiConfig.UPDATE_METADATA_URL -> jsonResponse(req, 404, """{"message":"Not Found"}""")
          ApiConfig.GITHUB_LATEST_RELEASE_API_URL -> jsonResponse(req, 404, """{"message":"Not Found"}""")
          ApiConfig.GITHUB_RELEASES_LIST_API_URL ->
            jsonResponse(
              req,
              200,
              """
              [
                {
                  "tag_name": "v1.4",
                  "name": null,
                  "body": null,
                  "published_at": null,
                  "draft": false,
                  "prerelease": false,
                  "assets": [
                    {
                      "name": "update-metadata.json",
                      "browser_download_url": "$assetMetaUrl",
                      "size": 128,
                      "content_type": null
                    }
                  ]
                }
              ]
              """.trimIndent(),
            )
          assetMetaUrl ->
            jsonResponse(
              req,
              200,
              """
              {
                "versionCode": 10400,
                "versionName": "1.4",
                "downloadUrl": "https://github.com/JBHPocong/chat-ocong/releases/download/v1.4/chat-ocong-v1.4.apk",
                "sha256": "$fakeSha",
                "fileSize": 12,
                "packageName": "com.chatocong"
              }
              """.trimIndent(),
            )
          else -> jsonResponse(req, 404, "{}")
        }
      }

    val outcome = buildRepository(client).checkForUpdate(forceRefresh = true, nowMs = 4_000L)
    assertTrue(outcome is UpdateCheckOutcome.UpdateAvailable)
    val avail = (outcome as UpdateCheckOutcome.UpdateAvailable).availability
    assertEquals(10400, avail.metadata.versionCode)
    assertEquals("1.4", avail.metadata.versionName)
  }

  @Test
  fun repository_distinguishesGithub403RateLimitFromAccessDenied() = runBlocking {
    val futureReset = ((System.currentTimeMillis() / 1000L) + 600L).toString()
    var apiHeaders = mapOf("X-RateLimit-Remaining" to "0", "X-RateLimit-Reset" to futureReset)
    val client =
      buildInterceptorClient { req ->
        when (req.url.toString()) {
          ApiConfig.UPDATE_METADATA_URL -> jsonResponse(req, 404, """{"message":"Not Found"}""")
          ApiConfig.GITHUB_LATEST_RELEASE_API_URL -> jsonResponse(req, 403, """{"message":"Forbidden"}""", apiHeaders)
          else -> jsonResponse(req, 404, "{}")
        }
      }
    val repo = buildRepository(client)

    val rateLimited = repo.checkForUpdate(forceRefresh = true, nowMs = 5_000L) as UpdateCheckOutcome.Failure
    assertFalse(rateLimited.isNetworkError)
    assertTrue(rateLimited.message.contains("Batas permintaan", ignoreCase = true))

    apiHeaders = emptyMap()
    val denied = repo.checkForUpdate(forceRefresh = true, nowMs = 6_000L) as UpdateCheckOutcome.Failure
    assertFalse(denied.isNetworkError)
    assertTrue(denied.message.contains("ditolak", ignoreCase = true))
    assertFalse(denied.message.contains("Batas permintaan", ignoreCase = true))
  }

  @Test
  fun downloaderAndRepository_returnFailureInsteadOfThrowingOnTimeoutAndDnsError() = runBlocking {
    val timeoutClient = buildInterceptorClient { throw SocketTimeoutException("read timed out") }
    val rawResult =
      ApkUpdateDownloader.executeValidatedGet(
        httpClient = timeoutClient,
        initialUrl = ApiConfig.GITHUB_LATEST_RELEASE_API_URL,
        acceptHeader = "application/vnd.github+json",
        requireApkInitialUrl = false,
      )
    assertTrue(rawResult.isFailure)
    assertTrue(rawResult.exceptionOrNull() is SocketTimeoutException)

    // Primary 404 must NOT mask fallback DNS error as a non-network 404
    val dnsClient =
      buildInterceptorClient { req ->
        when (req.url.toString()) {
          ApiConfig.UPDATE_METADATA_URL -> jsonResponse(req, 404, """{"message":"Not Found"}""")
          ApiConfig.GITHUB_LATEST_RELEASE_API_URL -> throw UnknownHostException("api.github.com")
          else -> jsonResponse(req, 404, "{}")
        }
      }
    val outcome = buildRepository(dnsClient).checkForUpdate(forceRefresh = true, nowMs = 7_000L)
    assertTrue(outcome is UpdateCheckOutcome.Failure)
    assertTrue((outcome as UpdateCheckOutcome.Failure).isNetworkError)
  }

  @Test
  fun repository_fallbackRelease_prefersSignedApk_parsesBuildNumber_andSeparatesSigningSha256() = runBlocking {
    val apkSha = sha256Hex("RELEASE-APK-10400".toByteArray())
    val client =
      buildInterceptorClient { req ->
        when (req.url.toString()) {
          ApiConfig.UPDATE_METADATA_URL -> jsonResponse(req, 404, """{"message":"Not Found"}""")
          ApiConfig.GITHUB_LATEST_RELEASE_API_URL ->
            jsonResponse(
              req,
              200,
              """
              {
                "tag_name": "v1.4",
                "name": "Chat Ocong AI v1.4",
                "body": "Pembaruan Chat Ocong AI v1.4 (Build 10400).\nsigningSha256: $validSigningHex\nsha256: $apkSha",
                "published_at": "2026-12-18T10:00:00Z",
                "draft": false,
                "prerelease": false,
                "assets": [
                  {
                    "name": "app-debug.apk",
                    "browser_download_url": "https://github.com/JBHPocong/chat-ocong/releases/download/v1.4/app-debug.apk",
                    "size": 100
                  },
                  {
                    "name": "chat-ocong-v1.4.apk",
                    "browser_download_url": "https://github.com/JBHPocong/chat-ocong/releases/download/v1.4/chat-ocong-v1.4.apk",
                    "size": 200
                  }
                ]
              }
              """.trimIndent(),
            )
          else -> jsonResponse(req, 404, "{}")
        }
      }

    val outcome = buildRepository(client, installedCode = 10300, installedName = "1.3")
      .checkForUpdate(forceRefresh = true, nowMs = 8_000L)
    assertTrue(outcome is UpdateCheckOutcome.UpdateAvailable)
    val meta = (outcome as UpdateCheckOutcome.UpdateAvailable).availability.metadata
    assertEquals(10400, meta.versionCode)
    assertTrue(meta.downloadUrl.endsWith("/chat-ocong-v1.4.apk"))
    assertEquals(apkSha, meta.sha256)
    assertEquals(validSigningHex, meta.signingSha256)
  }

  @Test
  fun viewModel_failureSyncsCachedVerifiedApkPath_andSettingsCardAvoidsDoubleVersionPrefix() = runBlocking {
    val avail =
      UpdateAvailability(
        installedVersionCode = 10300,
        installedVersionName = "1.3",
        metadata =
          AppUpdateMetadata(
            versionCode = 10400,
            versionName = "1.4",
            downloadUrl = "https://github.com/JBHPocong/chat-ocong/releases/download/v1.4/chat-ocong-v1.4.apk",
            sha256 = "a".repeat(64),
            fileSize = 1024L,
          ),
        isRequired = false,
      )
    val repo =
      FakeUpdateRepository(
        context = context,
        sessionDataStore = sessionDataStore,
        networkMonitor = trackMonitor(FakeNetworkMonitor(context, online = true)),
        moshi = moshi,
        cacheDir = tempCacheDir,
        checkHandler = { _, _, now ->
          UpdateCheckOutcome.UpdateAvailable(avail, checkedAtMs = now, verifiedApkPath = "/tmp/old.apk")
        },
      )

    val vm = trackVm(AppUpdateViewModel(repository = repo))
    awaitUntil { repo.checkCallCount == 1 && vm.uiState.value.status == AppUpdateStatus.READY_TO_INSTALL }

    // Failure without cache clears stale verifiedApkPath
    repo.checkHandler = { _, _, _ ->
      UpdateCheckOutcome.Failure("Gagal koneksi", cachedAvailability = null, cachedVerifiedApkPath = null, isNetworkError = true)
    }
    vm.checkForUpdatesManual()
    awaitUntil { repo.checkCallCount == 2 && vm.uiState.value.status == AppUpdateStatus.ERROR }
    assertNull(vm.uiState.value.verifiedApkPath)
    assertTrue(vm.uiState.value.isOfflineError)

    // Failure with cached verified APK keeps READY_TO_INSTALL
    repo.checkHandler = { _, _, _ ->
      UpdateCheckOutcome.Failure("Timeout", cachedAvailability = avail, cachedVerifiedApkPath = "/tmp/cached.apk", isNetworkError = true)
    }
    vm.checkForUpdatesManual()
    awaitUntil { repo.checkCallCount == 3 && vm.uiState.value.status == AppUpdateStatus.READY_TO_INSTALL }
    assertEquals("/tmp/cached.apk", vm.uiState.value.verifiedApkPath)
    assertTrue(vm.uiState.value.isError)
  }

  @Test
  fun composeUi_settingsCard_avoidsDoubleVersionPrefix() {
    composeRule.setContent {
      ChatOcongTheme {
        AppUpdateSettingsCard(
          state = AppUpdateUiState(installedVersionCode = 10300, installedVersionName = "v1.3", status = AppUpdateStatus.UP_TO_DATE),
          isOnline = true,
          onCheckManual = {},
          onUpdateNow = {},
          onCancelDownload = {},
          onOpenReleaseNotes = {},
        )
      }
    }
    composeRule.onNodeWithText("Versi terpasang: v1.3 (Build 10300)").assertIsDisplayed()
  }

  @Test
  fun repository_fallbackRelease_missingApkAsset_returnsNonNetworkFailure() = runBlocking {
    val client =
      buildInterceptorClient { req ->
        when (req.url.toString()) {
          ApiConfig.UPDATE_METADATA_URL -> jsonResponse(req, 404, """{"message":"Not Found"}""")
          ApiConfig.GITHUB_LATEST_RELEASE_API_URL ->
            jsonResponse(
              req,
              200,
              """
              {
                "tag_name": "v1.4",
                "name": "Chat Ocong AI v1.4",
                "body": "Build 10400",
                "published_at": "2026-12-18T10:00:00Z",
                "draft": false,
                "prerelease": false,
                "assets": []
              }
              """.trimIndent(),
            )
          else -> jsonResponse(req, 404, "{}")
        }
      }

    val outcome =
      buildRepository(client, installedCode = 10300, installedName = "1.3")
        .checkForUpdate(forceRefresh = true, nowMs = 9_000L)
    assertTrue(outcome is UpdateCheckOutcome.Failure)
    val failure = outcome as UpdateCheckOutcome.Failure
    assertFalse(failure.isNetworkError)
    assertTrue(failure.message.contains("tidak memiliki lampiran", ignoreCase = true))
  }

  @Test
  fun repository_fallbackRelease_onlyDebugOrUnsignedApk_rejectedAsNonNetworkFailure() = runBlocking {
    val client =
      buildInterceptorClient { req ->
        when (req.url.toString()) {
          ApiConfig.UPDATE_METADATA_URL -> jsonResponse(req, 404, """{"message":"Not Found"}""")
          ApiConfig.GITHUB_LATEST_RELEASE_API_URL ->
            jsonResponse(
              req,
              200,
              """
              {
                "tag_name": "v1.4",
                "name": "Chat Ocong AI v1.4",
                "body": "Build 10400",
                "published_at": "2026-12-18T10:00:00Z",
                "draft": false,
                "prerelease": false,
                "assets": [
                  {
                    "name": "app-debug.apk",
                    "browser_download_url": "https://github.com/JBHPocong/chat-ocong/releases/download/v1.4/app-debug.apk",
                    "size": 100
                  },
                  {
                    "name": "chat-ocong-v1.4-unsigned.apk",
                    "browser_download_url": "https://github.com/JBHPocong/chat-ocong/releases/download/v1.4/chat-ocong-v1.4-unsigned.apk",
                    "size": 120
                  }
                ]
              }
              """.trimIndent(),
            )
          else -> jsonResponse(req, 404, "{}")
        }
      }

    val outcome =
      buildRepository(client, installedCode = 10300, installedName = "1.3")
        .checkForUpdate(forceRefresh = true, nowMs = 10_000L)
    assertTrue(outcome is UpdateCheckOutcome.Failure)
    val failure = outcome as UpdateCheckOutcome.Failure
    assertFalse(failure.isNetworkError)
    assertTrue(failure.message.contains("debug/unsigned", ignoreCase = true))
  }
}
