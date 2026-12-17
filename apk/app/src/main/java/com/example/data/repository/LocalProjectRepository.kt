package com.example.data.repository

import android.net.Uri
import com.example.core.network.CreateProjectFileRequest
import com.example.core.network.CreateProjectRequest
import com.example.core.network.GitHubBranchesResponse
import com.example.core.network.GitHubConnectRequest
import com.example.core.network.GitHubOAuthUrlResponse
import com.example.core.network.GitHubProjectLinkDto
import com.example.core.network.GitHubRawPullRequest
import com.example.core.network.GitHubRawPushFileDto
import com.example.core.network.GitHubRawPushRequest
import com.example.core.network.GitHubRepoDto
import com.example.core.network.GitHubStatusResponse
import com.example.core.network.NetworkClient
import com.example.core.network.NetworkMonitor
import com.example.core.preview.PreviewBundler
import com.example.core.workspace.CodebaseIntelEngine
import com.example.core.workspace.WorkspaceFileEntry
import com.example.core.workspace.WorkspaceIndexSnapshot
import com.example.core.workspace.WorkspaceSearchSnapshot
import com.example.core.workspace.ZipImportPreviewReport
import com.example.core.workspace.ZipImportProgress
import com.example.core.workspace.ZipStreamExtractSummary
import com.example.data.local.LocalProjectFileStore
import com.example.data.local.SafProjectManager
import com.example.data.local.db.LocalProjectDao
import com.example.data.local.db.LocalProjectEntity
import com.example.data.local.db.LocalProjectFileEntity
import com.example.data.local.db.LocalProjectFileVersionEntity
import com.example.ui.workspace.ZipConflictStrategy
import com.example.ui.workspace.buildUniqueCopyPath
import java.io.InputStream
import java.util.UUID
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.withContext

data class LocalFileWithContent(
  val entity: LocalProjectFileEntity,
  val content: String,
)

data class LocalGitHubPullResult(
  val link: GitHubProjectLinkDto,
  val importedCount: Int,
  val updatedCount: Int,
  val totalFiles: Int,
  val emptyRepo: Boolean,
)

data class LocalGitHubPushResult(
  val link: GitHubProjectLinkDto,
  val commitSha: String,
  val commitUrl: String,
  val filesPushed: Int,
  val branch: String,
)

class LocalProjectRepository(
  private val dao: LocalProjectDao,
  private val fileStore: LocalProjectFileStore,
  private val networkClient: NetworkClient,
  private val networkMonitor: NetworkMonitor,
) {
  fun observeProjects(): Flow<List<LocalProjectEntity>> = dao.observeProjects()

  fun observeProjectsByOwner(ownerUserId: Long): Flow<List<LocalProjectEntity>> =
    dao.observeProjectsByOwner(ownerUserId)

  fun observeFiles(projectId: String): Flow<List<LocalProjectFileEntity>> = dao.observeFiles(projectId)

  suspend fun ensureStarterSampleIfEmpty(ownerUserId: Long = 0L) {
    if (dao.listProjectsByOwner(ownerUserId).isEmpty()) {
      createProject(
        name = "Starter Web App",
        description = "Contoh project HTML/CSS/JS offline di perangkat.",
        template = "web",
        ownerUserId = ownerUserId,
      )
    }
  }

  suspend fun createProject(
    name: String,
    description: String,
    template: String,
    ownerUserId: Long = 0L,
  ): Result<LocalProjectEntity> =
    runCatching {
      val cleanName = name.trim().ifBlank { "Project Lokal Baru" }
      val now = System.currentTimeMillis()
      val projectId = "loc_${UUID.randomUUID().toString().take(10)}"
      val starters = LocalProjectFileStore.starterFilesForTemplate(cleanName, template)
      val entry = PreviewBundler.pickDefaultEntry(starters)
      val project =
        LocalProjectEntity(
          id = projectId,
          name = cleanName,
          description = description.trim(),
          template = template,
          entryFile = entry,
          createdAt = now,
          updatedAt = now,
          ownerUserId = ownerUserId,
          storageMode = "INTERNAL",
          safTreeUri = null,
        )
      dao.upsertProject(project)
      for (starter in starters) {
        saveNewFileInternal(projectId, starter.path, starter.content, summary = "Starter $template")
      }
      project
    }

  suspend fun createProjectWithEntries(
    name: String,
    description: String,
    template: String,
    entryFile: String,
    entries: List<WorkspaceFileEntry>,
    ownerUserId: Long = 0L,
  ): Result<LocalProjectEntity> =
    runCatching {
      val cleanName = name.trim().ifBlank { "Project Chat Ocong" }
      val now = System.currentTimeMillis()
      val projectId = "loc_${UUID.randomUUID().toString().take(10)}"
      val safeEntries =
        entries.mapNotNull { entry ->
          val norm = CodebaseIntelEngine.normalizeProjectPath(entry.path) ?: return@mapNotNull null
          entry.copy(path = norm)
        }
      require(safeEntries.isNotEmpty()) { "Tidak ada file kode valid untuk dibuka." }
      val resolvedEntry =
        CodebaseIntelEngine.normalizeProjectPath(entryFile)
          ?.takeIf { norm -> safeEntries.any { it.path == norm } }
          ?: PreviewBundler.pickDefaultEntry(safeEntries)
      val project =
        LocalProjectEntity(
          id = projectId,
          name = cleanName,
          description = description.trim(),
          template = template,
          entryFile = resolvedEntry,
          createdAt = now,
          updatedAt = now,
          ownerUserId = ownerUserId,
          storageMode = "INTERNAL",
          safTreeUri = null,
        )
      dao.upsertProject(project)
      for (entry in safeEntries) {
        saveNewFileInternal(projectId, entry.path, entry.content, summary = "Dari Chat AI")
      }
      project
    }

  suspend fun updateProjectMeta(
    projectId: String,
    name: String? = null,
    entryFile: String? = null,
    linkedCloudId: String? = null,
  ): Result<LocalProjectEntity> =
    runCatching {
      val current = dao.getProject(projectId) ?: error("Project lokal tidak ditemukan.")
      val updated =
        current.copy(
          name = name?.trim()?.ifBlank { current.name } ?: current.name,
          entryFile = entryFile?.ifBlank { current.entryFile } ?: current.entryFile,
          linkedCloudProjectId = linkedCloudId ?: current.linkedCloudProjectId,
          updatedAt = System.currentTimeMillis(),
        )
      dao.upsertProject(updated)
      updated
    }

  suspend fun deleteProject(projectId: String): Result<Unit> =
    runCatching {
      dao.deleteProject(projectId)
      fileStore.deleteProjectDirectory(projectId)
    }

  suspend fun readAllWorkspaceEntries(
    projectId: String,
    maxTotalChars: Int = 4_000_000,
  ): List<WorkspaceFileEntry> {
    val files = dao.listFiles(projectId)
    val result = ArrayList<WorkspaceFileEntry>(files.size.coerceAtMost(500))
    var totalChars = 0
    for (entity in files) {
      if (totalChars >= maxTotalChars) break
      if (entity.sizeBytes > CodebaseIntelEngine.MAX_FILE_BYTES && files.size > 40) continue
      val content = fileStore.readFile(projectId, entity.relativePath)
      totalChars += content.length
      result +=
        WorkspaceFileEntry(
          path = entity.relativePath,
          content = content,
          language = entity.language,
        )
    }
    return result
  }

  suspend fun readFileContent(projectId: String, relativePath: String): String {
    return fileStore.readFile(projectId, relativePath)
  }

  suspend fun createFile(
    projectId: String,
    rawPath: String,
    content: String = "",
  ): Result<LocalProjectFileEntity> =
    runCatchingSafe {
      val norm =
        CodebaseIntelEngine.normalizeProjectPath(rawPath)
          ?: error("Path file tidak valid atau menggunakan segmen/ekstensi terlarang.")
      val existing = dao.getFileByPath(projectId, norm)
      if (existing != null) error("File $norm sudah ada di project ini.")
      val created = saveNewFileInternal(projectId, norm, content, summary = "File baru")
      syncSafWriteIfLinked(projectId, norm, content)
      touchProjectUpdated(projectId)
      created
    }

  suspend fun saveFileContent(
    projectId: String,
    fileId: String,
    newContent: String,
    recordVersion: Boolean = true,
  ): Result<LocalProjectFileEntity> =
    runCatchingSafe {
      val file = dao.getFileById(fileId) ?: error("File tidak ditemukan.")
      val bytes = newContent.toByteArray(Charsets.UTF_8)
      if (bytes.size > CodebaseIntelEngine.MAX_FILE_BYTES) {
        error("Ukuran file melebihi batas maksimal 512 KB.")
      }
      val size = fileStore.writeFile(projectId, file.relativePath, newContent)
      syncSafWriteIfLinked(projectId, file.relativePath, newContent)
      val now = System.currentTimeMillis()
      val updated =
        file.copy(
          sizeBytes = size,
          dirty = false,
          updatedAt = now,
        )
      dao.upsertFile(updated)
      if (recordVersion) {
        dao.insertVersion(
          LocalProjectFileVersionEntity(
            id = "lv_${UUID.randomUUID().toString().take(12)}",
            projectId = projectId,
            fileId = file.id,
            relativePath = file.relativePath,
            content = newContent,
            summary = "Simpan lokal",
            createdAt = now,
          ),
        )
      }
      touchProjectUpdated(projectId)
      updated
    }

  suspend fun renameFile(
    projectId: String,
    fileId: String,
    newRawPath: String,
  ): Result<LocalProjectFileEntity> =
    runCatchingSafe {
      val file = dao.getFileById(fileId) ?: error("File tidak ditemukan.")
      val norm =
        CodebaseIntelEngine.normalizeProjectPath(newRawPath)
          ?: error("Nama file baru tidak valid.")
      if (norm != file.relativePath && dao.getFileByPath(projectId, norm) != null) {
        error("Sudah ada file dengan path $norm.")
      }
      val content = fileStore.readFile(projectId, file.relativePath)
      val size = fileStore.renameFile(projectId, file.relativePath, norm)
      syncSafRenameIfLinked(projectId, file.relativePath, norm, content)
      val now = System.currentTimeMillis()
      val updated =
        file.copy(
          relativePath = norm,
          language = CodebaseIntelEngine.detectLanguageFromPath(norm),
          sizeBytes = size,
          updatedAt = now,
        )
      dao.upsertFile(updated)
      val project = dao.getProject(projectId)
      if (project != null && project.entryFile == file.relativePath && norm != file.relativePath) {
        updateProjectMeta(projectId = projectId, entryFile = norm)
      } else {
        touchProjectUpdated(projectId)
      }
      updated
    }

  suspend fun moveFile(
    projectId: String,
    fileId: String,
    targetRawPath: String,
  ): Result<LocalProjectFileEntity> = renameFile(projectId, fileId, targetRawPath)

  suspend fun duplicateFile(
    projectId: String,
    fileId: String,
    newRawPath: String,
  ): Result<LocalProjectFileEntity> =
    runCatchingSafe {
      val source = dao.getFileById(fileId) ?: error("File sumber tidak ditemukan.")
      val norm =
        CodebaseIntelEngine.normalizeProjectPath(newRawPath)
          ?: error("Path tujuan duplikasi tidak valid.")
      if (dao.getFileByPath(projectId, norm) != null) {
        error("File $norm sudah ada.")
      }
      val content = fileStore.readFile(projectId, source.relativePath)
      val created = saveNewFileInternal(projectId, norm, content, summary = "Duplikasi dari ${source.relativePath}")
      syncSafWriteIfLinked(projectId, norm, content)
      touchProjectUpdated(projectId)
      created
    }

  suspend fun deleteFile(projectId: String, fileId: String): Result<Unit> =
    runCatchingSafe {
      val file = dao.getFileById(fileId) ?: return@runCatchingSafe
      dao.deleteFile(fileId)
      fileStore.deleteFile(projectId, file.relativePath)
      syncSafDeleteIfLinked(projectId, file.relativePath)
      touchProjectUpdated(projectId)
    }

  suspend fun renameFolder(
    projectId: String,
    oldFolderRaw: String,
    newFolderRaw: String,
  ): Result<List<LocalProjectFileEntity>> =
    runCatching {
      val oldNorm = normalizeFolderPrefix(oldFolderRaw) ?: error("Folder asal tidak valid.")
      val newNorm = normalizeFolderPrefix(newFolderRaw) ?: error("Nama folder baru tidak valid.")
      if (oldNorm == newNorm) return@runCatching emptyList()
      if (newNorm.startsWith("$oldNorm/")) {
        error("Tidak dapat memindahkan folder ke dalam subfolder-nya sendiri.")
      }

      val allFiles = dao.listFiles(projectId)
      val matching = allFiles.filter { it.relativePath.startsWith("$oldNorm/") }
      val existingPaths = allFiles.map { it.relativePath }.toSet()
      val renamed = mutableListOf<LocalProjectFileEntity>()
      val now = System.currentTimeMillis()

      for (file in matching) {
        val suffix = file.relativePath.removePrefix("$oldNorm/")
        val nextPath = "$newNorm/$suffix"
        val normNext = CodebaseIntelEngine.normalizeProjectPath(nextPath)
          ?: error("Path tujuan tidak valid: $nextPath")
        if (normNext in existingPaths && !normNext.startsWith("$oldNorm/")) {
          error("Konflik: file $normNext sudah ada.")
        }
      }

      for (file in matching) {
        val suffix = file.relativePath.removePrefix("$oldNorm/")
        val nextPath = CodebaseIntelEngine.normalizeProjectPath("$newNorm/$suffix")!!
        val content = fileStore.readFile(projectId, file.relativePath)
        val size = fileStore.renameFile(projectId, file.relativePath, nextPath)
        syncSafRenameIfLinked(projectId, file.relativePath, nextPath, content)
        val updated =
          file.copy(
            relativePath = nextPath,
            language = CodebaseIntelEngine.detectLanguageFromPath(nextPath),
            sizeBytes = size,
            updatedAt = now,
          )
        dao.upsertFile(updated)
        renamed += updated
      }

      val project = dao.getProject(projectId)
      if (project != null && project.entryFile.startsWith("$oldNorm/")) {
        val nextEntry = "$newNorm/${project.entryFile.removePrefix("$oldNorm/")}"
        updateProjectMeta(projectId = projectId, entryFile = nextEntry)
      } else {
        touchProjectUpdated(projectId)
      }
      renamed
    }

  suspend fun deleteFolder(
    projectId: String,
    folderRaw: String,
  ): Result<List<String>> =
    runCatchingSafe {
      val folderNorm = normalizeFolderPrefix(folderRaw) ?: error("Nama folder tidak valid.")
      val project = dao.getProject(projectId)
      if (project != null && project.storageMode == "SAF" && !project.safTreeUri.isNullOrBlank()) {
        val treeUri = runCatching { Uri.parse(project.safTreeUri) }.getOrNull()
          ?: error("URI folder SAF tidak valid.")
        SafProjectManager.deleteRelativeFolder(fileStore.appContext, treeUri, folderNorm).getOrThrow()
      }

      val folderDeleted = fileStore.deleteFolder(projectId, folderNorm)
      if (!folderDeleted) {
        error("Gagal menghapus folder $folderNorm dari penyimpanan lokal.")
      }

      val allFiles = dao.listFiles(projectId)
      val targets = allFiles.filter { it.relativePath.startsWith("$folderNorm/") }
      val deletedIds = targets.map { it.id }
      if (deletedIds.isNotEmpty()) {
        val deletedSet = deletedIds.toSet()
        for (chunk in deletedIds.chunked(500)) {
          dao.deleteFilesByIds(chunk)
        }
        if (project != null && project.entryFile.startsWith("$folderNorm/")) {
          val remainingEntries =
            allFiles
              .filter { it.id !in deletedSet }
              .map { WorkspaceFileEntry(it.relativePath, "", it.language) }
          val nextEntry =
            if (remainingEntries.isNotEmpty()) PreviewBundler.pickDefaultEntry(remainingEntries) else ""
          dao.upsertProject(
            project.copy(
              entryFile = nextEntry,
              updatedAt = System.currentTimeMillis(),
            ),
          )
        } else {
          touchProjectUpdated(projectId)
        }
      } else {
        touchProjectUpdated(projectId)
      }
      deletedIds
    }

  private fun normalizeFolderPrefix(raw: String): String? {
    val cleaned = raw.trim().replace('\\', '/').trim('/')
    if (cleaned.isEmpty() || cleaned.contains('\u0000')) return null
    val probe = CodebaseIntelEngine.normalizeProjectPath("$cleaned/__probe__.txt") ?: return null
    return probe.substringBeforeLast('/')
  }

  suspend fun listVersions(projectId: String, relativePath: String): List<LocalProjectFileVersionEntity> {
    return dao.listVersions(projectId, relativePath)
  }

  suspend fun restoreVersion(projectId: String, versionId: String): Result<LocalFileWithContent> =
    runCatchingSafe {
      val version = dao.getVersionById(versionId) ?: error("Versi file tidak ditemukan.")
      require(version.projectId == projectId) { "Versi file tidak cocok dengan project aktif." }
      val target =
        dao.getFileByPath(projectId, version.relativePath)
          ?: saveNewFileInternal(projectId, version.relativePath, version.content, summary = "Restore versi")
      val saved = saveFileContent(projectId, target.id, version.content, recordVersion = true).getOrThrow()
      LocalFileWithContent(saved, version.content)
    }

  suspend fun inspectZipUri(
    projectId: String,
    uri: Uri,
    onProgress: (ZipImportProgress) -> Unit = {},
  ): Result<ZipImportPreviewReport> =
    runCatchingSafe {
      val existingPaths = dao.listFiles(projectId).map { it.relativePath }.toSet()
      val totalLength = fileStore.resolveUriLength(uri)
      val ctx = currentCoroutineContext()
      withContext(Dispatchers.IO) {
        val stream = fileStore.openInputStream(uri) ?: error("Gagal membuka file ZIP.")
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

  suspend fun importZipIntoProject(projectId: String, uri: Uri): Result<Int> =
    importZipStreamIntoProject(projectId, uri, ZipConflictStrategy.OVERWRITE).map { it.totalImportedCount }

  suspend fun importZipStreamIntoProject(
    projectId: String,
    uri: Uri,
    strategy: ZipConflictStrategy = ZipConflictStrategy.OVERWRITE,
    onProgress: (ZipImportProgress) -> Unit = {},
  ): Result<ZipStreamExtractSummary> =
    runCatchingSafe {
      val totalLength = fileStore.resolveUriLength(uri)
      val ctx = currentCoroutineContext()
      withContext(Dispatchers.IO) {
        val stream = fileStore.openInputStream(uri) ?: error("Gagal membuka file ZIP.")
        stream.use { input ->
          importZipStreamInternal(
            projectId = projectId,
            inputStream = input,
            archiveSizeBytes = totalLength,
            strategy = strategy,
            onProgress = onProgress,
            checkCancelled = { ctx.ensureActive() },
          )
        }
      }
    }

  suspend fun importZipStream(
    projectId: String,
    inputStream: InputStream,
    archiveSizeBytes: Long = -1L,
    strategy: ZipConflictStrategy = ZipConflictStrategy.OVERWRITE,
    onProgress: (ZipImportProgress) -> Unit = {},
  ): Result<ZipStreamExtractSummary> =
    runCatchingSafe {
      val ctx = currentCoroutineContext()
      withContext(Dispatchers.IO) {
        importZipStreamInternal(
          projectId = projectId,
          inputStream = inputStream,
          archiveSizeBytes = archiveSizeBytes,
          strategy = strategy,
          onProgress = onProgress,
          checkCancelled = { ctx.ensureActive() },
        )
      }
    }

  private suspend fun importZipStreamInternal(
    projectId: String,
    inputStream: InputStream,
    archiveSizeBytes: Long,
    strategy: ZipConflictStrategy,
    onProgress: (ZipImportProgress) -> Unit,
    checkCancelled: () -> Unit,
  ): ZipStreamExtractSummary {
    val availableSpace = fileStore.availableInternalStorageBytes()
    val requiredReserve =
      if (archiveSizeBytes > 0L) archiveSizeBytes.coerceAtMost(256L * 1024L * 1024L) else 2L * 1024L * 1024L
    if (availableSpace < requiredReserve) {
      error("Ruang penyimpanan perangkat tidak mencukupi untuk mengekstrak arsip ZIP.")
    }

    val existingFiles = dao.listFiles(projectId)
    val existingByPath = existingFiles.associateBy { it.relativePath }.toMutableMap()
    val takenPaths = existingByPath.keys.toMutableSet()
    val pendingUpsert = ArrayList<LocalProjectFileEntity>(32)

    val summary =
      CodebaseIntelEngine.extractZipStream(
        inputStream = inputStream,
        totalArchiveBytes = archiveSizeBytes,
        resolveTargetPath = { normalizedPath ->
          if (normalizedPath !in takenPaths) {
            takenPaths += normalizedPath
            normalizedPath
          } else {
            when (strategy) {
              ZipConflictStrategy.OVERWRITE -> normalizedPath
              ZipConflictStrategy.SKIP -> null
              ZipConflictStrategy.AUTO_RENAME -> {
                val copyPath = buildUniqueCopyPath(normalizedPath, takenPaths)
                if (copyPath != null) takenPaths += copyPath
                copyPath
              }
            }
          }
        },
        onWriteEntry = { resolvedPath, entryStream, maxEntryBytes ->
          val written =
            fileStore.writeFileFromStream(
              projectId = projectId,
              relativePath = resolvedPath,
              inputStream = entryStream,
              maxBytes = maxEntryBytes,
              checkCancelled = checkCancelled,
            )
          if (written != null) {
            val now = System.currentTimeMillis()
            val prev = existingByPath[resolvedPath]
            val entity =
              if (prev != null) {
                prev.copy(
                  language = CodebaseIntelEngine.detectLanguageFromPath(resolvedPath),
                  sizeBytes = written,
                  dirty = false,
                  updatedAt = now,
                )
              } else {
                LocalProjectFileEntity(
                  id = "lf_${UUID.randomUUID().toString().take(12)}",
                  projectId = projectId,
                  relativePath = resolvedPath,
                  language = CodebaseIntelEngine.detectLanguageFromPath(resolvedPath),
                  sizeBytes = written,
                  dirty = false,
                  createdAt = now,
                  updatedAt = now,
                )
              }
            existingByPath[resolvedPath] = entity
            pendingUpsert += entity
            if (pendingUpsert.size >= 25) {
              dao.upsertFiles(pendingUpsert.toList())
              pendingUpsert.clear()
            }
          }
          written
        },
        onProgress = onProgress,
        checkCancelled = checkCancelled,
      )

    if (pendingUpsert.isNotEmpty()) {
      dao.upsertFiles(pendingUpsert.toList())
      pendingUpsert.clear()
    }

    if (summary.totalImportedCount == 0) {
      error("Tidak ada file kode yang valid di dalam arsip ZIP.")
    }

    val project = dao.getProject(projectId)
    if (project != null && project.entryFile.isBlank() && summary.importedPaths.isNotEmpty()) {
      val candidates = summary.importedPaths.map { WorkspaceFileEntry(it, "") }
      val picked = PreviewBundler.pickDefaultEntry(candidates)
      dao.upsertProject(project.copy(entryFile = picked, updatedAt = System.currentTimeMillis()))
    } else {
      touchProjectUpdated(projectId)
    }
    return summary
  }

  suspend fun importZipEntriesIntoProject(
    projectId: String,
    entries: List<WorkspaceFileEntry>,
  ): Result<Int> =
    runCatchingSafe {
      if (entries.isEmpty()) error("Tidak ada entri file yang valid untuk diimpor.")
      var count = 0
      val recordVersions = entries.size <= 50
      for (entry in entries) {
        val existing = dao.getFileByPath(projectId, entry.path)
        if (existing != null) {
          saveFileContent(projectId, existing.id, entry.content, recordVersion = recordVersions).getOrThrow()
        } else {
          saveNewFileInternal(projectId, entry.path, entry.content, summary = "Import ZIP")
          syncSafWriteIfLinked(projectId, entry.path, entry.content)
        }
        count += 1
      }
      touchProjectUpdated(projectId)
      count
    }

  suspend fun exportProjectZip(projectId: String): Result<Uri> {
    val project = dao.getProject(projectId) ?: return Result.failure(Exception("Project lokal tidak ditemukan."))
    val entries = readAllWorkspaceEntries(projectId)
    return fileStore.exportZipAndShare(project.name, entries)
  }

  suspend fun exportProjectZipToUri(projectId: String, uri: Uri): Result<Unit> {
    dao.getProject(projectId) ?: return Result.failure(Exception("Project lokal tidak ditemukan."))
    val entries = readAllWorkspaceEntries(projectId)
    return fileStore.writeZipBytesToUri(uri, entries)
  }

  // -------------------- Android SAF Directory Integration --------------------

  fun hasValidSafPermission(project: LocalProjectEntity?): Boolean {
    if (project == null || project.storageMode != "SAF") return true
    return SafProjectManager.hasPersistedReadWritePermission(fileStore.appContext, project.safTreeUri)
  }

  suspend fun importSafDirectoryAsProject(
    treeUri: Uri,
    ownerUserId: Long = 0L,
    customName: String? = null,
    linkLiveSaf: Boolean = true,
  ): Result<LocalProjectEntity> =
    runCatchingSafe {
      val ctx = fileStore.appContext
      SafProjectManager.takePersistablePermission(ctx, treeUri)
      val scan = SafProjectManager.scanTreeFiles(ctx, treeUri).getOrThrow()
      val entries =
        scan.entries.ifEmpty {
          listOf(
            WorkspaceFileEntry(
              path = "README.md",
              content = "# ${scan.displayName}\n\nFolder SAF kosong yang siap diisi file kode.\n",
            ),
          )
        }
      val now = System.currentTimeMillis()
      val projectId = "loc_${UUID.randomUUID().toString().take(10)}"
      val cleanName = customName?.trim()?.ifBlank { scan.displayName } ?: scan.displayName
      val resolvedEntry = PreviewBundler.pickDefaultEntry(entries)
      val project =
        LocalProjectEntity(
          id = projectId,
          name = cleanName,
          description = "Folder perangkat (SAF): ${scan.displayName}",
          template = "saf",
          entryFile = resolvedEntry,
          createdAt = now,
          updatedAt = now,
          ownerUserId = ownerUserId,
          storageMode = if (linkLiveSaf) "SAF" else "INTERNAL",
          safTreeUri = if (linkLiveSaf) treeUri.toString() else null,
        )
      dao.upsertProject(project)
      for (entry in entries) {
        saveNewFileInternal(projectId, entry.path, entry.content, summary = "Impor SAF")
      }
      project
    }

  suspend fun relinkSafPermission(projectId: String, treeUri: Uri): Result<LocalProjectEntity> =
    runCatchingSafe {
      val current = dao.getProject(projectId) ?: error("Project lokal tidak ditemukan.")
      SafProjectManager.takePersistablePermission(fileStore.appContext, treeUri)
      val updated =
        current.copy(
          storageMode = "SAF",
          safTreeUri = treeUri.toString(),
          updatedAt = System.currentTimeMillis(),
        )
      dao.upsertProject(updated)
      updated
    }

  suspend fun syncProjectFromSaf(projectId: String): Result<Int> =
    runCatchingSafe {
      val project = dao.getProject(projectId) ?: error("Project lokal tidak ditemukan.")
      val uriStr = project.safTreeUri?.takeIf { project.storageMode == "SAF" && it.isNotBlank() }
        ?: error("Project ini tidak terhubung ke folder SAF.")
      val treeUri = Uri.parse(uriStr)
      val scan = SafProjectManager.scanTreeFiles(fileStore.appContext, treeUri).getOrThrow()
      var count = 0
      for (entry in scan.entries) {
        val existing = dao.getFileByPath(projectId, entry.path)
        if (existing != null) {
          fileStore.writeFile(projectId, entry.path, entry.content)
          dao.upsertFile(
            existing.copy(
              sizeBytes = entry.content.toByteArray(Charsets.UTF_8).size.toLong(),
              dirty = false,
              updatedAt = System.currentTimeMillis(),
            ),
          )
        } else {
          saveNewFileInternal(projectId, entry.path, entry.content, summary = "Sync SAF")
        }
        count += 1
      }
      touchProjectUpdated(projectId)
      count
    }

  suspend fun exportProjectToSafTree(
    projectId: String,
    treeUri: Uri,
    strategy: ZipConflictStrategy = ZipConflictStrategy.OVERWRITE,
  ): Result<Int> =
    runCatchingSafe {
      dao.getProject(projectId) ?: error("Project lokal tidak ditemukan.")
      val ctx = fileStore.appContext
      SafProjectManager.takePersistablePermission(ctx, treeUri)
      val entries = readAllWorkspaceEntries(projectId)
      SafProjectManager.exportEntriesToSafTree(ctx, treeUri, entries, strategy).getOrThrow()
    }

  private suspend fun syncSafWriteIfLinked(projectId: String, relativePath: String, content: String) {
    val project = dao.getProject(projectId) ?: return
    val uriStr = project.safTreeUri ?: return
    if (project.storageMode != "SAF") return
    val treeUri = runCatching { Uri.parse(uriStr) }.getOrNull() ?: return
    if (!SafProjectManager.hasPersistedWritePermission(fileStore.appContext, uriStr)) return
    SafProjectManager.writeOrUpdateFile(fileStore.appContext, treeUri, relativePath, content)
  }

  private suspend fun syncSafRenameIfLinked(
    projectId: String,
    oldPath: String,
    newPath: String,
    content: String,
  ) {
    val project = dao.getProject(projectId) ?: return
    val uriStr = project.safTreeUri ?: return
    if (project.storageMode != "SAF") return
    val treeUri = runCatching { Uri.parse(uriStr) }.getOrNull() ?: return
    if (!SafProjectManager.hasPersistedWritePermission(fileStore.appContext, uriStr)) return
    SafProjectManager.renameOrMoveRelativeFile(fileStore.appContext, treeUri, oldPath, newPath, content)
  }

  private suspend fun syncSafDeleteIfLinked(projectId: String, relativePath: String) {
    val project = dao.getProject(projectId) ?: return
    val uriStr = project.safTreeUri ?: return
    if (project.storageMode != "SAF") return
    val treeUri = runCatching { Uri.parse(uriStr) }.getOrNull() ?: return
    if (!SafProjectManager.hasPersistedWritePermission(fileStore.appContext, uriStr)) return
    SafProjectManager.deleteRelativeFile(fileStore.appContext, treeUri, relativePath)
  }

  suspend fun buildLocalIndex(projectId: String): WorkspaceIndexSnapshot {
    val entries = readAllWorkspaceEntries(projectId)
    return CodebaseIntelEngine.buildProjectIndex(entries)
  }

  suspend fun searchLocalProject(projectId: String, query: String): WorkspaceSearchSnapshot {
    val entries = readAllWorkspaceEntries(projectId)
    val index = CodebaseIntelEngine.buildProjectIndex(entries)
    return CodebaseIntelEngine.searchProject(entries, index, query)
  }

  suspend fun pushLocalProjectToCloud(projectId: String): Result<String> {
    if (!networkMonitor.refresh()) {
      return Result.failure(Exception("Sinkronisasi ke Cloud membutuhkan koneksi internet."))
    }
    return try {
      val project = dao.getProject(projectId) ?: error("Project lokal tidak ditemukan.")
      val entries = readAllWorkspaceEntries(projectId)
      val created =
        networkClient.api.createProject(
          CreateProjectRequest(
            name = "${project.name} (Local Sync)",
            description = project.description.ifBlank { "Disinkronkan dari Local Project Android" },
            template = "empty",
          ),
        )
      val cloudId = created.project.id
      for (entry in entries) {
        networkClient.api.createProjectFile(
          projectId = cloudId,
          body = CreateProjectFileRequest(path = entry.path, content = entry.content),
        )
      }
      updateProjectMeta(projectId = projectId, linkedCloudId = cloudId)
      Result.success(cloudId)
    } catch (err: Throwable) {
      if (err is CancellationException) throw err
      Result.failure(Exception(classifyNetworkError(err), err))
    }
  }

  // -------------------- GitHub Workspace Integration (Local + Backend Proxy) --------------------

  private fun githubLinkAdapter() = networkClient.moshi.adapter(GitHubProjectLinkDto::class.java)

  suspend fun readLocalGitHubLink(projectId: String): GitHubProjectLinkDto? {
    val raw = fileStore.readGitHubLinkJson(projectId) ?: return null
    return runCatching { githubLinkAdapter().fromJson(raw) }.getOrNull()
  }

  private suspend fun writeLocalGitHubLink(projectId: String, link: GitHubProjectLinkDto) {
    val normalized = link.copy(projectId = projectId)
    val json = githubLinkAdapter().toJson(normalized)
    fileStore.writeGitHubLinkJson(projectId, json)
  }

  suspend fun unlinkLocalGitHub(projectId: String): Result<Unit> =
    runCatchingSafe {
      fileStore.deleteGitHubLinkJson(projectId)
    }

  suspend fun getGitHubStatus(): Result<GitHubStatusResponse> =
    safeNetworkCall("Memeriksa status GitHub membutuhkan koneksi internet.") {
      networkClient.api.getGitHubStatus()
    }

  suspend fun connectGitHubToken(token: String): Result<GitHubStatusResponse> =
    safeNetworkCall("Menghubungkan akun GitHub membutuhkan koneksi internet.") {
      networkClient.api.connectGitHubToken(GitHubConnectRequest(token = token.trim()))
    }

  suspend fun disconnectGitHub(): Result<GitHubStatusResponse> =
    safeNetworkCall("Memutus akun GitHub membutuhkan koneksi internet.") {
      networkClient.api.disconnectGitHub()
    }

  suspend fun getGitHubOAuthUrl(): Result<GitHubOAuthUrlResponse> =
    safeNetworkCall("Login GitHub membutuhkan koneksi internet.") {
      networkClient.api.getGitHubOAuthUrl(platform = "android")
    }

  suspend fun listGitHubRepos(query: String = "", page: Int = 1): Result<List<GitHubRepoDto>> =
    safeNetworkCall("Mengambil repository GitHub membutuhkan koneksi internet.") {
      networkClient.api.listGitHubRepos(query = query.trim().ifEmpty { null }, page = page).repos
    }

  suspend fun listGitHubBranches(owner: String, repo: String): Result<GitHubBranchesResponse> =
    safeNetworkCall("Mengambil branch GitHub membutuhkan koneksi internet.") {
      networkClient.api.listGitHubBranches(owner = owner.trim(), repo = repo.trim())
    }

  suspend fun linkLocalGitHub(
    projectId: String,
    owner: String,
    repo: String,
    branch: String = "",
  ): Result<GitHubProjectLinkDto> =
    safeNetworkCall("Menautkan repository GitHub membutuhkan koneksi internet.") {
      val cleanOwner = owner.trim()
      val cleanRepo = repo.trim()
      val infoResp = networkClient.api.listGitHubBranches(cleanOwner, cleanRepo)
      val repoInfo = infoResp.repo
      val resolvedDefault = repoInfo?.defaultBranch?.ifBlank { "main" } ?: "main"
      val resolvedBranch = branch.trim().ifEmpty { resolvedDefault }
      val prev = readLocalGitHubLink(projectId)
      val link =
        GitHubProjectLinkDto(
          projectId = projectId,
          owner = repoInfo?.owner?.ifBlank { cleanOwner } ?: cleanOwner,
          repo = repoInfo?.name?.ifBlank { cleanRepo } ?: cleanRepo,
          fullName = repoInfo?.fullName?.ifBlank { "$cleanOwner/$cleanRepo" } ?: "$cleanOwner/$cleanRepo",
          branch = resolvedBranch,
          defaultBranch = resolvedDefault,
          isPrivate = repoInfo?.isPrivate ?: false,
          lastCommitSha = if (prev?.fullName == "$cleanOwner/$cleanRepo") prev.lastCommitSha else "",
          lastSyncedAt = prev?.lastSyncedAt,
          updatedAt = isoNowUtc(),
        )
      writeLocalGitHubLink(projectId, link)
      link
    }

  suspend fun pullGitHubIntoLocalProject(
    projectId: String,
    owner: String? = null,
    repo: String? = null,
    branch: String? = null,
    replaceAll: Boolean = false,
  ): Result<LocalGitHubPullResult> =
    safeNetworkCall("Pull dari GitHub membutuhkan koneksi internet.") {
      dao.getProject(projectId) ?: error("Project lokal tidak ditemukan.")
      val prev = readLocalGitHubLink(projectId)
      val targetOwner = owner?.trim()?.ifEmpty { null } ?: prev?.owner?.ifEmpty { null }
        ?: error("Pilih atau tautkan repository GitHub terlebih dahulu.")
      val targetRepo = repo?.trim()?.ifEmpty { null } ?: prev?.repo?.ifEmpty { null }
        ?: error("Pilih atau tautkan repository GitHub terlebih dahulu.")
      val targetBranch = branch?.trim()?.ifEmpty { null } ?: prev?.branch?.ifEmpty { null }

      val pulled =
        networkClient.api.pullGitHubRepoFiles(
          owner = targetOwner,
          repo = targetRepo,
          body = GitHubRawPullRequest(branch = targetBranch),
        )

      val existingFiles = dao.listFiles(projectId)
      val existingByPath = existingFiles.associateBy { it.relativePath }
      val pulledPaths = pulled.files.mapNotNull { CodebaseIntelEngine.normalizeProjectPath(it.path) }.toSet()

      if (replaceAll) {
        for (ef in existingFiles) {
          if (ef.relativePath !in pulledPaths) {
            dao.deleteFile(ef.id)
            fileStore.deleteFile(projectId, ef.relativePath)
            syncSafDeleteIfLinked(projectId, ef.relativePath)
          }
        }
      }

      var importedCount = 0
      var updatedCount = 0
      for (file in pulled.files) {
        val cleanPath = CodebaseIntelEngine.normalizeProjectPath(file.path) ?: continue
        val existing = existingByPath[cleanPath]
        if (existing != null) {
          saveFileContent(projectId, existing.id, file.content, recordVersion = true).getOrThrow()
          updatedCount += 1
        } else {
          saveNewFileInternal(projectId, cleanPath, file.content, summary = "GitHub Pull (${pulled.fullName}:${pulled.branch})")
          syncSafWriteIfLinked(projectId, cleanPath, file.content)
          importedCount += 1
        }
      }
      touchProjectUpdated(projectId)

      val nowIso = isoNowUtc()
      val link =
        GitHubProjectLinkDto(
          projectId = projectId,
          owner = pulled.owner.ifBlank { targetOwner },
          repo = pulled.repo.ifBlank { targetRepo },
          fullName = pulled.fullName.ifBlank { "$targetOwner/$targetRepo" },
          branch = pulled.branch,
          defaultBranch = pulled.defaultBranch,
          isPrivate = pulled.isPrivate,
          lastCommitSha = pulled.commitSha,
          lastSyncedAt = nowIso,
          updatedAt = nowIso,
        )
      writeLocalGitHubLink(projectId, link)

      LocalGitHubPullResult(
        link = link,
        importedCount = importedCount,
        updatedCount = updatedCount,
        totalFiles = pulled.files.size,
        emptyRepo = pulled.emptyRepo,
      )
    }

  suspend fun pushLocalProjectToGitHub(
    projectId: String,
    owner: String? = null,
    repo: String? = null,
    branch: String? = null,
    message: String = "",
    deleteMissing: Boolean = false,
  ): Result<LocalGitHubPushResult> =
    safeNetworkCall("Push ke GitHub membutuhkan koneksi internet.") {
      val project = dao.getProject(projectId) ?: error("Project lokal tidak ditemukan.")
      val prev = readLocalGitHubLink(projectId)
      val targetOwner = owner?.trim()?.ifEmpty { null } ?: prev?.owner?.ifEmpty { null }
        ?: error("Tautkan project lokal ke repository GitHub terlebih dahulu.")
      val targetRepo = repo?.trim()?.ifEmpty { null } ?: prev?.repo?.ifEmpty { null }
        ?: error("Tautkan project lokal ke repository GitHub terlebih dahulu.")
      val targetBranch = branch?.trim()?.ifEmpty { null } ?: prev?.branch?.ifEmpty { null }

      val entries = readAllWorkspaceEntries(projectId)
      require(entries.isNotEmpty()) { "Project lokal kosong. Tambahkan minimal 1 file sebelum push ke GitHub." }

      val pushed =
        networkClient.api.pushGitHubRepoFiles(
          owner = targetOwner,
          repo = targetRepo,
          body = GitHubRawPushRequest(
            branch = targetBranch,
            message = message.trim().ifEmpty { "Update ${project.name} dari Chat Ocong Android" },
            files = entries.map { GitHubRawPushFileDto(path = it.path, content = it.content) },
            deleteMissing = deleteMissing,
          ),
        )

      val nowIso = isoNowUtc()
      val link =
        GitHubProjectLinkDto(
          projectId = projectId,
          owner = pushed.owner.ifBlank { targetOwner },
          repo = pushed.repo.ifBlank { targetRepo },
          fullName = pushed.fullName.ifBlank { "$targetOwner/$targetRepo" },
          branch = pushed.branch,
          defaultBranch = pushed.defaultBranch,
          isPrivate = pushed.isPrivate,
          lastCommitSha = pushed.commitSha,
          lastSyncedAt = nowIso,
          updatedAt = nowIso,
        )
      writeLocalGitHubLink(projectId, link)

      LocalGitHubPushResult(
        link = link,
        commitSha = pushed.commitSha,
        commitUrl = pushed.commitUrl,
        filesPushed = pushed.filesPushed,
        branch = pushed.branch,
      )
    }

  private suspend fun <T> safeNetworkCall(
    offlineMessage: String,
    block: suspend () -> T,
  ): Result<T> {
    if (!networkMonitor.refresh()) {
      return Result.failure(Exception(offlineMessage))
    }
    return try {
      Result.success(block())
    } catch (err: Throwable) {
      if (err is CancellationException) throw err
      Result.failure(Exception(classifyNetworkError(err), err))
    }
  }

  private fun classifyNetworkError(err: Throwable): String =
    when (val classified = networkClient.classifyError(err)) {
      is com.example.core.network.ApiCallException.HttpError -> classified.message
      is com.example.core.network.ApiCallException.NetworkError -> classified.message
      is com.example.core.network.ApiCallException.RateLimited -> classified.message
      is com.example.core.network.ApiCallException.Blocked -> classified.message
      is com.example.core.network.ApiCallException.SetupRequired -> classified.message
    }

  private fun isoNowUtc(): String =
    java.text.SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss'Z'", java.util.Locale.US).apply {
      timeZone = java.util.TimeZone.getTimeZone("UTC")
    }.format(java.util.Date())

  private inline fun <T> runCatchingSafe(block: () -> T): Result<T> =
    try {
      Result.success(block())
    } catch (e: CancellationException) {
      throw e
    } catch (t: Throwable) {
      Result.failure(t)
    }

  private suspend fun saveNewFileInternal(
    projectId: String,
    relativePath: String,
    content: String,
    summary: String,
  ): LocalProjectFileEntity {
    val size = fileStore.writeFile(projectId, relativePath, content)
    val now = System.currentTimeMillis()
    val entity =
      LocalProjectFileEntity(
        id = "lf_${UUID.randomUUID().toString().take(12)}",
        projectId = projectId,
        relativePath = relativePath,
        language = CodebaseIntelEngine.detectLanguageFromPath(relativePath),
        sizeBytes = size,
        dirty = false,
        createdAt = now,
        updatedAt = now,
      )
    dao.upsertFile(entity)
    dao.insertVersion(
      LocalProjectFileVersionEntity(
        id = "lv_${UUID.randomUUID().toString().take(12)}",
        projectId = projectId,
        fileId = entity.id,
        relativePath = relativePath,
        content = content,
        summary = summary,
        createdAt = now,
      ),
    )
    return entity
  }

  private suspend fun touchProjectUpdated(projectId: String) {
    dao.touchProjectUpdatedAt(projectId, System.currentTimeMillis())
  }
}
