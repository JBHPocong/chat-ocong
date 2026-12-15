package com.example.ui.chat

import android.content.Context
import android.net.Uri
import androidx.lifecycle.ViewModel
import androidx.lifecycle.ViewModelProvider
import androidx.lifecycle.viewModelScope
import com.example.core.chat.SourceReferenceIntentDetector
import com.example.core.diff.CodeDiffPair
import com.example.core.diff.DiffEngine
import com.example.core.media.MediaAttachmentHelper
import com.example.core.media.ReadAttachmentFile
import com.example.core.network.ChatAttachmentPayload
import com.example.core.network.ChatStreamEvent
import com.example.core.network.ChatStreamRequest
import com.example.core.network.ClientHistoryItem
import com.example.core.network.OcongErrorSanitizer
import com.example.core.network.ScheduleDto
import com.example.core.network.UploadedFileDto
import com.example.data.repository.AuthRepository
import com.example.data.repository.ChatMessageModel
import com.example.data.repository.ChatRepository
import com.example.data.repository.ConversationModel
import com.example.data.repository.SyncStatus
import java.io.File
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.flatMapLatest
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch

@OptIn(ExperimentalCoroutinesApi::class)
class ChatViewModel(
  private val chatRepository: ChatRepository,
  private val authRepository: AuthRepository,
) : ViewModel() {

  private val _uiState = MutableStateFlow(ChatUiState())
  val uiState: StateFlow<ChatUiState> = _uiState.asStateFlow()

  private var streamJob: Job? = null
  private var detailObserveJob: Job? = null
  private val pendingReadFiles = mutableMapOf<String, ReadAttachmentFile>()

  private val conversationFilterFlow =
    _uiState
      .map { Triple(it.ownerUserId, it.showArchived, it.searchQuery) }
      .distinctUntilChanged()

  init {
    observeAuthAndNetwork()
    observeCachedConversations()
  }

  private fun observeAuthAndNetwork() {
    viewModelScope.launch {
      combine(authRepository.sessionFlow, authRepository.isOnlineFlow) { snapshot, online ->
        snapshot to online
      }.collect { (snapshot, online) ->
        val user = snapshot.cachedUser
        val nextUserId = if (snapshot.token.isNullOrBlank()) null else user?.id
        val prevUserId = _uiState.value.ownerUserId
        val isDark = snapshot.themeMode != "light"
        val isPro = user?.isProOrAdmin ?: false

        if (nextUserId != prevUserId) {
          // Strict session boundary: immediately wipe previous user's in-memory chat state
          streamJob?.cancel()
          detailObserveJob?.cancel()
          if (prevUserId != null && nextUserId == null) {
            chatRepository.clearLocalCacheForUser(prevUserId)
          }
          _uiState.update {
            ChatUiState(
              ownerUserId = nextUserId,
              isOnline = online,
              isProOrAdmin = isPro,
              isDarkTheme = isDark,
              enterToSend = snapshot.enterToSend,
              fontSize = snapshot.fontSize,
              codeFontSize = snapshot.codeFontSize,
            )
          }
          if (nextUserId != null) {
            syncConversations()
          }
        } else {
          _uiState.update {
            it.copy(
              isOnline = online,
              isProOrAdmin = isPro,
              isDarkTheme = isDark,
              enterToSend = snapshot.enterToSend,
              fontSize = snapshot.fontSize,
              codeFontSize = snapshot.codeFontSize,
            )
          }
        }
      }
    }
  }

  private fun observeCachedConversations() {
    viewModelScope.launch {
      conversationFilterFlow
        .flatMapLatest { (userId, archived, query) ->
          chatRepository.observeConversations(userId, archived, query)
        }
        .collect { list ->
          _uiState.update { it.copy(conversations = list) }
        }
    }
  }

  fun syncConversations() {
    val state = _uiState.value
    val userId = state.ownerUserId ?: return
    viewModelScope.launch {
      _uiState.update { it.copy(syncStatus = SyncStatus.Syncing) }
      val result =
        chatRepository.syncConversations(
          ownerUserId = userId,
          archived = _uiState.value.showArchived,
          searchQuery = _uiState.value.searchQuery.takeIf { it.isNotBlank() },
        )
      _uiState.update { it.copy(syncStatus = result) }
    }
  }

  fun selectConversation(conversation: ConversationModel) {
    val userId = _uiState.value.ownerUserId ?: return
    if (_uiState.value.isStreaming) stopGeneration()
    detailObserveJob?.cancel()

    _uiState.update {
      it.copy(
        activeConversationId = conversation.id,
        activeConversationTitle = conversation.title,
        temporaryMode = false,
        editingMessageId = null,
        editingMessageText = "",
        chatError = null,
        isLoadingDetail = true,
        activeProjectId = conversation.projectId.ifBlank { it.activeProjectId },
      )
    }

    detailObserveJob =
      viewModelScope.launch {
        chatRepository.observeMessages(userId, conversation.id).collect { cachedMsgs ->
          if (!_uiState.value.isStreaming && _uiState.value.activeConversationId == conversation.id) {
            _uiState.update { state ->
              state.copy(
                messages = cachedMsgs,
                activeDiffPair = findLatestDiffPair(cachedMsgs) ?: state.activeDiffPair,
              )
            }
          }
        }
      }

    viewModelScope.launch {
      val syncRes = chatRepository.syncConversationDetail(userId, conversation.id)
      _uiState.update {
        it.copy(
          isLoadingDetail = false,
          syncStatus = syncRes,
        )
      }
    }
  }

  fun startNewChat(temporary: Boolean = false) {
    if (_uiState.value.isStreaming) stopGeneration()
    detailObserveJob?.cancel()
    _uiState.update {
      it.copy(
        activeConversationId = null,
        activeConversationTitle = if (temporary) "Obrolan Sementara" else "Ocong AI",
        temporaryMode = temporary,
        messages = emptyList(),
        editingMessageId = null,
        editingMessageText = "",
        chatError = null,
        lastFailedRequest = null,
        activeDiffPair = null,
      )
    }
  }

  fun onComposerInputChange(value: String) {
    _uiState.update { it.copy(composerInput = value) }
  }

  fun selectTool(tool: OcongTool) {
    _uiState.update { it.copy(activeTool = tool) }
  }

  fun toggleThinkingMode() {
    _uiState.update { it.copy(thinkingMode = !it.thinkingMode) }
  }

  fun openWorkspaceContextDialog() {
    _uiState.update { it.copy(isWorkspaceContextDialogVisible = true) }
  }

  fun dismissWorkspaceContextDialog() {
    _uiState.update { it.copy(isWorkspaceContextDialogVisible = false) }
  }

  fun setWorkspaceContext(
    projectId: String,
    activeFilePath: String,
  ) {
    _uiState.update {
      it.copy(
        activeProjectId = projectId.trim(),
        activeFilePath = activeFilePath.trim(),
        isWorkspaceContextDialogVisible = false,
      )
    }
  }

  fun clearWorkspaceContext() {
    _uiState.update { it.copy(activeProjectId = "", activeFilePath = "") }
  }

  fun setShowArchived(showArchived: Boolean) {
    _uiState.update { it.copy(showArchived = showArchived) }
    syncConversations()
  }

  fun onSearchQueryChange(query: String) {
    _uiState.update { it.copy(searchQuery = query) }
  }

  fun clearToast() {
    _uiState.update { it.copy(toastMessage = null) }
  }

  fun sendMessage() {
    if (_uiState.value.isStreaming) {
      stopGeneration()
      return
    }
    val state = _uiState.value
    val prompt = state.composerInput.trim()

    if (state.pendingAttachments.any { it.uploadState == AttachmentUploadState.UPLOADING } ||
      state.isUploadingAttachment
    ) {
      _uiState.update { it.copy(toastMessage = "Tunggu sebentar, lampiran masih dalam proses unggah...") }
      return
    }
    if (state.pendingAttachments.any { it.uploadState == AttachmentUploadState.FAILED }) {
      _uiState.update {
        it.copy(
          toastMessage = "Ada lampiran yang gagal diunggah. Ketuk Coba Lagi atau hapus sebelum mengirim.",
        )
      }
      return
    }

    val readyPending = state.pendingAttachments.filter { it.uploadState == AttachmentUploadState.READY }
    val normalizedAttachments = mutableListOf<ChatAttachmentPayload>()
    val resolvedMeta = mutableListOf<UploadedFileDto>()

    for (pending in readyPending) {
      val payload = pending.payload
      val cleanB64 = MediaAttachmentHelper.normalizeCleanBase64(payload.dataBase64)
      val isImage = payload.isMedia && payload.mediaKind == "image"
      if (isImage && cleanB64.isBlank() && payload.url.isNullOrBlank() && payload.id.isNullOrBlank()) {
        _uiState.update {
          it.copy(
            toastMessage = "Data gambar ${payload.name} kosong. Hapus lalu lampirkan ulang gambar.",
          )
        }
        return
      }
      val normalizedPayload =
        if (payload.isMedia) {
          payload.copy(dataBase64 = cleanB64.ifBlank { null })
        } else {
          payload
        }
      normalizedAttachments += normalizedPayload
      resolvedMeta +=
        UploadedFileDto(
          id = normalizedPayload.id,
          name = normalizedPayload.name,
          type = normalizedPayload.type,
          mimeType = normalizedPayload.mimeType,
          mediaKind = normalizedPayload.mediaKind,
          isMedia = normalizedPayload.isMedia,
          size = normalizedPayload.size,
          url = normalizedPayload.url,
          previewUrl = pending.localCachePath?.let { "file://$it" } ?: normalizedPayload.url,
          localCachePath = pending.localCachePath,
        )
    }

    if (prompt.isEmpty() && normalizedAttachments.isEmpty()) {
      _uiState.update { it.copy(toastMessage = "Kirim kode, gambar, atau pertanyaan terlebih dahulu.") }
      return
    }

    readyPending.forEach { pendingReadFiles.remove(it.id) }
    executeChatStream(
      promptText = prompt.ifEmpty { "Tolong analisis gambar/lampiran ini secara akurat." },
      clearInput = true,
      regenerateMessageId = null,
      editMessageId = null,
      explicitAttachments = normalizedAttachments,
      explicitAttachmentsMeta = resolvedMeta,
    )
  }

  fun sendWorkspacePrompt(
    projectId: String,
    activeFilePath: String,
    prompt: String,
  ) {
    if (_uiState.value.isStreaming) return
    val cleanPrompt = prompt.trim()
    if (cleanPrompt.isEmpty()) return
    val cleanProjectId = projectId.trim()
    val cleanFilePath = activeFilePath.trim()
    _uiState.update {
      it.copy(
        activeProjectId = cleanProjectId.ifBlank { it.activeProjectId },
        activeFilePath = cleanFilePath.ifBlank { it.activeFilePath },
      )
    }
    executeChatStream(
      promptText = cleanPrompt,
      clearInput = false,
      regenerateMessageId = null,
      editMessageId = null,
      overrideProjectId = cleanProjectId,
      overrideActiveFilePath = cleanFilePath,
    )
  }

  fun retryLastFailed() {
    val failed = _uiState.value.lastFailedRequest ?: return
    if (_uiState.value.isStreaming) return
    executeChatStream(
      promptText = failed.prompt,
      clearInput = false,
      regenerateMessageId = failed.regenerateMessageId,
      editMessageId = failed.editMessageId,
      overrideTool = failed.tool,
      overrideThinking = failed.thinkingMode,
      overrideTemporary = failed.temporary,
      overrideProjectId = failed.projectId,
      overrideActiveFilePath = failed.activeFilePath,
      explicitAttachments = failed.attachments,
      explicitAttachmentsMeta = failed.attachmentsMeta,
      appendUserBubble = false,
      replaceTrailingPartialAssistant = true,
    )
  }

  fun regenerateMessage(assistantMessageId: String) {
    if (_uiState.value.isStreaming) return
    val currentMsgs = _uiState.value.messages
    val idx = currentMsgs.indexOfFirst { it.id == assistantMessageId }
    if (idx < 0) return

    var userPrompt = ""
    var userIdx = -1
    for (i in (idx - 1) downTo 0) {
      if (currentMsgs[i].role == "user") {
        userPrompt = currentMsgs[i].content
        userIdx = i
        break
      }
    }

    val userAttachments =
      if (userIdx >= 0) {
        currentMsgs[userIdx].attachmentsMeta.mapNotNull { meta ->
          val localBytes =
            meta.localCachePath
              ?.takeIf { MediaAttachmentHelper.isReadableCacheFile(it) }
              ?.let { runCatching { File(it).readBytes() }.getOrNull() }
          val base64 =
            localBytes?.let { MediaAttachmentHelper.normalizeCleanBase64(MediaAttachmentHelper.toBase64(it)) }
              ?: MediaAttachmentHelper.normalizeCleanBase64(meta.dataBase64).takeIf { it.isNotBlank() }
          if (meta.isMedia && base64.isNullOrBlank() && meta.url.isNullOrBlank() && meta.id.isNullOrBlank()) {
            null
          } else {
            ChatAttachmentPayload(
              id = meta.id,
              name = meta.name,
              type = meta.type,
              size = meta.size,
              mimeType = meta.mimeType,
              mediaKind = meta.mediaKind,
              isMedia = meta.isMedia,
              url = meta.url,
              dataBase64 = base64,
            )
          }
        }
      } else {
        emptyList()
      }

    val priorHistory = if (userIdx >= 0) currentMsgs.take(userIdx) else currentMsgs.take(idx)
    val updatedList = currentMsgs.toMutableList().apply { removeAt(idx) }
    _uiState.update { it.copy(messages = updatedList) }

    executeChatStream(
      promptText = userPrompt,
      clearInput = false,
      regenerateMessageId = if (_uiState.value.temporaryMode) null else assistantMessageId,
      editMessageId = null,
      explicitAttachments = userAttachments,
      appendUserBubble = false,
      priorMessagesForHistory = priorHistory,
    )
  }

  fun startEditMessage(msg: ChatMessageModel) {
    if (_uiState.value.isStreaming) return
    _uiState.update {
      it.copy(
        editingMessageId = msg.id,
        editingMessageText = msg.content,
      )
    }
  }

  fun onEditMessageTextChange(text: String) {
    _uiState.update { it.copy(editingMessageText = text) }
  }

  fun cancelEditMessage() {
    _uiState.update { it.copy(editingMessageId = null, editingMessageText = "") }
  }

  fun submitEditedMessage() {
    val state = _uiState.value
    if (state.isStreaming) return
    val editId = state.editingMessageId ?: return
    val nextText = state.editingMessageText.trim()
    if (nextText.isEmpty()) {
      _uiState.update { it.copy(toastMessage = "Pesan tidak boleh kosong.") }
      return
    }
    val idx = state.messages.indexOfFirst { it.id == editId }
    if (idx < 0) {
      cancelEditMessage()
      return
    }
    val priorHistory = state.messages.take(idx)
    val truncated = state.messages.take(idx + 1).toMutableList()
    truncated[idx] = truncated[idx].copy(content = nextText)
    _uiState.update {
      it.copy(
        messages = truncated,
        editingMessageId = null,
        editingMessageText = "",
      )
    }
    executeChatStream(
      promptText = nextText,
      clearInput = false,
      regenerateMessageId = null,
      editMessageId = if (state.temporaryMode) null else editId,
      appendUserBubble = false,
      priorMessagesForHistory = priorHistory,
    )
  }

  fun stopGeneration() {
    streamJob?.cancel()
    streamJob = null
    _uiState.update { state ->
      val updated =
        state.messages.map { m ->
          if (m.streaming) {
            m.copy(
              streaming = false,
              content = m.content.ifBlank { "_(Dihentikan oleh pengguna)_" },
            )
          } else {
            m
          }
        }
      state.copy(
        isStreaming = false,
        messages = updated,
        activeDiffPair = findLatestDiffPair(updated) ?: state.activeDiffPair,
      )
    }
  }

  private fun executeChatStream(
    promptText: String,
    clearInput: Boolean,
    regenerateMessageId: String?,
    editMessageId: String?,
    overrideTool: OcongTool? = null,
    overrideThinking: Boolean? = null,
    overrideTemporary: Boolean? = null,
    overrideProjectId: String? = null,
    overrideActiveFilePath: String? = null,
    explicitAttachments: List<ChatAttachmentPayload> = emptyList(),
    explicitAttachmentsMeta: List<UploadedFileDto> = emptyList(),
    appendUserBubble: Boolean = true,
    priorMessagesForHistory: List<ChatMessageModel>? = null,
    replaceTrailingPartialAssistant: Boolean = false,
  ) {
    val state = _uiState.value
    val userId = state.ownerUserId
    if (userId == null) {
      _uiState.update { it.copy(chatError = "Masuk ke akun Chat Ocong terlebih dahulu untuk memakai Ocong AI.") }
      return
    }
    if (!state.isOnline) {
      _uiState.update {
        it.copy(
          chatError = "Sedang offline. Kamu masih bisa membaca cache chat lama atau membuka Local Project.",
        )
      }
      return
    }

    val tool = overrideTool ?: state.activeTool
    val thinking = overrideThinking ?: state.thinkingMode
    val temporary = overrideTemporary ?: state.temporaryMode
    val projectId = (overrideProjectId ?: state.activeProjectId).takeIf { it.isNotBlank() }
    val activeFile = (overrideActiveFilePath ?: state.activeFilePath).takeIf { it.isNotBlank() }

    val userAttachmentsMeta =
      explicitAttachmentsMeta.ifEmpty {
        explicitAttachments.map {
          UploadedFileDto(
            id = it.id,
            name = it.name,
            type = it.type,
            mimeType = it.mimeType,
            mediaKind = it.mediaKind,
            isMedia = it.isMedia,
            size = it.size,
            url = it.url,
          )
        }
      }

    val failedSnapshot =
      FailedChatRequest(
        prompt = promptText,
        tool = tool,
        regenerateMessageId = regenerateMessageId,
        editMessageId = editMessageId,
        thinkingMode = thinking,
        temporary = temporary,
        projectId = projectId,
        activeFilePath = activeFile,
        attachments = explicitAttachments,
        attachmentsMeta = userAttachmentsMeta,
      )

    val baseMessages =
      if (replaceTrailingPartialAssistant && state.messages.lastOrNull()?.role == "assistant") {
        state.messages.dropLast(1)
      } else {
        state.messages
      }

    val historySource =
      priorMessagesForHistory
        ?: if (appendUserBubble && regenerateMessageId == null && editMessageId == null) {
          baseMessages
        } else {
          baseMessages.dropLast(1)
        }

    val beforeAssistantList = baseMessages.toMutableList()
    if (appendUserBubble && regenerateMessageId == null && editMessageId == null) {
      beforeAssistantList +=
        ChatMessageModel(
          id = "local_u_${System.currentTimeMillis()}",
          conversationId = state.activeConversationId.orEmpty(),
          role = "user",
          content = promptText,
          toolUsed = tool.apiKey,
          attachmentsMeta = userAttachmentsMeta,
        )
    }

    val isSourcePrompt = SourceReferenceIntentDetector.isSourceReferenceRequest(promptText)
    val clientHistory =
      if (temporary) {
        historySource.takeLast(16).map {
          ClientHistoryItem(
            role = it.role,
            content = it.content,
            original_code = it.originalCode,
            sources = it.sources.takeIf { s -> s.isNotEmpty() },
          )
        }
      } else {
        null
      }

    val assistantLocalId = "local_a_${System.currentTimeMillis()}"
    val withPlaceholder =
      beforeAssistantList +
        ChatMessageModel(
          id = assistantLocalId,
          conversationId = state.activeConversationId.orEmpty(),
          role = "assistant",
          content = "",
          toolUsed = tool.apiKey,
          streaming = true,
        )

    val statusLabel =
      when {
        thinking -> "Ocong AI sedang menganalisis mendalam..."
        tool != OcongTool.NONE -> "Menjalankan tool ${tool.label}..."
        else -> "Ocong AI sedang berpikir..."
      }

    _uiState.update {
      it.copy(
        composerInput = if (clearInput) "" else it.composerInput,
        pendingAttachments = if (clearInput) emptyList() else it.pendingAttachments,
        isStreaming = true,
        streamingStatusLabel = statusLabel,
        chatError = null,
        lastFailedRequest = failedSnapshot,
        messages = withPlaceholder,
      )
    }

    val req =
      ChatStreamRequest(
        conversationId = if (temporary) null else state.activeConversationId,
        projectId = projectId,
        activeFilePath = activeFile,
        message = promptText,
        tool = tool.apiKey,
        thinkingMode = thinking,
        temporary = temporary,
        attachments = explicitAttachments,
        regenerateMessageId = regenerateMessageId,
        editMessageId = editMessageId,
        clientHistory = clientHistory,
      )

    detailObserveJob?.cancel()
    streamJob?.cancel()
    streamJob =
      viewModelScope.launch {
        var currentAssistantId = assistantLocalId
        var streamFailed = false

        chatRepository.streamChat(req).collect { event ->
          when (event) {
            is ChatStreamEvent.Meta -> {
              val prevAssistantId = currentAssistantId
              if (event.assistantMessageId.isNotBlank()) {
                currentAssistantId = event.assistantMessageId
              }
              _uiState.update { s ->
                val isNewConv = s.activeConversationId == null
                val nextConvId =
                  if (!temporary && event.conversationId.isNotBlank()) event.conversationId
                  else s.activeConversationId
                val nextTitle =
                  if (isNewConv && !temporary) promptText.take(46).ifBlank { "Obrolan Baru" }
                  else s.activeConversationTitle

                val updatedMsgs = s.messages.toMutableList()
                val aiIdx = updatedMsgs.indexOfLast { it.id == prevAssistantId }
                if (aiIdx >= 0) {
                  updatedMsgs[aiIdx] =
                    updatedMsgs[aiIdx].copy(
                      id = currentAssistantId,
                      conversationId = nextConvId.orEmpty(),
                      autoExpandSources = updatedMsgs[aiIdx].autoExpandSources || event.autoExpandSources || isSourcePrompt,
                    )
                  if (event.userMessageId != null && aiIdx - 1 >= 0 && updatedMsgs[aiIdx - 1].role == "user") {
                    updatedMsgs[aiIdx - 1] =
                      updatedMsgs[aiIdx - 1].copy(
                        id = event.userMessageId,
                        conversationId = nextConvId.orEmpty(),
                      )
                  }
                }
                s.copy(
                  activeConversationId = nextConvId,
                  activeConversationTitle = nextTitle,
                  messages = updatedMsgs,
                )
              }
            }
            is ChatStreamEvent.Chunk -> {
              _uiState.update { s ->
                val updatedMsgs = s.messages.toMutableList()
                val aiIdx = updatedMsgs.indexOfLast { it.id == currentAssistantId || it.streaming }
                if (aiIdx >= 0) {
                  val target = updatedMsgs[aiIdx]
                  updatedMsgs[aiIdx] = target.copy(content = target.content + event.text)
                }
                s.copy(messages = updatedMsgs)
              }
            }
            is ChatStreamEvent.Status -> {
              _uiState.update { it.copy(streamingStatusLabel = event.text) }
            }
            is ChatStreamEvent.Sources -> {
              _uiState.update { s ->
                val updatedMsgs = s.messages.toMutableList()
                val aiIdx = updatedMsgs.indexOfLast { it.id == currentAssistantId || it.streaming }
                if (aiIdx >= 0) {
                  updatedMsgs[aiIdx] =
                    updatedMsgs[aiIdx].copy(
                      sources = event.sources,
                      queries = event.queries,
                    )
                }
                s.copy(
                  streamingStatusLabel =
                    if (event.sources.isNotEmpty() || event.queries.isNotEmpty()) {
                      "Menyusun jawaban dari referensi web..."
                    } else {
                      s.streamingStatusLabel
                    },
                  messages = updatedMsgs,
                )
              }
            }
            is ChatStreamEvent.Done -> {
              var convIdToCache: String? = null
              var titleToCache = ""
              var msgsToCache: List<ChatMessageModel> = emptyList()

              _uiState.update { s ->
                val updatedMsgs = s.messages.toMutableList()
                val aiIdx = updatedMsgs.indexOfLast { it.id == currentAssistantId || it.streaming }
                if (aiIdx >= 0) {
                  val cur = updatedMsgs[aiIdx]
                  val priorSavedSources =
                    if (isSourcePrompt) {
                      updatedMsgs
                        .take(aiIdx)
                        .lastOrNull { it.role == "assistant" && it.sources.isNotEmpty() }
                        ?.sources
                        .orEmpty()
                    } else {
                      emptyList()
                    }
                  val resolvedSources =
                    when {
                      event.sources.isNotEmpty() -> event.sources
                      cur.sources.isNotEmpty() -> cur.sources
                      else -> priorSavedSources
                    }
                  val shouldAutoExpand =
                    event.autoExpandSources || (isSourcePrompt && resolvedSources.isNotEmpty())
                  updatedMsgs[aiIdx] =
                    cur.copy(
                      streaming = false,
                      originalCode = event.originalCode.ifBlank { cur.originalCode },
                      fixedCode = event.fixedCode.ifBlank { cur.fixedCode },
                      sources = resolvedSources,
                      queries = if (event.queries.isNotEmpty()) event.queries else cur.queries,
                      warning = event.warning,
                      autoExpandSources = shouldAutoExpand,
                    )
                }
                convIdToCache = s.activeConversationId
                titleToCache = s.activeConversationTitle
                msgsToCache = updatedMsgs
                s.copy(
                  messages = updatedMsgs,
                  lastFailedRequest = null,
                  activeDiffPair = findLatestDiffPair(updatedMsgs) ?: s.activeDiffPair,
                )
              }
              if (!temporary) {
                val convId = convIdToCache
                if (!convId.isNullOrBlank()) {
                  chatRepository.cacheConversationMessages(
                    ownerUserId = userId,
                    conversationId = convId,
                    title = titleToCache,
                    projectId = projectId,
                    messages = msgsToCache,
                  )
                }
              }
              _uiState.update { it.copy(isStreaming = false) }
              if (!temporary) {
                syncConversations()
              }
            }
            is ChatStreamEvent.Error -> {
              streamFailed = true
              val cleanErr =
                OcongErrorSanitizer.sanitizeUserVisibleError(
                  event.message,
                  "Terjadi kesalahan saat memproses respons AI.",
                )
              _uiState.update { s ->
                val updatedMsgs = s.messages.toMutableList()
                val aiIdx = updatedMsgs.indexOfLast { it.id == currentAssistantId || it.streaming }
                if (aiIdx >= 0) {
                  if (updatedMsgs[aiIdx].content.isBlank()) {
                    updatedMsgs.removeAt(aiIdx)
                  } else {
                    updatedMsgs[aiIdx] = updatedMsgs[aiIdx].copy(streaming = false)
                  }
                }
                s.copy(
                  isStreaming = false,
                  messages = updatedMsgs,
                  chatError = cleanErr,
                )
              }
            }
          }
        }

        // Handle stream closure if done event wasn't received (e.g. network drop)
        if (!streamFailed && _uiState.value.isStreaming) {
          _uiState.update { s ->
            val updatedMsgs =
              s.messages.mapNotNull { m ->
                if (m.streaming && m.content.isBlank()) null
                else if (m.streaming) m.copy(streaming = false)
                else m
              }
            val emptyErr =
              if (updatedMsgs.size < s.messages.size) "Tidak ada respons dari Ocong AI. Coba lagi."
              else null
            s.copy(
              isStreaming = false,
              messages = updatedMsgs,
              chatError = emptyErr ?: s.chatError,
              activeDiffPair = findLatestDiffPair(updatedMsgs) ?: s.activeDiffPair,
            )
          }
        }
      }
  }

  fun submitFeedback(
    messageId: String,
    rating: String,
  ) {
    val userId = _uiState.value.ownerUserId ?: return
    if (_uiState.value.temporaryMode || messageId.startsWith("local_")) {
      _uiState.update { s ->
        s.copy(
          messages = s.messages.map { if (it.id == messageId) it.copy(userRating = rating) else it },
          toastMessage = "Feedback dicatat untuk sesi sementara.",
        )
      }
      return
    }
    viewModelScope.launch {
      chatRepository
        .submitFeedback(userId, messageId, rating)
        .onSuccess {
          _uiState.update { s ->
            s.copy(
              messages = s.messages.map { if (it.id == messageId) it.copy(userRating = rating) else it },
              toastMessage = if (rating == "like") "Sip, Ocong seneng!" else "Oke, nanti diperbaiki lagi.",
            )
          }
        }
        .onFailure { err ->
          _uiState.update { it.copy(toastMessage = err.message ?: "Gagal mengirim feedback.") }
        }
    }
  }

  fun deleteMessage(messageId: String) {
    val userId = _uiState.value.ownerUserId ?: return
    if (_uiState.value.temporaryMode || messageId.startsWith("local_")) {
      _uiState.update { s ->
        s.copy(messages = s.messages.filterNot { it.id == messageId })
      }
      return
    }
    viewModelScope.launch {
      chatRepository
        .deleteMessage(userId, messageId)
        .onSuccess {
          _uiState.update { s ->
            s.copy(
              messages = s.messages.filterNot { it.id == messageId },
              toastMessage = "Pesan dihapus.",
            )
          }
        }
        .onFailure { err ->
          _uiState.update { it.copy(toastMessage = err.message ?: "Gagal menghapus pesan.") }
        }
    }
  }

  fun renameConversation(
    conv: ConversationModel,
    newTitle: String,
  ) {
    val userId = _uiState.value.ownerUserId ?: return
    if (newTitle.isBlank()) return
    viewModelScope.launch {
      chatRepository
        .renameConversation(userId, conv.id, newTitle)
        .onSuccess { updated ->
          if (_uiState.value.activeConversationId == conv.id) {
            _uiState.update { it.copy(activeConversationTitle = updated.title) }
          }
          syncConversations()
        }
        .onFailure { err ->
          _uiState.update { it.copy(toastMessage = err.message ?: "Gagal mengubah nama obrolan.") }
        }
    }
  }

  fun togglePinConversation(conv: ConversationModel) {
    val userId = _uiState.value.ownerUserId ?: return
    viewModelScope.launch {
      chatRepository.togglePinConversation(userId, conv).onFailure { err ->
        _uiState.update { it.copy(toastMessage = err.message ?: "Gagal memperbarui pin.") }
      }
    }
  }

  fun toggleArchiveConversation(conv: ConversationModel) {
    val userId = _uiState.value.ownerUserId ?: return
    viewModelScope.launch {
      chatRepository
        .toggleArchiveConversation(userId, conv)
        .onSuccess {
          if (_uiState.value.activeConversationId == conv.id) {
            startNewChat(false)
          }
          syncConversations()
        }
        .onFailure { err ->
          _uiState.update { it.copy(toastMessage = err.message ?: "Gagal mengarsipkan obrolan.") }
        }
    }
  }

  fun deleteConversation(conv: ConversationModel) {
    val userId = _uiState.value.ownerUserId ?: return
    viewModelScope.launch {
      chatRepository
        .deleteConversation(userId, conv.id)
        .onSuccess {
          if (_uiState.value.activeConversationId == conv.id) {
            startNewChat(false)
          }
          _uiState.update { it.copy(toastMessage = "Percakapan dihapus.") }
        }
        .onFailure { err ->
          _uiState.update { it.copy(toastMessage = err.message ?: "Gagal menghapus percakapan.") }
        }
    }
  }

  fun openDiffViewer(pair: CodeDiffPair) {
    _uiState.update { it.copy(activeDiffPair = pair, isDiffDialogVisible = true) }
  }

  fun dismissDiffViewer() {
    _uiState.update { it.copy(isDiffDialogVisible = false) }
  }

  // -------------------- Stage 3: Upload, Share, Export, Memory, Schedules --------------------

  fun uploadAttachments(
    context: Context,
    uris: List<Uri>,
  ) {
    if (uris.isEmpty()) return
    val appContext = context.applicationContext
    viewModelScope.launch {
      _uiState.update { it.copy(isUploadingAttachment = true) }
      var readyCount = 0
      var lastErr: String? = null
      val convId = _uiState.value.activeConversationId

      for (uri in uris) {
        val readRes = MediaAttachmentHelper.readUriForUpload(appContext, uri)
        readRes.fold(
          onSuccess = { readFile ->
            val attId = "att_${System.nanoTime()}"
            pendingReadFiles[attId] = readFile
            val preCachePath =
              if (readFile.mediaKind == "image") {
                MediaAttachmentHelper.saveAttachmentToCache(
                  cacheDir = MediaAttachmentHelper.attachmentCacheDir(appContext),
                  fileName = readFile.name,
                  extension = readFile.extension,
                  bytes = readFile.bytes,
                )?.absolutePath
              } else {
                null
              }

            val initialItem =
              PendingChatAttachment(
                id = attId,
                payload =
                  ChatAttachmentPayload(
                    name = readFile.name,
                    type = readFile.extension,
                    size = readFile.bytes.size.toLong(),
                    mimeType = readFile.mimeType,
                    mediaKind = readFile.mediaKind,
                    isMedia = readFile.isMedia,
                  ),
                previewBytes = if (readFile.mediaKind == "image") readFile.bytes else null,
                uploadState = AttachmentUploadState.UPLOADING,
                localCachePath = preCachePath,
                sourceUriString = uri.toString(),
              )

            _uiState.update { s ->
              s.copy(pendingAttachments = (s.pendingAttachments + initialItem).take(8))
            }

            val uploadRes = chatRepository.uploadAttachmentDetailed(readFile, convId)
            uploadRes.fold(
              onSuccess = { res ->
                readyCount++
                _uiState.update { s ->
                  s.copy(
                    pendingAttachments =
                      s.pendingAttachments.map { item ->
                        if (item.id == attId) {
                          item.copy(
                            payload = res.payload,
                            fileCount = res.fileCount,
                            uploadState = AttachmentUploadState.READY,
                            errorMessage = null,
                            localCachePath = res.localCachePath ?: item.localCachePath,
                          )
                        } else {
                          item
                        }
                      },
                  )
                }
              },
              onFailure = { err ->
                val cleanErr =
                  OcongErrorSanitizer.sanitizeUserVisibleError(
                    err.message,
                    "Gagal mengunggah ${readFile.name}.",
                  )
                lastErr = cleanErr
                _uiState.update { s ->
                  s.copy(
                    pendingAttachments =
                      s.pendingAttachments.map { item ->
                        if (item.id == attId) {
                          item.copy(
                            uploadState = AttachmentUploadState.FAILED,
                            errorMessage = cleanErr,
                          )
                        } else {
                          item
                        }
                      },
                  )
                }
              },
            )
          },
          onFailure = { err ->
            lastErr = OcongErrorSanitizer.sanitizeUserVisibleError(err.message, "Gagal membaca file.")
          },
        )
      }

      _uiState.update { s ->
        val stillUploading = s.pendingAttachments.any { it.uploadState == AttachmentUploadState.UPLOADING }
        s.copy(
          isUploadingAttachment = stillUploading,
          toastMessage =
            when {
              lastErr != null -> lastErr
              readyCount > 0 -> "$readyCount lampiran siap dianalisis."
              else -> s.toastMessage
            },
        )
      }
    }
  }

  fun retryUploadAttachment(
    attachmentId: String,
    context: Context,
  ) {
    val existing = _uiState.value.pendingAttachments.firstOrNull { it.id == attachmentId } ?: return
    val appContext = context.applicationContext
    val convId = _uiState.value.activeConversationId
    viewModelScope.launch {
      _uiState.update { s ->
        s.copy(
          isUploadingAttachment = true,
          pendingAttachments =
            s.pendingAttachments.map {
              if (it.id == attachmentId) {
                it.copy(uploadState = AttachmentUploadState.UPLOADING, errorMessage = null)
              } else {
                it
              }
            },
        )
      }

      val readFile =
        pendingReadFiles[attachmentId]
          ?: existing.sourceUriString?.let { rawUri ->
            MediaAttachmentHelper.readUriForUpload(appContext, Uri.parse(rawUri)).getOrNull()
          }

      if (readFile == null) {
        _uiState.update { s ->
          s.copy(
            isUploadingAttachment = s.pendingAttachments.any { it.uploadState == AttachmentUploadState.UPLOADING },
            pendingAttachments =
              s.pendingAttachments.map {
                if (it.id == attachmentId) {
                  it.copy(
                    uploadState = AttachmentUploadState.FAILED,
                    errorMessage = "Sumber file tidak tersedia. Pilih ulang gambar.",
                  )
                } else {
                  it
                }
              },
          )
        }
        return@launch
      }

      val uploadRes = chatRepository.uploadAttachmentDetailed(readFile, convId)
      uploadRes.fold(
        onSuccess = { res ->
          _uiState.update { s ->
            val updated =
              s.pendingAttachments.map { item ->
                if (item.id == attachmentId) {
                  item.copy(
                    payload = res.payload,
                    fileCount = res.fileCount,
                    uploadState = AttachmentUploadState.READY,
                    errorMessage = null,
                    localCachePath = res.localCachePath ?: item.localCachePath,
                  )
                } else {
                  item
                }
              }
            s.copy(
              isUploadingAttachment = updated.any { it.uploadState == AttachmentUploadState.UPLOADING },
              pendingAttachments = updated,
              toastMessage = "${res.payload.name} berhasil diunggah.",
            )
          }
        },
        onFailure = { err ->
          val cleanErr =
            OcongErrorSanitizer.sanitizeUserVisibleError(err.message, "Gagal mengunggah ulang.")
          _uiState.update { s ->
            val updated =
              s.pendingAttachments.map { item ->
                if (item.id == attachmentId) {
                  item.copy(uploadState = AttachmentUploadState.FAILED, errorMessage = cleanErr)
                } else {
                  item
                }
              }
            s.copy(
              isUploadingAttachment = updated.any { it.uploadState == AttachmentUploadState.UPLOADING },
              pendingAttachments = updated,
              toastMessage = cleanErr,
            )
          }
        },
      )
    }
  }

  fun removeAttachment(attachmentId: String) {
    pendingReadFiles.remove(attachmentId)
    _uiState.update { s ->
      val remaining = s.pendingAttachments.filterNot { it.id == attachmentId }
      s.copy(
        pendingAttachments = remaining,
        isUploadingAttachment = remaining.any { it.uploadState == AttachmentUploadState.UPLOADING },
      )
    }
  }

  fun appendVoiceTranscript(transcript: String) {
    val clean = transcript.trim()
    if (clean.isEmpty()) return
    _uiState.update { s ->
      val current = s.composerInput
      val joined = if (current.isBlank()) clean else "$current $clean"
      s.copy(composerInput = joined)
    }
  }

  fun showToast(message: String) {
    _uiState.update { it.copy(toastMessage = message) }
  }

  fun shareActiveConversation() {
    val convId = _uiState.value.activeConversationId ?: return
    if (_uiState.value.temporaryMode) {
      showToast("Obrolan sementara tidak bisa dibagikan.")
      return
    }
    viewModelScope.launch {
      chatRepository
        .shareConversation(convId)
        .onSuccess { url ->
          _uiState.update {
            it.copy(
              shareUrl = url,
              shareConvId = convId,
              isShareDialogVisible = true,
            )
          }
        }
        .onFailure { err -> showToast(err.message ?: "Gagal membuat tautan share.") }
    }
  }

  fun dismissShareDialog() {
    _uiState.update { it.copy(isShareDialogVisible = false) }
  }

  fun revokeShare() {
    val convId = _uiState.value.shareConvId ?: _uiState.value.activeConversationId ?: return
    viewModelScope.launch {
      chatRepository
        .revokeShareConversation(convId)
        .onSuccess {
          _uiState.update {
            it.copy(
              isShareDialogVisible = false,
              shareUrl = null,
              shareConvId = null,
              toastMessage = "Tautan share dicabut.",
            )
          }
        }
        .onFailure { err -> showToast(err.message ?: "Gagal mencabut tautan.") }
    }
  }

  fun exportActiveConversationMarkdown(context: Context) {
    val state = _uiState.value
    if (state.messages.isEmpty()) {
      showToast("Belum ada pesan untuk diexport.")
      return
    }
    val lines = mutableListOf("# ${state.activeConversationTitle}\n")
    state.messages.forEach { msg ->
      val author = if (msg.role == "user") "User" else "Ocong AI"
      lines += "## $author\n\n${msg.content}\n"
    }
    val safeName =
      state.activeConversationTitle
        .lowercase()
        .replace(Regex("[^a-z0-9]+"), "-")
        .trim('-')
        .ifBlank { "chat-ocong" }
    runCatching {
      MediaAttachmentHelper.exportAndShareFile(
        context = context,
        fileName = "$safeName.md",
        mimeType = "text/markdown",
        content = lines.joinToString("\n---\n\n"),
      )
    }.onFailure { err -> showToast(err.message ?: "Gagal export Markdown.") }
  }

  fun exportAllHistoryJson(context: Context) {
    val userId = _uiState.value.ownerUserId ?: return
    viewModelScope.launch {
      chatRepository
        .exportAllConversationsJson(userId)
        .onSuccess { json ->
          runCatching {
            MediaAttachmentHelper.exportAndShareFile(
              context = context,
              fileName = "chat-ocong-export.json",
              mimeType = "application/json",
              content = json,
            )
          }.onFailure { err -> showToast(err.message ?: "Gagal membuka dialog export.") }
        }
        .onFailure { err -> showToast(err.message ?: "Gagal export riwayat.") }
    }
  }

  fun clearAllConversations() {
    val userId = _uiState.value.ownerUserId ?: return
    viewModelScope.launch {
      chatRepository
        .deleteAllConversations(userId)
        .onSuccess {
          startNewChat(false)
          _uiState.update { it.copy(toastMessage = "Semua riwayat obrolan dibersihkan.") }
        }
        .onFailure { err -> showToast(err.message ?: "Gagal menghapus semua riwayat.") }
    }
  }

  suspend fun clearCacheBeforeAccountDelete() {
    val userId = _uiState.value.ownerUserId ?: return
    chatRepository.clearLocalCacheForUser(userId)
  }

  fun openMemoryDialog() {
    _uiState.update { it.copy(isMemoryDialogVisible = true, isLoadingMemories = true) }
    viewModelScope.launch {
      chatRepository
        .getMemories()
        .onSuccess { list ->
          _uiState.update { it.copy(memories = list, isLoadingMemories = false) }
        }
        .onFailure { err ->
          _uiState.update {
            it.copy(
              isLoadingMemories = false,
              toastMessage = err.message ?: "Gagal memuat memory AI.",
            )
          }
        }
    }
  }

  fun dismissMemoryDialog() {
    _uiState.update { it.copy(isMemoryDialogVisible = false) }
  }

  fun addMemory(
    content: String,
    category: String,
  ) {
    val clean = content.trim()
    if (clean.isEmpty()) return
    viewModelScope.launch {
      chatRepository
        .createMemory(clean, category)
        .onSuccess {
          openMemoryDialog()
          showToast("Memory ditambahkan.")
        }
        .onFailure { err -> showToast(err.message ?: "Gagal menambah memory.") }
    }
  }

  fun deleteMemory(memoryId: String) {
    viewModelScope.launch {
      chatRepository
        .deleteMemory(memoryId)
        .onSuccess {
          _uiState.update { s ->
            s.copy(memories = s.memories.filterNot { it.id == memoryId })
          }
        }
        .onFailure { err -> showToast(err.message ?: "Gagal menghapus memory.") }
    }
  }

  fun clearAllMemories() {
    viewModelScope.launch {
      chatRepository
        .clearMemories()
        .onSuccess {
          _uiState.update { it.copy(memories = emptyList(), toastMessage = "Semua memory dihapus.") }
        }
        .onFailure { err -> showToast(err.message ?: "Gagal menghapus memory.") }
    }
  }

  fun syncAiLanguageMemory(mode: String, code: String) {
    if (_uiState.value.ownerUserId == null || !_uiState.value.isOnline) return
    val instruction = com.example.core.language.AiLanguageCatalog.buildLanguageMemoryInstruction(mode, code)
    viewModelScope.launch {
      runCatching {
        val existing = chatRepository.getMemories().getOrNull().orEmpty()
        existing
          .filter { com.example.core.language.AiLanguageCatalog.isLanguageMemoryContent(it.content) }
          .forEach { oldItem ->
            runCatching { chatRepository.deleteMemory(oldItem.id) }
          }
        chatRepository.createMemory(instruction, category = "preference")
        if (_uiState.value.isMemoryDialogVisible) {
          chatRepository.getMemories().onSuccess { refreshed ->
            _uiState.update { it.copy(memories = refreshed) }
          }
        }
      }
    }
  }

  fun openFeatureModal(modal: OcongFeatureModal) {
    _uiState.update { it.copy(activeFeatureModal = modal) }
    if (modal == OcongFeatureModal.TERJADWAL) {
      loadSchedules()
    }
  }

  fun dismissFeatureModal() {
    _uiState.update { it.copy(activeFeatureModal = null) }
  }

  fun loadSchedules() {
    _uiState.update { it.copy(isLoadingSchedules = true) }
    viewModelScope.launch {
      chatRepository
        .getSchedules()
        .onSuccess { list -> _uiState.update { it.copy(schedules = list, isLoadingSchedules = false) } }
        .onFailure { _uiState.update { it.copy(isLoadingSchedules = false) } }
    }
  }

  fun createSchedule(
    title: String,
    tool: OcongTool,
  ) {
    val cleanTitle = title.trim()
    if (cleanTitle.isEmpty()) return
    val apiTool = tool.apiKey.ifBlank { "review" }
    val prompt = "[${tool.label}] Jalankan pemeriksaan rutin \"$cleanTitle\" pada kode di bawah ini:"
    viewModelScope.launch {
      chatRepository
        .createSchedule(cleanTitle, apiTool, prompt)
        .onSuccess {
          loadSchedules()
          showToast("Audit terjadwal disimpan.")
        }
        .onFailure { err -> showToast(err.message ?: "Gagal menyimpan jadwal audit.") }
    }
  }

  fun useSchedule(schedule: ScheduleDto) {
    val tool = OcongTool.entries.firstOrNull { it.apiKey == schedule.tool } ?: OcongTool.REVIEW
    viewModelScope.launch {
      runCatching { chatRepository.runSchedule(schedule.id) }
      _uiState.update {
        it.copy(
          activeTool = tool,
          composerInput = "${schedule.prompt}\n\n```\n// Tempel kode di sini\n```",
          activeFeatureModal = null,
        )
      }
    }
  }

  fun deleteSchedule(scheduleId: String) {
    viewModelScope.launch {
      chatRepository
        .deleteSchedule(scheduleId)
        .onSuccess {
          _uiState.update { s -> s.copy(schedules = s.schedules.filterNot { it.id == scheduleId }) }
        }
        .onFailure { err -> showToast(err.message ?: "Gagal menghapus jadwal.") }
    }
  }

  fun applyStarterPrompt(
    tool: OcongTool,
    promptTemplate: String,
  ) {
    _uiState.update {
      it.copy(
        activeTool = tool,
        composerInput = promptTemplate,
        activeFeatureModal = null,
      )
    }
  }

  private fun findLatestDiffPair(messages: List<ChatMessageModel>): CodeDiffPair? {
    for (i in messages.indices.reversed()) {
      val msg = messages[i]
      if (msg.role == "assistant" && !msg.streaming) {
        val pair = DiffEngine.extractCodePairFromMessages(msg, i, messages)
        if (pair != null) return pair
      }
    }
    return null
  }

  class Factory(
    private val chatRepository: ChatRepository,
    private val authRepository: AuthRepository,
  ) : ViewModelProvider.Factory {
    @Suppress("UNCHECKED_CAST")
    override fun <T : ViewModel> create(modelClass: Class<T>): T {
      return ChatViewModel(chatRepository, authRepository) as T
    }
  }
}
