package com.example.ui.chat

import android.net.Uri
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.defaultMinSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.ArrowUpward
import androidx.compose.material.icons.filled.AttachFile
import androidx.compose.material.icons.filled.CameraAlt
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.Code
import androidx.compose.material.icons.filled.Explore
import androidx.compose.material.icons.filled.LibraryBooks
import androidx.compose.material.icons.filled.Mic
import androidx.compose.material.icons.filled.MicOff
import androidx.compose.material.icons.filled.PhotoLibrary
import androidx.compose.material.icons.filled.Psychology
import androidx.compose.material.icons.filled.Schedule
import androidx.compose.material.icons.filled.Stop
import androidx.compose.material.icons.filled.VisibilityOff
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextField
import androidx.compose.material3.TextFieldDefaults
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.isCtrlPressed
import androidx.compose.ui.input.key.isMetaPressed
import androidx.compose.ui.input.key.isShiftPressed
import androidx.compose.ui.input.key.key
import androidx.compose.ui.input.key.onPreviewKeyEvent
import androidx.compose.ui.input.key.type
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.example.R
import com.example.core.media.ClipboardPasteHelper
import com.example.ui.theme.LocalOcongColors
import com.example.ui.theme.OcongPlaceholderText

@Composable
fun ChatComposerDock(
  uiState: ChatUiState,
  isImeVisible: Boolean,
  isVoiceListening: Boolean,
  onComposerInputChange: (String) -> Unit,
  onSelectTool: (OcongTool) -> Unit,
  onToggleThinkingMode: () -> Unit,
  onRemoveAttachment: (String) -> Unit,
  onPickMediaClick: () -> Unit,
  onPickFileClick: () -> Unit,
  onOpenCameraClick: () -> Unit,
  onOpenFeatureModal: (OcongFeatureModal) -> Unit,
  onToggleVoiceInput: () -> Unit,
  onSendOrStop: () -> Unit,
  isCompactHeight: Boolean = false,
  onRetryAttachment: (String) -> Unit = {},
  onPreviewPendingAttachment: ((PendingChatAttachment) -> Unit)? = null,
  onPasteUris: (List<Uri>) -> Unit = {},
) {
  val ocongColors = LocalOcongColors.current
  val context = LocalContext.current
  var toolsMenuExpanded by remember { mutableStateOf(false) }
  var isInputFocused by remember { mutableStateOf(false) }
  val tightIme = isImeVisible && isCompactHeight

  Column(
    modifier =
      Modifier
        .fillMaxWidth()
        .background(ocongColors.bgMain)
        .padding(
          start = if (tightIme) 10.dp else 12.dp,
          end = if (tightIme) 10.dp else 12.dp,
          top = if (tightIme) 2.dp else 4.dp,
          bottom = if (tightIme) 4.dp else if (isImeVisible) 8.dp else 10.dp,
        )
        .testTag("chat_composer_card"),
    horizontalAlignment = Alignment.CenterHorizontally,
  ) {
    Column(
      modifier = Modifier.widthIn(max = 820.dp).fillMaxWidth(),
      verticalArrangement = Arrangement.spacedBy(if (tightIme) 3.dp else 6.dp),
    ) {
      if (uiState.isUploadingAttachment || uiState.pendingAttachments.isNotEmpty()) {
        AttachmentPreviewStrip(
          attachments = uiState.pendingAttachments,
          isUploading = uiState.isUploadingAttachment,
          onRemove = onRemoveAttachment,
          onRetry = onRetryAttachment,
          onPreview = onPreviewPendingAttachment,
        )
      }

      // Active tool / mode pills row (collapsed when tight landscape IME so conversation stays readable)
      if (!tightIme || uiState.activeTool != OcongTool.NONE) {
        Row(
          modifier = Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()),
          horizontalArrangement = Arrangement.spacedBy(8.dp),
          verticalAlignment = Alignment.CenterVertically,
        ) {
        if (uiState.activeTool != OcongTool.NONE) {
          Surface(
            onClick = { onSelectTool(OcongTool.NONE) },
            modifier = Modifier.heightIn(min = 48.dp).testTag("chat_active_tool_chip"),
            shape = RoundedCornerShape(999.dp),
            color = ocongColors.indigoActiveBg,
            border = BorderStroke(1.dp, ocongColors.indigoActiveBorder),
          ) {
            Row(
              modifier = Modifier.padding(horizontal = 12.dp, vertical = 6.dp),
              verticalAlignment = Alignment.CenterVertically,
              horizontalArrangement = Arrangement.spacedBy(6.dp),
            ) {
              Text(
                text = "Tool: ${uiState.activeTool.label}",
                style = MaterialTheme.typography.labelSmall,
                fontWeight = FontWeight.SemiBold,
                color = ocongColors.indigoActiveText,
              )
              Icon(
                Icons.Filled.Close,
                contentDescription = "Hapus tool",
                tint = ocongColors.indigoActiveText,
                modifier = Modifier.size(14.dp),
              )
            }
          }
        }

        // Berpikir pill
        Surface(
          onClick = onToggleThinkingMode,
          modifier = Modifier.heightIn(min = 48.dp).testTag("chat_thinking_toggle"),
          shape = RoundedCornerShape(999.dp),
          color = if (uiState.thinkingMode) ocongColors.indigoActiveBg else Color.Transparent,
          border = BorderStroke(1.dp, if (uiState.thinkingMode) ocongColors.indigoActiveBorder else ocongColors.borderSubtle),
        ) {
          Row(
            modifier = Modifier.padding(horizontal = 12.dp, vertical = 6.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(5.dp),
          ) {
            Icon(
              Icons.Filled.Psychology,
              contentDescription = null,
              tint = if (uiState.thinkingMode) ocongColors.indigoActiveText else ocongColors.textSecondary,
              modifier = Modifier.size(15.dp),
            )
            Text(
              text = "Berpikir",
              style = MaterialTheme.typography.labelSmall,
              fontWeight = FontWeight.SemiBold,
              color = if (uiState.thinkingMode) ocongColors.indigoActiveText else ocongColors.textSecondary,
            )
          }
        }

        if (uiState.temporaryMode) {
          Surface(
            shape = RoundedCornerShape(999.dp),
            color = ocongColors.warningBg,
            border = BorderStroke(1.dp, ocongColors.warning.copy(alpha = 0.45f)),
          ) {
            Row(
              modifier = Modifier.padding(horizontal = 10.dp, vertical = 6.dp),
              verticalAlignment = Alignment.CenterVertically,
              horizontalArrangement = Arrangement.spacedBy(4.dp),
            ) {
              Icon(
                Icons.Filled.VisibilityOff,
                contentDescription = null,
                tint = ocongColors.warning,
                modifier = Modifier.size(14.dp),
              )
                Text(
                  text = "Tidak disimpan",
                  style = MaterialTheme.typography.labelSmall,
                  color = ocongColors.warning,
                )
              }
            }
          }
        }
      }

      // Rounded Pill Input matching .composer-pill
      Surface(
        shape = RoundedCornerShape(if (tightIme) 22.dp else 26.dp),
        color = ocongColors.bgInput,
        border = BorderStroke(1.dp, if (isInputFocused) ocongColors.accent.copy(alpha = 0.7f) else ocongColors.border),
        modifier = Modifier.fillMaxWidth(),
      ) {
        Row(
          modifier = Modifier.fillMaxWidth().padding(horizontal = 6.dp, vertical = if (tightIme) 2.dp else 4.dp),
          verticalAlignment = Alignment.Bottom,
          horizontalArrangement = Arrangement.spacedBy(2.dp),
        ) {
          Box {
            IconButton(
              onClick = { toolsMenuExpanded = true },
              modifier = Modifier.size(48.dp).testTag("chat_tools_menu_button"),
            ) {
              Icon(
                imageVector = Icons.Filled.Add,
                contentDescription = "Lampiran & coding tools",
                tint = ocongColors.textSecondary,
              )
            }
            DropdownMenu(
              expanded = toolsMenuExpanded,
              onDismissRequest = { toolsMenuExpanded = false },
            ) {
              DropdownMenuItem(
                text = { Text("Pilih Foto / Video") },
                leadingIcon = { Icon(Icons.Filled.PhotoLibrary, contentDescription = null) },
                onClick = {
                  toolsMenuExpanded = false
                  onPickMediaClick()
                },
              )
              DropdownMenuItem(
                text = { Text("Lampirkan File Kode / ZIP") },
                leadingIcon = { Icon(Icons.Filled.AttachFile, contentDescription = null) },
                onClick = {
                  toolsMenuExpanded = false
                  onPickFileClick()
                },
              )
              DropdownMenuItem(
                text = { Text("Ambil Foto / Video Kamera") },
                leadingIcon = { Icon(Icons.Filled.CameraAlt, contentDescription = null) },
                onClick = {
                  toolsMenuExpanded = false
                  onOpenCameraClick()
                },
              )
              HorizontalDivider()
              OcongTool.entries.forEach { tool ->
                DropdownMenuItem(
                  text = {
                    Column {
                      Text(tool.label, fontWeight = FontWeight.SemiBold)
                      Text(tool.subtitle, style = MaterialTheme.typography.labelSmall, color = ocongColors.textMuted)
                    }
                  },
                  leadingIcon = { Icon(Icons.Filled.Code, contentDescription = null) },
                  onClick = {
                    toolsMenuExpanded = false
                    onSelectTool(tool)
                  },
                )
              }
              HorizontalDivider()
              DropdownMenuItem(
                text = { Text("Audit Terjadwal") },
                leadingIcon = { Icon(Icons.Filled.Schedule, contentDescription = null) },
                onClick = {
                  toolsMenuExpanded = false
                  onOpenFeatureModal(OcongFeatureModal.TERJADWAL)
                },
              )
              DropdownMenuItem(
                text = { Text("Pustaka Perbaikan") },
                leadingIcon = { Icon(Icons.Filled.LibraryBooks, contentDescription = null) },
                onClick = {
                  toolsMenuExpanded = false
                  onOpenFeatureModal(OcongFeatureModal.PUSTAKA)
                },
              )
              DropdownMenuItem(
                text = { Text("Jelajahi Template Prompt") },
                leadingIcon = { Icon(Icons.Filled.Explore, contentDescription = null) },
                onClick = {
                  toolsMenuExpanded = false
                  onOpenFeatureModal(OcongFeatureModal.JELAJAHI)
                },
              )
            }
          }

          val canTriggerSend =
            uiState.ownerUserId != null &&
              !uiState.isStreaming &&
              (uiState.composerInput.isNotBlank() || uiState.pendingAttachments.isNotEmpty())
          TextField(
            value = uiState.composerInput,
            onValueChange = onComposerInputChange,
            placeholder = {
              OcongPlaceholderText(
                text =
                  if (uiState.activeTool == OcongTool.NONE) {
                    stringResource(R.string.placeholder_chat_composer)
                  } else {
                    stringResource(R.string.placeholder_chat_composer_tool, uiState.activeTool.label)
                  },
              )
            },
            keyboardOptions =
              KeyboardOptions(
                imeAction = if (uiState.enterToSend) ImeAction.Send else ImeAction.Default,
              ),
            keyboardActions =
              KeyboardActions(
                onSend = {
                  if (uiState.enterToSend && canTriggerSend) {
                    onSendOrStop()
                  }
                },
              ),
            colors =
              TextFieldDefaults.colors(
                focusedContainerColor = Color.Transparent,
                unfocusedContainerColor = Color.Transparent,
                disabledContainerColor = Color.Transparent,
                focusedIndicatorColor = Color.Transparent,
                unfocusedIndicatorColor = Color.Transparent,
                disabledIndicatorColor = Color.Transparent,
                focusedTextColor = ocongColors.textPrimary,
                unfocusedTextColor = ocongColors.textPrimary,
                cursorColor = ocongColors.accent,
              ),
            maxLines = if (tightIme) 2 else 5,
            modifier =
              Modifier
                .weight(1f)
                .onFocusChanged { isInputFocused = it.isFocused }
                .onPreviewKeyEvent { keyEvent ->
                  when {
                    keyEvent.type == KeyEventType.KeyDown &&
                      keyEvent.key == Key.V &&
                      (keyEvent.isCtrlPressed || keyEvent.isMetaPressed) -> {
                      val clipResult = ClipboardPasteHelper.readPrimaryClip(context)
                      if (clipResult.hasAnySupportedContent) {
                        if (!clipResult.pastedText.isNullOrEmpty()) {
                          onComposerInputChange(uiState.composerInput + clipResult.pastedText)
                        }
                        if (clipResult.attachmentUris.isNotEmpty()) {
                          onPasteUris(clipResult.attachmentUris)
                        }
                        true
                      } else {
                        false
                      }
                    }
                    uiState.enterToSend &&
                      canTriggerSend &&
                      keyEvent.type == KeyEventType.KeyDown &&
                      (keyEvent.key == Key.Enter || keyEvent.key == Key.NumPadEnter) &&
                      !keyEvent.isShiftPressed -> {
                      onSendOrStop()
                      true
                    }
                    else -> false
                  }
                }
                .testTag("chat_composer_input"),
          )

          IconButton(
            onClick = onToggleVoiceInput,
            modifier = Modifier.size(48.dp).testTag("chat_voice_button"),
          ) {
            Icon(
              imageVector = if (isVoiceListening) Icons.Filled.MicOff else Icons.Filled.Mic,
              contentDescription = if (isVoiceListening) "Hentikan dikte suara" else "Dikte suara",
              tint = if (isVoiceListening) ocongColors.danger else ocongColors.textSecondary,
            )
          }

          val sendEnabled =
            uiState.ownerUserId != null &&
              (uiState.isStreaming || uiState.composerInput.isNotBlank() || uiState.pendingAttachments.isNotEmpty())
          Box(
            modifier = Modifier.defaultMinSize(minWidth = 48.dp, minHeight = 48.dp),
            contentAlignment = Alignment.Center,
          ) {
            Surface(
              onClick = onSendOrStop,
              enabled = sendEnabled,
              shape = CircleShape,
              color =
                when {
                  uiState.isStreaming -> ocongColors.textPrimary
                  sendEnabled -> ocongColors.sendBlue
                  else -> ocongColors.sendBlue.copy(alpha = 0.45f)
                },
              modifier = Modifier.size(38.dp).testTag("chat_send_stop_button"),
            ) {
              Box(contentAlignment = Alignment.Center) {
                Icon(
                  imageVector = if (uiState.isStreaming) Icons.Filled.Stop else Icons.Filled.ArrowUpward,
                  contentDescription = if (uiState.isStreaming) "Hentikan generasi AI" else "Kirim pesan",
                  tint = if (uiState.isStreaming) ocongColors.bgMain else Color.White,
                  modifier = Modifier.size(19.dp),
                )
              }
            }
          }
        }
      }

      if (!isImeVisible && !isCompactHeight) {
        Text(
          text =
            if (uiState.isProOrAdmin) {
              "Mode Pro (Gemini AI): Full Code Generation, Pencarian Internet Otomatis & Konteks Project aktif."
            } else {
              "Mode Gratis (Groq AI): Hanya memperbaiki & menganalisis kode yang lu kirim."
            },
          style = MaterialTheme.typography.labelSmall.copy(fontSize = 11.5.sp),
          color = ocongColors.textMuted,
          textAlign = TextAlign.Center,
          modifier = Modifier.fillMaxWidth().padding(top = 2.dp),
        )
      }
    }
  }
}
