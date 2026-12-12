package com.example.data.local

import android.content.Context
import androidx.datastore.core.DataStore
import androidx.datastore.preferences.core.Preferences
import androidx.datastore.preferences.core.booleanPreferencesKey
import androidx.datastore.preferences.core.edit
import androidx.datastore.preferences.core.intPreferencesKey
import androidx.datastore.preferences.core.longPreferencesKey
import androidx.datastore.preferences.core.stringPreferencesKey
import androidx.datastore.preferences.preferencesDataStore
import com.example.core.network.UserDto
import com.example.core.network.UserPreferencesDto
import com.squareup.moshi.Moshi
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.map

private val Context.chatOcongDataStore: DataStore<Preferences> by
  preferencesDataStore(name = "chat_ocong_session")

data class BlockedLockout(
  val email: String?,
  val reason: String,
)

data class StoredSessionSnapshot(
  val token: String?,
  val cachedUser: UserDto?,
  val blockedLockout: BlockedLockout?,
  val themeMode: String,
  val enterToSend: Boolean,
  val fontSize: String,
  val codeFontSize: String,
  val offlineLocalMode: Boolean,
  val aiLanguageMode: String = "auto",
  val aiLanguageCode: String = "id",
  val byokEnabled: Boolean = false,
  val byokProviderId: String = "openai",
  val byokModelId: String = "",
  val byokCustomEndpoint: String = "",
  val updateLastCheckedAtMs: Long = 0L,
  val updateCachedMetadataJson: String? = null,
  val updateDismissedVersionCode: Int = 0,
)

class SessionDataStore(
  private val context: Context,
  private val moshi: Moshi,
) {
  private val userAdapter by lazy { moshi.adapter(UserDto::class.java) }

  private object Keys {
    val AUTH_TOKEN = stringPreferencesKey("auth_token")
    val CACHED_USER_JSON = stringPreferencesKey("cached_user_json")
    val BLOCKED_EMAIL = stringPreferencesKey("blocked_email")
    val BLOCKED_REASON = stringPreferencesKey("blocked_reason")
    val IS_BLOCKED = booleanPreferencesKey("is_blocked")
    val THEME_MODE = stringPreferencesKey("theme_mode")
    val ENTER_TO_SEND = booleanPreferencesKey("enter_to_send")
    val FONT_SIZE = stringPreferencesKey("font_size")
    val CODE_FONT_SIZE = stringPreferencesKey("code_font_size")
    val OFFLINE_LOCAL_MODE = booleanPreferencesKey("offline_local_mode")
    val AI_LANGUAGE_MODE = stringPreferencesKey("ai_language_mode")
    val AI_LANGUAGE_CODE = stringPreferencesKey("ai_language_code")
    val BYOK_ENABLED = booleanPreferencesKey("byok_enabled")
    val BYOK_PROVIDER_ID = stringPreferencesKey("byok_provider_id")
    val BYOK_MODEL_ID = stringPreferencesKey("byok_model_id")
    val BYOK_CUSTOM_ENDPOINT = stringPreferencesKey("byok_custom_endpoint")
    val UPDATE_LAST_CHECKED_AT_MS = longPreferencesKey("update_last_checked_at_ms")
    val UPDATE_CACHED_METADATA_JSON = stringPreferencesKey("update_cached_metadata_json")
    val UPDATE_DISMISSED_VERSION_CODE = intPreferencesKey("update_dismissed_version_code")
  }

  val snapshotFlow: Flow<StoredSessionSnapshot> =
    context.chatOcongDataStore.data.map { prefs ->
      val userJson = prefs[Keys.CACHED_USER_JSON]
      val user =
        if (!userJson.isNullOrBlank()) {
          runCatching { userAdapter.fromJson(userJson) }.getOrNull()
        } else {
          null
        }
      val lockout =
        if (prefs[Keys.IS_BLOCKED] == true) {
          BlockedLockout(
            email = prefs[Keys.BLOCKED_EMAIL]?.takeIf { it.isNotBlank() },
            reason = prefs[Keys.BLOCKED_REASON].orEmpty(),
          )
        } else {
          null
        }
      StoredSessionSnapshot(
        token = prefs[Keys.AUTH_TOKEN]?.takeIf { it.isNotBlank() },
        cachedUser = user,
        blockedLockout = lockout,
        themeMode = prefs[Keys.THEME_MODE] ?: "dark",
        enterToSend = prefs[Keys.ENTER_TO_SEND] ?: true,
        fontSize = prefs[Keys.FONT_SIZE] ?: "medium",
        codeFontSize = prefs[Keys.CODE_FONT_SIZE] ?: "13px",
        offlineLocalMode = prefs[Keys.OFFLINE_LOCAL_MODE] ?: false,
        aiLanguageMode = prefs[Keys.AI_LANGUAGE_MODE] ?: "auto",
        aiLanguageCode = prefs[Keys.AI_LANGUAGE_CODE] ?: "id",
        byokEnabled = prefs[Keys.BYOK_ENABLED] ?: false,
        byokProviderId = prefs[Keys.BYOK_PROVIDER_ID] ?: "openai",
        byokModelId = prefs[Keys.BYOK_MODEL_ID] ?: "",
        byokCustomEndpoint = prefs[Keys.BYOK_CUSTOM_ENDPOINT] ?: "",
        updateLastCheckedAtMs = prefs[Keys.UPDATE_LAST_CHECKED_AT_MS] ?: 0L,
        updateCachedMetadataJson = prefs[Keys.UPDATE_CACHED_METADATA_JSON]?.takeIf { it.isNotBlank() },
        updateDismissedVersionCode = prefs[Keys.UPDATE_DISMISSED_VERSION_CODE] ?: 0,
      )
    }

  suspend fun getSnapshot(): StoredSessionSnapshot = snapshotFlow.first()

  suspend fun saveSession(token: String, user: UserDto) {
    val userJson = userAdapter.toJson(user)
    context.chatOcongDataStore.edit { prefs ->
      prefs[Keys.AUTH_TOKEN] = token
      prefs[Keys.CACHED_USER_JSON] = userJson
      prefs[Keys.IS_BLOCKED] = false
      prefs.remove(Keys.BLOCKED_EMAIL)
      prefs.remove(Keys.BLOCKED_REASON)
      prefs[Keys.OFFLINE_LOCAL_MODE] = false
    }
  }

  suspend fun updateTokenOnly(token: String) {
    context.chatOcongDataStore.edit { prefs -> prefs[Keys.AUTH_TOKEN] = token }
  }

  suspend fun updateCachedUser(user: UserDto) {
    val userJson = userAdapter.toJson(user)
    context.chatOcongDataStore.edit { prefs -> prefs[Keys.CACHED_USER_JSON] = userJson }
  }

  suspend fun saveBlockedLockout(email: String?, reason: String) {
    context.chatOcongDataStore.edit { prefs ->
      prefs.remove(Keys.AUTH_TOKEN)
      prefs.remove(Keys.CACHED_USER_JSON)
      prefs[Keys.IS_BLOCKED] = true
      if (!email.isNullOrBlank()) {
        prefs[Keys.BLOCKED_EMAIL] = email.trim().lowercase()
      } else {
        prefs.remove(Keys.BLOCKED_EMAIL)
      }
      prefs[Keys.BLOCKED_REASON] = reason
    }
  }

  suspend fun clearBlockedLockout() {
    context.chatOcongDataStore.edit { prefs ->
      prefs[Keys.IS_BLOCKED] = false
      prefs.remove(Keys.BLOCKED_EMAIL)
      prefs.remove(Keys.BLOCKED_REASON)
    }
  }

  suspend fun saveSettings(theme: String, preferences: UserPreferencesDto) {
    context.chatOcongDataStore.edit { prefs ->
      prefs[Keys.THEME_MODE] = if (theme == "light") "light" else "dark"
      prefs[Keys.ENTER_TO_SEND] = preferences.enterToSend
      prefs[Keys.FONT_SIZE] = preferences.fontSize
      prefs[Keys.CODE_FONT_SIZE] = preferences.codeFontSize
      prefs[Keys.AI_LANGUAGE_MODE] = preferences.aiLanguageMode.ifBlank { "auto" }
      prefs[Keys.AI_LANGUAGE_CODE] = preferences.aiLanguageCode.ifBlank { "id" }
      prefs[Keys.BYOK_ENABLED] = preferences.byokEnabled
      prefs[Keys.BYOK_PROVIDER_ID] = preferences.byokProviderId.ifBlank { "openai" }
      prefs[Keys.BYOK_MODEL_ID] = preferences.byokModelId
      prefs[Keys.BYOK_CUSTOM_ENDPOINT] = preferences.byokCustomEndpoint
    }
  }

  suspend fun saveTheme(theme: String) {
    context.chatOcongDataStore.edit { prefs ->
      prefs[Keys.THEME_MODE] = if (theme == "light") "light" else "dark"
    }
  }

  suspend fun setOfflineLocalMode(enabled: Boolean) {
    context.chatOcongDataStore.edit { prefs -> prefs[Keys.OFFLINE_LOCAL_MODE] = enabled }
  }

  suspend fun saveUpdateCheckCache(
    checkedAtMs: Long,
    metadataJson: String?,
  ) {
    context.chatOcongDataStore.edit { prefs ->
      prefs[Keys.UPDATE_LAST_CHECKED_AT_MS] = checkedAtMs
      if (!metadataJson.isNullOrBlank()) {
        prefs[Keys.UPDATE_CACHED_METADATA_JSON] = metadataJson
      } else {
        prefs.remove(Keys.UPDATE_CACHED_METADATA_JSON)
      }
    }
  }

  suspend fun saveDismissedUpdateVersion(versionCode: Int) {
    context.chatOcongDataStore.edit { prefs ->
      prefs[Keys.UPDATE_DISMISSED_VERSION_CODE] = versionCode
    }
  }

  suspend fun clearSession() {
    context.chatOcongDataStore.edit { prefs ->
      prefs.remove(Keys.AUTH_TOKEN)
      prefs.remove(Keys.CACHED_USER_JSON)
      prefs[Keys.OFFLINE_LOCAL_MODE] = false
    }
  }
}
