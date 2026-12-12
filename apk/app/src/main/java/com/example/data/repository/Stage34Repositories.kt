package com.example.data.repository

import com.example.core.network.AdminActionResponse
import com.example.core.network.AdminBlockUserRequest
import com.example.core.network.AdminDatabaseResponse
import com.example.core.network.AdminPaymentActionRequest
import com.example.core.network.AdminRejectAppealRequest
import com.example.core.network.AdminUserPlanRequest
import com.example.core.network.ApiCallException
import com.example.core.network.BillingQrResponse
import com.example.core.network.BillingStatusResponse
import com.example.core.network.ConfirmPaymentRequest
import com.example.core.network.ConfirmPaymentResponse
import com.example.core.network.CreateQrRequest
import com.example.core.network.NetworkClient
import com.example.core.network.SubmitProofRequest
import com.example.core.network.SubmitProofResponse
import kotlinx.coroutines.CancellationException

class BillingRepository(
  private val networkClient: NetworkClient,
) {
  private val api = networkClient.api

  suspend fun createQr(forceNew: Boolean = false): Result<BillingQrResponse> =
    runApiCall { api.createBillingQr(CreateQrRequest(forceNew = forceNew)) }

  suspend fun getStatus(invoiceCode: String?): Result<BillingStatusResponse> =
    runApiCall { api.getBillingStatus(invoiceCode) }

  suspend fun submitProof(
    invoiceCode: String,
    paymentId: String,
    proofNote: String,
  ): Result<SubmitProofResponse> =
    runApiCall {
      api.submitBillingProof(
        SubmitProofRequest(
          invoiceCode = invoiceCode,
          paymentId = paymentId,
          proofNote = proofNote.trim(),
        ),
      )
    }

  suspend fun confirmPayment(
    invoiceCode: String,
    paymentId: String,
  ): Result<ConfirmPaymentResponse> =
    runApiCall {
      api.confirmBillingPayment(
        ConfirmPaymentRequest(
          invoiceCode = invoiceCode,
          paymentId = paymentId,
        ),
      )
    }

  private suspend fun <T> runApiCall(block: suspend () -> T): Result<T> {
    return try {
      Result.success(block())
    } catch (t: Throwable) {
      if (t is CancellationException) throw t
      Result.failure(Exception(readableError(t)))
    }
  }

  private fun readableError(t: Throwable): String {
    return when (val classified = networkClient.classifyError(t)) {
      is ApiCallException.Blocked -> classified.message
      is ApiCallException.HttpError -> classified.message
      is ApiCallException.NetworkError -> classified.message
      is ApiCallException.RateLimited -> classified.message
      is ApiCallException.SetupRequired -> classified.message
    }
  }
}

class AdminRepository(
  private val networkClient: NetworkClient,
) {
  private val api = networkClient.api

  suspend fun getDatabase(
    filter: String = "all",
    sort: String = "newest",
    search: String = "",
    page: Int = 1,
    limit: Int = 20,
  ): Result<AdminDatabaseResponse> =
    runApiCall {
      api.getAdminDatabase(
        filter = filter,
        sort = sort,
        search = search,
        page = page,
        limit = limit,
      )
    }

  suspend fun updateUserPlan(userId: Long, plan: String): Result<AdminActionResponse> =
    runApiCall { api.adminUpdateUserPlan(AdminUserPlanRequest(userId = userId, plan = plan)) }

  suspend fun blockUser(
    userId: Long,
    blocked: Boolean,
    reason: String,
  ): Result<AdminActionResponse> =
    runApiCall {
      api.adminBlockUser(
        AdminBlockUserRequest(
          userId = userId,
          blocked = blocked,
          reason = reason,
        ),
      )
    }

  suspend fun rejectAppeal(userId: Long): Result<AdminActionResponse> =
    runApiCall { api.adminRejectAppeal(AdminRejectAppealRequest(userId = userId)) }

  suspend fun approvePayment(invoiceCode: String): Result<AdminActionResponse> =
    runApiCall { api.adminApprovePayment(AdminPaymentActionRequest(invoiceCode = invoiceCode)) }

  suspend fun rejectPayment(invoiceCode: String): Result<AdminActionResponse> =
    runApiCall { api.adminRejectPayment(AdminPaymentActionRequest(invoiceCode = invoiceCode)) }

  private suspend fun <T> runApiCall(block: suspend () -> T): Result<T> {
    return try {
      Result.success(block())
    } catch (t: Throwable) {
      if (t is CancellationException) throw t
      val msg =
        when (val classified = networkClient.classifyError(t)) {
          is ApiCallException.Blocked -> classified.message
          is ApiCallException.HttpError -> classified.message
          is ApiCallException.NetworkError -> classified.message
          is ApiCallException.RateLimited -> classified.message
          is ApiCallException.SetupRequired -> classified.message
        }
      Result.failure(Exception(msg))
    }
  }
}
