package com.example.core.workspace

import com.example.core.network.ApiConfig
import java.io.ByteArrayInputStream
import java.io.ByteArrayOutputStream
import java.io.EOFException
import java.io.FilterInputStream
import java.io.InputStream
import java.io.PushbackInputStream
import java.util.zip.ZipEntry
import java.util.zip.ZipException
import java.util.zip.ZipInputStream
import java.util.zip.ZipOutputStream

data class WorkspaceSymbolInfo(
  val name: String,
  val kind: String,
  val file: String,
  val line: Int,
  val exported: Boolean,
)

data class WorkspaceFileMeta(
  val path: String,
  val language: String,
  val lines: Int,
  val sizeBytes: Long,
  val symbols: List<WorkspaceSymbolInfo>,
  val imports: List<String>,
)

data class WorkspaceRelationInfo(
  val from: String,
  val to: String,
  val importSpecifier: String,
)

data class WorkspaceDepInfo(
  val name: String,
  val version: String,
  val source: String,
)

data class WorkspaceContentMatch(
  val path: String,
  val line: Int,
  val preview: String,
)

data class WorkspaceIndexSnapshot(
  val totalFiles: Int,
  val totalSymbols: Int,
  val files: List<WorkspaceFileMeta>,
  val symbols: List<WorkspaceSymbolInfo>,
  val dependencies: List<WorkspaceDepInfo>,
  val relationships: List<WorkspaceRelationInfo>,
)

data class WorkspaceSearchSnapshot(
  val files: List<WorkspaceFileMeta>,
  val symbols: List<WorkspaceSymbolInfo>,
  val matches: List<WorkspaceContentMatch>,
)

data class WorkspaceFileEntry(
  val path: String,
  val content: String,
  val language: String = CodebaseIntelEngine.detectLanguageFromPath(path),
)

data class ZipImportProgress(
  val phase: String,
  val bytesProcessed: Long,
  val totalBytes: Long,
  val filesProcessed: Int,
  val currentEntryName: String,
)

data class ZipStreamExtractSummary(
  val importedPaths: List<String>,
  val skippedPaths: List<String>,
  val totalImportedCount: Int,
  val totalSkippedCount: Int,
  val totalExtractedBytes: Long,
  val archiveBytesRead: Long,
)

data class ZipImportPreviewReport(
  val validEntries: List<WorkspaceFileEntry>,
  val skippedPaths: List<String>,
  val conflictPaths: List<String>,
  val totalBytes: Long,
  val totalValidCount: Int = validEntries.size,
  val totalConflictCount: Int = conflictPaths.size,
  val totalSkippedCount: Int = skippedPaths.size,
  val archiveSizeBytes: Long = totalBytes,
  val sampleValidPaths: List<String> = validEntries.take(25).map { it.path },
)

object CodebaseIntelEngine {
  const val MAX_FILE_BYTES = 512 * 1024
  const val MAX_FILES_PER_PROJECT = 120
  const val MAX_ZIP_BYTES = 5 * 1024 * 1024
  const val MAX_TOTAL_EXTRACTED_ZIP_BYTES = 10 * 1024 * 1024L

  const val MAX_STREAM_ZIP_BYTES = ApiConfig.MAX_LOCAL_ZIP_STREAM_BYTES
  const val MAX_STREAM_FILES_PER_PROJECT = 10_000
  const val MAX_STREAM_EXTRACTED_TOTAL_BYTES = 2L * 1024L * 1024L * 1024L
  const val MAX_STREAM_SINGLE_FILE_BYTES = 2L * 1024L * 1024L
  const val ZIP_BOMB_RATIO_THRESHOLD = 100L
  private const val ZIP_BOMB_MIN_DECOMPRESSED_BYTES = 50L * 1024L * 1024L
  private const val STREAM_BUFFER_BYTES = 64 * 1024

  val ALLOWED_EXTENSIONS =
    setOf(
      "html", "htm", "css", "scss", "sass", "js", "mjs", "cjs", "jsx", "ts", "mts", "cts", "tsx",
      "vue", "svelte", "json", "md", "markdown", "txt", "csv", "xml", "svg", "py", "php",
      "c", "h", "cpp", "hpp", "cc", "cxx", "java", "cs", "kt", "kts", "dart",
      "go", "rs", "rb", "lua", "swift", "sql", "yaml", "yml", "toml", "sh", "bash", "zsh",
      "log", "ini", "conf", "env", "properties",
    )

  private val ALLOWED_SPECIAL_FILENAMES =
    setOf("dockerfile", "makefile", "readme", "license", ".gitignore", ".env.example", ".prettierrc", ".eslintrc")

  private val FORBIDDEN_SEGMENTS =
    setOf(".git", "node_modules", "dist", "build", ".next", ".nuxt", "__pycache__", ".venv", "vendor", "target")

  fun normalizeProjectPath(rawPath: String?): String? {
    var p = rawPath.orEmpty().trim()
    if (p.isEmpty() || p.contains('\u0000') || p.contains('\\')) return null
    if (p.any { it.code < 0x20 || it.code == 0x7f }) return null
    if (p.startsWith("/") || p.endsWith("/")) return null
    p = p.replace(Regex("/+"), "/")
    if (p.length > 180) return null

    val segments = p.split('/')
    if (segments.isEmpty() || segments.size > 8) return null
    for (seg in segments) {
      if (seg.isEmpty() || seg == "." || seg == ".." || seg.contains("..")) return null
      if (seg.lowercase() in FORBIDDEN_SEGMENTS) return null
      if (seg.lowercase().startsWith(".env") && seg.lowercase() != ".env.example") return null
    }

    val filename = segments.last()
    val lowerName = filename.lowercase()
    if (lowerName in ALLOWED_SPECIAL_FILENAMES) return segments.joinToString("/")

    val dotIdx = filename.lastIndexOf('.')
    if (dotIdx <= 0 || dotIdx == filename.length - 1) return null
    val ext = filename.substring(dotIdx + 1).lowercase()
    if (ext !in ALLOWED_EXTENSIONS) return null
    return segments.joinToString("/")
  }

  fun detectLanguageFromPath(filePath: String): String {
    val base = filePath.lowercase().substringAfterLast('/')
    if (base == "dockerfile" || base.startsWith("dockerfile.")) return "dockerfile"
    if (base == "makefile") return "makefile"
    val ext = base.substringAfterLast('.', "")
    return when (ext) {
      "js", "mjs", "cjs" -> "javascript"
      "jsx" -> "jsx"
      "ts", "mts", "cts" -> "typescript"
      "tsx" -> "tsx"
      "html", "htm", "vue", "svelte" -> "html"
      "xml", "svg" -> "xml"
      "css", "scss", "sass" -> "css"
      "json" -> "json"
      "md", "markdown" -> "markdown"
      "py" -> "python"
      "php" -> "php"
      "c", "h" -> "c"
      "cpp", "hpp", "cc", "cxx" -> "cpp"
      "java" -> "java"
      "cs" -> "csharp"
      "kt", "kts" -> "kotlin"
      "dart" -> "dart"
      "go" -> "go"
      "rs" -> "rust"
      "rb" -> "ruby"
      "lua" -> "lua"
      "swift" -> "swift"
      "sql" -> "sql"
      "yaml", "yml" -> "yaml"
      "toml" -> "toml"
      "sh", "bash", "zsh" -> "bash"
      "ini", "conf", "env", "properties" -> "ini"
      else -> "plaintext"
    }
  }

  fun extractFileMetadata(file: WorkspaceFileEntry): WorkspaceFileMeta {
    val content = file.content
    val lang = file.language.ifBlank { detectLanguageFromPath(file.path) }
    val lines = content.split('\n')
    val symbols = mutableListOf<WorkspaceSymbolInfo>()
    val imports = linkedSetOf<String>()

    val fnJsRe = Regex("""^(export\s+(?:default\s+)?)?(?:async\s+)?function\*?\s+([A-Za-z_$][A-Za-z0-9_$]*)\s*\(""")
    val clsJsRe = Regex("""^(export\s+(?:default\s+)?)?(?:abstract\s+)?class\s+([A-Za-z_$][A-Za-z0-9_$]*)""")
    val constArrowRe = Regex("""^(export\s+)?(?:const|let|var)\s+([A-Za-z_$][A-Za-z0-9_$]*)\s*=\s*(?:async\s*)?(?:\([^)]*\)|[A-Za-z_$][A-Za-z0-9_$]*)\s*=>""")
    val importRe = Regex("""(?:import|export)\s+(?:[\s\S]*?\s+from\s+)?['"]([^'"]+)['"]""")
    val htmlSrcRe = Regex("""<(?:script|link)\b[^>]*(?:src|href)=['"]([^'"]+)['"]""", RegexOption.IGNORE_CASE)
    val pyDefRe = Regex("""^(?:async\s+)?def\s+([A-Za-z_][A-Za-z0-9_]*)\s*\(""")
    val pyClsRe = Regex("""^class\s+([A-Za-z_][A-Za-z0-9_]*)""")
    val phpFnRe = Regex("""^(?:(?:public|protected|private|static|final)\s+)*function\s+&?\s*([A-Za-z_][A-Za-z0-9_]*)\s*\(""")
    val ktFnRe = Regex("""^(?:(?:public|private|internal|override|suspend)\s+)*fun\s+([A-Za-z_][A-Za-z0-9_]*)\s*\(""")
    val jvmTypeRe = Regex("""^(?:(?:public|private|protected|internal|abstract|final|sealed|data|open)\s+)*(?:class|interface|enum|object)\s+([A-Za-z_][A-Za-z0-9_]*)""")

    if (lang in setOf("javascript", "jsx", "typescript", "tsx")) {
      importRe.findAll(content).forEach { m -> imports += m.groupValues[1] }
    }

    lines.forEachIndexed { idx, rawLine ->
      val ln = idx + 1
      val trimmed = rawLine.trim()
      if (trimmed.isEmpty()) return@forEachIndexed
      when (lang) {
        "javascript", "jsx", "typescript", "tsx" -> {
          fnJsRe.find(trimmed)?.let { m ->
            symbols += WorkspaceSymbolInfo(m.groupValues[2], "function", file.path, ln, m.groupValues[1].isNotBlank())
          }
          clsJsRe.find(trimmed)?.let { m ->
            symbols += WorkspaceSymbolInfo(m.groupValues[2], "class", file.path, ln, m.groupValues[1].isNotBlank())
          }
          constArrowRe.find(trimmed)?.let { m ->
            symbols += WorkspaceSymbolInfo(m.groupValues[2], "function", file.path, ln, m.groupValues[1].isNotBlank())
          }
        }
        "html" -> {
          htmlSrcRe.findAll(trimmed).forEach { m -> imports += m.groupValues[1] }
        }
        "python" -> {
          pyDefRe.find(trimmed)?.let { m ->
            val name = m.groupValues[1]
            symbols += WorkspaceSymbolInfo(name, "function", file.path, ln, !name.startsWith("_"))
          }
          pyClsRe.find(trimmed)?.let { m ->
            symbols += WorkspaceSymbolInfo(m.groupValues[1], "class", file.path, ln, true)
          }
        }
        "php" -> {
          phpFnRe.find(trimmed)?.let { m ->
            symbols += WorkspaceSymbolInfo(m.groupValues[1], "function", file.path, ln, !trimmed.startsWith("private"))
          }
          jvmTypeRe.find(trimmed)?.let { m ->
            symbols += WorkspaceSymbolInfo(m.groupValues[1], "class", file.path, ln, true)
          }
        }
        "kotlin", "java", "csharp", "dart" -> {
          ktFnRe.find(trimmed)?.let { m ->
            symbols += WorkspaceSymbolInfo(m.groupValues[1], "function", file.path, ln, !trimmed.startsWith("private"))
          }
          jvmTypeRe.find(trimmed)?.let { m ->
            symbols += WorkspaceSymbolInfo(m.groupValues[1], "class", file.path, ln, !trimmed.startsWith("private"))
          }
        }
      }
    }

    return WorkspaceFileMeta(
      path = file.path,
      language = lang,
      lines = lines.size,
      sizeBytes = content.toByteArray(Charsets.UTF_8).size.toLong(),
      symbols = symbols.take(80),
      imports = imports.take(40),
    )
  }

  fun buildProjectIndex(files: List<WorkspaceFileEntry>): WorkspaceIndexSnapshot {
    val filePaths = files.map { it.path }.toSet()
    val metaList = files.map(::extractFileMetadata)
    val allSymbols = metaList.flatMap { it.symbols }
    val deps = mutableListOf<WorkspaceDepInfo>()
    val depSeen = mutableSetOf<String>()
    val relations = mutableListOf<WorkspaceRelationInfo>()

    fun addDep(name: String, version: String, source: String) {
      val key = "$source:$name"
      if (depSeen.add(key)) deps += WorkspaceDepInfo(name, version.ifBlank { "*" }, source)
    }

    for (meta in metaList) {
      for (imp in meta.imports) {
        if (imp.startsWith("http://", true) || imp.startsWith("https://", true)) {
          addDep(imp, "cdn", meta.path)
          continue
        }
        val resolved =
          if (imp.startsWith("./") || imp.startsWith("../")) resolveRelativeImport(meta.path, imp)
          else imp.trimStart('/').substringBefore('?').substringBefore('#')
        val candidates =
          listOf(resolved, "$resolved.js", "$resolved.ts", "$resolved.css", "$resolved.php")
        val target = candidates.firstOrNull { it in filePaths }
        if (target != null && target != meta.path) {
          relations += WorkspaceRelationInfo(meta.path, target, imp)
        }
      }
    }

    val pkgEntry = files.firstOrNull { it.path.equals("package.json", ignoreCase = true) }
    if (pkgEntry != null) {
      runCatching {
        val obj = org.json.JSONObject(pkgEntry.content)
        for (section in listOf("dependencies", "devDependencies")) {
          val depObj = obj.optJSONObject(section) ?: continue
          val keys = depObj.keys()
          while (keys.hasNext()) {
            val depName = keys.next()
            val depVer = depObj.optString(depName, "*")
            addDep(depName, depVer, "package.json")
          }
        }
      }
    }

    return WorkspaceIndexSnapshot(
      totalFiles = metaList.size,
      totalSymbols = allSymbols.size,
      files = metaList,
      symbols = allSymbols.take(400),
      dependencies = deps.take(100),
      relationships = relations.take(200),
    )
  }

  fun searchProject(
    files: List<WorkspaceFileEntry>,
    index: WorkspaceIndexSnapshot,
    query: String,
  ): WorkspaceSearchSnapshot {
    val q = query.trim().lowercase()
    if (q.isEmpty()) {
      return WorkspaceSearchSnapshot(
        files = index.files.take(40),
        symbols = index.symbols.take(40),
        matches = emptyList(),
      )
    }
    val matchedFiles = index.files.filter { it.path.lowercase().contains(q) }.take(40)
    val matchedSymbols =
      index.symbols.filter { it.name.lowercase().contains(q) || it.file.lowercase().contains(q) }.take(60)
    val contentMatches = mutableListOf<WorkspaceContentMatch>()
    for (f in files) {
      val lines = f.content.split('\n')
      for (i in lines.indices) {
        if (lines[i].lowercase().contains(q)) {
          contentMatches += WorkspaceContentMatch(f.path, i + 1, lines[i].trim().take(180))
          if (contentMatches.size >= 80) break
        }
      }
      if (contentMatches.size >= 80) break
    }
    return WorkspaceSearchSnapshot(matchedFiles, matchedSymbols, contentMatches)
  }

  fun buildZipBytes(entries: List<WorkspaceFileEntry>): ByteArray {
    val baos = ByteArrayOutputStream()
    ZipOutputStream(baos).use { zos ->
      val seen = mutableSetOf<String>()
      for (entry in entries) {
        val clean = normalizeProjectPath(entry.path) ?: continue
        if (!seen.add(clean)) continue
        zos.putNextEntry(ZipEntry(clean))
        zos.write(entry.content.toByteArray(Charsets.UTF_8))
        zos.closeEntry()
      }
    }
    return baos.toByteArray()
  }

  fun readStreamBytesUpToLimit(
    inputStream: InputStream,
    maxBytes: Int,
    overflowMessage: String,
  ): ByteArray {
    val buffer = ByteArray(8192)
    val out = ByteArrayOutputStream()
    var total = 0
    while (true) {
      val read = inputStream.read(buffer)
      if (read < 0) break
      if (read == 0) continue
      if (total + read > maxBytes) {
        error(overflowMessage)
      }
      out.write(buffer, 0, read)
      total += read
    }
    return out.toByteArray()
  }

  fun readEntryBytesUpToLimit(
    inputStream: InputStream,
    maxBytes: Int,
  ): ByteArray? {
    val buffer = ByteArray(8192)
    val out = ByteArrayOutputStream()
    var total = 0
    while (true) {
      val read = inputStream.read(buffer)
      if (read < 0) break
      if (read == 0) continue
      if (total + read > maxBytes) {
        return null
      }
      out.write(buffer, 0, read)
      total += read
    }
    return out.toByteArray()
  }

  fun extractSafeZipEntries(zipBytes: ByteArray): Pair<List<WorkspaceFileEntry>, List<String>> {
    if (zipBytes.size > MAX_ZIP_BYTES) {
      throw IllegalArgumentException("Ukuran file ZIP melebihi batas maksimal 5 MB.")
    }
    val extracted = mutableListOf<WorkspaceFileEntry>()
    val skipped = mutableListOf<String>()
    var cumulativeBytes = 0L
    var inspectedEntries = 0
    ZipInputStream(ByteArrayInputStream(zipBytes)).use { zis ->
      var entry = zis.nextEntry
      while (entry != null && inspectedEntries < 2_000) {
        inspectedEntries += 1
        if (!entry.isDirectory) {
          val rawName = entry.name.trimStart('/')
          val normalized = normalizeProjectPath(rawName)
          if (normalized == null || extracted.size >= MAX_FILES_PER_PROJECT) {
            skipped += rawName
          } else {
            val remainingBudget = (MAX_TOTAL_EXTRACTED_ZIP_BYTES - cumulativeBytes).coerceAtMost(MAX_FILE_BYTES.toLong()).toInt()
            val contentBytes =
              if (remainingBudget <= 0) {
                null
              } else {
                readEntryBytesUpToLimit(zis, remainingBudget)
              }
            if (contentBytes == null || contentBytes.contains(0)) {
              skipped += rawName
            } else {
              cumulativeBytes += contentBytes.size
              extracted +=
                WorkspaceFileEntry(
                  path = normalized,
                  content = contentBytes.toString(Charsets.UTF_8),
                  language = detectLanguageFromPath(normalized),
                )
            }
          }
        }
        zis.closeEntry()
        entry = zis.nextEntry
      }
    }
    return extracted to skipped
  }

  fun inspectZipArchive(
    zipBytes: ByteArray,
    existingPaths: Set<String> = emptySet(),
  ): ZipImportPreviewReport {
    val (valid, skipped) = extractSafeZipEntries(zipBytes)
    val conflicts = valid.map { it.path }.filter { it in existingPaths }
    val totalBytes = valid.sumOf { it.content.toByteArray(Charsets.UTF_8).size.toLong() }
    return ZipImportPreviewReport(
      validEntries = valid,
      skippedPaths = skipped,
      conflictPaths = conflicts,
      totalBytes = totalBytes,
      totalValidCount = valid.size,
      totalConflictCount = conflicts.size,
      totalSkippedCount = skipped.size,
      archiveSizeBytes = zipBytes.size.toLong(),
      sampleValidPaths = valid.take(25).map { it.path },
    )
  }

  fun inspectZipStream(
    inputStream: InputStream,
    totalArchiveBytes: Long = -1L,
    existingPaths: Set<String> = emptySet(),
    maxArchiveBytes: Long = MAX_STREAM_ZIP_BYTES,
    maxFiles: Int = MAX_STREAM_FILES_PER_PROJECT,
    maxSingleFileBytes: Long = MAX_STREAM_SINGLE_FILE_BYTES,
    maxExtractedTotalBytes: Long = MAX_STREAM_EXTRACTED_TOTAL_BYTES,
    onProgress: (ZipImportProgress) -> Unit = {},
    checkCancelled: () -> Unit = {},
  ): ZipImportPreviewReport {
    if (totalArchiveBytes > maxArchiveBytes) {
      throw IllegalArgumentException(
        "Ukuran file ZIP (${totalArchiveBytes / (1024 * 1024)} MB) melebihi batas maksimal ${maxArchiveBytes / (1024 * 1024)} MB.",
      )
    }

    val counting = CountingZipInputStream(inputStream)
    val prepared = openValidatedZipStream(counting)
    val sampleEntries = mutableListOf<WorkspaceFileEntry>()
    val sampleValidPaths = mutableListOf<String>()
    val skippedPaths = mutableListOf<String>()
    val conflictPaths = mutableListOf<String>()
    var totalValidCount = 0
    var totalConflictCount = 0
    var totalSkippedCount = 0
    var totalExtractedBytes = 0L
    var inMemorySampleBytes = 0L
    var lastReportedBytes = 0L
    val buffer = ByteArray(STREAM_BUFFER_BYTES)

    try {
      prepared.use { zis ->
        var entry = zis.nextEntry
        while (entry != null) {
          checkCancelled()
          if (counting.bytesRead > maxArchiveBytes) {
            throw IllegalArgumentException("Ukuran file ZIP melebihi batas maksimal 1 GB.")
          }
          if (!entry.isDirectory) {
            val rawName = entry.name.replace('\\', '/').trimStart('/')
            val normalized = normalizeProjectPath(rawName)
            if (normalized == null || totalValidCount >= maxFiles) {
              totalSkippedCount += 1
              if (skippedPaths.size < 200) skippedPaths += rawName
            } else {
              val captureContent =
                sampleEntries.size < MAX_FILES_PER_PROJECT && inMemorySampleBytes < 2L * 1024L * 1024L
              val captured = if (captureContent) ByteArrayOutputStream() else null
              var entryBytes = 0L
              var isBinary = false
              var tooLarge = false

              while (true) {
                checkCancelled()
                val read = zis.read(buffer)
                if (read < 0) break
                if (read == 0) continue
                if (counting.bytesRead > maxArchiveBytes) {
                  throw IllegalArgumentException("Ukuran file ZIP melebihi batas maksimal 1 GB.")
                }
                entryBytes += read
                totalExtractedBytes += read
                if (entryBytes > maxSingleFileBytes) {
                  tooLarge = true
                  break
                }
                if (totalExtractedBytes > maxExtractedTotalBytes) {
                  throw IllegalArgumentException("Total ukuran isi arsip ZIP terlalu besar.")
                }
                checkZipBomb(totalExtractedBytes, counting.bytesRead)
                for (i in 0 until read) {
                  if (buffer[i] == 0.toByte()) {
                    isBinary = true
                    break
                  }
                }
                if (isBinary) break
                if (captured != null) {
                  if (inMemorySampleBytes + entryBytes <= 2L * 1024L * 1024L) {
                    captured.write(buffer, 0, read)
                  }
                }
              }

              if (isBinary || tooLarge) {
                totalSkippedCount += 1
                if (skippedPaths.size < 200) skippedPaths += rawName
              } else {
                totalValidCount += 1
                if (sampleValidPaths.size < 40) sampleValidPaths += normalized
                if (normalized in existingPaths) {
                  totalConflictCount += 1
                  if (conflictPaths.size < 200) conflictPaths += normalized
                }
                if (captured != null && inMemorySampleBytes + entryBytes <= 2L * 1024L * 1024L) {
                  inMemorySampleBytes += entryBytes
                  sampleEntries +=
                    WorkspaceFileEntry(
                      path = normalized,
                      content = captured.toByteArray().toString(Charsets.UTF_8),
                      language = detectLanguageFromPath(normalized),
                    )
                }
              }
            }

            if (counting.bytesRead - lastReportedBytes >= 512 * 1024L || totalValidCount % 50 == 0) {
              lastReportedBytes = counting.bytesRead
              onProgress(
                ZipImportProgress(
                  phase = "Menganalisis arsip ZIP...",
                  bytesProcessed = counting.bytesRead,
                  totalBytes = totalArchiveBytes.coerceAtLeast(counting.bytesRead),
                  filesProcessed = totalValidCount,
                  currentEntryName = rawName,
                ),
              )
            }
          }
          zis.closeEntry()
          entry = zis.nextEntry
        }
      }
    } catch (e: ZipException) {
      throw IllegalArgumentException("Arsip ZIP rusak atau tidak dapat dibaca (${e.message ?: "format tidak valid"}).", e)
    } catch (e: EOFException) {
      throw IllegalArgumentException("Arsip ZIP terpotong atau rusak (EOF tidak terduga).", e)
    }

    val effectiveArchiveSize = totalArchiveBytes.takeIf { it > 0L } ?: counting.bytesRead
    onProgress(
      ZipImportProgress(
        phase = "Analisis ZIP selesai",
        bytesProcessed = effectiveArchiveSize,
        totalBytes = effectiveArchiveSize,
        filesProcessed = totalValidCount,
        currentEntryName = "",
      ),
    )

    return ZipImportPreviewReport(
      validEntries = sampleEntries,
      skippedPaths = skippedPaths,
      conflictPaths = conflictPaths,
      totalBytes = totalExtractedBytes,
      totalValidCount = totalValidCount,
      totalConflictCount = totalConflictCount,
      totalSkippedCount = totalSkippedCount,
      archiveSizeBytes = effectiveArchiveSize,
      sampleValidPaths = sampleValidPaths,
    )
  }

  suspend fun extractZipStream(
    inputStream: InputStream,
    totalArchiveBytes: Long = -1L,
    maxArchiveBytes: Long = MAX_STREAM_ZIP_BYTES,
    maxFiles: Int = MAX_STREAM_FILES_PER_PROJECT,
    maxSingleFileBytes: Long = MAX_STREAM_SINGLE_FILE_BYTES,
    maxExtractedTotalBytes: Long = MAX_STREAM_EXTRACTED_TOTAL_BYTES,
    resolveTargetPath: (normalizedPath: String) -> String?,
    onWriteEntry: suspend (resolvedPath: String, entryStream: InputStream, maxEntryBytes: Long) -> Long?,
    onProgress: (ZipImportProgress) -> Unit = {},
    checkCancelled: () -> Unit = {},
  ): ZipStreamExtractSummary {
    if (totalArchiveBytes > maxArchiveBytes) {
      throw IllegalArgumentException(
        "Ukuran file ZIP (${totalArchiveBytes / (1024 * 1024)} MB) melebihi batas maksimal ${maxArchiveBytes / (1024 * 1024)} MB.",
      )
    }

    val counting = CountingZipInputStream(inputStream)
    val prepared = openValidatedZipStream(counting)
    val importedPaths = mutableListOf<String>()
    val skippedPaths = mutableListOf<String>()
    var totalImported = 0
    var totalSkipped = 0
    var cumulativeExtractedBytes = 0L
    var lastReportedBytes = 0L

    try {
      prepared.use { zis ->
        var entry = zis.nextEntry
        while (entry != null) {
          checkCancelled()
          if (counting.bytesRead > maxArchiveBytes) {
            throw IllegalArgumentException("Ukuran file ZIP melebihi batas maksimal 1 GB.")
          }
          if (!entry.isDirectory) {
            val rawName = entry.name.replace('\\', '/').trimStart('/')
            val normalized = normalizeProjectPath(rawName)
            if (normalized == null || totalImported >= maxFiles) {
              totalSkipped += 1
              if (skippedPaths.size < 200) skippedPaths += rawName
            } else {
              val targetPath = resolveTargetPath(normalized)
              if (targetPath == null) {
                totalSkipped += 1
                if (skippedPaths.size < 200) skippedPaths += normalized
              } else {
                val guardedStream =
                  NonClosingZipEntryInputStream(
                    delegate = zis,
                    counting = counting,
                    maxArchiveBytes = maxArchiveBytes,
                    cumulativeBeforeEntry = cumulativeExtractedBytes,
                    maxTotalExtracted = maxExtractedTotalBytes,
                    checkCancelled = checkCancelled,
                  )
                val written = onWriteEntry(targetPath, guardedStream, maxSingleFileBytes)
                if (written == null || written < 0L) {
                  totalSkipped += 1
                  if (skippedPaths.size < 200) skippedPaths += rawName
                } else {
                  cumulativeExtractedBytes += written
                  totalImported += 1
                  if (importedPaths.size < 2000) importedPaths += targetPath
                }
              }
            }

            if (counting.bytesRead - lastReportedBytes >= 256 * 1024L || totalImported % 25 == 0) {
              lastReportedBytes = counting.bytesRead
              onProgress(
                ZipImportProgress(
                  phase = "Mengekstrak arsip ZIP...",
                  bytesProcessed = counting.bytesRead,
                  totalBytes = totalArchiveBytes.coerceAtLeast(counting.bytesRead),
                  filesProcessed = totalImported,
                  currentEntryName = rawName,
                ),
              )
            }
          }
          zis.closeEntry()
          entry = zis.nextEntry
        }
      }
    } catch (e: ZipException) {
      throw IllegalArgumentException("Arsip ZIP rusak atau tidak dapat diekstrak (${e.message ?: "format tidak valid"}).", e)
    } catch (e: EOFException) {
      throw IllegalArgumentException("Arsip ZIP terpotong atau rusak (EOF tidak terduga).", e)
    }

    val effectiveArchiveSize = totalArchiveBytes.takeIf { it > 0L } ?: counting.bytesRead
    onProgress(
      ZipImportProgress(
        phase = "Menyelesaikan impor ZIP...",
        bytesProcessed = effectiveArchiveSize,
        totalBytes = effectiveArchiveSize,
        filesProcessed = totalImported,
        currentEntryName = "",
      ),
    )

    return ZipStreamExtractSummary(
      importedPaths = importedPaths,
      skippedPaths = skippedPaths,
      totalImportedCount = totalImported,
      totalSkippedCount = totalSkipped,
      totalExtractedBytes = cumulativeExtractedBytes,
      archiveBytesRead = counting.bytesRead,
    )
  }

  private fun openValidatedZipStream(counting: CountingZipInputStream): ZipInputStream {
    val pb = PushbackInputStream(counting, 4)
    val header = ByteArray(4)
    var totalRead = 0
    while (totalRead < 4) {
      val r = pb.read(header, totalRead, 4 - totalRead)
      if (r < 0) break
      totalRead += r
    }
    if (totalRead == 0) {
      throw IllegalArgumentException("File ZIP kosong (0 byte).")
    }
    if (totalRead < 4 || header[0] != 0x50.toByte() || header[1] != 0x4B.toByte()) {
      throw IllegalArgumentException("File bukan arsip ZIP yang valid atau header arsip rusak.")
    }
    pb.unread(header, 0, totalRead)
    return ZipInputStream(pb)
  }

  private fun checkZipBomb(totalDecompressedBytes: Long, compressedBytesRead: Long) {
    if (totalDecompressedBytes > ZIP_BOMB_MIN_DECOMPRESSED_BYTES && compressedBytesRead > 0L) {
      val ratio = totalDecompressedBytes / compressedBytesRead
      if (ratio > ZIP_BOMB_RATIO_THRESHOLD) {
        throw IllegalArgumentException(
          "Arsip ZIP ditolak karena rasio kompresi ekstrem (${ratio}x — indikasi ZIP bomb).",
        )
      }
    }
  }

  private class CountingZipInputStream(delegate: InputStream) : FilterInputStream(delegate) {
    var bytesRead: Long = 0L
      private set

    override fun read(): Int {
      val b = super.read()
      if (b >= 0) bytesRead += 1L
      return b
    }

    override fun read(b: ByteArray, off: Int, len: Int): Int {
      val count = super.read(b, off, len)
      if (count > 0) bytesRead += count.toLong()
      return count
    }
  }

  private class NonClosingZipEntryInputStream(
    private val delegate: InputStream,
    private val counting: CountingZipInputStream,
    private val maxArchiveBytes: Long,
    private val cumulativeBeforeEntry: Long,
    private val maxTotalExtracted: Long,
    private val checkCancelled: () -> Unit,
  ) : InputStream() {
    private var entryBytesRead = 0L

    override fun read(): Int {
      checkCancelled()
      val b = delegate.read()
      if (b >= 0) {
        entryBytesRead += 1L
        validateBounds()
      }
      return b
    }

    override fun read(b: ByteArray, off: Int, len: Int): Int {
      checkCancelled()
      val count = delegate.read(b, off, len)
      if (count > 0) {
        entryBytesRead += count.toLong()
        validateBounds()
      }
      return count
    }

    private fun validateBounds() {
      if (counting.bytesRead > maxArchiveBytes) {
        throw IllegalArgumentException("Ukuran file ZIP melebihi batas maksimal 1 GB.")
      }
      val totalDecompressed = cumulativeBeforeEntry + entryBytesRead
      if (totalDecompressed > maxTotalExtracted) {
        throw IllegalArgumentException("Total ukuran isi arsip ZIP melebihi batas aman ekstraksi.")
      }
      checkZipBomb(totalDecompressed, counting.bytesRead)
    }

    override fun close() {
      // Intentionally no-op so caller `.use {}` does not close outer ZipInputStream
    }
  }

  private fun resolveRelativeImport(fromPath: String, spec: String): String {
    val baseParts = fromPath.split('/').dropLast(1).toMutableList()
    for (part in spec.split('/')) {
      when (part) {
        "", "." -> Unit
        ".." -> if (baseParts.isNotEmpty()) baseParts.removeAt(baseParts.lastIndex) else return ""
        else -> baseParts += part
      }
    }
    return baseParts.joinToString("/")
  }
}
