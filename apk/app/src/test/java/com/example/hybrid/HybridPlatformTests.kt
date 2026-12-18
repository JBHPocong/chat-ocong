package com.example.hybrid

import android.app.Application
import androidx.test.core.app.ApplicationProvider
import com.example.core.network.NetworkClient
import com.example.core.preview.PreviewBundler
import com.example.core.workspace.WorkspaceFileEntry
import java.io.File
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap
import kotlinx.coroutines.runBlocking
import okhttp3.Interceptor
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Protocol
import okhttp3.Request
import okhttp3.Response
import okhttp3.ResponseBody.Companion.toResponseBody
import org.json.JSONArray
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class HybridPlatformTests {
  private lateinit var app: Application
  private lateinit var tempRoot: File

  @Before
  fun setUp() {
    app = ApplicationProvider.getApplicationContext()
    tempRoot = File(app.cacheDir, "hybrid_test_${UUID.randomUUID()}").apply { mkdirs() }
  }

  @After
  fun tearDown() {
    tempRoot.deleteRecursively()
  }

  // ---------------------------------------------------------------------------
  // TrustedOriginGuard & Whitelist
  // ---------------------------------------------------------------------------

  @Test
  fun trustedOriginGuard_enforcesExactOfficialOrigins() {
    assertEquals(
      "https://chat-ocongai.netlify.app",
      TrustedOriginGuard.normalizeOrigin("HTTPS://CHAT-OCONGAI.NETLIFY.APP:443/chat?id=1"),
    )
    assertNull(TrustedOriginGuard.normalizeOrigin("https://user:pass@chat-ocongai.netlify.app"))
    assertNull(TrustedOriginGuard.normalizeOrigin("javascript:alert(1)"))
    assertNull(TrustedOriginGuard.normalizeOrigin("file:///android_asset/index.html"))

    assertTrue(TrustedOriginGuard.isTrustedWebUrl("https://chat-ocongai.netlify.app/"))
    assertTrue(TrustedOriginGuard.isTrustedWebUrl("https://chat-ocongai.netlify.app/workspace"))
    assertFalse(TrustedOriginGuard.isTrustedWebUrl("http://chat-ocongai.netlify.app/"))
    assertFalse(TrustedOriginGuard.isTrustedWebUrl("https://chat-ocongai.netlify.app.evil.com/"))
    assertFalse(TrustedOriginGuard.isTrustedWebUrl("https://evil.example/"))
    assertFalse(TrustedOriginGuard.isTrustedWebUrl("http://10.0.2.2:3000/", allowDebugLocalhost = false))
    assertTrue(TrustedOriginGuard.isTrustedWebUrl("http://10.0.2.2:3000/", allowDebugLocalhost = true))
    assertTrue(TrustedOriginGuard.isTrustedWebUrl("http://127.0.0.1:3000/", allowDebugLocalhost = true))

    assertTrue(TrustedOriginGuard.isTrustedApiUrl(HybridConfig.OFFICIAL_API_ORIGIN))
    assertFalse(TrustedOriginGuard.isTrustedApiUrl("https://evil-worker.workers.dev"))

    assertTrue(TrustedOriginGuard.isTrustedManifestUrl(HybridConfig.OFFICIAL_MANIFEST_URL))
    assertFalse(TrustedOriginGuard.isTrustedManifestUrl("https://chat-ocongai.netlify.app/other.json"))
    assertFalse(TrustedOriginGuard.isTrustedManifestUrl("http://chat-ocongai.netlify.app/ui-manifest.json"))
    assertFalse(TrustedOriginGuard.isTrustedManifestUrl("https://evil.example/ui-manifest.json"))
  }

  @Test
  fun trustedOriginGuard_validatesExternalUrlsDeepLinksPathsAndStorageKeys() {
    assertTrue(TrustedOriginGuard.isAllowedExternalUrl("https://github.com/JBHPocong/chat-ocong"))
    assertTrue(TrustedOriginGuard.isAllowedExternalUrl("mailto:support@example.com"))
    assertFalse(TrustedOriginGuard.isAllowedExternalUrl("http://example.com"))
    assertFalse(TrustedOriginGuard.isAllowedExternalUrl("javascript:alert(1)"))
    assertFalse(TrustedOriginGuard.isAllowedExternalUrl("intent://scan/#Intent;end"))
    assertFalse(TrustedOriginGuard.isAllowedExternalUrl("file:///etc/hosts"))

    assertTrue(TrustedOriginGuard.isAllowedDeepLink("chatocong://workspace?projectId=12"))
    assertTrue(TrustedOriginGuard.isAllowedDeepLink("chatocong://mcp"))
    assertTrue(TrustedOriginGuard.isAllowedDeepLink("chatocong://github-oauth-callback?status=success"))
    assertTrue(TrustedOriginGuard.isAllowedDeepLink("https://chat-ocongai.netlify.app/share/abc"))
    assertFalse(TrustedOriginGuard.isAllowedDeepLink("chatocong://unknown-host"))
    assertFalse(TrustedOriginGuard.isAllowedDeepLink("https://evil.example/workspace"))
    assertTrue(TrustedOriginGuard.isNativeFallbackDeepLink("chatocong://native"))
    assertFalse(TrustedOriginGuard.isNativeFallbackDeepLink("chatocong://workspace"))

    assertTrue(TrustedOriginGuard.isSafeRelativeAssetPath("index.html"))
    assertTrue(TrustedOriginGuard.isSafeRelativeAssetPath("assets/vendor/codemirror.bundle.js"))
    assertFalse(TrustedOriginGuard.isSafeRelativeAssetPath("../secret.txt"))
    assertFalse(TrustedOriginGuard.isSafeRelativeAssetPath("/etc/passwd"))
    assertFalse(TrustedOriginGuard.isSafeRelativeAssetPath("a\\b.js"))
    assertFalse(TrustedOriginGuard.isSafeRelativeAssetPath("assets//a.js"))
    assertFalse(TrustedOriginGuard.isSafeRelativeAssetPath("assets/./a.js"))
    assertFalse(TrustedOriginGuard.isSafeRelativeAssetPath("C:foo.txt"))
    assertFalse(TrustedOriginGuard.isSafeRelativeAssetPath("bad\u0000.js"))

    assertEquals("report.pdf", TrustedOriginGuard.sanitizeDownloadFileName("../../report.pdf"))
    assertEquals("chat-ocong-file.txt", TrustedOriginGuard.sanitizeDownloadFileName("..."))

    assertTrue(TrustedOriginGuard.isSafeWebStorageKey("editor_tab_size"))
    assertTrue(TrustedOriginGuard.isSafeWebStorageKey("ui.density-mode"))
    assertFalse(TrustedOriginGuard.isSafeWebStorageKey("chat_ocong_jwt"))
    assertFalse(TrustedOriginGuard.isSafeWebStorageKey("authToken"))
    assertFalse(TrustedOriginGuard.isSafeWebStorageKey("api_key"))
    assertFalse(TrustedOriginGuard.isSafeWebStorageKey("mySecret"))
    assertFalse(TrustedOriginGuard.isSafeWebStorageKey("user_password"))
    assertFalse(TrustedOriginGuard.isSafeWebStorageKey("session_id"))
    assertFalse(TrustedOriginGuard.isSafeWebStorageKey("ocong_cookie"))
    assertFalse(TrustedOriginGuard.isSafeWebStorageKey("bad key with spaces"))

    assertTrue(TrustedOriginGuard.isWhitelistedBridgeMethod("camera.capture"))
    assertTrue(TrustedOriginGuard.isWhitelistedBridgeMethod("auth.signInWithGoogle"))
    assertFalse(TrustedOriginGuard.isWhitelistedBridgeMethod("auth.getToken"))
    assertFalse(TrustedOriginGuard.isWhitelistedBridgeMethod("system.exec"))
  }

  // ---------------------------------------------------------------------------
  // HybridBridgeValidator
  // ---------------------------------------------------------------------------

  @Test
  fun bridgeValidator_acceptsValidEnvelopeAndRejectsTampering() {
    val nonce = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef"
    val origin = "https://chat-ocongai.netlify.app/"
    val validPayload =
      JSONObject()
        .put("id", "rpc_1")
        .put("nonce", nonce)
        .put("method", "app.getInfo")
        .put("params", JSONObject().put("flag", true))
        .toString()

    val ok = HybridBridgeValidator.parseAndValidate(validPayload, nonce, origin)
    assertTrue(ok.isSuccess)
    assertEquals("rpc_1", ok.getOrThrow().id)
    assertEquals("app.getInfo", ok.getOrThrow().method)

    // Wrong nonce
    val wrongNonce =
      JSONObject(validPayload).put("nonce", "ffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff").toString()
    assertTrue(HybridBridgeValidator.parseAndValidate(wrongNonce, nonce, origin).isFailure)

    // Untrusted origin
    assertTrue(HybridBridgeValidator.parseAndValidate(validPayload, nonce, "https://evil.example/").isFailure)

    // Debug localhost opt-in
    assertTrue(HybridBridgeValidator.parseAndValidate(validPayload, nonce, "http://127.0.0.1:3000/", false).isFailure)
    assertTrue(HybridBridgeValidator.parseAndValidate(validPayload, nonce, "http://127.0.0.1:3000/", true).isSuccess)

    // Unwhitelisted method
    val badMethod = JSONObject(validPayload).put("method", "shell.run").toString()
    assertTrue(HybridBridgeValidator.parseAndValidate(badMethod, nonce, origin).isFailure)

    // Invalid RPC ID
    val badId = JSONObject(validPayload).put("id", "rpc 1; alert(1)").toString()
    assertTrue(HybridBridgeValidator.parseAndValidate(badId, nonce, origin).isFailure)

    // Blank / short nonce
    assertTrue(HybridBridgeValidator.parseAndValidate(validPayload, "short", origin).isFailure)
    assertTrue(HybridBridgeValidator.parseAndValidate("", nonce, origin).isFailure)
  }

  // ---------------------------------------------------------------------------
  // RemoteUiManifestVerifier & RemoteUiUpdateManager
  // ---------------------------------------------------------------------------

  @Test
  fun manifestVerifier_validatesIntegrityAndRejectsUnsafeManifests() {
    val htmlBytes = "<html>ok</html>".toByteArray(Charsets.UTF_8)
    val sha = RemoteUiManifestVerifier.computeSha256Hex(htmlBytes)

    fun makeManifest(
      origin: String = HybridConfig.OFFICIAL_WEB_ORIGIN,
      version: String = "2026.12.19-1",
      entry: String = "index.html",
      path: String = "index.html",
      fileSha: String = sha,
      size: Long = htmlBytes.size.toLong(),
      duplicate: Boolean = false,
    ): String {
      val files = JSONArray()
      files.put(JSONObject().put("path", path).put("sha256", fileSha).put("size", size).put("contentType", "text/html"))
      if (duplicate) {
        files.put(JSONObject().put("path", path).put("sha256", fileSha).put("size", size))
      }
      return JSONObject()
        .put("schemaVersion", 1)
        .put("origin", origin)
        .put("entry", entry)
        .put("uiVersion", version)
        .put("minNativeVersionCode", 10100)
        .put("minNativeVersionName", "1.1")
        .put("files", files)
        .toString()
    }

    assertTrue(RemoteUiManifestVerifier.parseAndValidate(makeManifest()).isSuccess)
    assertTrue(RemoteUiManifestVerifier.parseAndValidate(makeManifest(origin = "https://evil.example")).isFailure)
    assertTrue(RemoteUiManifestVerifier.parseAndValidate(makeManifest(version = "../evil")).isFailure)
    assertTrue(RemoteUiManifestVerifier.parseAndValidate(makeManifest(entry = "other.html")).isFailure)
    assertTrue(RemoteUiManifestVerifier.parseAndValidate(makeManifest(path = "../index.html")).isFailure)
    assertTrue(RemoteUiManifestVerifier.parseAndValidate(makeManifest(path = "app.js")).isFailure)
    assertTrue(RemoteUiManifestVerifier.parseAndValidate(makeManifest(fileSha = "not-a-sha")).isFailure)
    assertTrue(RemoteUiManifestVerifier.parseAndValidate(makeManifest(size = HybridConfig.MAX_MANIFEST_TOTAL_BYTES + 1)).isFailure)
    assertTrue(RemoteUiManifestVerifier.parseAndValidate(makeManifest(duplicate = true)).isFailure)
  }

  @Test
  fun remoteUiUpdateManager_stagesVerifiesPromotesRollsBackAndPrunes() = runBlocking {
    val responses = ConcurrentHashMap<String, ByteArray>()
    val client =
      OkHttpClient.Builder()
        .addInterceptor(
          Interceptor { chain ->
            val url = chain.request().url.toString()
            val bodyBytes = responses[url]
            if (bodyBytes == null) {
              Response.Builder()
                .request(chain.request())
                .protocol(Protocol.HTTP_1_1)
                .code(404)
                .message("Not Found")
                .body(ByteArray(0).toResponseBody("application/octet-stream".toMediaType()))
                .build()
            } else {
              Response.Builder()
                .request(chain.request())
                .protocol(Protocol.HTTP_1_1)
                .code(200)
                .message("OK")
                .body(bodyBytes.toResponseBody("application/octet-stream".toMediaType()))
                .build()
            }
          },
        )
        .build()

    fun publishVersion(version: String, html: String, minNative: Int = 10100, corruptAsset: Boolean = false) {
      val expectedBytes = html.toByteArray(Charsets.UTF_8)
      val servedBytes = if (corruptAsset) "TAMPERED".padEnd(expectedBytes.size, 'X').toByteArray(Charsets.UTF_8) else expectedBytes
      val manifest =
        JSONObject()
          .put("schemaVersion", 1)
          .put("origin", HybridConfig.OFFICIAL_WEB_ORIGIN)
          .put("entry", "index.html")
          .put("uiVersion", version)
          .put("minNativeVersionCode", minNative)
          .put("minNativeVersionName", "1.1")
          .put(
            "files",
            JSONArray().put(
              JSONObject()
                .put("path", "index.html")
                .put("sha256", RemoteUiManifestVerifier.computeSha256Hex(expectedBytes))
                .put("size", expectedBytes.size.toLong())
                .put("contentType", "text/html"),
            ),
          )
          .toString()
          .toByteArray(Charsets.UTF_8)
      responses[HybridConfig.OFFICIAL_MANIFEST_URL] = manifest
      responses["${HybridConfig.OFFICIAL_WEB_ORIGIN}/index.html"] = servedBytes
    }

    val mgr =
      RemoteUiUpdateManager(
        context = app,
        okHttpClient = client,
        rootDir = tempRoot,
        currentNativeVersionCode = 10100,
      )

    // 1. Valid update v2 stages cleanly
    publishVersion("2026.12.19-v2", "<html>v2</html>")
    val resV2 = mgr.checkAndStageUpdate()
    assertTrue(resV2 is UiUpdateCheckResult.ReadyToApply)
    assertEquals("2026.12.19-v2", mgr.getPendingVersion())
    assertNull(mgr.getActiveVersion())

    // 2. Launch promotes v2 -> active, confirm boot clears marker
    assertEquals("2026.12.19-v2", mgr.prepareVersionForLaunch())
    assertEquals("2026.12.19-v2", mgr.getActiveVersion())
    mgr.confirmActiveVersionBooted()

    val resolvedV2 = mgr.resolveCachedOrBundledAsset("/")
    assertNotNull(resolvedV2)
    assertEquals("2026.12.19-v2", resolvedV2!!.version)
    assertEquals("<html>v2</html>", resolvedV2.stream.bufferedReader().use { it.readText() })

    // 3. Path traversal rejected
    assertNull(mgr.resolveCachedOrBundledAsset("/../secret.txt"))

    // 4. Corrupt SHA-256 v3 is rejected, v2 remains intact, no staging directory leaked
    publishVersion("2026.12.20-v3", "<html>v3-bad</html>", corruptAsset = true)
    val resBad = mgr.checkAndStageUpdate()
    assertTrue(resBad is UiUpdateCheckResult.Failed)
    assertEquals("2026.12.19-v2", mgr.getActiveVersion())
    assertNull(mgr.getPendingVersion())
    val leakedStaging = tempRoot.listFiles()?.filter { it.name.startsWith("staging_") }.orEmpty()
    assertTrue("Staging directory should be cleaned up on failure", leakedStaging.isEmpty())

    // 5. Higher minNativeVersionCode triggers RequiresApkUpdate
    publishVersion("2026.12.21-v4", "<html>v4</html>", minNative = 10200)
    val resApk = mgr.checkAndStageUpdate()
    assertTrue(resApk is UiUpdateCheckResult.RequiresApkUpdate)
    assertEquals(10200, (resApk as UiUpdateCheckResult.RequiresApkUpdate).minNativeVersionCode)

    // 6. Stage valid v5, launch WITHOUT calling confirmActiveVersionBooted -> next launch rolls back to v2
    publishVersion("2026.12.22-v5", "<html>v5-crash</html>")
    assertTrue(mgr.checkAndStageUpdate() is UiUpdateCheckResult.ReadyToApply)
    assertEquals("2026.12.22-v5", mgr.prepareVersionForLaunch())
    assertEquals("2026.12.19-v2", mgr.getPreviousVersion())

    // Simulated crash before confirmActiveVersionBooted()
    assertEquals("2026.12.19-v2", mgr.prepareVersionForLaunch())
    assertEquals("2026.12.19-v2", mgr.getActiveVersion())
    assertFalse(mgr.hasCachedVersion("2026.12.22-v5"))

    // 7. Untrusted manifest URL is rejected before any download
    val badMgr =
      RemoteUiUpdateManager(
        context = app,
        okHttpClient = client,
        rootDir = File(tempRoot, "bad_host"),
        currentNativeVersionCode = 10100,
        officialManifestUrl = "https://evil.example/ui-manifest.json",
      )
    assertTrue(badMgr.checkAndStageUpdate() is UiUpdateCheckResult.Failed)
  }

  // ---------------------------------------------------------------------------
  // HybridSecureVault isolation
  // ---------------------------------------------------------------------------

  @Test
  fun secureVault_isolatesInternalTokenFromWebNamespaceAndBlocksSensitiveKeys() {
    val vault = HybridSecureVault(app)
    vault.saveNativeAuthToken("secret-jwt-value")
    assertEquals("secret-jwt-value", vault.getNativeAuthToken())

    // Sensitive keys rejected for JS bridge namespace
    assertFalse(vault.putWebValue("chat_ocong_jwt", "abc"))
    assertFalse(vault.putWebValue("auth_token", "abc"))
    assertFalse(vault.putWebValue("api_key", "abc"))
    assertFalse(vault.putWebValue("password", "abc"))
    assertNull(vault.getWebValue("native_internal_auth_token"))

    // Safe preference keys allowed
    assertTrue(vault.putWebValue("editor_tab_size", "4"))
    assertTrue(vault.hasWebValue("editor_tab_size"))
    assertEquals("4", vault.getWebValue("editor_tab_size"))
    assertTrue(vault.removeWebValue("editor_tab_size"))
    assertFalse(vault.hasWebValue("editor_tab_size"))

    vault.clearNativeAuthToken()
    assertNull(vault.getNativeAuthToken())
  }

  @Test
  fun authInterceptor_enforcesSameApiOrigin_preservesAcceptHeader_andSkipsPublicRoutes() {
    val recorded = mutableListOf<Triple<String, String?, String?>>()
    val client =
      NetworkClient(
        baseUrl = "https://api.example.invalid/",
        extraInterceptor =
          Interceptor { chain ->
            val req = chain.request()
            recorded.add(Triple(req.url.toString(), req.header("Authorization"), req.header("Accept")))
            val builder =
              Response.Builder()
                .request(req)
                .protocol(Protocol.HTTP_1_1)
                .code(if (req.url.host == "chat-ocongai.netlify.app") 401 else 200)
                .message("OK")
                .body("{}".toResponseBody("application/json".toMediaType()))
            if (req.url.host == "chat-ocongai.netlify.app") {
              builder.header("X-Refreshed-Token", "hijacked-token")
            }
            builder.build()
          },
      )
    client.tokenHolder.token = "secret-jwt"

    client.okHttpClient.newCall(Request.Builder().url("https://chat-ocongai.netlify.app/ui-manifest.json").build()).execute().close()
    assertNull(recorded[0].second)
    assertEquals("secret-jwt", client.tokenHolder.token)

    client.okHttpClient.newCall(Request.Builder().url("https://api.example.invalid/api/blocked-status?email=a@b.c").build()).execute().close()
    assertNull(recorded[1].second)

    client.okHttpClient.newCall(
      Request.Builder()
        .url("https://api.example.invalid/api/chat/stream")
        .header("Accept", "text/event-stream")
        .build(),
    ).execute().close()
    assertEquals("Bearer secret-jwt", recorded[2].second)
    assertEquals("text/event-stream", recorded[2].third)

    client.okHttpClient.newCall(Request.Builder().url("https://api.example.invalid/api/me").build()).execute().close()
    assertEquals("Bearer secret-jwt", recorded[3].second)
    assertEquals("application/json", recorded[3].third)
  }

  @Test
  fun previewBundler_escapesScriptSrcAttribute_andHandlesDeferredDollarAndBackslash() {
    val deferredJs = "const price = \"\$1 \\\\ \$0\"; console.log(price);"
    val bundled =
      PreviewBundler.bundleStaticHtml(
        entryPath = "index.html",
        files =
          listOf(
            WorkspaceFileEntry(
              "index.html",
              "<!doctype html><html><body><script src=\"app.js\" defer></script></body></html>",
              "html",
            ),
            WorkspaceFileEntry("app.js", deferredJs, "javascript"),
          ),
      )
    assertTrue(bundled.contains("\$1"))
    assertTrue(bundled.contains("console.log(price)"))

    val escaped =
      PreviewBundler.bundleStaticHtml(
        entryPath = "index.html",
        files =
          listOf(
            WorkspaceFileEntry("index.html", "<html><body><script src=\"a&<b.js\"></script></body></html>", "html"),
            WorkspaceFileEntry("a&<b.js", "window.ok = 1;", "javascript"),
          ),
      )
    assertTrue(escaped.contains("data-ocong-src=\"a&amp;&lt;b.js\""))
    assertFalse(escaped.contains("data-ocong-src=\"a&<b.js\""))
  }
}
