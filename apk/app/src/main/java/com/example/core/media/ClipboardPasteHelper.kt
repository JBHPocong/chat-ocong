package com.example.core.media

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.net.Uri
import androidx.core.view.ContentInfoCompat

data class ClipboardPasteResult(
  val pastedText: String? = null,
  val attachmentUris: List<Uri> = emptyList(),
  val ignoredCount: Int = 0,
) {
  val hasAnySupportedContent: Boolean
    get() = !pastedText.isNullOrEmpty() || attachmentUris.isNotEmpty()
}

object ClipboardPasteHelper {
  val SUPPORTED_RECEIVE_MIME_TYPES =
    arrayOf(
      "text/plain",
      "text/*",
      "image/*",
      "application/zip",
      "application/x-zip-compressed",
      "application/pdf",
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "application/vnd.openxmlformats-officedocument.presentationml.presentation",
      "text/csv",
      "text/markdown",
      "application/octet-stream",
    )

  fun readPrimaryClip(context: Context): ClipboardPasteResult {
    val cm = context.getSystemService(Context.CLIPBOARD_SERVICE) as? ClipboardManager
    return inspectClipData(cm?.primaryClip)
  }

  fun inspectContentInfo(payload: ContentInfoCompat): ClipboardPasteResult =
    inspectClipData(payload.clip)

  fun inspectClipData(clipData: ClipData?): ClipboardPasteResult {
    if (clipData == null || clipData.itemCount <= 0) {
      return ClipboardPasteResult()
    }
    val textChunks = mutableListOf<String>()
    val uris = mutableListOf<Uri>()
    val seenUriKeys = mutableSetOf<String>()
    var ignoredCount = 0

    for (i in 0 until clipData.itemCount) {
      val item = clipData.getItemAt(i) ?: continue
      val itemUri = item.uri
      var handledItem = false

      if (itemUri != null) {
        val key = itemUri.toString()
        if (seenUriKeys.add(key)) {
          uris += itemUri
        }
        handledItem = true
      }

      // Only consume explicit item.text (NEVER coerceToText on URI items, which would turn
      // image/file content:// URIs into raw URI text in the chat composer).
      val rawText = item.text?.toString()
      if (!rawText.isNullOrEmpty()) {
        val isEchoedUriText =
          itemUri != null &&
            (rawText == itemUri.toString() || rawText.startsWith("content://"))
        if (!isEchoedUriText) {
          textChunks += rawText
          handledItem = true
        }
      }

      if (!handledItem) {
        ignoredCount += 1
      }
    }

    val mergedText =
      if (textChunks.isEmpty()) null else textChunks.joinToString("\n")
    return ClipboardPasteResult(
      pastedText = mergedText,
      attachmentUris = uris,
      ignoredCount = ignoredCount,
    )
  }
}
