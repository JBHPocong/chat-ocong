package com.example.core.byok

import okhttp3.HttpUrl.Companion.toHttpUrlOrNull

sealed interface ByokUrlValidationResult {
  data class Valid(val normalizedUrl: String) : ByokUrlValidationResult

  data class Invalid(val reason: String) : ByokUrlValidationResult
}

object ByokUrlValidator {
  private val BLOCKED_HOST_SUFFIXES = listOf(".local", ".internal", ".localhost", ".lan", ".home")

  fun validateCustomEndpoint(rawUrl: String): ByokUrlValidationResult {
    val trimmed = rawUrl.trim().trimEnd('/')
    if (trimmed.isEmpty()) {
      return ByokUrlValidationResult.Invalid("URL endpoint kustom wajib diisi.")
    }
    if (!trimmed.startsWith("https://", ignoreCase = true)) {
      return ByokUrlValidationResult.Invalid("Endpoint kustom wajib menggunakan HTTPS.")
    }
    val parsed =
      trimmed.toHttpUrlOrNull()
        ?: return ByokUrlValidationResult.Invalid("Format URL endpoint kustom tidak valid.")

    if (parsed.scheme != "https") {
      return ByokUrlValidationResult.Invalid("Hanya protokol HTTPS yang diizinkan.")
    }
    if (parsed.username.isNotEmpty() || parsed.password.isNotEmpty()) {
      return ByokUrlValidationResult.Invalid("URL tidak boleh menyertakan kredensial.")
    }

    val host = parsed.host.lowercase()
    if (isBlockedHost(host)) {
      return ByokUrlValidationResult.Invalid(
        "Host lokal atau jaringan privat ($host) tidak diizinkan demi keamanan.",
      )
    }

    val rebuilt =
      parsed.newBuilder()
        .query(null)
        .fragment(null)
        .build()
        .toString()
        .trimEnd('/')
    return ByokUrlValidationResult.Valid(rebuilt)
  }

  fun isBlockedHost(rawHost: String): Boolean {
    val host = rawHost.trim().lowercase().trim('[', ']')
    if (host.isEmpty()) return true
    if (host == "localhost" || host == "0.0.0.0" || host == "::" || host == "::1") return true
    if (BLOCKED_HOST_SUFFIXES.any { host.endsWith(it) }) return true

    // IPv6 ULA (fc00::/7 -> fc.. / fd..) or Link-Local (fe80::/10)
    if (host.contains(':')) {
      val norm = host.lowercase()
      if (norm.startsWith("fc") || norm.startsWith("fd") || norm.startsWith("fe80")) return true
      if (norm.startsWith("::ffff:")) {
        val v4Part = norm.removePrefix("::ffff:")
        return isPrivateIpv4(v4Part)
      }
    }

    if (isPrivateIpv4(host)) return true
    return false
  }

  private fun isPrivateIpv4(host: String): Boolean {
    val parts = host.split('.')
    if (parts.size != 4) return false
    val octets = parts.map { it.toIntOrNull() ?: return false }
    if (octets.any { it !in 0..255 }) return false
    val (a, b, _, _) = octets
    return when {
      a == 0 -> true
      a == 10 -> true
      a == 127 -> true
      a == 169 && b == 254 -> true
      a == 172 && b in 16..31 -> true
      a == 192 && b == 168 -> true
      a == 100 && b in 64..127 -> true
      else -> false
    }
  }
}
