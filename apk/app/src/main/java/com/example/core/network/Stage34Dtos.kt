package com.example.core.network

import com.squareup.moshi.JsonClass

// -------------------- Stage 3: Upload, Share, Memory, Schedules --------------------

@JsonClass(generateAdapter = true)
data class UploadRequest(
  val name: String,
  val mimeType: String = "",
  val contentBase64: String,
  val conversationId: String? = null,
)

@JsonClass(generateAdapter = true)
data class UploadedFileDto(
  val id: String? = null,
  val name: String = "",
  val type: String = "txt",
  val mimeType: String? = null,
  val mediaKind: String? = null,
  val isMedia: Boolean = false,
  val size: Long = 0L,
  val url: String? = null,
  val previewUrl: String? = null,
  val localCachePath: String? = null,
  val fileCount: Int? = null,
  val skippedCount: Int? = null,
  val tree: List<String>? = null,
  val content: String? = null,
  val dataBase64: String? = null,
)

@JsonClass(generateAdapter = true)
data class UploadResponse(
  val file: UploadedFileDto? = null,
)

@JsonClass(generateAdapter = true)
data class ShareConversationResponse(
  val shareToken: String = "",
)

@JsonClass(generateAdapter = true)
data class MemoryDto(
  val id: String = "",
  val content: String = "",
  val category: String = "preference",
  val created_at: String? = null,
)

@JsonClass(generateAdapter = true)
data class MemoryListResponse(
  val memories: List<MemoryDto> = emptyList(),
)

@JsonClass(generateAdapter = true)
data class CreateMemoryRequest(
  val content: String,
  val category: String = "preference",
)

@JsonClass(generateAdapter = true)
data class MemorySingleResponse(
  val memory: MemoryDto? = null,
)

@JsonClass(generateAdapter = true)
data class ScheduleDto(
  val id: String = "",
  val title: String = "",
  val tool: String = "review",
  val prompt: String = "",
  val cadence: String = "weekly",
  val last_run_at: String? = null,
  val created_at: String? = null,
)

@JsonClass(generateAdapter = true)
data class ScheduleListResponse(
  val schedules: List<ScheduleDto> = emptyList(),
)

@JsonClass(generateAdapter = true)
data class CreateScheduleRequest(
  val title: String,
  val prompt: String,
  val tool: String = "review",
  val cadence: String = "weekly",
)

@JsonClass(generateAdapter = true)
data class ScheduleSingleResponse(
  val schedule: ScheduleDto? = null,
)

// -------------------- Stage 4: Account, Billing QRIS, Admin D1 --------------------

@JsonClass(generateAdapter = true)
data class UpdateAccountRequest(
  val username: String? = null,
  val currentPassword: String? = null,
  val newPassword: String? = null,
)

@JsonClass(generateAdapter = true)
data class CreateQrRequest(
  val forceNew: Boolean = false,
)

@JsonClass(generateAdapter = true)
data class BillingPaymentDto(
  val id: String = "",
  val invoice_code: String = "",
  val plan: String = "pro",
  val amount_idr: Long = 49000L,
  val qr_payload: String? = null,
  val status: String = "pending",
  val proof_note: String? = null,
  val proof_submitted_at: String? = null,
  val paid_at: String? = null,
  val expires_at: String? = null,
  val created_at: String? = null,
  val merchant_name: String? = null,
)

@JsonClass(generateAdapter = true)
data class BillingQrResponse(
  val alreadyPro: Boolean = false,
  val user: UserDto? = null,
  val payment: BillingPaymentDto? = null,
  val gateway_configured: Boolean = false,
  val gateway_provider: String = "none",
  val package_name: String? = null,
  val base_price_idr: Long? = null,
  val validity_note: String? = null,
)

@JsonClass(generateAdapter = true)
data class BillingStatusResponse(
  val payment: BillingPaymentDto? = null,
  val user: UserDto? = null,
  val gateway_configured: Boolean = false,
  val gateway_provider: String = "none",
  val package_name: String? = null,
  val base_price_idr: Long? = null,
  val validity_note: String? = null,
)

@JsonClass(generateAdapter = true)
data class SubmitProofRequest(
  val invoiceCode: String,
  val paymentId: String = "",
  val proofNote: String,
)

@JsonClass(generateAdapter = true)
data class SubmitProofResponse(
  val ok: Boolean = false,
  val alreadyPaid: Boolean = false,
  val pendingVerification: Boolean = false,
  val message: String = "",
  val payment: BillingPaymentDto? = null,
)

@JsonClass(generateAdapter = true)
data class ConfirmPaymentRequest(
  val invoiceCode: String,
  val paymentId: String = "",
)

@JsonClass(generateAdapter = true)
data class ConfirmPaymentResponse(
  val ok: Boolean = false,
  val paid: Boolean = false,
  val status: String = "",
  val message: String? = null,
  val error: String? = null,
  val payment: BillingPaymentDto? = null,
  val user: UserDto? = null,
  val gateway_configured: Boolean = false,
  val gateway_provider: String = "none",
)

@JsonClass(generateAdapter = true)
data class AdminStatsDto(
  val totalUsers: Int = 0,
  val proUsers: Int = 0,
  val freeUsers: Int = 0,
  val blockedUsers: Int = 0,
  val pendingAppeals: Int = 0,
  val permanentBlockedUsers: Int = 0,
  val pendingInvoiceUsers: Int = 0,
  val totalPayments: Int = 0,
  val pendingPayments: Int = 0,
  val paidPayments: Int = 0,
  val totalRevenueIdr: Long = 0L,
  val totalConversations: Int = 0,
  val totalMessages: Int = 0,
)

@JsonClass(generateAdapter = true)
data class AdminFilterCountsDto(
  val all: Int = 0,
  val free: Int = 0,
  val pro: Int = 0,
  val blocked: Int = 0,
  val pending_appeal: Int = 0,
  val permanent_blocked: Int = 0,
  val pending_invoice: Int = 0,
)

@JsonClass(generateAdapter = true)
data class AdminPaginationDto(
  val page: Int = 1,
  val limit: Int = 20,
  val total: Int = 0,
  val totalPages: Int = 1,
)

@JsonClass(generateAdapter = true)
data class AdminUserRowDto(
  val id: Long = 0L,
  val email: String = "",
  val username: String? = null,
  val plan: String = "free",
  val premium_blocked: Int = 0,
  val premium_blocked_reason: String? = null,
  val appeal_message: String? = null,
  val appeal_status: String? = null,
  val appeal_submitted_at: String? = null,
  val appeal_count: Int = 0,
  val appeal_rejected_count: Int = 0,
  val created_at: String? = null,
  val conversation_count: Int = 0,
  val pending_invoice_count: Int = 0,
)

@JsonClass(generateAdapter = true)
data class AdminPaymentRowDto(
  val id: String = "",
  val user_id: Long = 0L,
  val invoice_code: String = "",
  val plan: String = "pro",
  val amount_idr: Long = 0L,
  val status: String = "pending",
  val proof_note: String? = null,
  val proof_submitted_at: String? = null,
  val paid_at: String? = null,
  val expires_at: String? = null,
  val created_at: String? = null,
  val user_email: String? = null,
  val user_username: String? = null,
  val user_plan: String? = null,
  val user_premium_blocked: Int = 0,
  val user_premium_blocked_reason: String? = null,
)

@JsonClass(generateAdapter = true)
data class AdminDatabaseResponse(
  val databaseEngine: String = "Cloudflare D1",
  val stats: AdminStatsDto = AdminStatsDto(),
  val filterCounts: AdminFilterCountsDto = AdminFilterCountsDto(),
  val pagination: AdminPaginationDto = AdminPaginationDto(),
  val appliedFilter: String = "all",
  val appliedSort: String = "newest",
  val users: List<AdminUserRowDto> = emptyList(),
  val payments: List<AdminPaymentRowDto> = emptyList(),
  val webhookUrl: String = "",
  val webhookConfigured: Boolean = false,
)

@JsonClass(generateAdapter = true)
data class AdminUserPlanRequest(
  val userId: Long,
  val plan: String,
)

@JsonClass(generateAdapter = true)
data class AdminBlockUserRequest(
  val userId: Long,
  val blocked: Boolean,
  val reason: String = "",
)

@JsonClass(generateAdapter = true)
data class AdminRejectAppealRequest(
  val userId: Long,
)

@JsonClass(generateAdapter = true)
data class AdminPaymentActionRequest(
  val invoiceCode: String,
)

@JsonClass(generateAdapter = true)
data class AdminActionResponse(
  val ok: Boolean = false,
  val message: String = "",
  val appealStatus: String? = null,
  val appealRejectedCount: Int? = null,
  val permanentBlocked: Boolean? = null,
)
