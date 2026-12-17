package com.example.core.network

import okhttp3.ResponseBody
import retrofit2.http.Body
import retrofit2.http.DELETE
import retrofit2.http.GET
import retrofit2.http.PATCH
import retrofit2.http.POST
import retrofit2.http.PUT
import retrofit2.http.Path
import retrofit2.http.Query
import retrofit2.http.Streaming

interface ChatOcongApi {
  @POST("api/login")
  suspend fun login(@Body body: LoginRequest): AuthResponse

  @POST("api/register/send-otp")
  suspend fun sendRegisterOtp(@Body body: SendOtpRequest): SendOtpResponse

  @POST("api/register")
  suspend fun register(@Body body: RegisterRequest): AuthResponse

  @GET("api/auth/google/url")
  suspend fun getGoogleAuthUrl(@Query("mode") mode: String): GoogleUrlResponse

  @POST("api/auth/google/native")
  suspend fun loginWithGoogleIdToken(@Body body: GoogleNativeLoginRequest): GoogleNativeAuthResponse

  @POST("api/auth/google/link")
  suspend fun linkGoogleAccount(@Body body: GoogleLinkRequest): GoogleLinkResponse

  @POST("api/account/google/link")
  suspend fun linkAccountGoogle(@Body body: LinkAccountGoogleRequest): LinkAccountGoogleResponse

  @POST("api/auth/password/send-otp")
  suspend fun sendPasswordResetOtp(@Body body: SendPasswordResetOtpRequest): SendOtpResponse

  @POST("api/auth/password/reset")
  suspend fun resetPasswordWithOtp(@Body body: PasswordResetRequest): PasswordResetResponse

  @GET("api/admin/auth-status")
  suspend fun getAdminAuthStatus(): AdminAuthStatusResponse

  @POST("api/admin/setup")
  suspend fun setupAdmin(@Body body: AdminSetupRequest): AuthResponse

  @POST("api/admin/login")
  suspend fun loginAdmin(@Body body: AdminLoginRequest): AuthResponse

  @GET("api/me")
  suspend fun getMe(): MeResponse

  @POST("api/logout")
  suspend fun logout(): LogoutResponse

  @GET("api/blocked-status")
  suspend fun getBlockedStatus(@Query("email") email: String): BlockedStatusResponse

  @POST("api/appeal")
  suspend fun submitAppeal(@Body body: AppealRequest): AppealResponse

  @GET("api/settings")
  suspend fun getSettings(): SettingsResponse

  @PATCH("api/settings")
  suspend fun updateSettings(@Body body: UpdateSettingsRequest): SettingsResponse

  // Stage 2: Conversations, Messages & Feedback
  @GET("api/conversations")
  suspend fun getConversations(
    @Query("page") page: Int = 1,
    @Query("limit") limit: Int = 25,
    @Query("archived") archived: String = "0",
    @Query("search") search: String? = null,
    @Query("projectId") projectId: String? = null,
  ): ConversationsListResponse

  @GET("api/conversations/{id}")
  suspend fun getConversationDetail(@Path("id") conversationId: String): ConversationDetailResponse

  @PATCH("api/conversations/{id}")
  suspend fun updateConversation(
    @Path("id") conversationId: String,
    @Body body: UpdateConversationRequest,
  ): ConversationSingleResponse

  @DELETE("api/conversations/{id}")
  suspend fun deleteConversation(@Path("id") conversationId: String): OkResponse

  @DELETE("api/conversations")
  suspend fun deleteAllConversations(): OkResponse

  @DELETE("api/messages/{id}")
  suspend fun deleteMessage(@Path("id") messageId: String): OkResponse

  @POST("api/feedback")
  suspend fun submitFeedback(@Body body: FeedbackRequest): FeedbackResponse

  // Stage 3: Upload, Share, Memory & Schedules
  @POST("api/upload")
  suspend fun uploadFile(@Body body: UploadRequest): UploadResponse

  @POST("api/conversations/{id}/share")
  suspend fun shareConversation(@Path("id") conversationId: String): ShareConversationResponse

  @DELETE("api/conversations/{id}/share")
  suspend fun revokeShareConversation(@Path("id") conversationId: String): OkResponse

  @GET("api/memory")
  suspend fun getMemories(): MemoryListResponse

  @POST("api/memory")
  suspend fun createMemory(@Body body: CreateMemoryRequest): MemorySingleResponse

  @DELETE("api/memory")
  suspend fun clearMemories(): OkResponse

  @DELETE("api/memory/{id}")
  suspend fun deleteMemory(@Path("id") memoryId: String): OkResponse

  @GET("api/schedules")
  suspend fun getSchedules(): ScheduleListResponse

  @POST("api/schedules")
  suspend fun createSchedule(@Body body: CreateScheduleRequest): ScheduleSingleResponse

  @PATCH("api/schedules/{id}")
  suspend fun runSchedule(@Path("id") scheduleId: String): ScheduleSingleResponse

  @DELETE("api/schedules/{id}")
  suspend fun deleteSchedule(@Path("id") scheduleId: String): OkResponse

  // Stage 4: Account, Billing QRIS & Admin Portal
  @PATCH("api/account")
  suspend fun updateAccount(@Body body: UpdateAccountRequest): MeResponse

  @DELETE("api/account")
  suspend fun deleteAccount(): OkResponse

  @POST("api/billing/create-qr")
  suspend fun createBillingQr(@Body body: CreateQrRequest): BillingQrResponse

  @GET("api/billing/status")
  suspend fun getBillingStatus(@Query("invoice") invoiceCode: String? = null): BillingStatusResponse

  @POST("api/billing/submit-proof")
  suspend fun submitBillingProof(@Body body: SubmitProofRequest): SubmitProofResponse

  @POST("api/billing/confirm")
  suspend fun confirmBillingPayment(@Body body: ConfirmPaymentRequest): ConfirmPaymentResponse

  @GET("api/admin/database")
  suspend fun getAdminDatabase(
    @Query("filter") filter: String = "all",
    @Query("sort") sort: String = "newest",
    @Query("search") search: String = "",
    @Query("page") page: Int = 1,
    @Query("limit") limit: Int = 20,
  ): AdminDatabaseResponse

  @POST("api/admin/users/plan")
  suspend fun adminUpdateUserPlan(@Body body: AdminUserPlanRequest): AdminActionResponse

  @POST("api/admin/users/block")
  suspend fun adminBlockUser(@Body body: AdminBlockUserRequest): AdminActionResponse

  @POST("api/admin/users/appeal-reject")
  suspend fun adminRejectAppeal(@Body body: AdminRejectAppealRequest): AdminActionResponse

  @POST("api/admin/payments/approve")
  suspend fun adminApprovePayment(@Body body: AdminPaymentActionRequest): AdminActionResponse

  @POST("api/admin/payments/reject")
  suspend fun adminRejectPayment(@Body body: AdminPaymentActionRequest): AdminActionResponse

  // Stage 6: Cloud Projects Workspace, Codebase Intelligence, Checkpoints, PHP Preview & Agentic Coding
  @GET("api/projects")
  suspend fun getProjects(): ProjectsListResponse

  @POST("api/projects")
  suspend fun createProject(@Body body: CreateProjectRequest): ProjectSingleResponse

  @GET("api/projects/{id}")
  suspend fun getProjectDetail(@Path("id") projectId: String): ProjectSingleResponse

  @PATCH("api/projects/{id}")
  suspend fun updateProject(
    @Path("id") projectId: String,
    @Body body: UpdateProjectRequest,
  ): ProjectSingleResponse

  @DELETE("api/projects/{id}")
  suspend fun deleteProject(@Path("id") projectId: String): OkResponse

  @GET("api/projects/{id}/files")
  suspend fun getProjectFiles(@Path("id") projectId: String): ProjectFilesResponse

  @POST("api/projects/{id}/files")
  suspend fun createProjectFile(
    @Path("id") projectId: String,
    @Body body: CreateProjectFileRequest,
  ): ProjectFileSingleResponse

  @PATCH("api/projects/{id}/files/{fileId}")
  suspend fun updateProjectFile(
    @Path("id") projectId: String,
    @Path("fileId") fileId: String,
    @Body body: UpdateProjectFileRequest,
  ): ProjectFileSingleResponse

  @DELETE("api/projects/{id}/files/{fileId}")
  suspend fun deleteProjectFile(
    @Path("id") projectId: String,
    @Path("fileId") fileId: String,
  ): OkResponse

  @POST("api/projects/{id}/files/{fileId}/duplicate")
  suspend fun duplicateProjectFile(
    @Path("id") projectId: String,
    @Path("fileId") fileId: String,
    @Body body: DuplicateFileRequest,
  ): ProjectFileSingleResponse

  @GET("api/projects/{id}/files/{fileId}/versions")
  suspend fun getFileVersions(
    @Path("id") projectId: String,
    @Path("fileId") fileId: String,
  ): FileVersionsResponse

  @POST("api/projects/{id}/files/{fileId}/restore-version")
  suspend fun restoreFileVersion(
    @Path("id") projectId: String,
    @Path("fileId") fileId: String,
    @Body body: RestoreVersionRequest,
  ): ProjectFileSingleResponse

  @POST("api/projects/{id}/import-zip")
  suspend fun importProjectZip(
    @Path("id") projectId: String,
    @Body body: ImportZipRequest,
  ): ImportZipResponse

  @Streaming
  @GET("api/projects/{id}/export-zip")
  suspend fun exportProjectZip(@Path("id") projectId: String): ResponseBody

  @GET("api/projects/{id}/index")
  suspend fun getProjectIndex(@Path("id") projectId: String): ProjectIndexResponse

  @GET("api/projects/{id}/search")
  suspend fun searchProjectCloud(
    @Path("id") projectId: String,
    @Query("q") query: String,
  ): ProjectSearchResponse

  @GET("api/projects/{id}/checkpoints")
  suspend fun getCheckpoints(@Path("id") projectId: String): CheckpointsResponse

  @POST("api/projects/{id}/apply-patch")
  suspend fun applyProjectPatch(
    @Path("id") projectId: String,
    @Body body: ApplyPatchRequest,
  ): ApplyPatchResponse

  @POST("api/projects/{id}/rollback")
  suspend fun rollbackProject(
    @Path("id") projectId: String,
    @Body body: RollbackRequest,
  ): RollbackResponse

  @POST("api/projects/{id}/php-preview")
  suspend fun runPhpPreview(
    @Path("id") projectId: String,
    @Body body: PhpPreviewRequest,
  ): PhpPreviewResponse

  @POST("api/projects/{id}/php-preview")
  suspend fun runPhpPreviewRaw(
    @Path("id") projectId: String,
    @Body body: PhpPreviewRequest,
  ): retrofit2.Response<ResponseBody>

  @GET("api/agent/runs/{projectId}")
  suspend fun getAgentRuns(@Path("projectId") projectId: String): AgentRunsResponse

  @POST("api/agent/review")
  suspend fun runAgentReview(@Body body: AgentReviewRequest): AgentReviewResponse

  // Stage 7: GitHub Workspace Integration
  @GET("api/github/status")
  suspend fun getGitHubStatus(): GitHubStatusResponse

  @POST("api/github/connect")
  suspend fun connectGitHubToken(@Body body: GitHubConnectRequest): GitHubStatusResponse

  @DELETE("api/github/disconnect")
  suspend fun disconnectGitHub(): GitHubStatusResponse

  @GET("api/github/oauth/url")
  suspend fun getGitHubOAuthUrl(@Query("platform") platform: String = "android"): GitHubOAuthUrlResponse

  @GET("api/github/repos")
  suspend fun listGitHubRepos(
    @Query("q") query: String? = null,
    @Query("page") page: Int = 1,
  ): GitHubReposResponse

  @GET("api/github/repos/{owner}/{repo}/branches")
  suspend fun listGitHubBranches(
    @Path("owner") owner: String,
    @Path("repo") repo: String,
  ): GitHubBranchesResponse

  @POST("api/github/repos/{owner}/{repo}/pull-files")
  suspend fun pullGitHubRepoFiles(
    @Path("owner") owner: String,
    @Path("repo") repo: String,
    @Body body: GitHubRawPullRequest,
  ): GitHubRawPullResponse

  @POST("api/github/repos/{owner}/{repo}/push-files")
  suspend fun pushGitHubRepoFiles(
    @Path("owner") owner: String,
    @Path("repo") repo: String,
    @Body body: GitHubRawPushRequest,
  ): GitHubRawPushResponse

  @POST("api/github/import-project")
  suspend fun importGitHubProject(@Body body: GitHubImportProjectRequest): GitHubImportProjectResponse

  @GET("api/projects/{id}/github")
  suspend fun getProjectGitHubLink(@Path("id") projectId: String): ProjectGitHubLinkResponse

  @PUT("api/projects/{id}/github/link")
  suspend fun linkProjectGitHub(
    @Path("id") projectId: String,
    @Body body: LinkGitHubRepoRequest,
  ): ProjectGitHubLinkResponse

  @DELETE("api/projects/{id}/github/link")
  suspend fun unlinkProjectGitHub(@Path("id") projectId: String): ProjectGitHubLinkResponse

  @POST("api/projects/{id}/github/pull")
  suspend fun pullProjectGitHub(
    @Path("id") projectId: String,
    @Body body: GitHubPullRequest,
  ): GitHubPullResponse

  @POST("api/projects/{id}/github/push")
  suspend fun pushProjectGitHub(
    @Path("id") projectId: String,
    @Body body: GitHubPushRequest,
  ): GitHubPushResponse
}
