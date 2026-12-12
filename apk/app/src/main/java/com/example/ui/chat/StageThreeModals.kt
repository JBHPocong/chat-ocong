package com.example.ui.chat

import android.graphics.BitmapFactory
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.CameraAlt
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.ContentCopy
import androidx.compose.material.icons.filled.Delete
import androidx.compose.material.icons.filled.Description
import androidx.compose.material.icons.filled.Difference
import androidx.compose.material.icons.filled.ErrorOutline
import androidx.compose.material.icons.filled.OpenInNew
import androidx.compose.material.icons.filled.PlayArrow
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.material.icons.filled.Share
import androidx.compose.material.icons.filled.Videocam
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.example.R
import com.example.core.diff.CodeDiffPair
import com.example.core.diff.DiffEngine
import com.example.core.media.MediaAttachmentHelper
import com.example.core.network.MemoryDto
import com.example.core.network.ScheduleDto
import com.example.core.network.UploadedFileDto
import com.example.data.repository.ChatMessageModel
import com.example.ui.adaptive.OcongAdaptiveDialog
import com.example.ui.theme.LocalOcongColors
import com.example.ui.theme.OcongPlaceholderText
import java.util.Locale

@Composable
fun AttachmentPreviewStrip(
  attachments: List<PendingChatAttachment>,
  isUploading: Boolean,
  onRemove: (String) -> Unit,
  onRetry: (String) -> Unit = {},
  onPreview: ((PendingChatAttachment) -> Unit)? = null,
) {
  val ocongColors = LocalOcongColors.current
  Column(
    modifier = Modifier.fillMaxWidth().padding(horizontal = 4.dp),
    verticalArrangement = Arrangement.spacedBy(6.dp),
  ) {
    if (isUploading) {
      LinearProgressIndicator(
        modifier = Modifier.fillMaxWidth().testTag("chat_upload_progress"),
        color = ocongColors.accent,
        trackColor = ocongColors.bgElevated,
      )
    }
    if (attachments.isNotEmpty()) {
      Row(
        modifier = Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()),
        horizontalArrangement = Arrangement.spacedBy(8.dp),
      ) {
        attachments.forEach { item ->
          val payload = item.payload
          val bitmap =
            remember(item.id, item.previewBytes) {
              item.previewBytes?.let { bytes ->
                runCatching { BitmapFactory.decodeByteArray(bytes, 0, bytes.size)?.asImageBitmap() }
                  .getOrNull()
              }
            }
          val isFailed = item.uploadState == AttachmentUploadState.FAILED
          val isItemUploading = item.uploadState == AttachmentUploadState.UPLOADING
          Surface(
            shape = RoundedCornerShape(12.dp),
            color = if (isFailed) ocongColors.dangerBg else ocongColors.bgElevated,
            border = BorderStroke(1.dp, if (isFailed) ocongColors.danger else ocongColors.border),
            modifier =
              Modifier
                .testTag("chat_attachment_card_${item.id}")
                .then(
                  if (onPreview != null && payload.mediaKind == "image" && !isFailed) {
                    Modifier.clickable { onPreview(item) }
                  } else {
                    Modifier
                  },
                ),
          ) {
            Row(
              modifier = Modifier.padding(start = 8.dp, top = 6.dp, bottom = 6.dp, end = 2.dp),
              verticalAlignment = Alignment.CenterVertically,
              horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
              Box(modifier = Modifier.size(40.dp), contentAlignment = Alignment.Center) {
                if (bitmap != null) {
                  Image(
                    bitmap = bitmap,
                    contentDescription = payload.name,
                    contentScale = ContentScale.Crop,
                    modifier = Modifier.size(40.dp).clip(RoundedCornerShape(8.dp)),
                  )
                } else {
                  Surface(
                    shape = RoundedCornerShape(8.dp),
                    color = ocongColors.bgInput,
                    modifier = Modifier.size(40.dp),
                  ) {
                    Box(contentAlignment = Alignment.Center) {
                      Icon(
                        imageVector =
                          when {
                            isFailed -> Icons.Filled.ErrorOutline
                            payload.mediaKind == "video" -> Icons.Filled.Videocam
                            else -> Icons.Filled.Description
                          },
                        contentDescription = null,
                        tint = if (isFailed) ocongColors.danger else ocongColors.accent,
                        modifier = Modifier.size(20.dp),
                      )
                    }
                  }
                }
                if (isItemUploading) {
                  Box(
                    modifier =
                      Modifier
                        .size(40.dp)
                        .clip(RoundedCornerShape(8.dp))
                        .background(androidx.compose.ui.graphics.Color.Black.copy(alpha = 0.48f)),
                    contentAlignment = Alignment.Center,
                  ) {
                    CircularProgressIndicator(
                      modifier = Modifier.size(18.dp),
                      color = androidx.compose.ui.graphics.Color.White,
                      strokeWidth = 2.dp,
                    )
                  }
                }
              }

              Column(modifier = Modifier.width(128.dp)) {
                Text(
                  text = payload.name,
                  style = MaterialTheme.typography.labelMedium,
                  color = ocongColors.textPrimary,
                  maxLines = 1,
                  overflow = TextOverflow.Ellipsis,
                )
                val metaText =
                  when {
                    isItemUploading -> "Mengunggah..."
                    isFailed -> item.errorMessage?.ifBlank { "Gagal unggah" } ?: "Gagal unggah"
                    payload.isMedia ->
                      "${if (payload.mediaKind == "video") "VIDEO" else "FOTO"} · ${formatBytesCompact(payload.size)}"
                    item.fileCount != null && item.fileCount > 0 ->
                      "${payload.type.uppercase()} · ${item.fileCount} file"
                    else -> "${payload.type.uppercase()} · ${formatBytesCompact(payload.size)}"
                  }
                Text(
                  text = metaText,
                  style = MaterialTheme.typography.labelSmall,
                  color = if (isFailed) ocongColors.danger else ocongColors.textMuted,
                  maxLines = 1,
                  overflow = TextOverflow.Ellipsis,
                )
              }

              if (isFailed) {
                IconButton(
                  onClick = { onRetry(item.id) },
                  modifier = Modifier.size(36.dp).testTag("chat_retry_attachment_${item.id}"),
                ) {
                  Icon(
                    imageVector = Icons.Filled.Refresh,
                    contentDescription = "Coba unggah ulang ${payload.name}",
                    tint = ocongColors.danger,
                    modifier = Modifier.size(16.dp),
                  )
                }
              }

              IconButton(
                onClick = { onRemove(item.id) },
                modifier = Modifier.size(36.dp).testTag("chat_remove_attachment_${item.id}"),
              ) {
                Icon(
                  imageVector = Icons.Filled.Close,
                  contentDescription = "Hapus lampiran ${payload.name}",
                  tint = ocongColors.textMuted,
                  modifier = Modifier.size(16.dp),
                )
              }
            }
          }
        }
      }
    }
  }
}

@Composable
fun CameraCaptureModeDialog(
  onCapturePhoto: () -> Unit,
  onCaptureVideo: () -> Unit,
  onCaptureExternal: (() -> Unit)? = null,
  onDismiss: () -> Unit,
) {
  val ocongColors = LocalOcongColors.current
  OcongAdaptiveDialog(
    onDismissRequest = onDismiss,
    title = "Kamera Ocong AI",
    actions = {
      TextButton(onClick = onDismiss, modifier = Modifier.heightIn(min = 48.dp)) {
        Text("Tutup")
      }
    },
  ) {
    Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
      Text(
        text = "Ambil foto kode/error di layar atau rekam video pendek (maks. 15 MB) langsung via CameraX untuk dianalisis Ocong AI.",
        style = MaterialTheme.typography.bodySmall,
        color = ocongColors.textSecondary,
      )
      Row(
        modifier = Modifier.fillMaxWidth(),
        horizontalArrangement = Arrangement.spacedBy(10.dp),
      ) {
        Button(
          onClick = {
            onDismiss()
            onCapturePhoto()
          },
          modifier = Modifier.weight(1f).heightIn(min = 48.dp).testTag("camera_take_photo_btn"),
        ) {
          Icon(Icons.Filled.CameraAlt, contentDescription = null, modifier = Modifier.size(18.dp))
          Spacer(modifier = Modifier.width(6.dp))
          Text("Foto")
        }
        OutlinedButton(
          onClick = {
            onDismiss()
            onCaptureVideo()
          },
          modifier = Modifier.weight(1f).heightIn(min = 48.dp).testTag("camera_take_video_btn"),
        ) {
          Icon(Icons.Filled.Videocam, contentDescription = null, modifier = Modifier.size(18.dp))
          Spacer(modifier = Modifier.width(6.dp))
          Text("Video")
        }
      }
      if (onCaptureExternal != null) {
        OutlinedButton(
          onClick = {
            onDismiss()
            onCaptureExternal()
          },
          modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp).testTag("camera_external_intent_btn"),
        ) {
          Icon(Icons.Filled.OpenInNew, contentDescription = null, modifier = Modifier.size(18.dp))
          Spacer(modifier = Modifier.width(6.dp))
          Text(
            text = "Kamera Sistem (Fallback CameraX)",
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
          )
        }
      }
    }
  }
}

@Composable
fun ShareConversationDialog(
  shareUrl: String,
  onRevokeShare: () -> Unit,
  onDismiss: () -> Unit,
) {
  val ocongColors = LocalOcongColors.current
  val clipboard = LocalClipboardManager.current
  val context = LocalContext.current
  var copied by remember { mutableStateOf(false) }

  OcongAdaptiveDialog(
    onDismissRequest = onDismiss,
    title = "Bagikan Percakapan",
    actions = {
      TextButton(
        onClick = onRevokeShare,
        modifier = Modifier.heightIn(min = 48.dp).testTag("share_revoke_btn"),
      ) {
        Text("Cabut Tautan", color = ocongColors.danger)
      }
      TextButton(onClick = onDismiss, modifier = Modifier.heightIn(min = 48.dp)) {
        Text("Tutup")
      }
    },
  ) {
    Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
      Text(
        text = "Siapa pun yang memiliki tautan ini dapat melihat percakapan dalam mode baca saja.",
        style = MaterialTheme.typography.bodySmall,
        color = ocongColors.textSecondary,
      )
      Surface(
        shape = RoundedCornerShape(10.dp),
        color = ocongColors.bgInput,
        border = BorderStroke(1.dp, ocongColors.border),
      ) {
        Text(
          text = shareUrl,
          style = MaterialTheme.typography.bodySmall,
          color = ocongColors.textPrimary,
          modifier = Modifier.fillMaxWidth().padding(12.dp).testTag("share_url_text"),
        )
      }
      Row(
        modifier = Modifier.fillMaxWidth(),
        horizontalArrangement = Arrangement.spacedBy(8.dp),
      ) {
        Button(
          onClick = {
            clipboard.setText(AnnotatedString(shareUrl))
            copied = true
          },
          modifier = Modifier.weight(1f).heightIn(min = 48.dp).testTag("share_copy_btn"),
        ) {
          Icon(Icons.Filled.ContentCopy, contentDescription = null, modifier = Modifier.size(16.dp))
          Spacer(modifier = Modifier.width(6.dp))
          Text(if (copied) "Disalin" else "Salin Link")
        }
        OutlinedButton(
          onClick = { MediaAttachmentHelper.shareText(context, "Percakapan Chat Ocong", shareUrl) },
          modifier = Modifier.weight(1f).heightIn(min = 48.dp).testTag("share_sheet_btn"),
        ) {
          Icon(Icons.Filled.Share, contentDescription = null, modifier = Modifier.size(16.dp))
          Spacer(modifier = Modifier.width(6.dp))
          Text("Bagikan")
        }
      }
    }
  }
}

@Composable
fun MemoryManagerDialog(
  memories: List<MemoryDto>,
  isLoading: Boolean,
  onAddMemory: (String, String) -> Unit,
  onDeleteMemory: (String) -> Unit,
  onClearAll: () -> Unit,
  onDismiss: () -> Unit,
) {
  val ocongColors = LocalOcongColors.current
  var contentDraft by remember { mutableStateOf("") }
  var selectedCategory by remember { mutableStateOf("preference") }
  var catMenuOpen by remember { mutableStateOf(false) }
  val categories = listOf("preference", "stack", "style", "project")

  OcongAdaptiveDialog(
    onDismissRequest = onDismiss,
    title = "Memory & Konteks Ocong AI",
    actions = {
      if (memories.isNotEmpty()) {
        TextButton(
          onClick = onClearAll,
          modifier = Modifier.heightIn(min = 48.dp).testTag("memory_clear_all_btn"),
        ) {
          Text("Hapus Semua", color = ocongColors.danger)
        }
      }
      TextButton(onClick = onDismiss, modifier = Modifier.heightIn(min = 48.dp)) {
        Text("Tutup")
      }
    },
  ) { spec ->
    Column(
      modifier = Modifier.fillMaxWidth().heightIn(max = if (spec.isShortHeight) 220.dp else 400.dp),
      verticalArrangement = Arrangement.spacedBy(8.dp),
    ) {
      if (!spec.isShortHeight) {
        Text(
          text = "Ocong AI akan mengingat preferensi tech stack atau gaya coding kamu di seluruh percakapan.",
          style = MaterialTheme.typography.bodySmall,
          color = ocongColors.textSecondary,
        )
      }
      if (spec.useTwoColumnForm) {
        Row(
          modifier = Modifier.fillMaxWidth(),
          horizontalArrangement = Arrangement.spacedBy(8.dp),
          verticalAlignment = Alignment.CenterVertically,
        ) {
          Box {
            OutlinedButton(
              onClick = { catMenuOpen = true },
              modifier = Modifier.heightIn(min = 48.dp),
            ) {
              Text(selectedCategory)
            }
            DropdownMenu(expanded = catMenuOpen, onDismissRequest = { catMenuOpen = false }) {
              categories.forEach { cat ->
                DropdownMenuItem(
                  text = { Text(cat) },
                  onClick = {
                    selectedCategory = cat
                    catMenuOpen = false
                  },
                )
              }
            }
          }
          OutlinedTextField(
            value = contentDraft,
            onValueChange = { contentDraft = it.take(300) },
            placeholder = { OcongPlaceholderText(stringResource(R.string.placeholder_memory_content)) },
            singleLine = true,
            modifier = Modifier.weight(1f).testTag("memory_content_input"),
          )
          Button(
            onClick = {
              onAddMemory(contentDraft, selectedCategory)
              contentDraft = ""
            },
            enabled = contentDraft.isNotBlank(),
            modifier = Modifier.heightIn(min = 48.dp).testTag("memory_add_btn"),
          ) {
            Text("Simpan")
          }
        }
      } else {
        Box {
          OutlinedButton(
            onClick = { catMenuOpen = true },
            modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp),
          ) {
            Text("Kategori: $selectedCategory")
          }
          DropdownMenu(expanded = catMenuOpen, onDismissRequest = { catMenuOpen = false }) {
            categories.forEach { cat ->
              DropdownMenuItem(
                text = { Text(cat) },
                onClick = {
                  selectedCategory = cat
                  catMenuOpen = false
                },
              )
            }
          }
        }
        Row(
          modifier = Modifier.fillMaxWidth(),
          horizontalArrangement = Arrangement.spacedBy(8.dp),
          verticalAlignment = Alignment.CenterVertically,
        ) {
          OutlinedTextField(
            value = contentDraft,
            onValueChange = { contentDraft = it.take(300) },
            placeholder = { OcongPlaceholderText(stringResource(R.string.placeholder_memory_content)) },
            singleLine = true,
            modifier = Modifier.weight(1f).testTag("memory_content_input"),
          )
          Button(
            onClick = {
              onAddMemory(contentDraft, selectedCategory)
              contentDraft = ""
            },
            enabled = contentDraft.isNotBlank(),
            modifier = Modifier.heightIn(min = 48.dp).testTag("memory_add_btn"),
          ) {
            Text("Simpan")
          }
        }
      }
      HorizontalDivider(color = ocongColors.borderSubtle)

      if (isLoading) {
        Box(modifier = Modifier.fillMaxWidth().padding(12.dp), contentAlignment = Alignment.Center) {
          CircularProgressIndicator(modifier = Modifier.size(24.dp), color = ocongColors.accent)
        }
      } else if (memories.isEmpty()) {
        Text(
          text = "Belum ada memory tersimpan.",
          style = MaterialTheme.typography.bodySmall,
          color = ocongColors.textMuted,
        )
      } else {
        LazyColumn(
          modifier = Modifier.weight(1f, fill = false).fillMaxWidth(),
          verticalArrangement = Arrangement.spacedBy(6.dp),
        ) {
          items(memories, key = { it.id.ifBlank { it.content } }) { mem ->
            Surface(
              shape = RoundedCornerShape(10.dp),
              color = ocongColors.bgInput,
              border = BorderStroke(1.dp, ocongColors.borderSubtle),
            ) {
              Row(
                modifier = Modifier.fillMaxWidth().padding(start = 10.dp, top = 6.dp, bottom = 6.dp, end = 4.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(8.dp),
              ) {
                Column(modifier = Modifier.weight(1f)) {
                  Text(
                    text = mem.category.uppercase(),
                    style = MaterialTheme.typography.labelSmall,
                    color = ocongColors.accent,
                    fontWeight = FontWeight.Bold,
                  )
                  Text(
                    text = mem.content,
                    style = MaterialTheme.typography.bodySmall,
                    color = ocongColors.textPrimary,
                  )
                }
                IconButton(
                  onClick = { onDeleteMemory(mem.id) },
                  modifier = Modifier.size(48.dp),
                ) {
                  Icon(Icons.Filled.Delete, contentDescription = "Hapus memory", tint = ocongColors.danger)
                }
              }
            }
          }
        }
      }
    }
  }
}

@Composable
fun OcongFeatureModalDialog(
  modal: OcongFeatureModal,
  messages: List<ChatMessageModel>,
  schedules: List<ScheduleDto>,
  isLoadingSchedules: Boolean,
  onCreateSchedule: (String, OcongTool) -> Unit,
  onUseSchedule: (ScheduleDto) -> Unit,
  onDeleteSchedule: (String) -> Unit,
  onOpenDiffViewer: (CodeDiffPair) -> Unit,
  onApplyStarterPrompt: (OcongTool, String) -> Unit,
  onDismiss: () -> Unit,
  onPreviewImage: ((UploadedFileDto) -> Unit)? = null,
) {
  val ocongColors = LocalOcongColors.current
  var scheduleTitle by remember { mutableStateOf("") }
  var scheduleTool by remember { mutableStateOf(OcongTool.REVIEW) }
  var scheduleMenuOpen by remember { mutableStateOf(false) }

  OcongAdaptiveDialog(
    onDismissRequest = onDismiss,
    title = modal.title,
    actions = {
      TextButton(onClick = onDismiss, modifier = Modifier.heightIn(min = 48.dp)) {
        Text("Tutup")
      }
    },
  ) { spec ->
    Column(
      modifier = Modifier.fillMaxWidth().heightIn(max = if (spec.isShortHeight) 220.dp else 440.dp),
      verticalArrangement = Arrangement.spacedBy(8.dp),
    ) {
      when (modal) {
        OcongFeatureModal.GAMBAR -> {
          val allAttachments: List<UploadedFileDto> =
            remember(messages) { messages.flatMap { it.attachmentsMeta } }
          if (allAttachments.isEmpty()) {
            Text(
              text = "Belum ada foto, video, atau file kode di percakapan aktif.",
              style = MaterialTheme.typography.bodySmall,
              color = ocongColors.textSecondary,
            )
          } else {
            LazyColumn(verticalArrangement = Arrangement.spacedBy(8.dp)) {
              items(allAttachments) { item ->
                if (item.isImageAttachment()) {
                  ChatAttachmentImageCard(
                    attachment = item,
                    modifier = Modifier.fillMaxWidth().heightIn(min = 120.dp, max = 200.dp),
                    onClick = { onPreviewImage?.invoke(item) },
                  )
                } else {
                  Surface(
                    shape = RoundedCornerShape(10.dp),
                    color = ocongColors.bgInput,
                    border = BorderStroke(1.dp, ocongColors.borderSubtle),
                  ) {
                    Row(
                      modifier = Modifier.fillMaxWidth().padding(12.dp),
                      verticalAlignment = Alignment.CenterVertically,
                      horizontalArrangement = Arrangement.spacedBy(10.dp),
                    ) {
                      Icon(
                        imageVector = if (item.mediaKind == "video") Icons.Filled.Videocam else Icons.Filled.Description,
                        contentDescription = null,
                        tint = ocongColors.accent,
                      )
                      Column(modifier = Modifier.weight(1f)) {
                        Text(item.name, style = MaterialTheme.typography.bodySmall, color = ocongColors.textPrimary)
                        Text(
                          "${item.type.uppercase()} · ${formatBytesCompact(item.size)}",
                          style = MaterialTheme.typography.labelSmall,
                          color = ocongColors.textMuted,
                        )
                      }
                    }
                  }
                }
              }
            }
          }
        }
        OcongFeatureModal.TERJADWAL -> {
          if (spec.useTwoColumnForm) {
            Row(
              modifier = Modifier.fillMaxWidth(),
              horizontalArrangement = Arrangement.spacedBy(8.dp),
              verticalAlignment = Alignment.CenterVertically,
            ) {
              Box {
                OutlinedButton(
                  onClick = { scheduleMenuOpen = true },
                  modifier = Modifier.heightIn(min = 48.dp),
                ) {
                  Text(scheduleTool.label)
                }
                DropdownMenu(expanded = scheduleMenuOpen, onDismissRequest = { scheduleMenuOpen = false }) {
                  listOf(OcongTool.REVIEW, OcongTool.DEBUG, OcongTool.OPTIMIZE, OcongTool.ANALYZE).forEach { t ->
                    DropdownMenuItem(
                      text = { Text(t.label) },
                      onClick = {
                        scheduleTool = t
                        scheduleMenuOpen = false
                      },
                    )
                  }
                }
              }
              OutlinedTextField(
                value = scheduleTitle,
                onValueChange = { scheduleTitle = it.take(80) },
                placeholder = { OcongPlaceholderText(stringResource(R.string.placeholder_schedule_title)) },
                singleLine = true,
                modifier = Modifier.weight(1f).testTag("schedule_title_input"),
              )
              Button(
                onClick = {
                  onCreateSchedule(scheduleTitle, scheduleTool)
                  scheduleTitle = ""
                },
                enabled = scheduleTitle.isNotBlank(),
                modifier = Modifier.heightIn(min = 48.dp).testTag("schedule_create_btn"),
              ) {
                Text("Simpan")
              }
            }
          } else {
            Box {
              OutlinedButton(
                onClick = { scheduleMenuOpen = true },
                modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp),
              ) {
                Text("Tool: ${scheduleTool.label}")
              }
              DropdownMenu(expanded = scheduleMenuOpen, onDismissRequest = { scheduleMenuOpen = false }) {
                listOf(OcongTool.REVIEW, OcongTool.DEBUG, OcongTool.OPTIMIZE, OcongTool.ANALYZE).forEach { t ->
                  DropdownMenuItem(
                    text = { Text(t.label) },
                    onClick = {
                      scheduleTool = t
                      scheduleMenuOpen = false
                    },
                  )
                }
              }
            }
            Row(
              modifier = Modifier.fillMaxWidth(),
              horizontalArrangement = Arrangement.spacedBy(8.dp),
              verticalAlignment = Alignment.CenterVertically,
            ) {
              OutlinedTextField(
                value = scheduleTitle,
                onValueChange = { scheduleTitle = it.take(80) },
                placeholder = { OcongPlaceholderText(stringResource(R.string.placeholder_schedule_title)) },
                singleLine = true,
                modifier = Modifier.weight(1f).testTag("schedule_title_input"),
              )
              Button(
                onClick = {
                  onCreateSchedule(scheduleTitle, scheduleTool)
                  scheduleTitle = ""
                },
                enabled = scheduleTitle.isNotBlank(),
                modifier = Modifier.heightIn(min = 48.dp).testTag("schedule_create_btn"),
              ) {
                Text("Simpan")
              }
            }
          }
          if (isLoadingSchedules) {
            Box(modifier = Modifier.fillMaxWidth().padding(12.dp), contentAlignment = Alignment.Center) {
              CircularProgressIndicator(modifier = Modifier.size(22.dp))
            }
          } else if (schedules.isEmpty()) {
            Text(
              text = "Belum ada jadwal audit tersimpan.",
              style = MaterialTheme.typography.bodySmall,
              color = ocongColors.textMuted,
            )
          } else {
            LazyColumn(
              modifier = Modifier.weight(1f, fill = false),
              verticalArrangement = Arrangement.spacedBy(8.dp),
            ) {
              items(schedules, key = { it.id.ifBlank { it.title } }) { sch ->
                Surface(
                  shape = RoundedCornerShape(10.dp),
                  color = ocongColors.bgInput,
                  border = BorderStroke(1.dp, ocongColors.borderSubtle),
                ) {
                  Column(
                    modifier = Modifier.fillMaxWidth().padding(10.dp),
                    verticalArrangement = Arrangement.spacedBy(6.dp),
                  ) {
                    Text(sch.title, fontWeight = FontWeight.SemiBold, color = ocongColors.textPrimary)
                    Text("Tool: ${sch.tool}", style = MaterialTheme.typography.labelSmall, color = ocongColors.textMuted)
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                      Button(
                        onClick = { onUseSchedule(sch) },
                        modifier = Modifier.heightIn(min = 48.dp),
                      ) {
                        Icon(Icons.Filled.PlayArrow, contentDescription = null, modifier = Modifier.size(16.dp))
                        Spacer(modifier = Modifier.width(4.dp))
                        Text("Pakai")
                      }
                      OutlinedButton(
                        onClick = { onDeleteSchedule(sch.id) },
                        colors = ButtonDefaults.outlinedButtonColors(contentColor = ocongColors.danger),
                        modifier = Modifier.heightIn(min = 48.dp),
                      ) {
                        Text("Hapus")
                      }
                    }
                  }
                }
              }
            }
          }
        }
        OcongFeatureModal.PUSTAKA -> {
          val fixes =
            remember(messages) {
              messages.mapIndexedNotNull { idx, msg ->
                if (msg.role == "assistant") DiffEngine.extractCodePairFromMessages(msg, idx, messages)
                else null
              }
            }
          if (fixes.isEmpty()) {
            Text(
              text = "Belum ada kode perbaikan di percakapan ini.",
              style = MaterialTheme.typography.bodySmall,
              color = ocongColors.textSecondary,
            )
          } else {
            LazyColumn(verticalArrangement = Arrangement.spacedBy(8.dp)) {
              items(fixes.indices.toList()) { idx ->
                val pair = fixes[idx]
                Surface(
                  shape = RoundedCornerShape(10.dp),
                  color = ocongColors.bgInput,
                  border = BorderStroke(1.dp, ocongColors.borderSubtle),
                ) {
                  Row(
                    modifier = Modifier.fillMaxWidth().padding(12.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.SpaceBetween,
                  ) {
                    Column(modifier = Modifier.weight(1f)) {
                      Text("Perbaikan #${idx + 1} (${pair.language})", fontWeight = FontWeight.SemiBold, color = ocongColors.textPrimary)
                      Text("${pair.fixed.lines().size} baris kode", style = MaterialTheme.typography.labelSmall, color = ocongColors.textMuted)
                    }
                    OutlinedButton(
                      onClick = {
                        onDismiss()
                        onOpenDiffViewer(pair)
                      },
                      modifier = Modifier.heightIn(min = 48.dp),
                    ) {
                      Icon(Icons.Filled.Difference, contentDescription = null, modifier = Modifier.size(16.dp))
                      Spacer(modifier = Modifier.width(4.dp))
                      Text("Diff")
                    }
                  }
                }
              }
            }
          }
        }
        OcongFeatureModal.PLUGIN -> {
          val tools = listOf(OcongTool.ANALYZE, OcongTool.DEBUG, OcongTool.REVIEW, OcongTool.OPTIMIZE, OcongTool.EXPLAIN)
          LazyColumn(verticalArrangement = Arrangement.spacedBy(8.dp)) {
            items(tools) { tool ->
              Surface(
                shape = RoundedCornerShape(10.dp),
                color = ocongColors.bgInput,
                border = BorderStroke(1.dp, ocongColors.borderSubtle),
              ) {
                Row(
                  modifier = Modifier.fillMaxWidth().padding(12.dp),
                  verticalAlignment = Alignment.CenterVertically,
                  horizontalArrangement = Arrangement.spacedBy(10.dp),
                ) {
                  Column(modifier = Modifier.weight(1f)) {
                    Text(tool.label, fontWeight = FontWeight.SemiBold, color = ocongColors.textPrimary)
                    Text(tool.subtitle, style = MaterialTheme.typography.bodySmall, color = ocongColors.textSecondary)
                  }
                  Button(
                    onClick = { onApplyStarterPrompt(tool, "") },
                    modifier = Modifier.heightIn(min = 48.dp),
                  ) {
                    Text("Pakai")
                  }
                }
              }
            }
          }
        }
        OcongFeatureModal.JELAJAHI -> {
          val templates =
            listOf(
              Triple(
                "Perbaiki Bug Async / Promise",
                OcongTool.DEBUG,
                "Benerin kode JS gw yang error unhandled promise rejection ini dong:\n\n```js\n// Tempel kode async lu di sini\n```",
              ),
              Triple(
                "Audit Keamanan & SQL Injection",
                OcongTool.REVIEW,
                "Review keamanan kode backend gw ini, ada celah SQLi/XSS nggak:\n\n```js\n// Tempel kode endpoint lu di sini\n```",
              ),
              Triple(
                "Optimasi Query / Loop Lambat",
                OcongTool.OPTIMIZE,
                "Kode gw lemot banget pas datanya gede, optimasiin dong:\n\n```js\n// Tempel fungsi/query lu di sini\n```",
              ),
              Triple(
                "Analisis Error Log / Stack Trace",
                OcongTool.EXPLAIN,
                "Error ini maksudnya apaan sih? Ini kode sama log-nya:\n\n```text\n// Tempel stack trace lu di sini\n```",
              ),
            )
          LazyColumn(verticalArrangement = Arrangement.spacedBy(8.dp)) {
            items(templates) { (title, tool, prompt) ->
              Surface(
                shape = RoundedCornerShape(10.dp),
                color = ocongColors.bgInput,
                border = BorderStroke(1.dp, ocongColors.borderSubtle),
              ) {
                Column(
                  modifier = Modifier.fillMaxWidth().padding(12.dp),
                  verticalArrangement = Arrangement.spacedBy(6.dp),
                ) {
                  Text(title, fontWeight = FontWeight.SemiBold, color = ocongColors.textPrimary)
                  Text("Mode: ${tool.label}", style = MaterialTheme.typography.labelSmall, color = ocongColors.textMuted)
                  OutlinedButton(
                    onClick = { onApplyStarterPrompt(tool, prompt) },
                    modifier = Modifier.heightIn(min = 48.dp),
                  ) {
                    Text("Gunakan Template")
                  }
                }
              }
            }
          }
        }
      }
    }
  }
}

private fun formatBytesCompact(bytes: Long): String {
  return when {
    bytes < 1024L -> "$bytes B"
    bytes < 1024L * 1024L -> "${(bytes / 1024.0).toInt()} KB"
    else -> String.format(Locale.US, "%.1f MB", bytes / (1024.0 * 1024.0))
  }
}
