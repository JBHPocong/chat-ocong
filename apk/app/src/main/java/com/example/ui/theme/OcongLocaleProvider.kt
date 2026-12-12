package com.example.ui.theme

import android.content.Context
import android.content.ContextWrapper
import android.content.res.AssetManager
import android.content.res.Configuration
import android.content.res.Resources
import android.os.LocaleList
import androidx.compose.material3.LocalTextStyle
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.remember
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.style.TextOverflow
import com.example.core.language.AiLanguageCatalog
import java.util.Locale

data class OcongLanguagePref(
  val mode: String = AiLanguageCatalog.MODE_AUTO,
  val code: String = AiLanguageCatalog.DEFAULT_CODE,
)

val LocalOcongLanguagePref = staticCompositionLocalOf { OcongLanguagePref() }

fun resolveEffectiveAppLocale(
  aiLanguageMode: String,
  aiLanguageCode: String,
  baseConfiguration: Configuration? = null,
): Locale {
  if (aiLanguageMode.equals(AiLanguageCatalog.MODE_FIXED, ignoreCase = true)) {
    val clean = aiLanguageCode.trim()
    val known = AiLanguageCatalog.findByCode(clean)
    if (known != null) {
      return Locale.forLanguageTag(known.code)
    }
    if (clean.matches(Regex("^[a-zA-Z]{2,3}(-[a-zA-Z0-9]{2,8})?$"))) {
      return Locale.forLanguageTag(clean)
    }
    return Locale.forLanguageTag(AiLanguageCatalog.DEFAULT_CODE)
  }
  return baseConfiguration?.locales?.takeIf { !it.isEmpty }?.get(0) ?: Locale.getDefault()
}

@Composable
fun ProvideOcongAppLocale(
  aiLanguageMode: String,
  aiLanguageCode: String,
  content: @Composable () -> Unit,
) {
  val baseContext = LocalContext.current
  val baseConfig = LocalConfiguration.current
  val targetLocale =
    remember(aiLanguageMode, aiLanguageCode, baseConfig) {
      resolveEffectiveAppLocale(aiLanguageMode, aiLanguageCode, baseConfig)
    }
  val localizedResources =
    remember(baseContext, baseConfig, targetLocale) {
      val nextConfig =
        Configuration(baseConfig).apply {
          setLocale(targetLocale)
          setLocales(LocaleList(targetLocale))
        }
      baseContext.createConfigurationContext(nextConfig).resources
    }
  val localizedConfiguration = remember(localizedResources) { localizedResources.configuration }
  val localizedContext =
    remember(baseContext, localizedResources) {
      object : ContextWrapper(baseContext) {
        override fun getResources(): Resources = localizedResources

        override fun getAssets(): AssetManager = localizedResources.assets

        override fun getTheme(): Resources.Theme? = baseContext.theme
      }
    }

  CompositionLocalProvider(
    LocalOcongLanguagePref provides OcongLanguagePref(mode = aiLanguageMode, code = aiLanguageCode),
    LocalConfiguration provides localizedConfiguration,
    LocalContext provides localizedContext,
    content = content,
  )
}

@Composable
fun OcongPlaceholderText(
  text: String,
  modifier: Modifier = Modifier,
  maxLines: Int = 1,
  style: TextStyle = LocalTextStyle.current,
) {
  Text(
    text = text,
    modifier = modifier,
    color = LocalOcongColors.current.textMuted,
    style = style,
    maxLines = maxLines,
    overflow = TextOverflow.Ellipsis,
  )
}
