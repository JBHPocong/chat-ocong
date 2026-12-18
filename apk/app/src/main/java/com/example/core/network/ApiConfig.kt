package com.example.core.network

object ApiConfig {
  const val APP_NAME = "Chat Ocong"
  const val AI_NAME = "Ocong AI"
  const val BASE_URL = "https://chat-ocong-worker.fadlan29fadillah.workers.dev/"
  const val WEB_PRODUCTION_ORIGIN = "https://chat-ocongai.netlify.app"

  private const val DEFAULT_WEB_CLIENT_ID =
    "490492976996-lfjolc5n6j0u1ftq18k28oefgondu8j7.apps.googleusercontent.com"
  private const val DEFAULT_ANDROID_CLIENT_ID =
    "490492976996-f9j2cdltlghl5bvrm582qb870c8tacm9.apps.googleusercontent.com"
  private const val RETIRED_LEGACY_CLIENT_ID =
    "490492976996-cjhlmv6qih1jls1cj8vmsp9oqlm07ll8.apps.googleusercontent.com"

  /**
   * Google OAuth 2.0 Web Client ID used as the serverClientId in Credential Manager
   * so that Google Play Services issues an ID Token minted for backend verification.
   */
  val GOOGLE_WEB_CLIENT_ID: String
    get() {
      val androidId = GOOGLE_ANDROID_CLIENT_ID
      val webClientId = runCatching { com.example.BuildConfig.GOOGLE_WEB_CLIENT_ID }.getOrNull()?.trim().orEmpty()
      if (webClientId.isNotBlank() && webClientId != androidId && webClientId != RETIRED_LEGACY_CLIENT_ID) {
        return webClientId
      }
      val clientId = runCatching { com.example.BuildConfig.GOOGLE_CLIENT_ID }.getOrNull()?.trim().orEmpty()
      if (clientId.isNotBlank() && clientId != androidId && clientId != RETIRED_LEGACY_CLIENT_ID) {
        return clientId
      }
      return DEFAULT_WEB_CLIENT_ID
    }

  /**
   * Google OAuth 2.0 Android Client ID bound to package name com.chatocong
   * and the signing certificate SHA-1.
   */
  val GOOGLE_ANDROID_CLIENT_ID: String
    get() {
      val androidClientId = runCatching { com.example.BuildConfig.GOOGLE_ANDROID_CLIENT_ID }.getOrNull()?.trim().orEmpty()
      if (androidClientId.isNotBlank()) return androidClientId
      return DEFAULT_ANDROID_CLIENT_ID
    }

  val GOOGLE_CLIENT_ID: String
    get() = GOOGLE_WEB_CLIENT_ID

  /**
   * Native Android Google Sign-In endpoint (POST /api/auth/google/native).
   * Enabled for production rollout alongside Worker handleGoogleAuthNative deployment.
   */
  const val NATIVE_GOOGLE_ID_TOKEN_ENDPOINT_READY = true

  const val MAX_FILE_SIZE_BYTES = 5L * 1024L * 1024L // 5 MB
  const val MAX_MEDIA_SIZE_BYTES = 15L * 1024L * 1024L // 15 MB
  const val MAX_DOCUMENT_SIZE_BYTES = 15L * 1024L * 1024L // 15 MB
  const val MAX_LOCAL_ZIP_STREAM_BYTES = 1024L * 1024L * 1024L // 1 GB
  const val MAX_ZIP_FILES = 40
  const val MAX_ATTACHMENT_CHARS = 85_000

  // APK Auto-Update Configuration (GitHub Releases: JBHPocong/chat-ocong)
  const val GITHUB_OWNER = "JBHPocong"
  const val GITHUB_REPO = "chat-ocong"
  const val UPDATE_METADATA_URL =
    "https://github.com/JBHPocong/chat-ocong/releases/latest/download/update-metadata.json"
  const val GITHUB_LATEST_RELEASE_API_URL =
    "https://api.github.com/repos/JBHPocong/chat-ocong/releases/latest"
  const val GITHUB_RELEASES_LIST_API_URL =
    "https://api.github.com/repos/JBHPocong/chat-ocong/releases?per_page=10"
}
