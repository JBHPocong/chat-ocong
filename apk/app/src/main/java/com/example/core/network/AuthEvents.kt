package com.example.core.network

import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.asSharedFlow

sealed interface AuthSessionEvent {
  data class TokenRefreshed(val newToken: String) : AuthSessionEvent

  data class SessionExpired(
    val message: String,
    val failedToken: String? = null,
  ) : AuthSessionEvent

  data class AccountBlocked(
    val email: String?,
    val reason: String,
    val message: String,
  ) : AuthSessionEvent
}

class AuthEventBus {
  private val _events = MutableSharedFlow<AuthSessionEvent>(extraBufferCapacity = 16)
  val events: SharedFlow<AuthSessionEvent> = _events.asSharedFlow()

  fun emit(event: AuthSessionEvent) {
    _events.tryEmit(event)
  }
}
