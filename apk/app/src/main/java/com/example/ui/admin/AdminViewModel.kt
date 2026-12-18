package com.example.ui.admin

import androidx.lifecycle.ViewModel
import androidx.lifecycle.ViewModelProvider
import androidx.lifecycle.viewModelScope
import com.example.core.network.AdminDatabaseResponse
import com.example.data.repository.AdminRepository
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch

data class AdminUiState(
  val isLoading: Boolean = false,
  val isMutating: Boolean = false,
  val activeTab: String = "payments",
  val filter: String = "all",
  val sort: String = "newest",
  val searchQuery: String = "",
  val page: Int = 1,
  val database: AdminDatabaseResponse? = null,
  val errorMessage: String? = null,
  val statusMessage: String? = null,
  val blockDialogUserId: Long? = null,
  val blockDialogEmail: String = "",
  val blockDialogError: String? = null,
)

class AdminViewModel(
  private val adminRepository: AdminRepository,
) : ViewModel() {

  private val _uiState = MutableStateFlow(AdminUiState())
  val uiState: StateFlow<AdminUiState> = _uiState.asStateFlow()

  private var loadJob: Job? = null
  private var loadSeq: Long = 0L
  private var mutationJob: Job? = null
  private var activeAdminUserId: Long? = null

  fun onUserSessionChanged(userId: Long?, isAdmin: Boolean) {
    if (!isAdmin || userId == null || (activeAdminUserId != null && activeAdminUserId != userId)) {
      reset()
    }
    activeAdminUserId = if (isAdmin) userId else null
  }

  fun reset() {
    loadSeq++
    loadJob?.cancel()
    loadJob = null
    mutationJob?.cancel()
    mutationJob = null
    activeAdminUserId = null
    _uiState.value = AdminUiState()
  }

  fun loadDatabase(
    search: String = _uiState.value.searchQuery,
    filter: String = _uiState.value.filter,
    sort: String = _uiState.value.sort,
    page: Int = _uiState.value.page,
  ) {
    val safePage = page.coerceAtLeast(1)
    val requestSeq = ++loadSeq
    loadJob?.cancel()
    _uiState.update {
      it.copy(
        isLoading = true,
        searchQuery = search,
        filter = filter,
        sort = sort,
        page = safePage,
        errorMessage = null,
      )
    }
    loadJob =
      viewModelScope.launch {
        val result =
          adminRepository.getDatabase(
            filter = filter,
            sort = sort,
            search = search.trim(),
            page = safePage,
          )
        if (requestSeq != loadSeq) return@launch
        result
          .onSuccess { res ->
            _uiState.update {
              if (requestSeq != loadSeq) it else it.copy(isLoading = false, database = res)
            }
          }
          .onFailure { err ->
            _uiState.update {
              if (requestSeq != loadSeq) {
                it
              } else {
                it.copy(
                  isLoading = false,
                  errorMessage = err.message ?: "Gagal memuat database Cloudflare D1.",
                )
              }
            }
          }
      }
  }

  fun selectTab(tab: String) {
    _uiState.update { it.copy(activeTab = tab) }
  }

  fun updateUserPlan(userId: Long, nextPlan: String) {
    if (_uiState.value.isMutating) return
    _uiState.update { it.copy(isMutating = true, errorMessage = null, statusMessage = null) }
    mutationJob =
      viewModelScope.launch {
        adminRepository
          .updateUserPlan(userId, nextPlan)
          .onSuccess { res ->
            _uiState.update {
              it.copy(
                isMutating = false,
                statusMessage = res.message.ifBlank { "Paket user diperbarui." },
              )
            }
            loadDatabase()
          }
          .onFailure { err ->
            _uiState.update {
              it.copy(
                isMutating = false,
                errorMessage = err.message ?: "Gagal memperbarui paket user.",
              )
            }
          }
      }
  }

  fun openBlockDialog(userId: Long, email: String) {
    _uiState.update {
      it.copy(
        blockDialogUserId = userId,
        blockDialogEmail = email,
        blockDialogError = null,
      )
    }
  }

  fun dismissBlockDialog() {
    if (_uiState.value.isMutating) return
    _uiState.update {
      it.copy(
        blockDialogUserId = null,
        blockDialogEmail = "",
        blockDialogError = null,
      )
    }
  }

  fun setUserBlocked(userId: Long, blocked: Boolean, reason: String) {
    if (_uiState.value.isMutating) return
    _uiState.update {
      it.copy(
        isMutating = true,
        errorMessage = null,
        statusMessage = null,
        blockDialogError = null,
      )
    }
    mutationJob =
      viewModelScope.launch {
        adminRepository
          .blockUser(userId, blocked, reason.ifBlank { if (blocked) "Spam / pelanggaran aturan" else "" })
          .onSuccess { res ->
            _uiState.update {
              it.copy(
                isMutating = false,
                blockDialogUserId = null,
                blockDialogEmail = "",
                blockDialogError = null,
                statusMessage = res.message.ifBlank { if (blocked) "User diblokir." else "Blokir dicabut." },
              )
            }
            loadDatabase()
          }
          .onFailure { err ->
            val msg = err.message ?: if (blocked) "Gagal memblokir user." else "Gagal mencabut blokir user."
            _uiState.update {
              it.copy(
                isMutating = false,
                errorMessage = if (blocked && it.blockDialogUserId == userId) null else msg,
                blockDialogError = if (blocked && it.blockDialogUserId == userId) msg else null,
              )
            }
          }
      }
  }

  fun rejectAppeal(userId: Long) {
    if (_uiState.value.isMutating) return
    _uiState.update { it.copy(isMutating = true, errorMessage = null, statusMessage = null) }
    mutationJob =
      viewModelScope.launch {
        adminRepository
          .rejectAppeal(userId)
          .onSuccess { res ->
            _uiState.update {
              it.copy(
                isMutating = false,
                statusMessage = res.message.ifBlank { "Banding ditolak." },
              )
            }
            loadDatabase()
          }
          .onFailure { err ->
            _uiState.update {
              it.copy(
                isMutating = false,
                errorMessage = err.message ?: "Gagal menolak banding.",
              )
            }
          }
      }
  }

  fun approvePayment(invoiceCode: String) {
    if (_uiState.value.isMutating) return
    _uiState.update { it.copy(isMutating = true, errorMessage = null, statusMessage = null) }
    mutationJob =
      viewModelScope.launch {
        adminRepository
          .approvePayment(invoiceCode)
          .onSuccess { res ->
            _uiState.update {
              it.copy(
                isMutating = false,
                statusMessage = res.message.ifBlank { "Invoice $invoiceCode di-ACC!" },
              )
            }
            loadDatabase()
          }
          .onFailure { err ->
            _uiState.update {
              it.copy(
                isMutating = false,
                errorMessage = err.message ?: "Gagal menyetujui invoice $invoiceCode.",
              )
            }
          }
      }
  }

  fun rejectPayment(invoiceCode: String) {
    if (_uiState.value.isMutating) return
    _uiState.update { it.copy(isMutating = true, errorMessage = null, statusMessage = null) }
    mutationJob =
      viewModelScope.launch {
        adminRepository
          .rejectPayment(invoiceCode)
          .onSuccess { res ->
            _uiState.update {
              it.copy(
                isMutating = false,
                statusMessage = res.message.ifBlank { "Invoice $invoiceCode ditolak." },
              )
            }
            loadDatabase()
          }
          .onFailure { err ->
            _uiState.update {
              it.copy(
                isMutating = false,
                errorMessage = err.message ?: "Gagal menolak invoice $invoiceCode.",
              )
            }
          }
      }
  }

  fun clearMessages() {
    _uiState.update { it.copy(statusMessage = null, errorMessage = null, blockDialogError = null) }
  }

  class Factory(
    private val adminRepository: AdminRepository,
  ) : ViewModelProvider.Factory {
    @Suppress("UNCHECKED_CAST")
    override fun <T : ViewModel> create(modelClass: Class<T>): T {
      return AdminViewModel(adminRepository) as T
    }
  }
}
