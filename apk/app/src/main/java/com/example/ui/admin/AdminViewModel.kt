package com.example.ui.admin

import androidx.lifecycle.ViewModel
import androidx.lifecycle.ViewModelProvider
import androidx.lifecycle.viewModelScope
import com.example.core.network.AdminDatabaseResponse
import com.example.data.repository.AdminRepository
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch

data class AdminUiState(
  val isLoading: Boolean = false,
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
)

class AdminViewModel(
  private val adminRepository: AdminRepository,
) : ViewModel() {

  private val _uiState = MutableStateFlow(AdminUiState())
  val uiState: StateFlow<AdminUiState> = _uiState.asStateFlow()

  fun loadDatabase(
    search: String = _uiState.value.searchQuery,
    filter: String = _uiState.value.filter,
    sort: String = _uiState.value.sort,
    page: Int = _uiState.value.page,
  ) {
    _uiState.update {
      it.copy(
        isLoading = true,
        searchQuery = search,
        filter = filter,
        sort = sort,
        page = page.coerceAtLeast(1),
        errorMessage = null,
      )
    }
    viewModelScope.launch {
      adminRepository
        .getDatabase(
          filter = filter,
          sort = sort,
          search = search.trim(),
          page = page.coerceAtLeast(1),
        )
        .onSuccess { res ->
          _uiState.update { it.copy(isLoading = false, database = res) }
        }
        .onFailure { err ->
          _uiState.update {
            it.copy(
              isLoading = false,
              errorMessage = err.message ?: "Gagal memuat database Cloudflare D1.",
            )
          }
        }
    }
  }

  fun selectTab(tab: String) {
    _uiState.update { it.copy(activeTab = tab) }
  }

  fun updateUserPlan(userId: Long, nextPlan: String) {
    viewModelScope.launch {
      adminRepository
        .updateUserPlan(userId, nextPlan)
        .onSuccess { res ->
          _uiState.update { it.copy(statusMessage = res.message.ifBlank { "Paket user diperbarui." }) }
          loadDatabase()
        }
        .onFailure { err -> _uiState.update { it.copy(errorMessage = err.message) } }
    }
  }

  fun openBlockDialog(userId: Long, email: String) {
    _uiState.update { it.copy(blockDialogUserId = userId, blockDialogEmail = email) }
  }

  fun dismissBlockDialog() {
    _uiState.update { it.copy(blockDialogUserId = null, blockDialogEmail = "") }
  }

  fun setUserBlocked(userId: Long, blocked: Boolean, reason: String) {
    viewModelScope.launch {
      adminRepository
        .blockUser(userId, blocked, reason.ifBlank { if (blocked) "Spam / pelanggaran aturan" else "" })
        .onSuccess { res ->
          _uiState.update {
            it.copy(
              blockDialogUserId = null,
              blockDialogEmail = "",
              statusMessage = res.message.ifBlank { if (blocked) "User diblokir." else "Blokir dicabut." },
            )
          }
          loadDatabase()
        }
        .onFailure { err -> _uiState.update { it.copy(errorMessage = err.message) } }
    }
  }

  fun rejectAppeal(userId: Long) {
    viewModelScope.launch {
      adminRepository
        .rejectAppeal(userId)
        .onSuccess { res ->
          _uiState.update { it.copy(statusMessage = res.message.ifBlank { "Banding ditolak." }) }
          loadDatabase()
        }
        .onFailure { err -> _uiState.update { it.copy(errorMessage = err.message) } }
    }
  }

  fun approvePayment(invoiceCode: String) {
    viewModelScope.launch {
      adminRepository
        .approvePayment(invoiceCode)
        .onSuccess { res ->
          _uiState.update { it.copy(statusMessage = res.message.ifBlank { "Invoice $invoiceCode di-ACC!" }) }
          loadDatabase()
        }
        .onFailure { err -> _uiState.update { it.copy(errorMessage = err.message) } }
    }
  }

  fun rejectPayment(invoiceCode: String) {
    viewModelScope.launch {
      adminRepository
        .rejectPayment(invoiceCode)
        .onSuccess { res ->
          _uiState.update { it.copy(statusMessage = res.message.ifBlank { "Invoice $invoiceCode ditolak." }) }
          loadDatabase()
        }
        .onFailure { err -> _uiState.update { it.copy(errorMessage = err.message) } }
    }
  }

  fun clearMessages() {
    _uiState.update { it.copy(statusMessage = null, errorMessage = null) }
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
