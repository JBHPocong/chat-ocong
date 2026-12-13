package com.example.ui.workspace

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.OpenInNew
import androidx.compose.material.icons.automirrored.filled.Send
import androidx.compose.material.icons.filled.AutoAwesome
import androidx.compose.material.icons.filled.Stop
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.luminance
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.example.R
import com.example.ui.chat.MarkdownMessageView
import com.example.ui.theme.JetBrainsMonoFamily
import com.example.ui.theme.LocalOcongColors
import com.example.ui.theme.OcongPlaceholderText

@Composable
fun WorkspaceProjectChatPanel(
  projectId: String,
  projectName: String,
  activeFilePath: String,
  activeFileContent: String,
  onAskAiFullChat: ((projectId: String, filePath: String) -> Unit)? = null,
  modifier: Modifier = Modifier,
) {
  val ocongColors = LocalOcongColors.current
  val isDark = ocongColors.bgMain.luminance() < 0.5f
  val chatBridge = LocalWorkspaceChatBridge.current
  var draft by rememberSaveable(projectId) { mutableStateOf("") }
  val listState = rememberLazyListState()

  val messages = chatBridge?.messages.orEmpty()
  val isStreaming = chatBridge?.isStreaming == true
  val isOnline = chatBridge?.isOnline != false

  LaunchedEffect(messages.size, messages.lastOrNull()?.content?.length) {
    if (messages.isNotEmpty()) {
      listState.animateScrollToItem(messages.lastIndex)
    }
  }

  val sendContextualPrompt: (String) -> Unit = { rawPrompt ->
    val clean = rawPrompt.trim()
    if (clean.isNotEmpty()) {
      val snippet =
        if (activeFileContent.isNotBlank()) {
          val trimmedCode = activeFileContent.take(3500)
          "\n\n[Konteks File: $activeFilePath]\n```\n$trimmedCode\n```"
        } else {
          ""
        }
      chatBridge?.onSendPrompt?.invoke(
        projectId,
        activeFilePath,
        "$clean$snippet",
      )
    }
  }

  Column(
    modifier = modifier.fillMaxSize().background(ocongColors.ideBgCanvas).testTag("workspace_project_chat_panel"),
  ) {
    // Context Header
    Row(
      modifier =
        Modifier
          .fillMaxWidth()
          .background(ocongColors.ideBgHeader)
          .padding(horizontal = 10.dp, vertical = 6.dp),
      verticalAlignment = Alignment.CenterVertically,
      horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
      Icon(
        imageVector = Icons.Filled.AutoAwesome,
        contentDescription = null,
        tint = ocongColors.accent,
        modifier = Modifier.size(16.dp),
      )
      Column(modifier = Modifier.weight(1f)) {
        Text(
          text = "Project Chat",
          style = MaterialTheme.typography.labelLarge,
          fontWeight = FontWeight.Bold,
          color = ocongColors.textPrimary,
          maxLines = 1,
        )
        Text(
          text = "${projectName.ifBlank { "Project" }} • ${activeFilePath.ifBlank { "Belum ada file" }}",
          style = MaterialTheme.typography.labelSmall,
          fontFamily = JetBrainsMonoFamily,
          color = ocongColors.textSecondary,
          maxLines = 1,
          overflow = TextOverflow.Ellipsis,
        )
      }
      if (onAskAiFullChat != null || chatBridge != null) {
        OutlinedButton(
          onClick = {
            if (onAskAiFullChat != null) {
              onAskAiFullChat(projectId, activeFilePath)
            } else {
              chatBridge?.onOpenFullChat?.invoke(projectId, activeFilePath)
            }
          },
          contentPadding = PaddingValues(horizontal = 10.dp, vertical = 4.dp),
          modifier = Modifier.heightIn(min = 36.dp).testTag("project_chat_open_full_button"),
        ) {
          Icon(Icons.AutoMirrored.Filled.OpenInNew, contentDescription = null, modifier = Modifier.size(14.dp))
          Spacer(modifier = Modifier.width(4.dp))
          Text("Chat Utama", style = MaterialTheme.typography.labelSmall, maxLines = 1)
        }
      }
    }
    HorizontalDivider(color = ocongColors.ideBorder)

    // Quick Action Prompt Chips
    Row(
      modifier =
        Modifier
          .fillMaxWidth()
          .background(ocongColors.ideBgPanel)
          .horizontalScroll(rememberScrollState())
          .padding(horizontal = 8.dp, vertical = 6.dp),
      horizontalArrangement = Arrangement.spacedBy(6.dp),
    ) {
      val quickPrompts =
        listOf(
          Triple("Debug", "project_chat_chip_debug", "Cari bug, runtime error, atau potensi masalah di file ini dan beri perbaikan konkret:"),
          Triple("Review", "project_chat_chip_review", "Lakukan code review kualitas, keamanan, dan best practice untuk file ini:"),
          Triple("Jelaskan", "project_chat_chip_explain", "Jelaskan alur logika dan fungsi kode pada file ini secara ringkas:"),
          Triple("Optimasi", "project_chat_chip_optimize", "Berikan saran optimasi performa dan kerapihan struktur untuk file ini:"),
        )
      quickPrompts.forEach { (label, tag, promptPrefix) ->
        Surface(
          onClick = {
            if (!isStreaming) {
              sendContextualPrompt(promptPrefix)
            }
          },
          shape = RoundedCornerShape(8.dp),
          color = ocongColors.bgElevated,
          border = BorderStroke(1.dp, ocongColors.ideBorder),
          modifier = Modifier.heightIn(min = 34.dp).testTag(tag),
        ) {
          Box(
            contentAlignment = Alignment.Center,
            modifier = Modifier.padding(horizontal = 10.dp, vertical = 4.dp),
          ) {
            Text(
              text = label,
              style = MaterialTheme.typography.labelSmall,
              fontWeight = FontWeight.SemiBold,
              color = ocongColors.accent,
            )
          }
        }
      }
    }
    HorizontalDivider(color = ocongColors.ideBorder)

    if (!isOnline) {
      Surface(
        color = ocongColors.bgElevated,
        modifier = Modifier.fillMaxWidth(),
      ) {
        Text(
          text = "Sedang offline — AI Project Chat memerlukan koneksi internet, namun editor & preview lokal tetap berjalan.",
          style = MaterialTheme.typography.labelSmall,
          color = ocongColors.warning,
          modifier = Modifier.padding(horizontal = 10.dp, vertical = 6.dp),
        )
      }
      HorizontalDivider(color = ocongColors.ideBorder)
    }

    if (isStreaming) {
      LinearProgressIndicator(modifier = Modifier.fillMaxWidth())
    }

    // Message History
    if (messages.isEmpty()) {
      Box(
        modifier = Modifier.weight(1f).fillMaxWidth().padding(16.dp),
        contentAlignment = Alignment.Center,
      ) {
        Column(
          horizontalAlignment = Alignment.CenterHorizontally,
          verticalArrangement = Arrangement.spacedBy(6.dp),
        ) {
          Text(
            text = "Tanya AI tentang file aktif",
            style = MaterialTheme.typography.titleSmall,
            fontWeight = FontWeight.Bold,
            color = ocongColors.textPrimary,
          )
          Text(
            text = "Pilih chip cepat di atas atau tulis pertanyaan di bawah untuk menganalisis ${activeFilePath.ifBlank { "project ini" }}.",
            style = MaterialTheme.typography.bodySmall,
            color = ocongColors.textSecondary,
          )
        }
      }
    } else {
      LazyColumn(
        state = listState,
        modifier = Modifier.weight(1f).fillMaxWidth().padding(horizontal = 10.dp, vertical = 8.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp),
      ) {
        items(messages.takeLast(30), key = { it.id }) { msg ->
          val isUser = msg.role == "user"
          Surface(
            shape = RoundedCornerShape(10.dp),
            color = if (isUser) ocongColors.indigoActiveBg else ocongColors.ideBgPanel,
            border = BorderStroke(1.dp, if (isUser) ocongColors.accent.copy(alpha = 0.45f) else ocongColors.ideBorder),
            modifier = Modifier.fillMaxWidth(),
          ) {
            Column(
              modifier = Modifier.padding(10.dp),
              verticalArrangement = Arrangement.spacedBy(4.dp),
            ) {
              Text(
                text = if (isUser) "Kamu" else "Ocong AI",
                style = MaterialTheme.typography.labelSmall,
                fontWeight = FontWeight.Bold,
                color = if (isUser) ocongColors.accent else ocongColors.emerald,
              )
              if (isUser) {
                Text(
                  text = msg.content.substringBefore("\n\n[Konteks File:"),
                  style = MaterialTheme.typography.bodySmall,
                  color = ocongColors.textPrimary,
                )
              } else {
                MarkdownMessageView(
                  markdown = msg.content.ifBlank { "..." },
                  isDarkTheme = isDark,
                )
              }
            }
          }
        }
      }
    }

    HorizontalDivider(color = ocongColors.ideBorder)

    // Composer Row
    Row(
      modifier =
        Modifier
          .fillMaxWidth()
          .background(ocongColors.ideBgHeader)
          .padding(horizontal = 8.dp, vertical = 6.dp),
      verticalAlignment = Alignment.CenterVertically,
      horizontalArrangement = Arrangement.spacedBy(6.dp),
    ) {
      OutlinedTextField(
        value = draft,
        onValueChange = { draft = it },
        placeholder = {
          val targetLabel = activeFilePath.ifBlank {
            stringResource(R.string.placeholder_project_chat_default_target)
          }
          OcongPlaceholderText(
            text = stringResource(R.string.placeholder_project_chat, targetLabel),
            maxLines = 2,
          )
        },
        maxLines = 3,
        modifier = Modifier.weight(1f).testTag("project_chat_input"),
      )
      if (isStreaming) {
        Button(
          onClick = { chatBridge?.onStopGeneration?.invoke() },
          colors = ButtonDefaults.buttonColors(containerColor = ocongColors.danger),
          modifier = Modifier.heightIn(min = 48.dp).testTag("project_chat_stop_button"),
        ) {
          Icon(Icons.Filled.Stop, contentDescription = "Hentikan AI")
        }
      } else {
        IconButton(
          onClick = {
            val text = draft
            if (text.isNotBlank()) {
              draft = ""
              sendContextualPrompt(text)
            }
          },
          enabled = draft.isNotBlank() && isOnline,
          modifier = Modifier.size(48.dp).testTag("project_chat_send_button"),
        ) {
          Icon(
            imageVector = Icons.AutoMirrored.Filled.Send,
            contentDescription = "Kirim pertanyaan",
            tint = if (draft.isNotBlank() && isOnline) ocongColors.accent else ocongColors.textMuted,
          )
        }
      }
    }
  }
}
