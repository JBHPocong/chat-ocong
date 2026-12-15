package com.example.ui.chat

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.OpenInNew
import androidx.compose.material.icons.filled.AutoAwesome
import androidx.compose.material.icons.filled.Check
import androidx.compose.material.icons.filled.ContentCopy
import androidx.compose.material.icons.filled.Delete
import androidx.compose.material.icons.filled.Description
import androidx.compose.material.icons.filled.Difference
import androidx.compose.material.icons.filled.Edit
import androidx.compose.material.icons.filled.PlayArrow
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.material.icons.filled.ThumbDown
import androidx.compose.material.icons.filled.ThumbUp
import androidx.compose.material.icons.filled.Videocam
import androidx.compose.material3.Button
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.example.R
import com.example.core.chat.ChatProjectExtractor
import com.example.core.chat.DeepResearchClassifier
import com.example.core.chat.ExtractedChatProject
import com.example.core.diff.CodeDiffPair
import com.example.core.diff.DiffEngine
import com.example.core.network.UploadedFileDto
import com.example.data.repository.ChatMessageModel
import com.example.ui.theme.LocalOcongColors
import com.example.ui.theme.OcongPlaceholderText
import kotlinx.coroutines.delay

@OptIn(ExperimentalLayoutApi::class)
@Composable
fun UserMessageBubble(
  message: ChatMessageModel,
  isEditing: Boolean,
  editingText: String,
  isStreaming: Boolean,
  onStartEdit: () -> Unit,
  onEditTextChange: (String) -> Unit,
  onSubmitEdit: () -> Unit,
  onCancelEdit: () -> Unit,
  onPreviewImage: ((UploadedFileDto) -> Unit)? = null,
) {
  val ocongColors = LocalOcongColors.current
  val clipboard = LocalClipboardManager.current
  var copied by remember { mutableStateOf(false) }

  LaunchedEffect(copied) {
    if (copied) {
      delay(1600)
      copied = false
    }
  }

  Column(
    modifier = Modifier.fillMaxWidth(),
    horizontalAlignment = Alignment.End,
  ) {
    if (isEditing) {
      Surface(
        shape = RoundedCornerShape(16.dp),
        color = ocongColors.bgInput,
        border = BorderStroke(1.dp, ocongColors.accent),
        modifier = Modifier.widthIn(max = 600.dp).fillMaxWidth().testTag("chat_msg_user_${message.id}"),
      ) {
        Column(
          modifier = Modifier.padding(horizontal = 14.dp, vertical = 12.dp),
          verticalArrangement = Arrangement.spacedBy(10.dp),
        ) {
          OutlinedTextField(
            value = editingText,
            onValueChange = onEditTextChange,
            placeholder = {
              OcongPlaceholderText(
                text = stringResource(R.string.placeholder_chat_edit_message),
                maxLines = 2,
              )
            },
            modifier = Modifier.fillMaxWidth().testTag("chat_edit_input"),
            maxLines = 6,
          )
          Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.End,
            verticalAlignment = Alignment.CenterVertically,
          ) {
            TextButton(
              onClick = onCancelEdit,
              modifier = Modifier.heightIn(min = 48.dp).testTag("chat_edit_cancel_button"),
            ) {
              Text("Batal")
            }
            Spacer(modifier = Modifier.width(6.dp))
            Button(
              onClick = onSubmitEdit,
              modifier = Modifier.heightIn(min = 48.dp).testTag("chat_edit_save_button"),
            ) {
              Text("Simpan & Kirim")
            }
          }
        }
      }
    } else {
      Surface(
        shape = RoundedCornerShape(18.dp),
        color = ocongColors.bgInput,
        modifier = Modifier.widthIn(max = 580.dp).testTag("chat_msg_user_${message.id}"),
      ) {
        Column(
          modifier = Modifier.padding(horizontal = 16.dp, vertical = 11.dp),
          verticalArrangement = Arrangement.spacedBy(6.dp),
        ) {
          if (message.toolUsed.isNotBlank()) {
            Surface(
              shape = RoundedCornerShape(999.dp),
              color = ocongColors.indigoActiveBg,
              border = BorderStroke(1.dp, ocongColors.indigoActiveBorder),
            ) {
              Text(
                text = "Tool: ${message.toolUsed.uppercase()}",
                style = MaterialTheme.typography.labelSmall,
                color = ocongColors.indigoActiveText,
                modifier = Modifier.padding(horizontal = 8.dp, vertical = 2.dp),
              )
            }
          }
          if (message.attachmentsMeta.isNotEmpty()) {
            val imageAttachments =
              remember(message.attachmentsMeta) {
                message.attachmentsMeta.filter { it.isImageAttachment() }
              }
            val otherAttachments =
              remember(message.attachmentsMeta) {
                message.attachmentsMeta.filterNot { it.isImageAttachment() }
              }

            if (imageAttachments.isNotEmpty()) {
              if (imageAttachments.size == 1) {
                val att = imageAttachments.first()
                ChatAttachmentImageCard(
                  attachment = att,
                  modifier =
                    Modifier
                      .fillMaxWidth()
                      .widthIn(min = 180.dp, max = 300.dp)
                      .heightIn(min = 140.dp, max = 240.dp)
                      .testTag("chat_msg_image_${message.id}_0"),
                  onClick = { onPreviewImage?.invoke(att) },
                )
              } else {
                FlowRow(
                  horizontalArrangement = Arrangement.spacedBy(8.dp),
                  verticalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                  imageAttachments.forEachIndexed { idx, att ->
                    ChatAttachmentImageCard(
                      attachment = att,
                      modifier =
                        Modifier
                          .size(132.dp)
                          .testTag("chat_msg_image_${message.id}_$idx"),
                      onClick = { onPreviewImage?.invoke(att) },
                    )
                  }
                }
              }
            }

            if (otherAttachments.isNotEmpty()) {
              FlowRow(
                horizontalArrangement = Arrangement.spacedBy(6.dp),
                verticalArrangement = Arrangement.spacedBy(6.dp),
              ) {
                otherAttachments.forEachIndexed { idx, att ->
                  Surface(
                    shape = RoundedCornerShape(10.dp),
                    color = ocongColors.bgElevated,
                    border = BorderStroke(1.dp, ocongColors.borderSubtle),
                    modifier = Modifier.testTag("chat_msg_file_${message.id}_$idx"),
                  ) {
                    Row(
                      modifier = Modifier.padding(horizontal = 10.dp, vertical = 6.dp),
                      verticalAlignment = Alignment.CenterVertically,
                      horizontalArrangement = Arrangement.spacedBy(6.dp),
                    ) {
                      Icon(
                        imageVector =
                          if (att.mediaKind == "video") Icons.Filled.Videocam
                          else Icons.Filled.Description,
                        contentDescription = null,
                        tint = ocongColors.accent,
                        modifier = Modifier.size(16.dp),
                      )
                      Column(modifier = Modifier.widthIn(max = 180.dp)) {
                        Text(
                          text = att.name.ifBlank { "Lampiran" },
                          style = MaterialTheme.typography.labelSmall,
                          color = ocongColors.textPrimary,
                          maxLines = 1,
                          overflow = TextOverflow.Ellipsis,
                        )
                        Text(
                          text = "${att.type.uppercase()} · ${formatAttachmentSize(att.size)}",
                          style = MaterialTheme.typography.labelSmall,
                          color = ocongColors.textMuted,
                          maxLines = 1,
                        )
                      }
                    }
                  }
                }
              }
            }
          }
          if (message.content.isNotBlank()) {
            Text(
              text = message.content,
              style = MaterialTheme.typography.bodyLarge,
              color = ocongColors.textPrimary,
            )
          }
        }
      }

      if (!isStreaming) {
        Row(
          horizontalArrangement = Arrangement.End,
          verticalAlignment = Alignment.CenterVertically,
          modifier = Modifier.padding(top = 2.dp),
        ) {
          IconButton(
            onClick = {
              clipboard.setText(AnnotatedString(message.content))
              copied = true
            },
            modifier = Modifier.size(48.dp),
          ) {
            Icon(
              imageVector = if (copied) Icons.Filled.Check else Icons.Filled.ContentCopy,
              contentDescription = "Salin pesan",
              tint = if (copied) ocongColors.success else ocongColors.textMuted,
              modifier = Modifier.size(15.dp),
            )
          }
          IconButton(
            onClick = onStartEdit,
            modifier = Modifier.size(48.dp).testTag("chat_edit_btn_${message.id}"),
          ) {
            Icon(
              imageVector = Icons.Filled.Edit,
              contentDescription = "Edit pesan",
              tint = ocongColors.textMuted,
              modifier = Modifier.size(15.dp),
            )
          }
        }
      }
    }
  }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
fun AssistantMessageCard(
  message: ChatMessageModel,
  messageIndex: Int,
  allMessages: List<ChatMessageModel>,
  isDarkTheme: Boolean,
  streamingStatusLabel: String,
  isAnyStreaming: Boolean,
  onRegenerate: () -> Unit,
  onFeedback: (String) -> Unit,
  onDeleteMessage: () -> Unit,
  onOpenDiff: (CodeDiffPair) -> Unit,
  onOpenInWorkspace: ((ExtractedChatProject) -> Unit)? = null,
) {
  val ocongColors = LocalOcongColors.current
  val clipboard = LocalClipboardManager.current
  val uriHandler = LocalUriHandler.current
  var copied by remember { mutableStateOf(false) }

  LaunchedEffect(copied) {
    if (copied) {
      delay(1800)
      copied = false
    }
  }

  val diffPair =
    remember(message.id, message.content, message.originalCode, message.fixedCode, message.streaming) {
      if (message.streaming) null
      else DiffEngine.extractCodePairFromMessages(message, messageIndex, allMessages)
    }

  val extractedProject =
    remember(message.id, message.content, message.streaming, onOpenInWorkspace) {
      if (message.streaming || onOpenInWorkspace == null) null
      else ChatProjectExtractor.extract(message.content, fallbackTitle = "Project dari Chat")
    }

  // Open editorial layout matching website .assistant-shell (avatar left + clean full-width column)
  Row(
    modifier = Modifier.fillMaxWidth().testTag("chat_msg_ai_${message.id}"),
    horizontalArrangement = Arrangement.spacedBy(12.dp),
    verticalAlignment = Alignment.Top,
  ) {
    Surface(
      shape = CircleShape,
      color = ocongColors.indigoActiveBg,
      border = BorderStroke(1.dp, ocongColors.indigoActiveBorder),
      modifier = Modifier.padding(top = 2.dp).size(28.dp),
    ) {
      Box(contentAlignment = Alignment.Center) {
        Icon(
          imageVector = Icons.Filled.AutoAwesome,
          contentDescription = "Ocong AI",
          tint = ocongColors.accent,
          modifier = Modifier.size(15.dp),
        )
      }
    }

    Column(
      modifier = Modifier.weight(1f),
      verticalArrangement = Arrangement.spacedBy(10.dp),
    ) {
      if (message.toolUsed.isNotBlank()) {
        Row(
          verticalAlignment = Alignment.CenterVertically,
          horizontalArrangement = Arrangement.spacedBy(6.dp),
        ) {
          Surface(
            shape = RoundedCornerShape(999.dp),
            color = ocongColors.bgInput,
            border = BorderStroke(1.dp, ocongColors.borderSubtle),
          ) {
            Text(
              text = message.toolUsed.uppercase(),
              style = MaterialTheme.typography.labelSmall,
              color = ocongColors.accent,
              modifier = Modifier.padding(horizontal = 8.dp, vertical = 2.dp),
            )
          }
        }
      }

      // Live streaming thinking badge + typing indicator matching .ocong-thinking-badge / .typing-dots
      AnimatedVisibility(visible = message.streaming) {
        StreamingThinkingBadge(label = streamingStatusLabel)
      }

      if (message.content.isNotBlank()) {
        MarkdownMessageView(
          markdown = message.content,
          isDarkTheme = isDarkTheme,
        )
      }

      // Warning banner (.ai-warning-banner)
      if (!message.streaming && message.warning.isNotBlank()) {
        Surface(
          shape = RoundedCornerShape(10.dp),
          color = ocongColors.warningBg,
          border = BorderStroke(1.dp, ocongColors.warning.copy(alpha = 0.5f)),
        ) {
          Row(
            modifier = Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 10.dp),
            verticalAlignment = Alignment.Top,
            horizontalArrangement = Arrangement.spacedBy(10.dp),
          ) {
            Surface(
              shape = CircleShape,
              color = ocongColors.warning.copy(alpha = 0.25f),
              border = BorderStroke(1.dp, ocongColors.warning.copy(alpha = 0.6f)),
              modifier = Modifier.padding(top = 1.dp).size(18.dp),
            ) {
              Box(contentAlignment = Alignment.Center) {
                Text(
                  text = "!",
                  fontSize = 11.sp,
                  fontWeight = FontWeight.Bold,
                  color = ocongColors.warning,
                )
              }
            }
            Text(
              text = message.warning,
              style = MaterialTheme.typography.bodySmall,
              color = ocongColors.textPrimary,
              modifier = Modifier.weight(1f),
            )
          }
        }
      }

      // Compact collapsible Web Reference Sources (.ai-sources-box.is-compact)
      if (!message.streaming && message.sources.isNotEmpty()) {
        val compactSources =
          remember(message.sources) {
            val seenUrls = LinkedHashSet<String>()
            message.sources
              .asSequence()
              .filter { src ->
                val url = src.resolvedUrl.trim()
                url.startsWith("http://", ignoreCase = true) ||
                  url.startsWith("https://", ignoreCase = true)
              }
              .filter { src ->
                val key = src.resolvedUrl.trim().substringBefore('#').trimEnd('/').lowercase()
                seenUrls.add(key)
              }
              .take(8)
              .map { src ->
                val targetUrl = src.resolvedUrl.trim()
                val domain =
                  src.domain?.trim()?.takeIf { it.isNotBlank() }
                    ?: DeepResearchClassifier.extractHost(targetUrl)
                Triple(src, domain, targetUrl)
              }
              .toList()
          }

        if (compactSources.isNotEmpty()) {
          var sourcesExpanded by rememberSaveable(message.id) { mutableStateOf(message.autoExpandSources) }
          LaunchedEffect(message.autoExpandSources) {
            if (message.autoExpandSources) {
              sourcesExpanded = true
            }
          }

          Surface(
            shape = RoundedCornerShape(10.dp),
            color = ocongColors.bgSidebar,
            border = BorderStroke(1.dp, ocongColors.border),
            modifier = Modifier.fillMaxWidth().testTag("chat_sources_box_${message.id}"),
          ) {
            Column(modifier = Modifier.fillMaxWidth()) {
              Row(
                modifier = Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 8.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.SpaceBetween,
              ) {
                Text(
                  text = "Sumber Referensi (${compactSources.size})",
                  style = MaterialTheme.typography.labelSmall,
                  fontWeight = FontWeight.SemiBold,
                  color = ocongColors.textSecondary,
                  maxLines = 1,
                  overflow = TextOverflow.Ellipsis,
                  modifier = Modifier.weight(1f).padding(end = 8.dp),
                )
                Surface(
                  shape = RoundedCornerShape(999.dp),
                  color = ocongColors.bgInput,
                  border = BorderStroke(1.dp, ocongColors.borderSubtle),
                  modifier =
                    Modifier
                      .testTag("chat_sources_toggle_${message.id}")
                      .clickable { sourcesExpanded = !sourcesExpanded },
                ) {
                  Text(
                    text = if (sourcesExpanded) "Sembunyikan" else "Lihat sumber",
                    style = MaterialTheme.typography.labelSmall,
                    color = ocongColors.textPrimary,
                    maxLines = 1,
                    modifier = Modifier.padding(horizontal = 10.dp, vertical = 5.dp),
                  )
                }
              }

              AnimatedVisibility(visible = sourcesExpanded) {
                Column(
                  modifier = Modifier.fillMaxWidth().padding(start = 10.dp, end = 10.dp, bottom = 10.dp),
                  verticalArrangement = Arrangement.spacedBy(6.dp),
                ) {
                  compactSources.forEachIndexed { idx, (src, domainText, targetUrl) ->
                    Surface(
                      shape = RoundedCornerShape(8.dp),
                      color = ocongColors.bgMain,
                      border = BorderStroke(1.dp, ocongColors.borderSubtle),
                      modifier =
                        Modifier
                          .fillMaxWidth()
                          .testTag("chat_source_chip_${message.id}_$idx")
                          .clickable {
                            runCatching { uriHandler.openUri(targetUrl) }
                          },
                    ) {
                      Row(
                        modifier = Modifier.fillMaxWidth().padding(horizontal = 10.dp, vertical = 8.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                      ) {
                        Column(
                          modifier = Modifier.weight(1f),
                          verticalArrangement = Arrangement.spacedBy(2.dp),
                        ) {
                          Text(
                            text = src.title.ifBlank { domainText.ifBlank { targetUrl } },
                            style = MaterialTheme.typography.labelSmall,
                            fontWeight = FontWeight.Medium,
                            color = ocongColors.textPrimary,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                          )
                          Text(
                            text = if (domainText.isNotBlank()) "$domainText · $targetUrl" else targetUrl,
                            style = MaterialTheme.typography.labelSmall,
                            fontSize = 10.sp,
                            color = ocongColors.textMuted,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                          )
                        }
                        Icon(
                          imageVector = Icons.AutoMirrored.Filled.OpenInNew,
                          contentDescription = "Buka tautan",
                          tint = ocongColors.emeraldActiveText,
                          modifier = Modifier.size(14.dp),
                        )
                      }
                    }
                  }
                }
              }
            }
          }
        }
      }

      // Open extracted project directly in Workspace & Preview
      if (extractedProject != null && onOpenInWorkspace != null) {
        Surface(
          shape = RoundedCornerShape(10.dp),
          color = ocongColors.indigoActiveBg,
          border = BorderStroke(1.dp, ocongColors.indigoActiveBorder),
        ) {
          Row(
            modifier = Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 6.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.SpaceBetween,
          ) {
            Column(modifier = Modifier.weight(1f)) {
              Text(
                text = "Proyek ${extractedProject.template.uppercase()} terdeteksi",
                style = MaterialTheme.typography.labelMedium,
                fontWeight = FontWeight.SemiBold,
                color = ocongColors.indigoActiveText,
              )
              Text(
                text = "${extractedProject.files.size} file · Entry: ${extractedProject.entryFile}",
                style = MaterialTheme.typography.labelSmall,
                color = ocongColors.textSecondary,
              )
            }
            Button(
              onClick = { onOpenInWorkspace(extractedProject) },
              modifier = Modifier.heightIn(min = 48.dp).testTag("chat_open_workspace_btn_${message.id}"),
              shape = RoundedCornerShape(8.dp),
              contentPadding = PaddingValues(horizontal = 12.dp, vertical = 6.dp),
            ) {
              Icon(
                imageVector = Icons.Filled.PlayArrow,
                contentDescription = null,
                modifier = Modifier.size(16.dp),
              )
              Spacer(modifier = Modifier.width(6.dp))
              Text(
                text = "Buka di Workspace & Preview",
                style = MaterialTheme.typography.labelSmall,
              )
            }
          }
        }
      }

      // Diff Viewer CTA bar (.ai-fix-bar)
      if (diffPair != null) {
        Surface(
          shape = RoundedCornerShape(10.dp),
          color = ocongColors.bgSidebar,
          border = BorderStroke(1.dp, ocongColors.border),
        ) {
          Row(
            modifier = Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 6.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.SpaceBetween,
          ) {
            Text(
              text = "Code Fix Engine siap",
              style = MaterialTheme.typography.labelMedium,
              fontWeight = FontWeight.SemiBold,
              color = ocongColors.textSecondary,
              modifier = Modifier.weight(1f),
            )
            OutlinedButton(
              onClick = { onOpenDiff(diffPair) },
              modifier = Modifier.heightIn(min = 48.dp).testTag("chat_diff_btn_${message.id}"),
              shape = RoundedCornerShape(8.dp),
              contentPadding = PaddingValues(horizontal = 12.dp, vertical = 6.dp),
              border = BorderStroke(1.dp, ocongColors.border),
            ) {
              Icon(
                imageVector = Icons.Filled.Difference,
                contentDescription = null,
                tint = ocongColors.accent,
                modifier = Modifier.size(16.dp),
              )
              Spacer(modifier = Modifier.width(6.dp))
              Text(
                text = "Before/After & Diff",
                style = MaterialTheme.typography.labelSmall,
                color = ocongColors.textPrimary,
              )
            }
          }
        }
      }

      // Action row (.ai-actions-row)
      if (!message.streaming) {
        Row(
          modifier = Modifier.fillMaxWidth(),
          verticalAlignment = Alignment.CenterVertically,
          horizontalArrangement = Arrangement.spacedBy(2.dp),
        ) {
          IconButton(
            onClick = {
              clipboard.setText(AnnotatedString(message.content))
              copied = true
            },
            modifier = Modifier.size(48.dp).testTag("chat_copy_btn_${message.id}"),
          ) {
            Icon(
              imageVector = if (copied) Icons.Filled.Check else Icons.Filled.ContentCopy,
              contentDescription = "Salin respons",
              tint = if (copied) ocongColors.success else ocongColors.textMuted,
              modifier = Modifier.size(16.dp),
            )
          }
          if (!isAnyStreaming) {
            IconButton(
              onClick = onRegenerate,
              modifier = Modifier.size(48.dp).testTag("chat_regen_btn_${message.id}"),
            ) {
              Icon(
                imageVector = Icons.Filled.Refresh,
                contentDescription = "Generate ulang",
                tint = ocongColors.textMuted,
                modifier = Modifier.size(17.dp),
              )
            }
          }
          IconButton(
            onClick = { onFeedback("like") },
            modifier = Modifier.size(48.dp).testTag("chat_like_btn_${message.id}"),
          ) {
            Icon(
              imageVector = Icons.Filled.ThumbUp,
              contentDescription = "Suka jawaban ini",
              tint = if (message.userRating == "like") ocongColors.success else ocongColors.textMuted,
              modifier = Modifier.size(16.dp),
            )
          }
          IconButton(
            onClick = { onFeedback("dislike") },
            modifier = Modifier.size(48.dp).testTag("chat_dislike_btn_${message.id}"),
          ) {
            Icon(
              imageVector = Icons.Filled.ThumbDown,
              contentDescription = "Kurang membantu",
              tint = if (message.userRating == "dislike") ocongColors.danger else ocongColors.textMuted,
              modifier = Modifier.size(16.dp),
            )
          }
          if (!isAnyStreaming) {
            IconButton(
              onClick = onDeleteMessage,
              modifier = Modifier.size(48.dp).testTag("chat_delete_msg_btn_${message.id}"),
            ) {
              Icon(
                imageVector = Icons.Filled.Delete,
                contentDescription = "Hapus pesan ini",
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

@Composable
private fun StreamingThinkingBadge(label: String) {
  val ocongColors = LocalOcongColors.current
  val transition = rememberInfiniteTransition(label = "ocong_thinking_pulse")
  val dot1Alpha by
    transition.animateFloat(
      initialValue = 0.25f,
      targetValue = 1f,
      animationSpec = infiniteRepeatable(tween(550), RepeatMode.Reverse),
      label = "dot1",
    )
  val dot2Alpha by
    transition.animateFloat(
      initialValue = 0.45f,
      targetValue = 1f,
      animationSpec = infiniteRepeatable(tween(550, delayMillis = 150), RepeatMode.Reverse),
      label = "dot2",
    )
  val dot3Alpha by
    transition.animateFloat(
      initialValue = 0.65f,
      targetValue = 1f,
      animationSpec = infiniteRepeatable(tween(550, delayMillis = 300), RepeatMode.Reverse),
      label = "dot3",
    )

  Surface(
    shape = RoundedCornerShape(999.dp),
    color = ocongColors.indigoActiveBg,
    border = BorderStroke(1.dp, ocongColors.indigoActiveBorder),
  ) {
    Row(
      modifier = Modifier.padding(horizontal = 12.dp, vertical = 6.dp),
      verticalAlignment = Alignment.CenterVertically,
      horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
      Row(horizontalArrangement = Arrangement.spacedBy(3.dp)) {
        Box(modifier = Modifier.size(6.dp).alpha(dot1Alpha).background(ocongColors.accent, CircleShape))
        Box(modifier = Modifier.size(6.dp).alpha(dot2Alpha).background(ocongColors.accent, CircleShape))
        Box(modifier = Modifier.size(6.dp).alpha(dot3Alpha).background(ocongColors.accent, CircleShape))
      }
      Text(
        text = label,
        style = MaterialTheme.typography.labelSmall,
        fontWeight = FontWeight.Medium,
        color = ocongColors.indigoActiveText,
      )
    }
  }
}
