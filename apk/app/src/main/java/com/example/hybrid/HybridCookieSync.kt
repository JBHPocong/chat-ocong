package com.example.hybrid

import android.webkit.CookieManager
import android.webkit.WebView
import java.net.URLDecoder
import java.net.URLEncoder

/**
 * Synchronizes the native session JWT into WebView's [CookieManager] strictly as an
 * `HttpOnly; Secure; SameSite=None` cookie so Chromium sends it on credentialed API
 * requests without ever exposing the token to JavaScript (`document.cookie` / `localStorage`).
 */
object HybridCookieSync {
  fun configureWebViewCookies(webView: WebView) {
    runCatching {
      val cm = CookieManager.getInstance()
      cm.setAcceptCookie(true)
      cm.setAcceptThirdPartyCookies(webView, true)
    }
  }

  /**
   * Reads `ocong_session` strictly inside native Kotlin code (for example, so native
   * Credential Manager account linking works after an email/password cookie-only login
   * performed inside WebView). The returned token must NEVER be sent to JavaScript.
   */
  fun readSessionTokenInternal(apiOrigin: String = HybridConfig.OFFICIAL_API_ORIGIN): String? {
    val target = apiOrigin.trimEnd('/')
    if (target.isEmpty()) return null
    return runCatching {
      val raw = CookieManager.getInstance().getCookie(target).orEmpty()
      if (raw.isBlank()) return null
      for (part in raw.split(';')) {
        val eq = part.indexOf('=')
        if (eq <= 0) continue
        val name = part.substring(0, eq).trim()
        if (name == HybridConfig.SESSION_COOKIE_NAME) {
          val value = part.substring(eq + 1).trim()
          if (value.isNotEmpty()) {
            return runCatching { URLDecoder.decode(value, Charsets.UTF_8.name()) }
              .getOrDefault(value)
              .trim()
              .takeIf { it.isNotEmpty() }
          }
        }
      }
      null
    }.getOrNull()
  }

  fun setSessionCookie(
    token: String,
    apiOrigin: String = HybridConfig.OFFICIAL_API_ORIGIN,
    webOrigin: String = HybridConfig.OFFICIAL_WEB_ORIGIN,
  ) {
    val clean = token.trim()
    if (clean.isEmpty()) return
    val encoded = URLEncoder.encode(clean, Charsets.UTF_8.name())
    val targets = listOf(apiOrigin, webOrigin).map { it.trimEnd('/') }.distinct()
    runCatching {
      val cm = CookieManager.getInstance()
      for (target in targets) {
        if (!target.startsWith("https://") && !target.startsWith("http://")) continue
        val isHttps = target.startsWith("https://")
        val cookieValue =
          if (isHttps) {
            "${HybridConfig.SESSION_COOKIE_NAME}=$encoded; Path=/; HttpOnly; Secure; SameSite=None; Max-Age=315360000"
          } else {
            "${HybridConfig.SESSION_COOKIE_NAME}=$encoded; Path=/; HttpOnly; SameSite=Lax; Max-Age=315360000"
          }
        cm.setCookie(target, cookieValue)
      }
      cm.flush()
    }
  }

  fun clearSessionCookies(
    apiOrigin: String = HybridConfig.OFFICIAL_API_ORIGIN,
    webOrigin: String = HybridConfig.OFFICIAL_WEB_ORIGIN,
  ) {
    val targets = listOf(apiOrigin, webOrigin).map { it.trimEnd('/') }.distinct()
    runCatching {
      val cm = CookieManager.getInstance()
      for (target in targets) {
        val isHttps = target.startsWith("https://")
        if (isHttps) {
          cm.setCookie(
            target,
            "${HybridConfig.SESSION_COOKIE_NAME}=; Path=/; HttpOnly; Secure; SameSite=None; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT",
          )
          cm.setCookie(
            target,
            "${HybridConfig.SESSION_COOKIE_NAME}=; Path=/; HttpOnly; Secure; SameSite=None; Partitioned; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT",
          )
        } else {
          cm.setCookie(
            target,
            "${HybridConfig.SESSION_COOKIE_NAME}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT",
          )
        }
      }
      cm.flush()
    }
  }
}
