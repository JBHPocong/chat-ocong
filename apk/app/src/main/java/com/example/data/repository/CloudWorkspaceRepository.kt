package com.example.data.repository

import android.content.Context
import android.content.Intent
import android.net.Uri
import android.util.Base64
import androidx.core.content.FileProvider
import com.example.core.network.AgentReviewRequest
import com.example.core.network.AgentRunRecordDto
import com.example.core.network.AgentRunRequest
import com.example.core.network.AgentSseClient
import com.example.core.network.AgentSseEvent
import com.example.core.network.ApiCallException
import com.example.core.network.ApiErrorResponse
import com.example.core.network.ApplyPatchRequest
import com.example.core.network.ApplyPatchResponse
import com.example.core.network.CreateProjectFileRequest
import com.example.core.network.CreateProjectRequest
import com.example.core.network.DuplicateFileRequest
import com.example.core.network.FileVersionDto
import com.example.core.network.GitHubBranchesResponse
import com.example.core.network.GitHubConnectRequest
import com.example.core.network.GitHubImportProjectRequest
import com.example.core.network.GitHubImportProjectResponse
import com.example.core.network.GitHubOAuthUrlResponse
import com.example.core.network.GitHubProjectLinkDto
import com.example.core.network.GitHubPullRequest
import com.example.core.network.GitHubPullResponse
import com.example.core.network.GitHubPushRequest
import com.example.core.network.GitHubPushResponse
import com.example.core.network.GitHubRepoDto
import com.example.core.network.GitHubStatusResponse
import com.example.core.network.ImportZipRequest
import com.example.core.network.LinkGitHubRepoRequest
import com.example.core.network.NetworkClient
import com.example.core.network.PatchOperationDto
import com.example.core.network.PhpPreviewRequest
import com.example.core.network.PhpPreviewResponse
import com.example.core.network.ProjectCheckpointDto
import com.example.core.network.ProjectDto
import com.example.core.network.ProjectFileDto
import com.example.core.network.ProjectIndexResponse
import com.example.core.network.ProjectSearchResponse
import com.example.core.network.ProjectSingleResponse
import com.example.core.network.RestoreVersionRequest
import com.example.core.network.RollbackRequest
import com.example.core.network.UpdateProjectFileRequest
import com.example.core.network.UpdateProjectRequest
import android.provider.OpenableColumns
import com.example.core.workspace.CodebaseIntelEngine
import com.example.core.workspace.WorkspaceFileEntry
import com.example.core.workspace.ZipImportPreviewReport
import com.example.core.workspace.ZipImportProgress
import com.example.ui.workspace.PhpPreviewDiagnostics
import com.example.ui.workspace.ZipConflictStrategy
import com.example.ui.workspace.resolveZipImportEntries
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.IOException
import java.net.SocketTimeoutException
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.withContext

class CloudWorkspaceRepository(
  private val networkClient: NetworkClient,
) {
  private val api = networkClient.api
  private val agentSseClient = AgentSseClient(networkClient.okHttpClient, networkClient.moshi)

  suspend fun listProjects(): Result<List<ProjectDto>> =
    safeApiCall { api.getProjects().projects }

  suspend fun createProject(
    name: String,
    description: String,
    template: String,
  ): Result<ProjectSingleResponse> =
    safeApiCall { api.createProject(CreateProjectRequest(name, description, template)) }

  suspend fun createProjectWithEntries(
    name: String,
    description: String,
    template: String,
    entryFile: String,
    entries: List<WorkspaceFileEntry>,
  ): Result<ProjectSingleResponse> =
    safeApiCall {
      val created = api.createProject(CreateProjectRequest(name, description, "empty"))
      val projectId = created.project.id
      val uploadedPaths = mutableListOf<String>()
      for (entry in entries) {
        val norm = CodebaseIntelEngine.normalizeProjectPath(entry.path) ?: continue
        api.createProjectFile(projectId, CreateProjectFileRequest(path = norm, content = entry.content))
        uploadedPaths += norm
      }
      val resolvedEntry =
        CodebaseIntelEngine.normalizeProjectPath(entryFile)
          ?.takeIf { it in uploadedPaths }
          ?: uploadedPaths.firstOrNull()
          ?: "index.php"
      api.updateProject(projectId, UpdateProjectRequest(entry_file = resolvedEntry))
      api.getProjectDetail(projectId)
    }

  suspend fun getProjectDetail(projectId: String): Result<ProjectSingleResponse> =
    safeApiCall { api.getProjectDetail(projectId) }

  suspend fun updateProjectEntry(projectId: String, entryFile: String): Result<ProjectDto> =
    safeApiCall { api.updateProject(projectId, UpdateProjectRequest(entry_file = entryFile)).project }

  suspend fun renameProject(projectId: String, newName: String): Result<ProjectDto> =
    safeApiCall { api.updateProject(projectId, UpdateProjectRequest(name = newName.trim())).project }

  suspend fun deleteProject(projectId: String): Result<Unit> =
    safeApiCall {
      api.deleteProject(projectId)
      Unit
    }

  suspend fun createFile(
    projectId: String,
    path: String,
    content: String = "",
  ): Result<ProjectFileDto> =
    safeApiCall { api.createProjectFile(projectId, CreateProjectFileRequest(path, content)).file }

  suspend fun saveFile(
    projectId: String,
    fileId: String,
    content: String,
    autosave: Boolean = false,
  ): Result<ProjectFileDto> =
    safeApiCall {
      api.updateProjectFile(
        projectId = projectId,
        fileId = fileId,
        body = UpdateProjectFileRequest(content = content, autosave = autosave, recordVersion = !autosave),
      ).file
    }

  suspend fun renameFile(
    projectId: String,
    fileId: String,
    newPath: String,
  ): Result<ProjectFileDto> =
    safeApiCall {
      api.updateProjectFile(
        projectId = projectId,
        fileId = fileId,
        body = UpdateProjectFileRequest(path = newPath),
      ).file
    }

  suspend fun duplicateFile(
    projectId: String,
    fileId: String,
    newPath: String,
  ): Result<ProjectFileDto> =
    safeApiCall {
      api.duplicateProjectFile(projectId, fileId, DuplicateFileRequest(newPath)).file
    }

  suspend fun deleteFile(projectId: String, fileId: String): Result<Unit> =
    safeApiCall {
      api.deleteProjectFile(projectId, fileId)
      Unit
    }

  suspend fun getFileVersions(projectId: String, fileId: String): Result<List<FileVersionDto>> =
    safeApiCall { api.getFileVersions(projectId, fileId).versions }

  suspend fun restoreFileVersion(
    projectId: String,
    fileId: String,
    versionId: String,
  ): Result<ProjectFileDto> =
    safeApiCall {
      api.restoreFileVersion(projectId, fileId, RestoreVersionRequest(versionId)).file
    }

  companion object {
    const val MAX_CLOUD_ZIP_BYTES = 12L * 1024L * 1024L
  }

  private fun resolveUriSize(context: Context, uri: Uri): Long {
    try {
      context.contentResolver.query(uri, arrayOf(OpenableColumns.SIZE), null, null, null)?.use { cursor ->
        val idx = cursor.getColumnIndex(OpenableColumns.SIZE)
        if (cursor.moveToFirst() && idx >= 0 && !cursor.isNull(idx)) {
          val size = cursor.getLong(idx)
          if (size >= 0L) return size
        }
      }
    } catch (_: Throwable) {}
    try {
      context.contentResolver.openAssetFileDescriptor(uri, "r")?.use { afd ->
        if (afd.length >= 0L) return afd.length
      }
    } catch (_: Throwable) {}
    return -1L
  }

  suspend fun inspectZipUri(
    context: Context,
    uri: Uri,
    existingPaths: Set<String>,
    onProgress: (ZipImportProgress) -> Unit = {},
  ): Result<ZipImportPreviewReport> =
    safeApiCall {
      val totalLength = resolveUriSize(context, uri)
      val ctx = currentCoroutineContext()
      withContext(Dispatchers.IO) {
        val stream = context.contentResolver.openInputStream(uri) ?: error("Gagal membuka file ZIP.")
        stream.use { input ->
          CodebaseIntelEngine.inspectZipStream(
            inputStream = input,
            totalArchiveBytes = totalLength,
            existingPaths = existingPaths,
            onProgress = onProgress,
            checkCancelled = { ctx.ensureActive() },
          )
        }
      }
    }

  suspend fun importZipStreaming(
    context: Context,
    projectId: String,
    uri: Uri,
    existingPaths: Set<String>,
    strategy: ZipConflictStrategy = ZipConflictStrategy.OVERWRITE,
    onProgress: (ZipImportProgress) -> Unit = {},
  ): Result<List<ProjectFileDto>> =
    safeApiCall {
      val totalLength = resolveUriSize(context, uri)
      if (totalLength > MAX_CLOUD_ZIP_BYTES) {
        error(
          "Cloud Workspace hanya mendukung impor ZIP hingga 12 MB karena batas payload Cloudflare Worker. Gunakan Local Project untuk impor arsip besar hingga 1 GB.",
        )
      }
      val ctx = currentCoroutineContext()
      val payloadBytes =
        withContext(Dispatchers.IO) {
          val stream = context.contentResolver.openInputStream(uri) ?: error("Gagal membuka file ZIP.")
          val extractedEntries = mutableListOf<WorkspaceFileEntry>()
          stream.use { input ->
            CodebaseIntelEngine.extractZipStream(
              inputStream = input,
              totalArchiveBytes = totalLength,
              maxArchiveBytes = MAX_CLOUD_ZIP_BYTES,
              maxFiles = CodebaseIntelEngine.MAX_FILES_PER_PROJECT,
              resolveTargetPath = { it },
              onWriteEntry = { resolvedPath, entryStream, maxEntryBytes ->
                val baos = ByteArrayOutputStream()
                val buf = ByteArray(16 * 1024)
                var size = 0L
                var reject = false
                while (true) {
                  ctx.ensureActive()
                  val read = entryStream.read(buf)
                  if (read < 0) break
                  if (read == 0) continue
                  if (size + read > maxEntryBytes) {
                    reject = true
                    break
                  }
                  for (i in 0 until read) {
                    if (buf[i] == 0.toByte()) {
                      reject = true
                      break
                    }
                  }
                  if (reject) break
                  baos.write(buf, 0, read)
                  size += read
                }
                if (reject) {
                  null
                } else {
                  extractedEntries +=
                    WorkspaceFileEntry(
                      path = resolvedPath,
                      content = baos.toByteArray().toString(Charsets.UTF_8),
                      language = CodebaseIntelEngine.detectLanguageFromPath(resolvedPath),
                    )
                  size
                }
              },
              onProgress = onProgress,
              checkCancelled = { ctx.ensureActive() },
            )
          }
          val resolved = resolveZipImportEntries(extractedEntries, existingPaths, strategy)
          if (resolved.isEmpty()) error("Tidak ada file kode yang lolos kebijakan impor ZIP.")
          CodebaseIntelEngine.buildZipBytes(resolved)
        }
      onProgress(
        ZipImportProgress(
          phase = "Mengunggah ZIP ke Cloud Workspace...",
          bytesProcessed = payloadBytes.size.toLong(),
          totalBytes = payloadBytes.size.toLong(),
          filesProcessed = 0,
          currentEntryName = "",
        ),
      )
      if (payloadBytes.size.toLong() > MAX_CLOUD_ZIP_BYTES) {
        error(
          "Payload ZIP hasil penyaringan melebihi batas Cloud Worker 12 MB. Gunakan Local Project untuk arsip besar hingga 1 GB.",
        )
      }
      val base64 = Base64.encodeToString(payloadBytes, Base64.NO_WRAP)
      api.importProjectZip(projectId, ImportZipRequest(base64)).files
    }

  suspend fun importZipBytes(
    projectId: String,
    zipBytes: ByteArray,
  ): Result<List<ProjectFileDto>> =
    safeApiCall {
      if (zipBytes.size.toLong() > MAX_CLOUD_ZIP_BYTES) {
        error(
          "Cloud Workspace hanya mendukung impor ZIP hingga 12 MB karena batas payload Cloudflare Worker. Gunakan Local Project untuk arsip besar hingga 1 GB.",
        )
      }
      val base64 = Base64.encodeToString(zipBytes, Base64.NO_WRAP)
      api.importProjectZip(projectId, ImportZipRequest(base64)).files
    }

  suspend fun importZip(context: Context, projectId: String, uri: Uri): Result<List<ProjectFileDto>> =
    importZipStreaming(context, projectId, uri, emptySet(), ZipConflictStrategy.OVERWRITE)

  suspend fun exportZipAndShare(
    context: Context,
    projectId: String,
    projectName: String,
  ): Result<Unit> =
    safeApiCall {
      val body = api.exportProjectZip(projectId)
      val zipBytes =
        withContext(Dispatchers.IO) {
          body.byteStream().use { stream ->
            CodebaseIntelEngine.readStreamBytesUpToLimit(
              inputStream = stream,
              maxBytes = 25 * 1024 * 1024,
              overflowMessage = "Ukuran export ZIP melebihi batas 25 MB.",
            )
          }
        }
      withContext(Dispatchers.IO) {
        val exportsDir = File(context.cacheDir, "exports").apply { mkdirs() }
        val safeName =
          projectName
            .lowercase()
            .replace(Regex("[^a-z0-9]+"), "-")
            .trim('-')
            .ifBlank { "cloud-project" }
        val file = File(exportsDir, "$safeName.zip")
        file.writeBytes(zipBytes)
        val uri = FileProvider.getUriForFile(context, "${context.packageName}.fileprovider", file)
        val intent =
          Intent(Intent.ACTION_SEND).apply {
            type = "application/zip"
            putExtra(Intent.EXTRA_STREAM, uri)
            putExtra(Intent.EXTRA_SUBJECT, "$projectName (.zip)")
            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
          }
        context.startActivity(
          Intent.createChooser(intent, "Export Cloud Project ZIP").apply {
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
          },
        )
      }
    }

  suspend fun exportZipToUri(
    context: Context,
    projectId: String,
    uri: Uri,
  ): Result<Unit> =
    safeApiCall {
      val body = api.exportProjectZip(projectId)
      val zipBytes =
        withContext(Dispatchers.IO) {
          body.byteStream().use { stream ->
            CodebaseIntelEngine.readStreamBytesUpToLimit(
              inputStream = stream,
              maxBytes = 25 * 1024 * 1024,
              overflowMessage = "Ukuran export ZIP melebihi batas 25 MB.",
            )
          }
        }
      withContext(Dispatchers.IO) {
        context.contentResolver.openOutputStream(uri)?.use { out ->
          out.write(zipBytes)
          out.flush()
        } ?: error("Gagal menulis file ZIP ke lokasi yang dipilih.")
      }
    }

  suspend fun getProjectIndex(projectId: String): Result<ProjectIndexResponse> =
    safeApiCall { api.getProjectIndex(projectId) }

  suspend fun searchProject(projectId: String, query: String): Result<ProjectSearchResponse> =
    safeApiCall { api.searchProjectCloud(projectId, query) }

  suspend fun getCheckpoints(projectId: String): Result<List<ProjectCheckpointDto>> =
    safeApiCall { api.getCheckpoints(projectId).checkpoints }

  suspend fun applyPatch(
    projectId: String,
    label: String,
    runId: String?,
    patches: List<PatchOperationDto>,
  ): Result<ApplyPatchResponse> =
    safeApiCall { api.applyProjectPatch(projectId, ApplyPatchRequest(label, runId, patches)) }

  suspend fun rollbackCheckpoint(projectId: String, checkpointId: String): Result<List<ProjectFileDto>> =
    safeApiCall { api.rollbackProject(projectId, RollbackRequest(checkpointId)).files }

  data class PhpPreviewOutcome(
    val response: PhpPreviewResponse?,
    val diagnostics: PhpPreviewDiagnostics,
    val failureMessage: String? = null,
    val errorDetails: List<String> = emptyList(),
    val isQuotaOrPlanError: Boolean = false,
  )

  suspend fun executePhpPreview(
    projectId: String,
    request: PhpPreviewRequest,
  ): PhpPreviewOutcome {
    val startNs = System.nanoTime()
    val phpAdapter = networkClient.moshi.adapter(PhpPreviewResponse::class.java)
    val errAdapter = networkClient.moshi.adapter(ApiErrorResponse::class.java)

    return try {
      val httpResponse = api.runPhpPreviewRaw(projectId, request)
      val elapsedMs = ((System.nanoTime() - startNs) / 1_000_000L).coerceAtLeast(0L)
      val code = httpResponse.code()
      val rawBody =
        withContext(Dispatchers.IO) {
          (if (httpResponse.isSuccessful) httpResponse.body()?.string() else httpResponse.errorBody()?.string()).orEmpty()
        }

      var parseError: String? = null
      val parsedPhp =
        if (rawBody.isBlank()) {
          parseError = "Respons body kosong (HTTP $code)"
          null
        } else {
          runCatching { phpAdapter.fromJson(rawBody) }
            .onFailure { ex -> parseError = ex.message ?: "Gagal parsing JSON PHP Preview" }
            .getOrNull()
        }
      val parsedApiErr =
        if (parsedPhp == null && rawBody.isNotBlank()) {
          runCatching { errAdapter.fromJson(rawBody) }.getOrNull()
        } else {
          null
        }

      if (httpResponse.isSuccessful && parsedPhp != null) {
        val resolvedEntry =
          parsedPhp.redirectedTo?.takeIf { it.isNotBlank() }
            ?: parsedPhp.entryPath?.takeIf { it.isNotBlank() }
            ?: request.entryPath
        val outputBytes = parsedPhp.html.toByteArray(Charsets.UTF_8).size
        val runnerErrors =
          buildList {
            addAll(parsedPhp.errors.filter { it.isNotBlank() })
            parsedPhp.error?.takeIf { it.isNotBlank() }?.let { add(it) }
          }.distinct()

        val statusLabel =
          when {
            !parsedPhp.ok && runnerErrors.isNotEmpty() -> "PHP_ERROR"
            parsedPhp.html.isBlank() && runnerErrors.isNotEmpty() -> "PHP_ERROR"
            parsedPhp.html.isBlank() -> "EMPTY_OUTPUT"
            runnerErrors.isNotEmpty() -> "PHP_WARNING"
            else -> "SUCCESS"
          }
        val summary =
          when {
            runnerErrors.isNotEmpty() -> runnerErrors.first().take(160)
            parsedPhp.html.isBlank() -> "Eksekusi selesai dengan 0 byte output"
            else -> "${outputBytes}B HTML (${parsedPhp.runtime})"
          }
        val diagnostics =
          PhpPreviewDiagnostics(
            httpStatus = code,
            durationMs = elapsedMs,
            requestStatus = statusLabel,
            runtimeName = parsedPhp.runtime,
            parseError = parseError,
            runnerErrorSummary = summary,
            outputBytes = outputBytes,
            entryResolved = resolvedEntry,
          )
        logSafePhpDiagnostic(request.method, resolvedEntry, diagnostics)

        if (!parsedPhp.ok && parsedPhp.html.isBlank()) {
          PhpPreviewOutcome(
            response = parsedPhp,
            diagnostics = diagnostics,
            failureMessage = runnerErrors.firstOrNull() ?: "Eksekusi PHP gagal.",
            errorDetails = runnerErrors.ifEmpty { listOf("Eksekusi PHP gagal (HTTP $code).") },
          )
        } else {
          PhpPreviewOutcome(
            response = parsedPhp,
            diagnostics = diagnostics,
            errorDetails = runnerErrors,
          )
        }
      } else {
        val extractedErrors =
          buildList {
            parsedPhp?.error?.takeIf { it.isNotBlank() }?.let { add(it) }
            parsedPhp?.errors?.filter { it.isNotBlank() }?.let { addAll(it) }
            parsedApiErr?.error?.takeIf { it.isNotBlank() }?.let { add(it) }
          }.distinct()
        val msg =
          extractedErrors.firstOrNull()
            ?: if (httpResponse.isSuccessful) {
              "Respons server PHP Preview tidak valid (JSON tidak terbaca)."
            } else {
              "PHP Preview gagal (HTTP $code)."
            }
        val isQuota =
          code == 403 ||
            code == 429 ||
            rawBody.contains("\"upgradeRequired\":true", ignoreCase = true) ||
            msg.contains("upgrade", ignoreCase = true) ||
            msg.contains("pro", ignoreCase = true) ||
            msg.contains("kuota", ignoreCase = true)
        val diagnostics =
          PhpPreviewDiagnostics(
            httpStatus = code,
            durationMs = elapsedMs,
            requestStatus = if (httpResponse.isSuccessful) "PARSE_ERROR" else "HTTP_$code",
            runtimeName = parsedPhp?.runtime ?: "cloudflare-worker",
            parseError = parseError,
            runnerErrorSummary = msg.take(160),
            outputBytes = rawBody.toByteArray(Charsets.UTF_8).size,
            entryResolved = request.entryPath,
          )
        logSafePhpDiagnostic(request.method, request.entryPath, diagnostics)
        PhpPreviewOutcome(
          response = parsedPhp,
          diagnostics = diagnostics,
          failureMessage = msg,
          errorDetails = extractedErrors.ifEmpty { listOf(msg) },
          isQuotaOrPlanError = isQuota,
        )
      }
    } catch (t: Throwable) {
      if (t is CancellationException) throw t
      val elapsedMs = ((System.nanoTime() - startNs) / 1_000_000L).coerceAtLeast(0L)
      val isTimeout = t is SocketTimeoutException
      val reqStatus =
        when {
          isTimeout -> "TIMEOUT"
          t is IOException -> "NETWORK_ERROR"
          else -> "CLIENT_ERROR"
        }
      val msg =
        when {
          isTimeout -> "Waktu eksekusi PHP Preview habis (timeout ${elapsedMs} ms)."
          t is IOException -> "Tidak bisa terhubung ke server PHP Runner Chat Ocong. Cek koneksi internet kamu."
          else -> t.message ?: "Terjadi kesalahan tidak terduga saat menjalankan PHP Preview."
        }
      val diagnostics =
        PhpPreviewDiagnostics(
          httpStatus = null,
          durationMs = elapsedMs,
          requestStatus = reqStatus,
          runtimeName = "client",
          parseError = null,
          runnerErrorSummary = msg.take(160),
          outputBytes = 0,
          entryResolved = request.entryPath,
        )
      logSafePhpDiagnostic(request.method, request.entryPath, diagnostics)
      PhpPreviewOutcome(
        response = null,
        diagnostics = diagnostics,
        failureMessage = msg,
        errorDetails = listOf(msg),
      )
    }
  }

  private fun logSafePhpDiagnostic(
    method: String,
    entryPath: String,
    d: PhpPreviewDiagnostics,
  ) {
    runCatching {
      android.util.Log.i(
        "PhpPreviewDiag",
        "method=${method.uppercase()} entry=$entryPath status=${d.requestStatus} http=${d.httpStatus ?: -1} durationMs=${d.durationMs} runtime=${d.runtimeName} bytes=${d.outputBytes} parseErr=${d.parseError != null}",
      )
    }
  }

  suspend fun runPhpPreview(projectId: String, request: PhpPreviewRequest): Result<PhpPreviewResponse> {
    val outcome = executePhpPreview(projectId, request)
    val resp = outcome.response
    return if (outcome.failureMessage == null && resp != null) {
      Result.success(resp)
    } else {
      Result.failure(Exception(outcome.failureMessage ?: "Gagal menjalankan PHP Preview."))
    }
  }

  suspend fun getAgentRuns(projectId: String): Result<List<AgentRunRecordDto>> =
    safeApiCall { api.getAgentRuns(projectId).runs }

  fun streamAgentRun(
    projectId: String,
    task: String,
    activeFilePath: String?,
  ): Flow<AgentSseEvent> =
    agentSseClient.streamAgentRun(
      AgentRunRequest(
        projectId = projectId,
        task = task,
        activeFilePath = activeFilePath,
      ),
    )

  suspend fun runAgentReview(
    projectId: String,
    runId: String?,
    appliedPaths: List<String>,
  ): Result<String> =
    safeApiCall { api.runAgentReview(AgentReviewRequest(projectId, runId, appliedPaths)).review }

  // -------------------- GitHub Workspace Integration --------------------

  suspend fun getGitHubStatus(): Result<GitHubStatusResponse> =
    safeApiCall { api.getGitHubStatus() }

  suspend fun connectGitHubToken(token: String): Result<GitHubStatusResponse> =
    safeApiCall { api.connectGitHubToken(GitHubConnectRequest(token = token.trim())) }

  suspend fun disconnectGitHub(): Result<GitHubStatusResponse> =
    safeApiCall { api.disconnectGitHub() }

  suspend fun getGitHubOAuthUrl(): Result<GitHubOAuthUrlResponse> =
    safeApiCall { api.getGitHubOAuthUrl(platform = "android") }

  suspend fun listGitHubRepos(query: String = "", page: Int = 1): Result<List<GitHubRepoDto>> =
    safeApiCall { api.listGitHubRepos(query = query.trim().ifEmpty { null }, page = page).repos }

  suspend fun listGitHubBranches(owner: String, repo: String): Result<GitHubBranchesResponse> =
    safeApiCall { api.listGitHubBranches(owner = owner.trim(), repo = repo.trim()) }

  suspend fun getProjectGitHubLink(projectId: String): Result<GitHubProjectLinkDto?> =
    safeApiCall { api.getProjectGitHubLink(projectId).link }

  suspend fun linkProjectGitHub(
    projectId: String,
    owner: String,
    repo: String,
    branch: String? = null,
  ): Result<GitHubProjectLinkDto?> =
    safeApiCall {
      api.linkProjectGitHub(
        projectId = projectId,
        body = LinkGitHubRepoRequest(
          owner = owner.trim(),
          repo = repo.trim(),
          branch = branch?.trim()?.ifEmpty { null },
        ),
      ).link
    }

  suspend fun unlinkProjectGitHub(projectId: String): Result<Unit> =
    safeApiCall {
      api.unlinkProjectGitHub(projectId)
      Unit
    }

  suspend fun pullProjectGitHub(
    projectId: String,
    owner: String? = null,
    repo: String? = null,
    branch: String? = null,
    replaceAll: Boolean = false,
  ): Result<GitHubPullResponse> =
    safeApiCall {
      api.pullProjectGitHub(
        projectId = projectId,
        body = GitHubPullRequest(
          owner = owner?.trim()?.ifEmpty { null },
          repo = repo?.trim()?.ifEmpty { null },
          branch = branch?.trim()?.ifEmpty { null },
          replaceAll = replaceAll,
        ),
      )
    }

  suspend fun pushProjectGitHub(
    projectId: String,
    owner: String? = null,
    repo: String? = null,
    branch: String? = null,
    message: String = "",
    deleteMissing: Boolean = false,
  ): Result<GitHubPushResponse> =
    safeApiCall {
      api.pushProjectGitHub(
        projectId = projectId,
        body = GitHubPushRequest(
          owner = owner?.trim()?.ifEmpty { null },
          repo = repo?.trim()?.ifEmpty { null },
          branch = branch?.trim()?.ifEmpty { null },
          message = message.trim(),
          deleteMissing = deleteMissing,
        ),
      )
    }

  suspend fun importGitHubProject(
    owner: String,
    repo: String,
    branch: String? = null,
    projectName: String? = null,
  ): Result<GitHubImportProjectResponse> =
    safeApiCall {
      api.importGitHubProject(
        GitHubImportProjectRequest(
          owner = owner.trim(),
          repo = repo.trim(),
          branch = branch?.trim()?.ifEmpty { null },
          projectName = projectName?.trim()?.ifEmpty { null },
        ),
      )
    }

  private suspend fun <T> safeApiCall(block: suspend () -> T): Result<T> =
    try {
      Result.success(block())
    } catch (t: Throwable) {
      if (t is CancellationException) throw t
      val msg =
        when (val err = networkClient.classifyError(t)) {
          is ApiCallException.Blocked -> err.message
          is ApiCallException.SetupRequired -> err.message
          is ApiCallException.RateLimited -> err.message
          is ApiCallException.HttpError -> err.message
          is ApiCallException.NetworkError -> err.message
        }
      Result.failure(Exception(msg, t))
    }
}
