package com.example.core.network

import com.squareup.moshi.JsonClass

@JsonClass(generateAdapter = true)
data class ProjectDto(
  val id: String = "",
  val user_id: Long = 0L,
  val name: String = "",
  val description: String = "",
  val template: String = "web",
  val entry_file: String = "index.html",
  val file_count: Int = 0,
  val total_size: Long = 0L,
  val created_at: String = "",
  val updated_at: String = "",
)

@JsonClass(generateAdapter = true)
data class ProjectFileDto(
  val id: String = "",
  val project_id: String = "",
  val path: String = "",
  val content: String = "",
  val language: String = "text",
  val size_bytes: Long = 0L,
  val created_at: String = "",
  val updated_at: String = "",
)

@JsonClass(generateAdapter = true)
data class FileVersionDto(
  val id: String = "",
  val file_id: String = "",
  val project_id: String = "",
  val path: String = "",
  val content: String = "",
  val summary: String = "",
  val created_at: String = "",
)

@JsonClass(generateAdapter = true)
data class ProjectsListResponse(
  val projects: List<ProjectDto> = emptyList(),
)

@JsonClass(generateAdapter = true)
data class ProjectSingleResponse(
  val project: ProjectDto,
  val files: List<ProjectFileDto> = emptyList(),
)

@JsonClass(generateAdapter = true)
data class CreateProjectRequest(
  val name: String,
  val description: String = "",
  val template: String = "web",
)

@JsonClass(generateAdapter = true)
data class UpdateProjectRequest(
  val name: String? = null,
  val description: String? = null,
  val entry_file: String? = null,
)

@JsonClass(generateAdapter = true)
data class ProjectFilesResponse(
  val files: List<ProjectFileDto> = emptyList(),
)

@JsonClass(generateAdapter = true)
data class ProjectFileSingleResponse(
  val file: ProjectFileDto,
)

@JsonClass(generateAdapter = true)
data class CreateProjectFileRequest(
  val path: String,
  val content: String = "",
)

@JsonClass(generateAdapter = true)
data class UpdateProjectFileRequest(
  val path: String? = null,
  val content: String? = null,
  val autosave: Boolean? = null,
  val recordVersion: Boolean? = null,
)

@JsonClass(generateAdapter = true)
data class DuplicateFileRequest(
  val newPath: String,
)

@JsonClass(generateAdapter = true)
data class FileVersionsResponse(
  val versions: List<FileVersionDto> = emptyList(),
)

@JsonClass(generateAdapter = true)
data class RestoreVersionRequest(
  val versionId: String,
)

@JsonClass(generateAdapter = true)
data class ImportZipRequest(
  val contentBase64: String,
)

@JsonClass(generateAdapter = true)
data class ImportZipResponse(
  val ok: Boolean = true,
  val imported: Int = 0,
  val files: List<ProjectFileDto> = emptyList(),
)

@JsonClass(generateAdapter = true)
data class ProjectSymbolDto(
  val name: String = "",
  val kind: String = "",
  val file: String = "",
  val line: Int = 1,
  val exported: Boolean = false,
)

@JsonClass(generateAdapter = true)
data class ProjectFileMetaDto(
  val path: String = "",
  val language: String = "",
  val lines: Int = 0,
  val size_bytes: Long = 0L,
  val symbols: List<ProjectSymbolDto> = emptyList(),
  val imports: List<String> = emptyList(),
)

@JsonClass(generateAdapter = true)
data class ProjectDependencyDto(
  val name: String = "",
  val version: String = "",
  val source: String = "",
)

@JsonClass(generateAdapter = true)
data class ProjectRelationDto(
  val from: String = "",
  val to: String = "",
  val importSpecifier: String = "",
)

@JsonClass(generateAdapter = true)
data class ProjectIndexResponse(
  val totalFiles: Int = 0,
  val totalSymbols: Int = 0,
  val files: List<ProjectFileMetaDto> = emptyList(),
  val symbols: List<ProjectSymbolDto> = emptyList(),
  val dependencies: List<ProjectDependencyDto> = emptyList(),
  val relationships: List<ProjectRelationDto> = emptyList(),
)

@JsonClass(generateAdapter = true)
data class ProjectContentMatchDto(
  val path: String = "",
  val line: Int = 1,
  val preview: String = "",
)

@JsonClass(generateAdapter = true)
data class ProjectSearchResponse(
  val files: List<ProjectFileMetaDto> = emptyList(),
  val symbols: List<ProjectSymbolDto> = emptyList(),
  val matches: List<ProjectContentMatchDto> = emptyList(),
)

@JsonClass(generateAdapter = true)
data class ProjectMemoryDto(
  val programming_language: String = "",
  val framework: String = "",
  val structure_summary: String = "",
  val dependencies_json: String = "[]",
  val coding_conventions: String = "",
  val project_goal: String = "",
  val architecture_decisions: String = "",
  val preferences: String = "",
)

@JsonClass(generateAdapter = true)
data class ProjectMemoryResponse(
  val memory: ProjectMemoryDto? = null,
)

@JsonClass(generateAdapter = true)
data class ProjectCheckpointDto(
  val id: String = "",
  val project_id: String = "",
  val label: String = "",
  val summary: String = "",
  val created_at: String = "",
)

@JsonClass(generateAdapter = true)
data class CheckpointsResponse(
  val checkpoints: List<ProjectCheckpointDto> = emptyList(),
)

@JsonClass(generateAdapter = true)
data class PatchOperationDto(
  val action: String = "modify",
  val path: String = "",
  val newPath: String? = null,
  val content: String? = null,
  val afterContent: String? = null,
  val beforeContent: String? = null,
  val reason: String? = null,
)

@JsonClass(generateAdapter = true)
data class ApplyPatchRequest(
  val label: String = "Perubahan Ocong AI",
  val runId: String? = null,
  val patches: List<PatchOperationDto>,
)

@JsonClass(generateAdapter = true)
data class ApplyPatchResponse(
  val ok: Boolean = true,
  val checkpointId: String? = null,
  val applied: List<AppliedPatchResultDto> = emptyList(),
)

@JsonClass(generateAdapter = true)
data class AppliedPatchResultDto(
  val action: String = "",
  val path: String = "",
  val status: String = "",
)

@JsonClass(generateAdapter = true)
data class RollbackRequest(
  val checkpointId: String,
)

@JsonClass(generateAdapter = true)
data class RollbackResponse(
  val ok: Boolean = true,
  val files: List<ProjectFileDto> = emptyList(),
)

@JsonClass(generateAdapter = true)
data class PhpPreviewRequest(
  val entryPath: String,
  val method: String = "GET",
  val query: String = "",
  val postBody: String = "",
  val contentType: String = "",
  val cookies: Map<String, String> = emptyMap(),
  val sessionStore: Map<String, String> = emptyMap(),
  val dirtyFiles: List<CreateProjectFileRequest> = emptyList(),
  val files: List<CreateProjectFileRequest>? = null,
  val includeFrame: Boolean = false,
  val parentOrigin: String = ApiConfig.WEB_PRODUCTION_ORIGIN,
  val apiOrigin: String = ApiConfig.BASE_URL.trimEnd('/'),
)

@JsonClass(generateAdapter = true)
data class PhpPreviewResponse(
  val ok: Boolean = false,
  val html: String = "",
  val errors: List<String> = emptyList(),
  val frameUrl: String? = null,
  val cookies: Map<String, String> = emptyMap(),
  val sessionStore: Map<String, String> = emptyMap(),
  val redirectedTo: String? = null,
  val redirectTrail: List<String> = emptyList(),
  val location: String? = null,
  val entryPath: String? = null,
  val query: String = "",
  val runtime: String = "cloudflare-php",
  val error: String? = null,
)

@JsonClass(generateAdapter = true)
data class AgentRunRequest(
  val projectId: String,
  @com.squareup.moshi.Json(name = "instruction")
  val task: String,
  val activeFilePath: String? = null,
)

@JsonClass(generateAdapter = true)
data class AgentPlanStepDto(
  val file: String = "",
  val action: String = "modify",
  val description: String = "",
)

@JsonClass(generateAdapter = true)
data class AgentPlanDto(
  val goalSummary: String = "",
  val plan: List<AgentPlanStepDto> = emptyList(),
  val riskNotes: String = "",
)

@JsonClass(generateAdapter = true)
data class AgentUsageDto(
  val promptTokens: Int = 0,
  val candidateTokens: Int = 0,
  val totalTokens: Int = 0,
)

@JsonClass(generateAdapter = true)
data class AgentRunRecordDto(
  val id: String = "",
  val project_id: String = "",
  val task: String = "",
  val status: String = "",
  val summary: String = "",
  val iterations: Int = 0,
  val created_at: String = "",
)

@JsonClass(generateAdapter = true)
data class AgentRunsResponse(
  val runs: List<AgentRunRecordDto> = emptyList(),
)

@JsonClass(generateAdapter = true)
data class AgentReviewRequest(
  val projectId: String,
  val runId: String? = null,
  val appliedPaths: List<String> = emptyList(),
)

@JsonClass(generateAdapter = true)
data class AgentReviewResponse(
  val ok: Boolean = true,
  val review: String = "",
)
