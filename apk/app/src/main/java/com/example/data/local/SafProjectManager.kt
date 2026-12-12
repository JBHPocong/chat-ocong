package com.example.data.local

import android.content.Context
import android.content.Intent
import android.net.Uri
import android.provider.DocumentsContract
import com.example.core.workspace.CodebaseIntelEngine
import com.example.core.workspace.WorkspaceFileEntry
import com.example.ui.workspace.ZipConflictStrategy
import com.example.ui.workspace.resolveZipImportEntries
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

data class SafScanResult(
  val displayName: String,
  val entries: List<WorkspaceFileEntry>,
  val skippedPaths: List<String>,
  val totalBytes: Long,
)

object SafProjectManager {
  private const val MIME_DIR = DocumentsContract.Document.MIME_TYPE_DIR

  fun takePersistablePermission(context: Context, treeUri: Uri): Boolean {
    val flags = Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_WRITE_URI_PERMISSION
    return runCatching {
      context.contentResolver.takePersistableUriPermission(treeUri, flags)
      true
    }.getOrElse {
      runCatching {
        context.contentResolver.takePersistableUriPermission(treeUri, Intent.FLAG_GRANT_READ_URI_PERMISSION)
        true
      }.getOrDefault(false)
    }
  }

  fun hasPersistedReadWritePermission(context: Context, treeUriString: String?): Boolean {
    if (treeUriString.isNullOrBlank()) return false
    val targetUri = runCatching { Uri.parse(treeUriString) }.getOrNull() ?: return false
    val perms =
      runCatching { context.contentResolver.persistedUriPermissions }.getOrNull()
        ?: return false
    return perms.any { p ->
      p.uri == targetUri && p.isReadPermission
    }
  }

  fun hasPersistedWritePermission(context: Context, treeUriString: String?): Boolean {
    if (treeUriString.isNullOrBlank()) return false
    val targetUri = runCatching { Uri.parse(treeUriString) }.getOrNull() ?: return false
    val perms =
      runCatching { context.contentResolver.persistedUriPermissions }.getOrNull()
        ?: return false
    return perms.any { p ->
      p.uri == targetUri && p.isReadPermission && p.isWritePermission
    }
  }

  fun resolveTreeDisplayName(context: Context, treeUri: Uri): String {
    val treeDocId =
      runCatching { DocumentsContract.getTreeDocumentId(treeUri) }.getOrNull()
        ?: return treeUri.lastPathSegment?.substringAfterLast(':')?.ifBlank { "Folder SAF" } ?: "Folder SAF"
    val docUri = DocumentsContract.buildDocumentUriUsingTree(treeUri, treeDocId)
    val queried =
      runCatching {
        context.contentResolver.query(
          docUri,
          arrayOf(DocumentsContract.Document.COLUMN_DISPLAY_NAME),
          null,
          null,
          null,
        )?.use { cursor ->
          if (cursor.moveToFirst()) cursor.getString(0) else null
        }
      }.getOrNull()
    return queried?.takeIf { it.isNotBlank() }
      ?: treeDocId.substringAfterLast(':').substringAfterLast('/').ifBlank { "Folder SAF" }
  }

  suspend fun scanTreeFiles(context: Context, treeUri: Uri): Result<SafScanResult> =
    withContext(Dispatchers.IO) {
      try {
        val treeDocId = DocumentsContract.getTreeDocumentId(treeUri)
        val rootDisplayName = resolveTreeDisplayName(context, treeUri)
        val entries = mutableListOf<WorkspaceFileEntry>()
        val skipped = mutableListOf<String>()
        var totalBytes = 0L

        fun walk(parentDocId: String, prefix: String) {
          if (entries.size >= CodebaseIntelEngine.MAX_FILES_PER_PROJECT) return
          val childrenUri = DocumentsContract.buildChildDocumentsUriUsingTree(treeUri, parentDocId)
          val children = mutableListOf<Triple<String, String, Pair<String?, Long>>>()
          context.contentResolver.query(
            childrenUri,
            arrayOf(
              DocumentsContract.Document.COLUMN_DOCUMENT_ID,
              DocumentsContract.Document.COLUMN_DISPLAY_NAME,
              DocumentsContract.Document.COLUMN_MIME_TYPE,
              DocumentsContract.Document.COLUMN_SIZE,
            ),
            null,
            null,
            null,
          )?.use { cursor ->
            val idCol = cursor.getColumnIndex(DocumentsContract.Document.COLUMN_DOCUMENT_ID)
            val nameCol = cursor.getColumnIndex(DocumentsContract.Document.COLUMN_DISPLAY_NAME)
            val mimeCol = cursor.getColumnIndex(DocumentsContract.Document.COLUMN_MIME_TYPE)
            val sizeCol = cursor.getColumnIndex(DocumentsContract.Document.COLUMN_SIZE)
            while (cursor.moveToNext()) {
              val docId = if (idCol >= 0) cursor.getString(idCol).orEmpty() else ""
              val name = if (nameCol >= 0) cursor.getString(nameCol).orEmpty() else ""
              val mime = if (mimeCol >= 0) cursor.getString(mimeCol) else null
              val size = if (sizeCol >= 0 && !cursor.isNull(sizeCol)) cursor.getLong(sizeCol) else 0L
              if (docId.isNotBlank() && name.isNotBlank()) {
                children += Triple(docId, name, mime to size)
              }
            }
          }

          for ((docId, name, meta) in children.sortedBy { it.second.lowercase() }) {
            if (entries.size >= CodebaseIntelEngine.MAX_FILES_PER_PROJECT) {
              skipped += if (prefix.isEmpty()) name else "$prefix/$name"
              continue
            }
            val (mime, size) = meta
            val relPath = if (prefix.isEmpty()) name else "$prefix/$name"
            if (mime == MIME_DIR) {
              val lowerSeg = name.lowercase()
              if (lowerSeg in setOf(".git", "node_modules", "dist", "build", ".next", "__pycache__", ".venv", "vendor", "target")) {
                skipped += "$relPath/"
              } else {
                walk(docId, relPath)
              }
            } else {
              val normalized = CodebaseIntelEngine.normalizeProjectPath(relPath)
              if (normalized == null) {
                skipped += relPath
                continue
              }
              if (size > CodebaseIntelEngine.MAX_FILE_BYTES) {
                skipped += relPath
                continue
              }
              val docUri = DocumentsContract.buildDocumentUriUsingTree(treeUri, docId)
              val rawBytes =
                context.contentResolver.openInputStream(docUri)?.use { stream ->
                  runCatching {
                    CodebaseIntelEngine.readStreamBytesUpToLimit(
                      inputStream = stream,
                      maxBytes = CodebaseIntelEngine.MAX_FILE_BYTES,
                      overflowMessage = "File melebihi batas 512 KB",
                    )
                  }.getOrNull()
                }
              if (rawBytes == null) {
                skipped += relPath
                continue
              }
              if (totalBytes + rawBytes.size > CodebaseIntelEngine.MAX_TOTAL_EXTRACTED_ZIP_BYTES) {
                skipped += relPath
                continue
              }
              if (rawBytes.any { it == 0.toByte() }) {
                skipped += relPath
                continue
              }
              val text = rawBytes.toString(Charsets.UTF_8)
              totalBytes += rawBytes.size.toLong()
              entries +=
                WorkspaceFileEntry(
                  path = normalized,
                  content = text,
                  language = CodebaseIntelEngine.detectLanguageFromPath(normalized),
                )
            }
          }
        }

        walk(treeDocId, "")
        Result.success(
          SafScanResult(
            displayName = rootDisplayName,
            entries = entries,
            skippedPaths = skipped,
            totalBytes = totalBytes,
          ),
        )
      } catch (e: CancellationException) {
        throw e
      } catch (t: Throwable) {
        Result.failure(Exception(t.message ?: "Gagal membaca folder perangkat (SAF).", t))
      }
    }

  suspend fun writeOrUpdateFile(
    context: Context,
    treeUri: Uri,
    relativePath: String,
    content: String,
  ): Result<Long> =
    withContext(Dispatchers.IO) {
      try {
        val norm =
          CodebaseIntelEngine.normalizeProjectPath(relativePath)
            ?: error("Path tidak valid untuk SAF: $relativePath")
        val segments = norm.split('/')
        val fileName = segments.last()
        var currentDirDocId = DocumentsContract.getTreeDocumentId(treeUri)
        for (i in 0 until segments.lastIndex) {
          currentDirDocId = findOrCreateChildDirectory(context, treeUri, currentDirDocId, segments[i])
            ?: error("Gagal membuat folder SAF: ${segments[i]}")
        }
        val existingDocId = findChildByName(context, treeUri, currentDirDocId, fileName)?.first
        val targetDocUri =
          if (existingDocId != null) {
            DocumentsContract.buildDocumentUriUsingTree(treeUri, existingDocId)
          } else {
            val parentUri = DocumentsContract.buildDocumentUriUsingTree(treeUri, currentDirDocId)
            val mime = guessMimeType(fileName)
            DocumentsContract.createDocument(context.contentResolver, parentUri, mime, fileName)
              ?: error("Gagal membuat dokumen SAF: $norm")
          }
        val bytes = content.toByteArray(Charsets.UTF_8)
        context.contentResolver.openOutputStream(targetDocUri, "wt")?.use { out ->
          out.write(bytes)
          out.flush()
        } ?: error("Tidak dapat menulis ke dokumen SAF: $norm")
        Result.success(bytes.size.toLong())
      } catch (e: CancellationException) {
        throw e
      } catch (t: Throwable) {
        Result.failure(Exception(t.message ?: "Gagal menyimpan file ke SAF.", t))
      }
    }

  suspend fun deleteRelativeFile(
    context: Context,
    treeUri: Uri,
    relativePath: String,
  ): Result<Unit> =
    withContext(Dispatchers.IO) {
      try {
        val norm = CodebaseIntelEngine.normalizeProjectPath(relativePath) ?: return@withContext Result.success(Unit)
        val targetDocId = resolveDocIdForPath(context, treeUri, norm) ?: return@withContext Result.success(Unit)
        val docUri = DocumentsContract.buildDocumentUriUsingTree(treeUri, targetDocId)
        val deleted = DocumentsContract.deleteDocument(context.contentResolver, docUri)
        if (!deleted) error("Penyedia penyimpanan menolak menghapus $norm di SAF.")
        Result.success(Unit)
      } catch (e: CancellationException) {
        throw e
      } catch (t: Throwable) {
        Result.failure(Exception(t.message ?: "Gagal menghapus file di SAF.", t))
      }
    }

  suspend fun deleteRelativeFolder(
    context: Context,
    treeUri: Uri,
    folderPath: String,
  ): Result<Unit> =
    withContext(Dispatchers.IO) {
      try {
        if (!hasPersistedWritePermission(context, treeUri.toString())) {
          error("Izin tulis folder perangkat (SAF) tidak aktif. Hubungkan ulang folder SAF.")
        }
        val cleaned = folderPath.trim().replace('\\', '/').trim('/')
        val probe =
          CodebaseIntelEngine.normalizeProjectPath("$cleaned/__folder_delete_probe__.txt")
            ?: error("Path folder SAF tidak valid: $folderPath")
        val folderNorm = probe.substringBeforeLast('/')
        val segments = folderNorm.split('/')
        var currentDocId = DocumentsContract.getTreeDocumentId(treeUri)
        var targetIsDir = true
        for (i in segments.indices) {
          val match = findChildByName(context, treeUri, currentDocId, segments[i])
            ?: return@withContext Result.success(Unit)
          if (i < segments.lastIndex && !match.second) {
            return@withContext Result.success(Unit)
          }
          currentDocId = match.first
          targetIsDir = match.second
        }
        if (!targetIsDir) {
          error("Target '$folderNorm' di folder SAF adalah file, bukan folder.")
        }
        deleteDocumentRecursive(context, treeUri, currentDocId, folderNorm)
        Result.success(Unit)
      } catch (e: CancellationException) {
        throw e
      } catch (t: Throwable) {
        Result.failure(Exception(t.message ?: "Gagal menghapus folder di SAF.", t))
      }
    }

  private fun deleteDocumentRecursive(
    context: Context,
    treeUri: Uri,
    docId: String,
    displayPath: String,
  ) {
    val childrenUri = DocumentsContract.buildChildDocumentsUriUsingTree(treeUri, docId)
    val children = mutableListOf<Triple<String, String, Boolean>>()
    context.contentResolver.query(
      childrenUri,
      arrayOf(
        DocumentsContract.Document.COLUMN_DOCUMENT_ID,
        DocumentsContract.Document.COLUMN_DISPLAY_NAME,
        DocumentsContract.Document.COLUMN_MIME_TYPE,
      ),
      null,
      null,
      null,
    )?.use { cursor ->
      val idCol = cursor.getColumnIndex(DocumentsContract.Document.COLUMN_DOCUMENT_ID)
      val nameCol = cursor.getColumnIndex(DocumentsContract.Document.COLUMN_DISPLAY_NAME)
      val mimeCol = cursor.getColumnIndex(DocumentsContract.Document.COLUMN_MIME_TYPE)
      while (cursor.moveToNext()) {
        val childId = if (idCol >= 0) cursor.getString(idCol).orEmpty() else ""
        val childName = if (nameCol >= 0) cursor.getString(nameCol).orEmpty() else ""
        val mime = if (mimeCol >= 0) cursor.getString(mimeCol) else null
        if (childId.isNotBlank()) {
          children += Triple(childId, childName.ifBlank { childId }, mime == MIME_DIR)
        }
      }
    }
    for ((childId, childName, isDir) in children) {
      if (isDir) {
        deleteDocumentRecursive(context, treeUri, childId, "$displayPath/$childName")
      } else {
        deleteSingleDocumentChecked(context, treeUri, childId, "$displayPath/$childName")
      }
    }
    deleteSingleDocumentChecked(context, treeUri, docId, displayPath)
  }

  private fun deleteSingleDocumentChecked(
    context: Context,
    treeUri: Uri,
    docId: String,
    displayPath: String,
  ) {
    val docUri = DocumentsContract.buildDocumentUriUsingTree(treeUri, docId)
    context.contentResolver.query(
      docUri,
      arrayOf(DocumentsContract.Document.COLUMN_FLAGS),
      null,
      null,
      null,
    )?.use { cursor ->
      val flagsCol = cursor.getColumnIndex(DocumentsContract.Document.COLUMN_FLAGS)
      if (cursor.moveToFirst() && flagsCol >= 0 && !cursor.isNull(flagsCol)) {
        val flags = cursor.getInt(flagsCol)
        if ((flags and DocumentsContract.Document.FLAG_SUPPORTS_DELETE) == 0) {
          error("Penyedia penyimpanan SAF tidak mengizinkan penghapusan '$displayPath'.")
        }
      }
    }
    val ok = DocumentsContract.deleteDocument(context.contentResolver, docUri)
    if (!ok) {
      error("Gagal menghapus '$displayPath' di penyimpanan perangkat (SAF).")
    }
  }

  suspend fun renameOrMoveRelativeFile(
    context: Context,
    treeUri: Uri,
    oldPath: String,
    newPath: String,
    content: String,
  ): Result<Long> =
    withContext(Dispatchers.IO) {
      try {
        val written = writeOrUpdateFile(context, treeUri, newPath, content).getOrThrow()
        if (oldPath != newPath) {
          deleteRelativeFile(context, treeUri, oldPath)
        }
        Result.success(written)
      } catch (e: CancellationException) {
        throw e
      } catch (t: Throwable) {
        Result.failure(Exception(t.message ?: "Gagal memindahkan/mengubah nama file di SAF.", t))
      }
    }

  suspend fun exportEntriesToSafTree(
    context: Context,
    treeUri: Uri,
    entries: List<WorkspaceFileEntry>,
    strategy: ZipConflictStrategy = ZipConflictStrategy.OVERWRITE,
  ): Result<Int> =
    withContext(Dispatchers.IO) {
      try {
        val existingScan = scanTreeFiles(context, treeUri).getOrNull()
        val existingPaths = existingScan?.entries?.map { it.path }?.toSet().orEmpty()
        val toWrite = resolveZipImportEntries(entries, existingPaths, strategy)
        var writtenCount = 0
        for (entry in toWrite) {
          writeOrUpdateFile(context, treeUri, entry.path, entry.content).getOrThrow()
          writtenCount += 1
        }
        Result.success(writtenCount)
      } catch (e: CancellationException) {
        throw e
      } catch (t: Throwable) {
        Result.failure(Exception(t.message ?: "Gagal mengekspor project ke folder SAF.", t))
      }
    }

  private fun findChildByName(
    context: Context,
    treeUri: Uri,
    parentDocId: String,
    targetName: String,
  ): Pair<String, Boolean>? {
    val childrenUri = DocumentsContract.buildChildDocumentsUriUsingTree(treeUri, parentDocId)
    return context.contentResolver.query(
      childrenUri,
      arrayOf(
        DocumentsContract.Document.COLUMN_DOCUMENT_ID,
        DocumentsContract.Document.COLUMN_DISPLAY_NAME,
        DocumentsContract.Document.COLUMN_MIME_TYPE,
      ),
      null,
      null,
      null,
    )?.use { cursor ->
      val idCol = cursor.getColumnIndex(DocumentsContract.Document.COLUMN_DOCUMENT_ID)
      val nameCol = cursor.getColumnIndex(DocumentsContract.Document.COLUMN_DISPLAY_NAME)
      val mimeCol = cursor.getColumnIndex(DocumentsContract.Document.COLUMN_MIME_TYPE)
      while (cursor.moveToNext()) {
        val name = if (nameCol >= 0) cursor.getString(nameCol).orEmpty() else ""
        if (name == targetName) {
          val id = if (idCol >= 0) cursor.getString(idCol).orEmpty() else ""
          val mime = if (mimeCol >= 0) cursor.getString(mimeCol) else null
          if (id.isNotBlank()) return@use id to (mime == MIME_DIR)
        }
      }
      null
    }
  }

  private fun findOrCreateChildDirectory(
    context: Context,
    treeUri: Uri,
    parentDocId: String,
    dirName: String,
  ): String? {
    val existing = findChildByName(context, treeUri, parentDocId, dirName)
    if (existing != null && existing.second) return existing.first
    val parentUri = DocumentsContract.buildDocumentUriUsingTree(treeUri, parentDocId)
    val createdUri =
      DocumentsContract.createDocument(context.contentResolver, parentUri, MIME_DIR, dirName)
        ?: return null
    return runCatching { DocumentsContract.getDocumentId(createdUri) }.getOrNull()
  }

  private fun resolveDocIdForPath(
    context: Context,
    treeUri: Uri,
    relativePath: String,
  ): String? {
    val segments = relativePath.split('/')
    var currentDocId = DocumentsContract.getTreeDocumentId(treeUri)
    for (i in segments.indices) {
      val match = findChildByName(context, treeUri, currentDocId, segments[i]) ?: return null
      if (i < segments.lastIndex && !match.second) return null
      currentDocId = match.first
    }
    return currentDocId
  }

  private fun guessMimeType(fileName: String): String {
    return when (fileName.substringAfterLast('.', "").lowercase()) {
      "html", "htm" -> "text/html"
      "css", "scss", "sass" -> "text/css"
      "js", "mjs", "cjs" -> "application/javascript"
      "json" -> "application/json"
      "xml" -> "application/xml"
      "svg" -> "image/svg+xml"
      "md", "markdown", "txt", "kt", "kts", "java", "py", "php", "ts", "tsx", "jsx", "yaml", "yml" -> "text/plain"
      else -> "text/plain"
    }
  }
}
