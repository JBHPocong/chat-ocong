package com.example.core.media

import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.ImageDecoder
import android.graphics.Matrix
import android.media.ExifInterface
import android.net.Uri
import android.os.Build
import android.provider.OpenableColumns
import android.util.Base64
import androidx.core.content.FileProvider
import com.example.core.network.ChatAttachmentPayload
import com.example.core.workspace.CodebaseIntelEngine
import java.io.ByteArrayInputStream
import java.io.ByteArrayOutputStream
import java.io.File
import java.nio.ByteBuffer
import java.security.MessageDigest
import java.util.zip.ZipInputStream
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

data class ReadAttachmentFile(
  val name: String,
  val mimeType: String,
  val bytes: ByteArray,
  val isMedia: Boolean,
  val mediaKind: String?,
  val extension: String,
)

object MediaAttachmentHelper {
  const val MAX_CODE_BYTES = 5 * 1024 * 1024
  const val MAX_MEDIA_BYTES = 15 * 1024 * 1024
  private const val MAX_IMAGE_DIMENSION_PX = 1600
  private const val TARGET_IMAGE_UPLOAD_BYTES = 1_400_000

  val SUPPORTED_IMAGE_EXTS = setOf("jpg", "jpeg", "png", "webp", "gif", "heic", "heif", "bmp")
  val SUPPORTED_VIDEO_EXTS = setOf("mp4", "webm", "mov", "m4v")
  val SUPPORTED_TEXT_EXTS = setOf(
    "txt", "md", "json", "xml", "html", "css", "js", "ts", "jsx", "tsx",
    "php", "py", "c", "h", "cpp", "java", "kt", "kts", "go", "rs", "sql",
    "log", "yaml", "yml", "toml", "zip",
  )

  private val WORKER_DIRECT_IMAGE_EXTS = setOf("jpg", "jpeg", "png", "webp", "gif")

  fun createTempCaptureFile(context: Context, isVideo: Boolean): File {
    val dir = File(context.cacheDir, "captures").apply { mkdirs() }
    val ext = if (isVideo) "mp4" else "jpg"
    val prefix = if (isVideo) "ocong_vid_" else "ocong_img_"
    return File(dir, "$prefix${System.currentTimeMillis()}.$ext")
  }

  fun getUriForTempFile(context: Context, file: File): Uri =
    FileProvider.getUriForFile(
      context,
      "${context.packageName}.fileprovider",
      file,
    )

  fun createTempCameraUri(context: Context, isVideo: Boolean): Uri {
    val file = createTempCaptureFile(context, isVideo)
    return getUriForTempFile(context, file)
  }

  fun hasNonEmptyContent(context: Context, uri: Uri): Boolean =
    runCatching {
      context.contentResolver.openAssetFileDescriptor(uri, "r")?.use { afd ->
        afd.length != 0L
      } ?: false
    }.getOrDefault(false)

  fun deleteTempUriQuietly(context: Context, uri: Uri) {
    runCatching {
      context.contentResolver.delete(uri, null, null)
    }
  }

  fun attachmentCacheDir(context: Context): File =
    File(context.filesDir, "chat_attachments").apply { mkdirs() }

  fun isReadableCacheFile(path: String?): Boolean {
    if (path.isNullOrBlank()) return false
    val file = File(path)
    return file.exists() && file.isFile && file.length() > 0L
  }

  fun saveAttachmentToCache(
    cacheDir: File,
    fileName: String,
    extension: String,
    bytes: ByteArray,
  ): File? {
    if (bytes.isEmpty()) return null
    return runCatching {
      if (!cacheDir.exists()) cacheDir.mkdirs()
      val safeExt = extension.lowercase().replace(Regex("[^a-z0-9]"), "").ifBlank { "jpg" }
      val digest = MessageDigest.getInstance("SHA-256").digest(bytes)
      val hash = digest.take(12).joinToString("") { "%02x".format(it) }
      val base = fileName.substringBeforeLast('.').replace(Regex("[^a-zA-Z0-9._-]"), "_").take(24).ifBlank { "img" }
      val outFile = File(cacheDir, "${base}_$hash.$safeExt")
      if (!outFile.exists() || outFile.length() != bytes.size.toLong()) {
        outFile.writeBytes(bytes)
      }
      outFile
    }.getOrNull()
  }

  fun clearAttachmentCache(cacheDir: File?) {
    if (cacheDir == null || !cacheDir.exists()) return
    runCatching { cacheDir.deleteRecursively() }
  }

  fun normalizeCleanBase64(raw: String?): String {
    if (raw.isNullOrBlank()) return ""
    var cleaned = raw.trim()
    val commaIdx = cleaned.indexOf(',')
    if (cleaned.startsWith("data:", ignoreCase = true) && commaIdx in 1..128) {
      cleaned = cleaned.substring(commaIdx + 1)
    }
    return cleaned.replace("\r", "").replace("\n", "").trim()
  }

  fun decodeBase64Safely(raw: String?): ByteArray? {
    val clean = normalizeCleanBase64(raw)
    if (clean.isEmpty()) return null
    return runCatching { Base64.decode(clean, Base64.DEFAULT) }
      .getOrNull()
      ?.takeIf { it.isNotEmpty() }
  }

  suspend fun readUriForUpload(context: Context, uri: Uri): Result<ReadAttachmentFile> =
    withContext(Dispatchers.IO) {
      runCatching {
        val resolver = context.contentResolver
        val declaredMime = resolver.getType(uri).orEmpty().lowercase()
        val displayName = resolveDisplayName(context, uri)
        val rawExt = displayName.substringAfterLast('.', "").lowercase()
        val ext =
          when {
            rawExt.isNotBlank() -> rawExt
            declaredMime.startsWith("image/png") -> "png"
            declaredMime.startsWith("image/webp") -> "webp"
            declaredMime.startsWith("image/gif") -> "gif"
            declaredMime.contains("heic") -> "heic"
            declaredMime.contains("heif") -> "heif"
            declaredMime.startsWith("image/") -> "jpg"
            declaredMime.startsWith("video/") -> "mp4"
            else -> "txt"
          }
        val initialName = if (displayName.contains('.')) displayName else "$displayName.$ext"
        val isImg = ext in SUPPORTED_IMAGE_EXTS || declaredMime.startsWith("image/")
        val isVid = ext in SUPPORTED_VIDEO_EXTS || declaredMime.startsWith("video/")
        val isMedia = isImg || isVid

        if (!isMedia && ext !in SUPPORTED_TEXT_EXTS) {
          error("Ekstensi .$ext tidak didukung. Pilih kode, ZIP, foto, atau video.")
        }

        val limit = if (isMedia) MAX_MEDIA_BYTES else MAX_CODE_BYTES
        val maxMb = limit / (1024 * 1024)
        val rawBytes =
          resolver.openInputStream(uri)?.use { stream ->
            CodebaseIntelEngine.readStreamBytesUpToLimit(
              inputStream = stream,
              maxBytes = limit,
              overflowMessage = "$initialName melebihi batas maksimal $maxMb MB.",
            )
          } ?: error("Gagal membaca isi file $initialName.")

        if (rawBytes.isEmpty()) error("File $initialName kosong.")

        if (isImg) {
          val normalized = normalizeImageForUpload(
            rawName = initialName,
            rawExtension = ext,
            declaredMime = declaredMime,
            rawBytes = rawBytes,
          )
          return@runCatching normalized
        }

        val effectiveMime =
          when {
            declaredMime.isNotBlank() -> declaredMime
            isVid -> "video/$ext"
            ext == "zip" -> "application/zip"
            else -> "text/plain"
          }

        ReadAttachmentFile(
          name = initialName,
          mimeType = effectiveMime,
          bytes = rawBytes,
          isMedia = isMedia,
          mediaKind = if (isVid) "video" else null,
          extension = ext,
        )
      }
    }

  internal fun normalizeImageForUpload(
    rawName: String,
    rawExtension: String,
    declaredMime: String,
    rawBytes: ByteArray,
  ): ReadAttachmentFile {
    val cleanExt = rawExtension.lowercase()
    val fallbackMime =
      when {
        declaredMime.startsWith("image/") && cleanExt in WORKER_DIRECT_IMAGE_EXTS -> declaredMime
        cleanExt == "png" -> "image/png"
        cleanExt == "webp" -> "image/webp"
        cleanExt == "gif" -> "image/gif"
        else -> "image/jpeg"
      }

    // Preserve animated GIFs when under threshold
    if (cleanExt == "gif" && rawBytes.size <= TARGET_IMAGE_UPLOAD_BYTES) {
      return ReadAttachmentFile(
        name = rawName,
        mimeType = "image/gif",
        bytes = rawBytes,
        isMedia = true,
        mediaKind = "image",
        extension = "gif",
      )
    }

    if (rawBytes.size < 64) {
      val safeExt = if (cleanExt in WORKER_DIRECT_IMAGE_EXTS) cleanExt else "jpg"
      val safeName = replaceExtension(rawName, safeExt)
      return ReadAttachmentFile(
        name = safeName,
        mimeType = fallbackMime,
        bytes = rawBytes,
        isMedia = true,
        mediaKind = "image",
        extension = safeExt,
      )
    }

    val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
    runCatching { BitmapFactory.decodeByteArray(rawBytes, 0, rawBytes.size, bounds) }
    val exifOrientation = readExifOrientation(rawBytes)
    val needsOrientationFix =
      exifOrientation != ExifInterface.ORIENTATION_UNDEFINED &&
        exifOrientation != ExifInterface.ORIENTATION_NORMAL
    val needsFormatTranscode = cleanExt !in WORKER_DIRECT_IMAGE_EXTS

    val width = bounds.outWidth
    val height = bounds.outHeight
    val maxDim = maxOf(width, height)

    // If image cannot be decoded (e.g. tiny synthetic test header) or is already small, standard, and unrotated, keep bytes intact.
    if (width <= 0 || height <= 0) {
      val safeExt = if (cleanExt in WORKER_DIRECT_IMAGE_EXTS) cleanExt else "jpg"
      val safeName = replaceExtension(rawName, safeExt)
      return ReadAttachmentFile(
        name = safeName,
        mimeType = fallbackMime,
        bytes = rawBytes,
        isMedia = true,
        mediaKind = "image",
        extension = safeExt,
      )
    }

    val needsResize = maxDim > MAX_IMAGE_DIMENSION_PX
    val needsCompression = rawBytes.size > TARGET_IMAGE_UPLOAD_BYTES
    if (!needsResize && !needsCompression && !needsOrientationFix && !needsFormatTranscode) {
      return ReadAttachmentFile(
        name = rawName,
        mimeType = fallbackMime,
        bytes = rawBytes,
        isMedia = true,
        mediaKind = "image",
        extension = cleanExt,
      )
    }

    val decoded = decodeBitmapNormalized(rawBytes, width, height, exifOrientation)
      ?: return ReadAttachmentFile(
        name = replaceExtension(rawName, if (cleanExt in WORKER_DIRECT_IMAGE_EXTS) cleanExt else "jpg"),
        mimeType = fallbackMime,
        bytes = rawBytes,
        isMedia = true,
        mediaKind = "image",
        extension = if (cleanExt in WORKER_DIRECT_IMAGE_EXTS) cleanExt else "jpg",
      )

    return try {
      val keepPng = cleanExt == "png" && decoded.hasAlpha()
      val outExt = if (keepPng) "png" else "jpg"
      val outMime = if (keepPng) "image/png" else "image/jpeg"
      val format = if (keepPng) Bitmap.CompressFormat.PNG else Bitmap.CompressFormat.JPEG

      val outBytes = compressBitmapToLimit(decoded, format, keepPng)
      ReadAttachmentFile(
        name = replaceExtension(rawName, outExt),
        mimeType = outMime,
        bytes = outBytes,
        isMedia = true,
        mediaKind = "image",
        extension = outExt,
      )
    } finally {
      if (!decoded.isRecycled) decoded.recycle()
    }
  }

  private fun decodeBitmapNormalized(
    rawBytes: ByteArray,
    srcWidth: Int,
    srcHeight: Int,
    exifOrientation: Int,
  ): Bitmap? {
    var sampleSize = 1
    while (maxOf(srcWidth / sampleSize, srcHeight / sampleSize) > MAX_IMAGE_DIMENSION_PX * 2) {
      sampleSize *= 2
    }
    var bitmap =
      BitmapFactory.decodeByteArray(
        rawBytes,
        0,
        rawBytes.size,
        BitmapFactory.Options().apply { inSampleSize = sampleSize },
      )
    if (bitmap == null && Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
      bitmap = runCatching {
        val source = ImageDecoder.createSource(ByteBuffer.wrap(rawBytes))
        ImageDecoder.decodeBitmap(source) { decoder, info, _ ->
          val w = info.size.width
          val h = info.size.height
          val max = maxOf(w, h)
          if (max > MAX_IMAGE_DIMENSION_PX) {
            val scale = MAX_IMAGE_DIMENSION_PX.toFloat() / max.toFloat()
            decoder.setTargetSize(
              (w * scale).toInt().coerceAtLeast(1),
              (h * scale).toInt().coerceAtLeast(1),
            )
          }
          decoder.allocator = ImageDecoder.ALLOCATOR_SOFTWARE
        }
      }.getOrNull()
    }
    if (bitmap == null) return null

    val matrix = Matrix()
    when (exifOrientation) {
      ExifInterface.ORIENTATION_ROTATE_90 -> matrix.postRotate(90f)
      ExifInterface.ORIENTATION_ROTATE_180 -> matrix.postRotate(180f)
      ExifInterface.ORIENTATION_ROTATE_270 -> matrix.postRotate(270f)
      ExifInterface.ORIENTATION_FLIP_HORIZONTAL -> matrix.postScale(-1f, 1f)
      ExifInterface.ORIENTATION_FLIP_VERTICAL -> matrix.postScale(1f, -1f)
      ExifInterface.ORIENTATION_TRANSPOSE -> {
        matrix.postRotate(90f)
        matrix.postScale(-1f, 1f)
      }
      ExifInterface.ORIENTATION_TRANSVERSE -> {
        matrix.postRotate(270f)
        matrix.postScale(-1f, 1f)
      }
    }

    val curMax = maxOf(bitmap.width, bitmap.height)
    if (curMax > MAX_IMAGE_DIMENSION_PX) {
      val scale = MAX_IMAGE_DIMENSION_PX.toFloat() / curMax.toFloat()
      matrix.postScale(scale, scale)
    }

    return if (!matrix.isIdentity) {
      val transformed = Bitmap.createBitmap(bitmap, 0, 0, bitmap.width, bitmap.height, matrix, true)
      if (transformed != bitmap && !bitmap.isRecycled) {
        bitmap.recycle()
      }
      transformed
    } else {
      bitmap
    }
  }

  private fun compressBitmapToLimit(
    bitmap: Bitmap,
    format: Bitmap.CompressFormat,
    isPng: Boolean,
  ): ByteArray {
    if (isPng) {
      val pngOut = ByteArrayOutputStream().apply { bitmap.compress(Bitmap.CompressFormat.PNG, 100, this) }.toByteArray()
      if (pngOut.size <= TARGET_IMAGE_UPLOAD_BYTES) return pngOut
    }

    var quality = 88
    var bestBytes: ByteArray
    while (true) {
      val baos = ByteArrayOutputStream()
      bitmap.compress(if (isPng) Bitmap.CompressFormat.JPEG else format, quality, baos)
      bestBytes = baos.toByteArray()
      if (bestBytes.size <= TARGET_IMAGE_UPLOAD_BYTES || quality <= 68) {
        break
      }
      quality -= 8
    }
    return bestBytes
  }

  private fun readExifOrientation(bytes: ByteArray): Int =
    runCatching {
      ByteArrayInputStream(bytes).use { stream ->
        ExifInterface(stream).getAttributeInt(
          ExifInterface.TAG_ORIENTATION,
          ExifInterface.ORIENTATION_NORMAL,
        )
      }
    }.getOrDefault(ExifInterface.ORIENTATION_NORMAL)

  private fun replaceExtension(fileName: String, newExt: String): String {
    val cleanExt = newExt.lowercase()
    val dot = fileName.lastIndexOf('.')
    return if (dot > 0) "${fileName.substring(0, dot)}.$cleanExt" else "$fileName.$cleanExt"
  }

  fun toBase64(bytes: ByteArray): String = Base64.encodeToString(bytes, Base64.NO_WRAP)

  fun buildLocalFallbackPayload(file: ReadAttachmentFile): ChatAttachmentPayload {
    if (file.isMedia) {
      return ChatAttachmentPayload(
        name = file.name,
        type = file.extension,
        size = file.bytes.size.toLong(),
        mimeType = file.mimeType,
        mediaKind = file.mediaKind,
        isMedia = true,
        dataBase64 = normalizeCleanBase64(toBase64(file.bytes)),
      )
    }

    if (file.extension == "zip") {
      val extracted = extractZipTextSummary(file.name, file.bytes)
      return ChatAttachmentPayload(
        name = file.name,
        type = "zip",
        size = file.bytes.size.toLong(),
        content = extracted,
        isMedia = false,
      )
    }

    val text = file.bytes.toString(Charsets.UTF_8).take(85_000)
    return ChatAttachmentPayload(
      name = file.name,
      type = file.extension,
      size = file.bytes.size.toLong(),
      content = text,
      isMedia = false,
    )
  }

  private fun extractZipTextSummary(zipName: String, bytes: ByteArray): String {
    val files = mutableListOf<Pair<String, String>>()
    var cumulativeBytes = 0
    var inspectedEntries = 0
    val maxSummaryExtractionBytes = 2 * 1024 * 1024
    ZipInputStream(ByteArrayInputStream(bytes)).use { zis ->
      var entry = zis.nextEntry
      while (entry != null && files.size < 40 && cumulativeBytes < maxSummaryExtractionBytes && inspectedEntries < 2_000) {
        inspectedEntries += 1
        if (!entry.isDirectory && !entry.name.contains("..")) {
          val ext = entry.name.substringAfterLast('.', "").lowercase()
          if (ext in SUPPORTED_TEXT_EXTS && ext != "zip") {
            val remaining = (maxSummaryExtractionBytes - cumulativeBytes).coerceAtMost(150_000)
            val contentBytes = CodebaseIntelEngine.readEntryBytesUpToLimit(zis, remaining)
            if (contentBytes != null && !contentBytes.contains(0)) {
              cumulativeBytes += contentBytes.size
              files += entry.name to contentBytes.toString(Charsets.UTF_8)
            }
          }
        }
        zis.closeEntry()
        entry = zis.nextEntry
      }
    }
    if (files.isEmpty()) return "PROJECT ZIP: $zipName (tidak ada file teks yang terbaca)"
    val header = "PROJECT ZIP: $zipName\nSTRUKTUR FILE (${files.size} file):\n" +
      files.joinToString("\n") { "- ${it.first} (${it.second.length} chars)" }
    val body = files.joinToString("\n\n") { "=== FILE: ${it.first} ===\n${it.second}" }
    return "$header\n\n$body".take(85_000)
  }

  fun shareText(context: Context, title: String, text: String) {
    val intent =
      Intent(Intent.ACTION_SEND).apply {
        type = "text/plain"
        putExtra(Intent.EXTRA_SUBJECT, title)
        putExtra(Intent.EXTRA_TEXT, text)
      }
    context.startActivity(Intent.createChooser(intent, title).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
  }

  fun exportAndShareFile(
    context: Context,
    fileName: String,
    mimeType: String,
    content: String,
  ) {
    val dir = File(context.cacheDir, "exports").apply { mkdirs() }
    val safeName = fileName.replace(Regex("[^a-zA-Z0-9._-]"), "_")
    val outFile = File(dir, safeName)
    outFile.writeText(content, Charsets.UTF_8)
    val uri = FileProvider.getUriForFile(context, "${context.packageName}.fileprovider", outFile)
    val intent =
      Intent(Intent.ACTION_SEND).apply {
        type = mimeType
        putExtra(Intent.EXTRA_STREAM, uri)
        putExtra(Intent.EXTRA_SUBJECT, safeName)
        addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
      }
    context.startActivity(Intent.createChooser(intent, "Export $safeName").addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
  }

  private fun resolveDisplayName(context: Context, uri: Uri): String {
    context.contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use { cursor ->
      if (cursor.moveToFirst()) {
        val idx = cursor.getColumnIndex(OpenableColumns.DISPLAY_NAME)
        if (idx >= 0) {
          val name = cursor.getString(idx)
          if (!name.isNullOrBlank()) return name
        }
      }
    }
    return uri.lastPathSegment?.substringAfterLast('/')?.ifBlank { "attachment" } ?: "attachment"
  }
}
