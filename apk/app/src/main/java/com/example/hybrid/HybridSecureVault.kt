package com.example.hybrid

import android.content.Context
import android.content.SharedPreferences
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import java.security.KeyStore
import java.util.concurrent.ConcurrentHashMap
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

/**
 * AndroidKeyStore AES-256-GCM encrypted key-value vault for the Hybrid Android runtime.
 *
 * Isolates internal native credentials (`native_internal_*`) from the JS-accessible
 * preference namespace (`web_app_*`), and enforces [TrustedOriginGuard.isSafeWebStorageKey]
 * so tokens, secrets, passwords, cookies, or API keys are never exposed to JavaScript.
 */
class HybridSecureVault(
  context: Context,
) {
  private val appContext = context.applicationContext
  private val prefs: SharedPreferences by lazy {
    appContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
  }
  private val ephemeralFallback = ConcurrentHashMap<String, String>()

  @Volatile
  private var keystoreAvailableCached: Boolean? = null

  private fun isKeystoreAvailable(): Boolean {
    keystoreAvailableCached?.let { return it }
    val ok =
      runCatching {
        val ks = KeyStore.getInstance(ANDROID_KEYSTORE)
        ks.load(null)
        getOrCreateKey()
        true
      }.getOrDefault(false)
    keystoreAvailableCached = ok
    return ok
  }

  @Synchronized
  private fun getOrCreateKey(): SecretKey {
    val keyStore = KeyStore.getInstance(ANDROID_KEYSTORE).apply { load(null) }
    val existing = (keyStore.getEntry(KEY_ALIAS, null) as? KeyStore.SecretKeyEntry)?.secretKey
    if (existing != null) return existing
    val generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, ANDROID_KEYSTORE)
    val spec =
      KeyGenParameterSpec.Builder(
        KEY_ALIAS,
        KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT,
      )
        .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
        .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
        .setKeySize(256)
        .setRandomizedEncryptionRequired(true)
        .build()
    generator.init(spec)
    return generator.generateKey()
  }

  private fun putEncrypted(prefKey: String, plaintext: String) {
    if (!isKeystoreAvailable()) {
      ephemeralFallback[prefKey] = plaintext
      return
    }
    runCatching {
      val cipher = Cipher.getInstance(TRANSFORMATION)
      cipher.init(Cipher.ENCRYPT_MODE, getOrCreateKey())
      val iv = cipher.iv
      val encrypted = cipher.doFinal(plaintext.toByteArray(Charsets.UTF_8))
      val combined = ByteArray(1 + iv.size + encrypted.size)
      combined[0] = iv.size.toByte()
      System.arraycopy(iv, 0, combined, 1, iv.size)
      System.arraycopy(encrypted, 0, combined, 1 + iv.size, encrypted.size)
      val encoded = Base64.encodeToString(combined, Base64.NO_WRAP)
      prefs.edit().putString(prefKey, encoded).apply()
      ephemeralFallback.remove(prefKey)
    }.onFailure {
      ephemeralFallback[prefKey] = plaintext
    }
  }

  private fun getDecrypted(prefKey: String): String? {
    if (!isKeystoreAvailable()) {
      return ephemeralFallback[prefKey]
    }
    val encoded = prefs.getString(prefKey, null) ?: return ephemeralFallback[prefKey]
    return runCatching {
      val combined = Base64.decode(encoded, Base64.NO_WRAP)
      if (combined.size < 14) return ephemeralFallback[prefKey]
      val ivLen = combined[0].toInt() and 0xFF
      if (ivLen <= 0 || combined.size <= 1 + ivLen) return ephemeralFallback[prefKey]
      val iv = combined.copyOfRange(1, 1 + ivLen)
      val ciphertext = combined.copyOfRange(1 + ivLen, combined.size)
      val cipher = Cipher.getInstance(TRANSFORMATION)
      cipher.init(Cipher.DECRYPT_MODE, getOrCreateKey(), GCMParameterSpec(128, iv))
      String(cipher.doFinal(ciphertext), Charsets.UTF_8)
    }.getOrNull() ?: ephemeralFallback[prefKey]
  }

  private fun removeKey(prefKey: String) {
    ephemeralFallback.remove(prefKey)
    if (isKeystoreAvailable()) {
      prefs.edit().remove(prefKey).apply()
    }
  }

  // ---- Internal Native-Only Session Storage (NEVER callable from JS bridge) ----

  fun saveNativeAuthToken(token: String) {
    val clean = token.trim()
    if (clean.isEmpty()) {
      clearNativeAuthToken()
      return
    }
    putEncrypted(INTERNAL_AUTH_TOKEN_KEY, clean)
  }

  fun getNativeAuthToken(): String? = getDecrypted(INTERNAL_AUTH_TOKEN_KEY)?.takeIf { it.isNotBlank() }

  fun clearNativeAuthToken() {
    removeKey(INTERNAL_AUTH_TOKEN_KEY)
  }

  fun saveCachedUserJson(userJson: String?) {
    val clean = userJson?.trim().orEmpty()
    if (clean.isEmpty()) {
      removeKey(INTERNAL_CACHED_USER_KEY)
      return
    }
    putEncrypted(INTERNAL_CACHED_USER_KEY, clean)
  }

  fun getCachedUserJson(): String? = getDecrypted(INTERNAL_CACHED_USER_KEY)?.takeIf { it.isNotBlank() }

  fun clearCachedUserJson() {
    removeKey(INTERNAL_CACHED_USER_KEY)
  }

  // ---- JS-Bridge-Scoped Storage (strictly non-sensitive keys only) ----

  fun putWebValue(key: String, value: String): Boolean {
    if (!TrustedOriginGuard.isSafeWebStorageKey(key)) return false
    if (value.length > HybridConfig.MAX_SECURE_STORAGE_VALUE_CHARS) return false
    putEncrypted(WEB_PREFIX + key.trim(), value)
    return true
  }

  fun getWebValue(key: String): String? {
    if (!TrustedOriginGuard.isSafeWebStorageKey(key)) return null
    return getDecrypted(WEB_PREFIX + key.trim())
  }

  fun hasWebValue(key: String): Boolean {
    if (!TrustedOriginGuard.isSafeWebStorageKey(key)) return false
    return getDecrypted(WEB_PREFIX + key.trim()) != null
  }

  fun removeWebValue(key: String): Boolean {
    if (!TrustedOriginGuard.isSafeWebStorageKey(key)) return false
    removeKey(WEB_PREFIX + key.trim())
    return true
  }

  companion object {
    const val PREFS_NAME = "chat_ocong_hybrid_vault"
    private const val ANDROID_KEYSTORE = "AndroidKeyStore"
    private const val KEY_ALIAS = "chat_ocong_hybrid_aes_v1"
    private const val TRANSFORMATION = "AES/GCM/NoPadding"

    private const val INTERNAL_AUTH_TOKEN_KEY = "native_internal_auth_token"
    private const val INTERNAL_CACHED_USER_KEY = "native_internal_cached_user_json"
    private const val WEB_PREFIX = "web_app_"
  }
}
