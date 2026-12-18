package com.example.core.network

import android.content.Context
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import android.net.NetworkRequest
import java.util.concurrent.atomic.AtomicBoolean
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow

open class NetworkMonitor(context: Context) {
  private val connectivityManager =
    context.applicationContext.getSystemService(Context.CONNECTIVITY_SERVICE) as ConnectivityManager

  private val _isOnline = MutableStateFlow(checkCurrentConnectivity())
  open val isOnline: StateFlow<Boolean> = _isOnline.asStateFlow()

  private val networkCallback =
    object : ConnectivityManager.NetworkCallback() {
      override fun onAvailable(network: Network) {
        _isOnline.value = checkCurrentConnectivity()
      }

      override fun onLost(network: Network) {
        _isOnline.value = checkCurrentConnectivity()
      }

      override fun onCapabilitiesChanged(
        network: Network,
        networkCapabilities: NetworkCapabilities,
      ) {
        _isOnline.value = checkCurrentConnectivity()
      }
    }

  private val isCallbackRegistered = AtomicBoolean(false)

  init {
    val request =
      NetworkRequest.Builder()
        .addCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
        .build()
    try {
      connectivityManager.registerNetworkCallback(request, networkCallback)
      isCallbackRegistered.set(true)
    } catch (_: SecurityException) {
      _isOnline.value = false
    } catch (_: RuntimeException) {
      _isOnline.value = checkCurrentConnectivity()
    }
  }

  open fun unregister() {
    if (isCallbackRegistered.compareAndSet(true, false)) {
      runCatching { connectivityManager.unregisterNetworkCallback(networkCallback) }
    }
  }

  open fun refresh(): Boolean {
    val online = checkCurrentConnectivity()
    _isOnline.value = online
    return online
  }

  private fun checkCurrentConnectivity(): Boolean {
    val activeNetwork = connectivityManager.activeNetwork ?: return false
    val capabilities = connectivityManager.getNetworkCapabilities(activeNetwork) ?: return false
    return capabilities.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET) &&
      (capabilities.hasCapability(NetworkCapabilities.NET_CAPABILITY_VALIDATED) ||
        capabilities.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) ||
        capabilities.hasTransport(NetworkCapabilities.TRANSPORT_CELLULAR) ||
        capabilities.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET))
  }
}
