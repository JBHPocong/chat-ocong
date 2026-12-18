package com.example.data.local

import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.StatFs
import android.provider.OpenableColumns
import androidx.core.content.FileProvider
import com.example.core.workspace.CodebaseIntelEngine
import com.example.core.workspace.WorkspaceFileEntry
import java.io.File
import java.io.FileOutputStream
import java.io.InputStream
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

class LocalProjectFileStore(private val context: Context) {
  val appContext: Context
    get() = context

  private val rootDir: File
    get() = File(context.filesDir, "local_projects").apply { mkdirs() }

  private fun projectDir(projectId: String): File {
    val safeId = projectId.replace(Regex("[^a-zA-Z0-9_-]"), "")
    require(safeId.isNotBlank()) { "Project ID tidak valid." }
    return File(rootDir, safeId).apply { mkdirs() }
  }

  private fun resolveSafeFile(projectId: String, relativePath: String): File {
    val norm =
      CodebaseIntelEngine.normalizeProjectPath(relativePath)
        ?: throw IllegalArgumentException("Path file tidak valid: $relativePath")
    val pDir = projectDir(projectId)
    val target = File(pDir, norm)
    val baseCanonical = pDir.canonicalPath
    val targetCanonical = target.canonicalPath
    if (!targetCanonical.startsWith("$baseCanonical${File.separator}") && targetCanonical != baseCanonical) {
      throw SecurityException("Akses path di luar folder project ditolak.")
    }
    return target
  }

  suspend fun writeFile(projectId: String, relativePath: String, content: String): Long =
    withContext(Dispatchers.IO) {
      val file = resolveSafeFile(projectId, relativePath)
      file.parentFile?.mkdirs()
      file.writeText(content, Charsets.UTF_8)
      file.length()
    }

  suspend fun readFile(projectId: String, relativePath: String): String =
    withContext(Dispatchers.IO) {
      val file = resolveSafeFile(projectId, relativePath)
      if (!file.exists()) "" else file.readText(Charsets.UTF_8)
    }

  suspend fun renameFile(projectId: String, oldPath: String, newPath: String): Long =
    withContext(Dispatchers.IO) {
      val content = readFile(projectId, oldPath)
      val size = writeFile(projectId, newPath, content)
      if (oldPath != newPath) {
        deleteFile(projectId, oldPath)
      }
      size
    }

  suspend fun deleteFile(projectId: String, relativePath: String) =
    withContext(Dispatchers.IO) {
      val pDir = projectDir(projectId)
      val file = resolveSafeFile(projectId, relativePath)
      if (file.exists()) {
        file.delete()
      }
      var parent = file.parentFile
      while (parent != null && parent != pDir) {
        val children = parent.listFiles()
        if (children != null && children.isEmpty()) {
          parent.delete()
          parent = parent.parentFile
        } else {
          break
        }
      }
    }

  suspend fun deleteFolder(projectId: String, folderRaw: String): Boolean =
    withContext(Dispatchers.IO) {
      val cleaned = folderRaw.trim().replace('\\', '/').trim('/')
      require(cleaned.isNotEmpty() && !cleaned.contains('\u0000')) {
        "Path folder tidak valid untuk dihapus: $folderRaw"
      }
      val probe =
        CodebaseIntelEngine.normalizeProjectPath("$cleaned/__folder_delete_probe__.txt")
          ?: throw IllegalArgumentException("Path folder tidak valid atau terlarang: $folderRaw")
      val folderNorm = probe.substringBeforeLast('/')
      val pDir = projectDir(projectId)
      val target = File(pDir, folderNorm)
      val baseCanonical = pDir.canonicalPath
      val targetCanonical = target.canonicalPath
      if (!targetCanonical.startsWith("$baseCanonical${File.separator}") || targetCanonical == baseCanonical) {
        throw SecurityException("Akses penghapusan folder di luar project ditolak.")
      }
      val deleted =
        if (target.exists()) {
          if (target.isDirectory) target.deleteRecursively() else target.delete()
        } else {
          true
        }
      var parent = target.parentFile
      while (parent != null && parent != pDir) {
        val children = parent.listFiles()
        if (children != null && children.isEmpty()) {
          parent.delete()
          parent = parent.parentFile
        } else {
          break
        }
      }
      deleted
    }

  fun openInputStream(uri: Uri): InputStream? = context.contentResolver.openInputStream(uri)

  fun resolveUriLength(uri: Uri): Long {
    runCatching {
      context.contentResolver.query(uri, arrayOf(OpenableColumns.SIZE), null, null, null)?.use { cursor ->
        val idx = cursor.getColumnIndex(OpenableColumns.SIZE)
        if (cursor.moveToFirst() && idx >= 0 && !cursor.isNull(idx)) {
          val size = cursor.getLong(idx)
          if (size >= 0L) return size
        }
      }
    }
    runCatching {
      context.contentResolver.openAssetFileDescriptor(uri, "r")?.use { afd ->
        if (afd.length >= 0L) return afd.length
      }
    }
    return -1L
  }

  fun availableInternalStorageBytes(): Long {
    return runCatching {
      val stat = StatFs(rootDir.absolutePath)
      if (stat.blockCountLong <= 0L) Long.MAX_VALUE else stat.availableBytes
    }.getOrDefault(Long.MAX_VALUE)
  }

  suspend fun writeFileFromStream(
    projectId: String,
    relativePath: String,
    inputStream: InputStream,
    maxBytes: Long = CodebaseIntelEngine.MAX_STREAM_SINGLE_FILE_BYTES,
    checkCancelled: () -> Unit = {},
  ): Long? =
    withContext(Dispatchers.IO) {
      val target = resolveSafeFile(projectId, relativePath)
      val parentDir = target.parentFile?.apply { mkdirs() } ?: projectDir(projectId)
      val avail = availableInternalStorageBytes()
      if (avail < 1024L * 1024L) {
        throw IllegalStateException("Penyimpanan perangkat hampir penuh (tersisa ${avail / 1024} KB).")
      }
      val tmpFile = File(parentDir, ".ocong_tmp_${System.nanoTime()}")
      val buffer = ByteArray(64 * 1024)
      var totalWritten = 0L
      var rejectEntry = false
      try {
        FileOutputStream(tmpFile).use { fos ->
          while (true) {
            checkCancelled()
            val read = inputStream.read(buffer)
            if (read < 0) break
            if (read == 0) continue
            if (totalWritten + read > maxBytes) {
              rejectEntry = true
              break
            }
            for (i in 0 until read) {
              if (buffer[i] == 0.toByte()) {
                rejectEntry = true
                break
              }
            }
            if (rejectEntry) break
            fos.write(buffer, 0, read)
            totalWritten += read
          }
          fos.flush()
        }
        if (rejectEntry) {
          tmpFile.delete()
          return@withContext null
        }
        if (target.exists()) {
          target.delete()
        }
        if (!tmpFile.renameTo(target)) {
          tmpFile.copyTo(target, overwrite = true)
          tmpFile.delete()
        }
        totalWritten
      } catch (e: CancellationException) {
        tmpFile.delete()
        throw e
      } catch (t: Throwable) {
        tmpFile.delete()
        throw t
      }
    }

  suspend fun deleteProjectDirectory(projectId: String) =
    withContext(Dispatchers.IO) {
      val safeId = projectId.replace(Regex("[^a-zA-Z0-9_-]"), "")
      if (safeId.isBlank()) return@withContext
      val dir = File(rootDir, safeId)
      if (dir.exists()) {
        dir.deleteRecursively()
      }
      val metaFile = File(metaRootDir, "$safeId.json")
      if (metaFile.exists()) {
        metaFile.delete()
      }
      val githubMetaFile = File(metaRootDir, "${safeId}_github.json")
      if (githubMetaFile.exists()) {
        githubMetaFile.delete()
      }
    }

  private val metaRootDir: File
    get() = File(context.filesDir, "local_project_meta").apply { mkdirs() }

  private fun githubLinkMetaFile(projectId: String): File {
    val safeId = projectId.replace(Regex("[^a-zA-Z0-9_-]"), "")
    require(safeId.isNotBlank()) { "Project ID tidak valid." }
    return File(metaRootDir, "${safeId}_github.json")
  }

  suspend fun readGitHubLinkJson(projectId: String): String? =
    withContext(Dispatchers.IO) {
      val file = githubLinkMetaFile(projectId)
      if (!file.exists()) null else runCatching { file.readText(Charsets.UTF_8) }.getOrNull()
    }

  suspend fun writeGitHubLinkJson(projectId: String, json: String) =
    withContext(Dispatchers.IO) {
      val file = githubLinkMetaFile(projectId)
      file.parentFile?.mkdirs()
      file.writeText(json, Charsets.UTF_8)
    }

  suspend fun deleteGitHubLinkJson(projectId: String) =
    withContext(Dispatchers.IO) {
      val file = githubLinkMetaFile(projectId)
      if (file.exists()) {
        file.delete()
      }
    }

  suspend fun exportZipAndShare(
    projectName: String,
    files: List<WorkspaceFileEntry>,
  ): Result<Uri> =
    withContext(Dispatchers.IO) {
      runCatching {
        val zipBytes = CodebaseIntelEngine.buildZipBytes(files)
        val exportsDir = File(context.cacheDir, "exports").apply { mkdirs() }
        val safeName =
          projectName
            .lowercase()
            .replace(Regex("[^a-z0-9]+"), "-")
            .trim('-')
            .ifBlank { "local-project" }
        val outFile = File(exportsDir, "$safeName.zip")
        outFile.writeBytes(zipBytes)
        val uri =
          FileProvider.getUriForFile(
            context,
            "${context.packageName}.fileprovider",
            outFile,
          )
        val shareIntent =
          Intent(Intent.ACTION_SEND).apply {
            type = "application/zip"
            putExtra(Intent.EXTRA_STREAM, uri)
            putExtra(Intent.EXTRA_SUBJECT, "$projectName (.zip)")
            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
          }
        val chooser =
          Intent.createChooser(shareIntent, "Export Project ZIP").apply {
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
          }
        context.startActivity(chooser)
        uri
      }
    }

  suspend fun readZipBytesFromUri(uri: Uri): Result<ByteArray> =
    withContext(Dispatchers.IO) {
      runCatching {
        context.contentResolver.openInputStream(uri)?.use { stream ->
          CodebaseIntelEngine.readStreamBytesUpToLimit(
            inputStream = stream,
            maxBytes = CodebaseIntelEngine.MAX_ZIP_BYTES,
            overflowMessage = "Ukuran file ZIP melebihi batas 5 MB.",
          )
        } ?: error("Gagal membuka file ZIP.")
      }
    }

  suspend fun writeZipBytesToUri(
    uri: Uri,
    files: List<WorkspaceFileEntry>,
  ): Result<Unit> =
    withContext(Dispatchers.IO) {
      runCatching {
        val zipBytes = CodebaseIntelEngine.buildZipBytes(files)
        context.contentResolver.openOutputStream(uri)?.use { out ->
          out.write(zipBytes)
          out.flush()
        } ?: error("Gagal menulis file ZIP ke lokasi yang dipilih.")
      }
    }

  companion object {
    fun escapeHtml(raw: String): String =
      buildString(raw.length) {
        for (ch in raw) {
          when (ch) {
            '&' -> append("&amp;")
            '<' -> append("&lt;")
            '>' -> append("&gt;")
            '"' -> append("&quot;")
            '\'' -> append("&#39;")
            else -> append(ch)
          }
        }
      }

    fun starterFilesForTemplate(projectName: String, template: String): List<WorkspaceFileEntry> {
      val safeTitle = projectName.ifBlank { "Ocong Project" }
      val htmlTitle = escapeHtml(safeTitle)
      return when (template.lowercase()) {
        "node" ->
          listOf(
            WorkspaceFileEntry(
              path = "package.json",
              content =
                """
                {
                  "name": "${safeTitle.lowercase().replace(Regex("[^a-z0-9-]+"), "-")}",
                  "version": "1.0.0",
                  "type": "module",
                  "scripts": {
                    "start": "node src/index.js"
                  }
                }
                """.trimIndent(),
            ),
            WorkspaceFileEntry(
              path = "src/index.js",
              content =
                """
                // $safeTitle - Starter Node.js
                export function greet(name = "Developer") {
                  return `Halo, ${'$'}{name}! Selamat coding di Chat Ocong.`;
                }

                console.log(greet("Ocong"));
                """.trimIndent(),
            ),
            WorkspaceFileEntry(
              path = "README.md",
              content = "# $safeTitle\n\nProject Node.js lokal offline Chat Ocong.\n",
            ),
          )
        "empty" ->
          listOf(
            WorkspaceFileEntry(
              path = "README.md",
              content = "# $safeTitle\n\nMulai tambahkan file baru lewat tombol + File.\n",
            ),
          )
        else ->
          listOf(
            WorkspaceFileEntry(
              path = "index.html",
              content =
                """
                <!DOCTYPE html>
                <html lang="id">
                <head>
                  <meta charset="UTF-8" />
                  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
                  <title>$htmlTitle</title>
                  <link rel="stylesheet" href="style.css" />
                </head>
                <body>
                  <main class="card">
                    <h1>$htmlTitle</h1>
                    <p>Project web lokal ini berjalan offline di perangkat Android kamu.</p>
                    <button id="btnTest">Tes Interaksi JS</button>
                    <p id="output" class="muted"></p>
                  </main>
                  <script src="app.js"></script>
                </body>
                </html>
                """.trimIndent(),
            ),
            WorkspaceFileEntry(
              path = "style.css",
              content =
                """
                body {
                  margin: 0;
                  min-height: 100vh;
                  display: grid;
                  place-items: center;
                  background: #0f172a;
                  color: #f8fafc;
                  font-family: system-ui, -apple-system, sans-serif;
                  padding: 16px;
                }
                .card {
                  max-width: 420px;
                  width: 100%;
                  padding: 24px;
                  border-radius: 16px;
                  background: #1e293b;
                  border: 1px solid #334155;
                }
                button {
                  margin-top: 12px;
                  padding: 10px 16px;
                  border-radius: 10px;
                  border: none;
                  background: #3b82f6;
                  color: white;
                  font-weight: 600;
                  cursor: pointer;
                }
                .muted { color: #94a3b8; margin-top: 10px; }
                """.trimIndent(),
            ),
            WorkspaceFileEntry(
              path = "app.js",
              content =
                """
                const btn = document.getElementById("btnTest");
                const out = document.getElementById("output");
                let clicks = 0;

                btn?.addEventListener("click", () => {
                  clicks += 1;
                  out.textContent = `Tombol ditekan ${'$'}{clicks}x! Console aktif.`;
                  console.log("Klik ke-" + clicks);
                });
                """.trimIndent(),
            ),
          )
      }
    }
  }
}
