package com.example.ui.billing

import androidx.lifecycle.ViewModel
import androidx.lifecycle.ViewModelProvider
import androidx.lifecycle.viewModelScope
import com.example.core.network.BillingPaymentDto
import com.example.core.network.UserDto
import com.example.data.repository.BillingRepository
import java.text.SimpleDateFormat
import java.util.Locale
import java.util.TimeZone
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch

object BillingPackageDefaults {
  const val PACKAGE_NAME = "Ocong AI Pro"
  const val BASE_PRICE_IDR = 49_000L
  const val QR_VALIDITY_MINUTES = 15
  const val VALIDITY_TERMS =
    "Sekali bayar untuk aktivasi Pro permanen di akun. QR DANA berlaku 15 menit (batas permintaan QR 1x / 24 jam)."
  const val DEFAULT_METHOD_LABEL = "DANA QRIS"
}

data class BillingQrisUiState(
  val isVisible: Boolean = false,
  val isLoadingQr: Boolean = false,
  val isCheckingStatus: Boolean = false,
  val isSubmittingProof: Boolean = false,
  val isConfirming: Boolean = false,
  val payment: BillingPaymentDto? = null,
  val gatewayConfigured: Boolean = false,
  val gatewayProvider: String = "none",
  val packageName: String = BillingPackageDefaults.PACKAGE_NAME,
  val basePriceIdr: Long = BillingPackageDefaults.BASE_PRICE_IDR,
  val validityTerms: String = BillingPackageDefaults.VALIDITY_TERMS,
  val remainingSeconds: Int = 0,
  val proofInput: String = "",
  val errorMessage: String? = null,
  val statusMessage: String? = null,
  val activatedUser: UserDto? = null,
)

class PremiumQrisViewModel(
  private val billingRepository: BillingRepository,
) : ViewModel() {

  private val _uiState = MutableStateFlow(BillingQrisUiState())
  val uiState: StateFlow<BillingQrisUiState> = _uiState.asStateFlow()

  private var countdownJob: Job? = null
  private var pollingJob: Job? = null

  fun openCheckout(isAlreadyPro: Boolean, forceNew: Boolean = false) {
    _uiState.update {
      BillingQrisUiState(
        isVisible = true,
        isLoadingQr = !isAlreadyPro,
      )
    }
    if (!isAlreadyPro) {
      loadQr(forceNew)
    }
  }

  fun dismiss() {
    stopTimers()
    _uiState.update { it.copy(isVisible = false, activatedUser = null) }
  }

  fun onProofInputChange(value: String) {
    _uiState.update { it.copy(proofInput = value.take(120), errorMessage = null) }
  }

  fun loadQr(forceNew: Boolean = false) {
    stopTimers()
    viewModelScope.launch {
      _uiState.update { it.copy(isLoadingQr = true, errorMessage = null) }
      billingRepository
        .createQr(forceNew)
        .onSuccess { res ->
          val pkgName = res.package_name?.takeIf { it.isNotBlank() } ?: BillingPackageDefaults.PACKAGE_NAME
          val basePrice = res.base_price_idr?.takeIf { it >= 1000L } ?: BillingPackageDefaults.BASE_PRICE_IDR
          val terms = res.validity_note?.takeIf { it.isNotBlank() } ?: BillingPackageDefaults.VALIDITY_TERMS

          if (res.alreadyPro && res.user != null) {
            _uiState.update {
              it.copy(
                isLoadingQr = false,
                gatewayConfigured = res.gateway_configured,
                gatewayProvider = res.gateway_provider,
                packageName = pkgName,
                basePriceIdr = basePrice,
                validityTerms = terms,
                activatedUser = res.user,
                statusMessage = "Akun kamu sudah berstatus Ocong AI Pro!",
              )
            }
            return@onSuccess
          }

          val pay = res.payment
          _uiState.update {
            it.copy(
              isLoadingQr = false,
              payment = pay,
              gatewayConfigured = res.gateway_configured,
              gatewayProvider = res.gateway_provider,
              packageName = pkgName,
              basePriceIdr = pay?.amount_idr?.takeIf { amt -> amt >= 1000L } ?: basePrice,
              validityTerms = terms,
              errorMessage =
                if (pay == null) {
                  "Transaksi QR pembayaran belum dibuat oleh server. Ketuk Coba Buat QR DANA atau Cek Status."
                } else {
                  null
                },
            )
          }
          if (pay != null) {
            startTimers(pay)
          }
        }
        .onFailure { err ->
          val createError = err.message ?: "Gagal membuat QR pembayaran DANA."
          _uiState.update {
            it.copy(
              isLoadingQr = false,
              errorMessage = createError,
            )
          }
          // Silently inspect latest payment status so paid/active invoices aren't missed on cooldown
          billingRepository.getStatus(_uiState.value.payment?.invoice_code).onSuccess { st ->
            val stPay = st.payment
            if (stPay?.status == "paid" && st.user?.plan.equals("pro", ignoreCase = true)) {
              stopTimers()
              _uiState.update {
                it.copy(
                  payment = stPay,
                  gatewayConfigured = st.gateway_configured,
                  gatewayProvider = st.gateway_provider,
                  activatedUser = st.user,
                  errorMessage = null,
                  statusMessage = "Pembayaran DANA terverifikasi! Akun sekarang Pro.",
                )
              }
            } else if (stPay != null && _uiState.value.payment == null) {
              _uiState.update {
                it.copy(
                  payment = stPay,
                  gatewayConfigured = st.gateway_configured,
                  gatewayProvider = st.gateway_provider,
                  basePriceIdr = st.base_price_idr?.takeIf { amt -> amt >= 1000L } ?: stPay.amount_idr,
                )
              }
              if (stPay.status == "pending") {
                startTimers(stPay)
              }
            }
          }
        }
    }
  }

  fun checkLatestStatus() {
    val currentInvoice = _uiState.value.payment?.invoice_code
    viewModelScope.launch {
      _uiState.update { it.copy(isCheckingStatus = true, errorMessage = null) }
      billingRepository
        .getStatus(currentInvoice)
        .onSuccess { st ->
          val stPay = st.payment
          val pkgName = st.package_name?.takeIf { it.isNotBlank() } ?: _uiState.value.packageName
          val basePrice = st.base_price_idr?.takeIf { it >= 1000L } ?: stPay?.amount_idr ?: _uiState.value.basePriceIdr
          if (stPay?.status == "paid" && st.user?.plan.equals("pro", ignoreCase = true)) {
            stopTimers()
            _uiState.update {
              it.copy(
                isCheckingStatus = false,
                payment = stPay,
                gatewayConfigured = st.gateway_configured,
                gatewayProvider = st.gateway_provider,
                packageName = pkgName,
                basePriceIdr = basePrice,
                activatedUser = st.user,
                statusMessage = "Pembayaran DANA terverifikasi! Akun sekarang Pro.",
              )
            }
          } else {
            _uiState.update {
              it.copy(
                isCheckingStatus = false,
                payment = stPay ?: it.payment,
                gatewayConfigured = st.gateway_configured,
                gatewayProvider = st.gateway_provider,
                packageName = pkgName,
                basePriceIdr = basePrice,
                statusMessage =
                  when {
                    stPay == null -> "Belum ada invoice pembayaran aktif. Buat QR DANA untuk memulai."
                    stPay.status == "expired" -> "Invoice terakhir (${stPay.invoice_code}) sudah kedaluwarsa."
                    else -> "Status invoice ${stPay.invoice_code}: menunggu pembayaran DANA."
                  },
              )
            }
            if (stPay?.status == "pending") {
              stopTimers()
              startTimers(stPay)
            }
          }
        }
        .onFailure { err ->
          _uiState.update {
            it.copy(
              isCheckingStatus = false,
              errorMessage = err.message ?: "Gagal memeriksa status pembayaran.",
            )
          }
        }
    }
  }

  fun submitProof() {
    val pay = _uiState.value.payment ?: return
    val note = _uiState.value.proofInput.trim()
    if (note.length < 3) {
      _uiState.update { it.copy(errorMessage = "Isi nama akun DANA pengirim minimal 3 karakter.") }
      return
    }
    viewModelScope.launch {
      _uiState.update { it.copy(isSubmittingProof = true, errorMessage = null) }
      billingRepository
        .submitProof(pay.invoice_code, pay.id, note)
        .onSuccess { res ->
          _uiState.update {
            it.copy(
              isSubmittingProof = false,
              proofInput = "",
              payment = res.payment ?: pay.copy(proof_note = note),
              statusMessage = res.message.ifBlank { "Info transfer DANA dicatat." },
            )
          }
        }
        .onFailure { err ->
          _uiState.update {
            it.copy(
              isSubmittingProof = false,
              errorMessage = err.message ?: "Gagal mengirim info transfer.",
            )
          }
        }
    }
  }

  fun confirmPayment() {
    val pay = _uiState.value.payment ?: run {
      loadQr(forceNew = true)
      return
    }
    viewModelScope.launch {
      _uiState.update { it.copy(isConfirming = true, errorMessage = null) }
      billingRepository
        .confirmPayment(pay.invoice_code, pay.id)
        .onSuccess { res ->
          if (res.paid && res.user?.plan.equals("pro", ignoreCase = true)) {
            stopTimers()
            _uiState.update {
              it.copy(
                isConfirming = false,
                payment = res.payment ?: pay.copy(status = "paid"),
                activatedUser = res.user,
                statusMessage = res.message ?: "Akun kamu sekarang Premium Pro!",
              )
            }
          } else {
            _uiState.update {
              it.copy(
                isConfirming = false,
                errorMessage = res.error ?: res.message ?: "Pembayaran DANA belum terverifikasi.",
              )
            }
          }
        }
        .onFailure { err ->
          _uiState.update {
            it.copy(
              isConfirming = false,
              errorMessage = err.message ?: "Dana transfer ke DANA belum terkonfirmasi masuk.",
            )
          }
        }
    }
  }

  private fun startTimers(payment: BillingPaymentDto) {
    val targetMs = parseExpiryMs(payment.expires_at)
    countdownJob =
      viewModelScope.launch {
        while (true) {
          val diffSec = ((targetMs - System.currentTimeMillis()) / 1000L).toInt().coerceAtLeast(0)
          _uiState.update { s ->
            if (diffSec <= 0 && s.payment?.status == "pending") {
              s.copy(remainingSeconds = 0, payment = s.payment.copy(status = "expired"))
            } else {
              s.copy(remainingSeconds = diffSec)
            }
          }
          if (diffSec <= 0) {
            pollingJob?.cancel()
            break
          }
          delay(1000L)
        }
      }

    if (payment.status == "pending" && payment.invoice_code.isNotBlank()) {
      pollingJob =
        viewModelScope.launch {
          while (true) {
            delay(5000L)
            if (!_uiState.value.isVisible) break
            billingRepository.getStatus(payment.invoice_code).onSuccess { st ->
              val updatedPay = st.payment
              if (updatedPay?.status == "paid" && st.user?.plan.equals("pro", ignoreCase = true)) {
                stopTimers()
                _uiState.update {
                  it.copy(
                    payment = updatedPay,
                    activatedUser = st.user,
                    statusMessage = "Pembayaran DANA terverifikasi! Akun sekarang Pro.",
                  )
                }
              } else if (updatedPay?.status == "expired") {
                stopTimers()
                _uiState.update { it.copy(payment = updatedPay, remainingSeconds = 0) }
              }
            }
          }
        }
    }
  }

  private fun stopTimers() {
    countdownJob?.cancel()
    pollingJob?.cancel()
    countdownJob = null
    pollingJob = null
  }

  private fun parseExpiryMs(iso: String?): Long {
    if (iso.isNullOrBlank()) return System.currentTimeMillis() + 15 * 60 * 1000L
    val normalized =
      if (iso.contains('T')) iso
      else "${iso.replace(' ', 'T')}Z"
    val patterns = listOf("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", "yyyy-MM-dd'T'HH:mm:ss'Z'")
    for (pattern in patterns) {
      val parsed =
        runCatching {
          SimpleDateFormat(pattern, Locale.US).apply {
            timeZone = TimeZone.getTimeZone("UTC")
          }.parse(normalized)?.time
        }.getOrNull()
      if (parsed != null) return parsed
    }
    return System.currentTimeMillis() + 15 * 60 * 1000L
  }

  override fun onCleared() {
    stopTimers()
    super.onCleared()
  }

  class Factory(
    private val billingRepository: BillingRepository,
  ) : ViewModelProvider.Factory {
    @Suppress("UNCHECKED_CAST")
    override fun <T : ViewModel> create(modelClass: Class<T>): T {
      return PremiumQrisViewModel(billingRepository) as T
    }
  }
}
