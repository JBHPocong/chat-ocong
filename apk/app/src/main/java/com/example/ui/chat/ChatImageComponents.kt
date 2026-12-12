package com.example.ui.chat

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectTransformGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.BrokenImage
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.material.icons.filled.ZoomIn
import androidx.compose.material.icons.filled.ZoomOut
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import coil.compose.SubcomposeAsyncImage
import coil.compose.SubcomposeAsyncImageContent
import coil.request.ImageRequest
import com.example.core.media.MediaAttachmentHelper
import com.example.core.network.OcongImageLoader
import com.example.core.network.UploadedFileDto
import com.example.ui.theme.LocalOcongColors
import java.io.File
import java.net.URI
import java.util.Locale

fun UploadedFileDto.isImageAttachment(): Boolean {
  val cleanKind = mediaKind?.lowercase().orEmpty()
  if (cleanKind == "image") return true
  if (cleanKind == "video") return false
  val cleanMime = mimeType?.lowercase().orEmpty()
  if (cleanMime.startsWith("image/")) return true
  val cleanType = type.lowercase()
  if (cleanType in MediaAttachmentHelper.SUPPORTED_IMAGE_EXTS) return true
  val nameExt = name.substringAfterLast('.', "").lowercase()
  return isMedia && nameExt in MediaAttachmentHelper.SUPPORTED_IMAGE_EXTS
}

fun resolveAttachmentImageModel(attachment: UploadedFileDto): Any? {
  val localPath = attachment.localCachePath
  if (MediaAttachmentHelper.isReadableCacheFile(localPath)) {
    return File(localPath!!)
  }

  val preview = attachment.previewUrl?.trim().orEmpty()
  if (preview.startsWith("file://", ignoreCase = true)) {
    val fileFromUri = runCatching { File(URI(preview)) }.getOrNull()
    if (fileFromUri != null && fileFromUri.exists() && fileFromUri.isFile && fileFromUri.length() > 0L) {
      return fileFromUri
    }
  } else if (preview.startsWith("data:", ignoreCase = true)) {
    MediaAttachmentHelper.decodeBase64Safely(preview)?.let { return it }
  }

  val resolvedUrl =
    OcongImageLoader.resolveAttachmentUrl(attachment.url)
      ?: OcongImageLoader.resolveAttachmentUrl(preview)
  if (!resolvedUrl.isNullOrBlank()) {
    return resolvedUrl
  }

  return MediaAttachmentHelper.decodeBase64Safely(attachment.dataBase64)
}

@Composable
fun ChatAttachmentImageCard(
  attachment: UploadedFileDto,
  modifier: Modifier = Modifier,
  onClick: () -> Unit,
) {
  val ocongColors = LocalOcongColors.current
  val context = LocalContext.current
  var retryToken by remember(attachment.id, attachment.localCachePath, attachment.url) {
    mutableIntStateOf(0)
  }
  val modelData =
    remember(
      attachment.localCachePath,
      attachment.previewUrl,
      attachment.url,
      attachment.dataBase64,
      retryToken,
    ) {
      resolveAttachmentImageModel(attachment)
    }

  Surface(
    shape = RoundedCornerShape(12.dp),
    color = ocongColors.bgElevated,
    border = BorderStroke(1.dp, ocongColors.borderSubtle),
    modifier = modifier.clip(RoundedCornerShape(12.dp)),
  ) {
    if (modelData == null) {
      Column(
        modifier =
          Modifier
            .fillMaxSize()
            .clickable { onClick() }
            .padding(12.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.Center,
      ) {
        Icon(
          imageVector = Icons.Filled.BrokenImage,
          contentDescription = "Pratinjau gambar tidak tersedia",
          tint = ocongColors.textMuted,
          modifier = Modifier.size(28.dp),
        )
        Spacer(modifier = Modifier.height(6.dp))
        Text(
          text = attachment.name.ifBlank { "Gambar terlampir" },
          style = MaterialTheme.typography.labelSmall,
          fontWeight = FontWeight.Medium,
          color = ocongColors.textPrimary,
          maxLines = 1,
          overflow = TextOverflow.Ellipsis,
        )
        Text(
          text = "Pratinjau lokal tidak tersedia · ${formatAttachmentSize(attachment.size)}",
          style = MaterialTheme.typography.labelSmall,
          color = ocongColors.textMuted,
          textAlign = TextAlign.Center,
          maxLines = 2,
          overflow = TextOverflow.Ellipsis,
        )
      }
    } else {
      val imageRequest =
        remember(modelData, retryToken) {
          ImageRequest.Builder(context)
            .data(modelData)
            .setParameter("retry_token", retryToken)
            .crossfade(true)
            .build()
        }
      Box(modifier = Modifier.fillMaxSize().clickable { onClick() }) {
        SubcomposeAsyncImage(
          model = imageRequest,
          contentDescription = attachment.name.ifBlank { "Gambar lampiran" },
          contentScale = ContentScale.Crop,
          modifier = Modifier.fillMaxSize(),
          loading = {
            Box(
              modifier = Modifier.fillMaxSize().background(ocongColors.bgSidebar),
              contentAlignment = Alignment.Center,
            ) {
              CircularProgressIndicator(
                modifier = Modifier.size(22.dp),
                color = ocongColors.accent,
                strokeWidth = 2.dp,
              )
            }
          },
          error = {
            Column(
              modifier =
                Modifier
                  .fillMaxSize()
                  .background(ocongColors.bgSidebar)
                  .clickable { retryToken++ }
                  .padding(10.dp),
              horizontalAlignment = Alignment.CenterHorizontally,
              verticalArrangement = Arrangement.Center,
            ) {
              Icon(
                imageVector = Icons.Filled.Refresh,
                contentDescription = "Muat ulang gambar",
                tint = ocongColors.accent,
                modifier = Modifier.size(24.dp),
              )
              Spacer(modifier = Modifier.height(4.dp))
              Text(
                text = "Gagal memuat gambar · Ketuk untuk coba lagi",
                style = MaterialTheme.typography.labelSmall,
                color = ocongColors.textSecondary,
                textAlign = TextAlign.Center,
                maxLines = 2,
                overflow = TextOverflow.Ellipsis,
              )
            }
          },
          success = {
            SubcomposeAsyncImageContent(
              modifier = Modifier.fillMaxSize(),
              contentScale = ContentScale.Crop,
            )
          },
        )

        Surface(
          color = Color.Black.copy(alpha = 0.56f),
          shape = RoundedCornerShape(topEnd = 8.dp),
          modifier = Modifier.align(Alignment.BottomStart),
        ) {
          Text(
            text =
              if (attachment.size > 0L) {
                "${attachment.name} · ${formatAttachmentSize(attachment.size)}"
              } else {
                attachment.name.ifBlank { "Gambar" }
              },
            style = MaterialTheme.typography.labelSmall,
            color = Color.White,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
            modifier = Modifier.padding(horizontal = 8.dp, vertical = 3.dp),
          )
        }
      }
    }
  }
}

@Composable
fun ChatImagePreviewDialog(
  attachment: UploadedFileDto,
  onDismiss: () -> Unit,
) {
  val context = LocalContext.current
  val ocongColors = LocalOcongColors.current
  var scale by remember(attachment) { mutableFloatStateOf(1f) }
  var offset by remember(attachment) { mutableStateOf(Offset.Zero) }
  var retryToken by remember(attachment) { mutableIntStateOf(0) }
  val modelData = remember(attachment, retryToken) { resolveAttachmentImageModel(attachment) }

  Dialog(
    onDismissRequest = onDismiss,
    properties =
      DialogProperties(
        usePlatformDefaultWidth = false,
        dismissOnBackPress = true,
        dismissOnClickOutside = true,
      ),
  ) {
    Surface(
      color = Color.Black.copy(alpha = 0.94f),
      modifier = Modifier.fillMaxSize().testTag("chat_image_preview_dialog"),
    ) {
      Column(modifier = Modifier.fillMaxSize()) {
        Row(
          modifier =
            Modifier
              .fillMaxWidth()
              .background(Color.Black.copy(alpha = 0.72f))
              .padding(horizontal = 12.dp, vertical = 10.dp),
          verticalAlignment = Alignment.CenterVertically,
          horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
          Column(modifier = Modifier.weight(1f)) {
            Text(
              text = attachment.name.ifBlank { "Pratinjau Gambar" },
              style = MaterialTheme.typography.titleSmall,
              fontWeight = FontWeight.SemiBold,
              color = Color.White,
              maxLines = 1,
              overflow = TextOverflow.Ellipsis,
            )
            if (attachment.size > 0L) {
              Text(
                text = formatAttachmentSize(attachment.size),
                style = MaterialTheme.typography.labelSmall,
                color = Color.White.copy(alpha = 0.72f),
              )
            }
          }

          IconButton(
            onClick = {
              val next = (scale - 0.5f).coerceAtLeast(1f)
              scale = next
              if (next == 1f) offset = Offset.Zero
            },
            modifier = Modifier.size(44.dp).testTag("image_preview_zoom_out_btn"),
          ) {
            Icon(Icons.Filled.ZoomOut, contentDescription = "Perkecil gambar", tint = Color.White)
          }
          TextButton(
            onClick = {
              scale = 1f
              offset = Offset.Zero
            },
            modifier = Modifier.heightIn(min = 44.dp).testTag("image_preview_reset_zoom_btn"),
          ) {
            Text(
              text = "${String.format(Locale.US, "%.1f", scale)}x",
              color = Color.White,
              style = MaterialTheme.typography.labelMedium,
            )
          }
          IconButton(
            onClick = { scale = (scale + 0.5f).coerceAtMost(4f) },
            modifier = Modifier.size(44.dp).testTag("image_preview_zoom_in_btn"),
          ) {
            Icon(Icons.Filled.ZoomIn, contentDescription = "Perbesar gambar", tint = Color.White)
          }
          IconButton(
            onClick = onDismiss,
            modifier =
              Modifier
                .size(44.dp)
                .background(Color.White.copy(alpha = 0.14f), CircleShape)
                .testTag("image_preview_close_btn"),
          ) {
            Icon(Icons.Filled.Close, contentDescription = "Tutup pratinjau gambar", tint = Color.White)
          }
        }

        Box(
          modifier =
            Modifier
              .weight(1f)
              .fillMaxWidth()
              .pointerInput(attachment) {
                detectTransformGestures { _, pan, zoom, _ ->
                  val newScale = (scale * zoom).coerceIn(1f, 4f)
                  scale = newScale
                  offset =
                    if (newScale > 1f) {
                      Offset(offset.x + pan.x, offset.y + pan.y)
                    } else {
                      Offset.Zero
                    }
                }
              },
          contentAlignment = Alignment.Center,
        ) {
          if (modelData == null) {
            Column(
              horizontalAlignment = Alignment.CenterHorizontally,
              verticalArrangement = Arrangement.spacedBy(8.dp),
              modifier = Modifier.padding(24.dp),
            ) {
              Icon(
                imageVector = Icons.Filled.BrokenImage,
                contentDescription = null,
                tint = Color.White.copy(alpha = 0.7f),
                modifier = Modifier.size(48.dp),
              )
              Text(
                text = "File gambar tidak tersedia di perangkat maupun server.",
                style = MaterialTheme.typography.bodyMedium,
                color = Color.White.copy(alpha = 0.85f),
                textAlign = TextAlign.Center,
              )
            }
          } else {
            val req =
              remember(modelData, retryToken) {
                ImageRequest.Builder(context)
                  .data(modelData)
                  .setParameter("retry_token", retryToken)
                  .crossfade(true)
                  .build()
              }
            SubcomposeAsyncImage(
              model = req,
              contentDescription = attachment.name,
              contentScale = ContentScale.Fit,
              modifier =
                Modifier
                  .fillMaxSize()
                  .padding(12.dp)
                  .graphicsLayer(
                    scaleX = scale,
                    scaleY = scale,
                    translationX = offset.x,
                    translationY = offset.y,
                  ),
              loading = {
                Box(modifier = Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                  CircularProgressIndicator(color = ocongColors.accent)
                }
              },
              error = {
                Column(
                  modifier = Modifier.fillMaxSize(),
                  horizontalAlignment = Alignment.CenterHorizontally,
                  verticalArrangement = Arrangement.Center,
                ) {
                  Icon(
                    imageVector = Icons.Filled.BrokenImage,
                    contentDescription = null,
                    tint = Color.White.copy(alpha = 0.75f),
                    modifier = Modifier.size(42.dp),
                  )
                  Spacer(modifier = Modifier.height(8.dp))
                  Text(
                    text = "Gagal memuat gambar resolusi penuh.",
                    color = Color.White.copy(alpha = 0.85f),
                    style = MaterialTheme.typography.bodySmall,
                  )
                  Spacer(modifier = Modifier.height(8.dp))
                  TextButton(onClick = { retryToken++ }) {
                    Icon(Icons.Filled.Refresh, contentDescription = null, tint = ocongColors.accent)
                    Spacer(modifier = Modifier.width(6.dp))
                    Text("Coba Lagi", color = ocongColors.accent)
                  }
                }
              },
              success = {
                SubcomposeAsyncImageContent(
                  modifier = Modifier.fillMaxSize(),
                  contentScale = ContentScale.Fit,
                )
              },
            )
          }
        }
      }
    }
  }
}

fun formatAttachmentSize(bytes: Long): String {
  return when {
    bytes <= 0L -> "0 B"
    bytes < 1024L -> "$bytes B"
    bytes < 1024L * 1024L -> "${(bytes / 1024.0).toInt()} KB"
    else -> String.format(Locale.US, "%.1f MB", bytes / (1024.0 * 1024.0))
  }
}
