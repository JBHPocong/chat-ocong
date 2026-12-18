package com.example.core.security

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import java.security.KeyStore
import java.util.concurrent.ConcurrentHashMap
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

class ByokKeyVault(
  private val context: Context,
) {
  private val prefs by lazy {
    context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
  }

  // Fallback storage used ONLY when AndroidKeyStore is absent (e.g. JVM unit tests).
  // Never writes plaintext API keys to disk.
  private val ephemeralFallback = ConcurrentHashMap<String, String>()

  @Volatile
  private var keystoreAvailableCached: Boolean? = null

  private fun isKeystoreAvailable(): Boolean {
    keystoreAvailableCached?.let { return it }
    val ok =
      runCatching {
        KeyStore.getInstance(ANDROID_KEYSTORE).apply { load(null) }
        true
      }.getOrDefault(false)
    keystoreAvailableCached = ok
    return ok
  }

  @Synchronized
  private fun getOrCreateKey(): SecretKey {
    val ks = KeyStore.getInstance(ANDROID_KEYSTORE).apply { load(null) }
    val existing = (ks.getEntry(KEY_ALIAS, null) as? KeyStore.SecretKeyEntry)?.secretKey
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
        .build()
    generator.init(spec)
    return generator.generateKey()
  }

  fun saveApiKey(providerId: String, rawKey: String) {
    val cleanId = sanitizeProviderId(providerId)
    val trimmed = rawKey.trim()
    if (trimmed.isEmpty()) {
      deleteApiKey(cleanId)
      return
    }
    if (!isKeystoreAvailable()) {
      ephemeralFallback[cleanId] = trimmed
      return
    }
    runCatching {
      val cipher = Cipher.getInstance(TRANSFORMATION)
      cipher.init(Cipher.ENCRYPT_MODE, getOrCreateKey())
      val iv = cipher.iv
      val encrypted = cipher.doFinal(trimmed.toByteArray(Charsets.UTF_8))
      val combined = ByteArray(1 + iv.size + encrypted.size)
      combined[0] = iv.size.toByte()
      System.arraycopy(iv, 0, combined, 1, iv.size)
      System.arraycopy(encrypted, 0, combined, 1 + iv.size, encrypted.size)
      val encoded = Base64.encodeToString(combined, Base64.NO_WRAP)
      prefs.edit().putString(keyPrefName(cleanId), encoded).apply()
      ephemeralFallback.remove(cleanId)
    }.onFailure {
      ephemeralFallback[cleanId] = trimmed
    }
  }

  fun getApiKey(providerId: String): String? {
    val cleanId = sanitizeProviderId(providerId)
    if (!isKeystoreAvailable()) {
      return ephemeralFallback[cleanId]
    }
    val encoded = prefs.getString(keyPrefName(cleanId), null) ?: return ephemeralFallback[cleanId]
    return runCatching {
      val combined = Base64.decode(encoded, Base64.NO_WRAP)
      if (combined.size < 14) return ephemeralFallback[cleanId]
      val ivLen = combined[0].toInt() and 0xFF
      if (ivLen <= 0 || combined.size <= 1 + ivLen) return ephemeralFallback[cleanId]
      val iv = combined.copyOfRange(1, 1 + ivLen)
      val ciphertext = combined.copyOfRange(1 + ivLen, combined.size)
      val cipher = Cipher.getInstance(TRANSFORMATION)
      cipher.init(Cipher.DECRYPT_MODE, getOrCreateKey(), GCMParameterSpec(128, iv))
      String(cipher.doFinal(ciphertext), Charsets.UTF_8).takeIf { it.isNotBlank() }
    }.getOrNull() ?: ephemeralFallback[cleanId]
  }

  fun hasApiKey(providerId: String): Boolean = !getApiKey(providerId).isNullOrBlank()

  fun getMaskedKey(providerId: String): String? = getApiKey(providerId)?.let(::maskKey)

  fun configuredProviderIds(candidateIds: Collection<String>): Set<String> =
    candidateIds.filter { hasApiKey(it) }.toSet()

  fun deleteApiKey(providerId: String) {
    val cleanId = sanitizeProviderId(providerId)
    ephemeralFallback.remove(cleanId)
    if (isKeystoreAvailable()) {
      prefs.edit().remove(keyPrefName(cleanId)).apply()
    }
  }

  fun clearAllKeys(candidateIds: Collection<String>) {
    ephemeralFallback.clear()
    if (isKeystoreAvailable()) {
      val editor = prefs.edit()
      candidateIds.forEach { editor.remove(keyPrefName(sanitizeProviderId(it))) }
      editor.apply()
    }
  }

  private fun sanitizeProviderId(providerId: String): String =
    providerId.trim().lowercase().replace(Regex("[^a-z0-9_-]"), "_")

  private fun keyPrefName(cleanId: String): String = "enc_key_$cleanId"

  companion object {
    private const val PREFS_NAME = "chat_ocong_byok_vault"
    private const val ANDROID_KEYSTORE = "AndroidKeyStore"
    private const val KEY_ALIAS = "chat_ocong_byok_aes_v1"
    private const val TRANSFORMATION = "AES/GCM/NoPadding"

    fun maskKey(rawKey: String): String {
      val trimmed = rawKey.trim()
      if (trimmed.length <= 8) return "••••••••"
      val prefix = trimmed.take(4)
      val suffix = trimmed.takeLast(4)
      return "$prefix••••••$suffix"
    }

    fun redactSecrets(text: String, secrets: Collection<String>): String {
      var out = text
      secrets.filter { it.length >= 6 }.forEach { secret ->
        out = out.replace(secret, "[REDACTED]")
      }
      out = out.replace(Regex("(sk-|AIza|gsk_|xai-|csk-|nvapi-|fw_)[A-Za-z0-9_-]{8,}"), "[REDACTED]")
      return out
    }
  }
}
