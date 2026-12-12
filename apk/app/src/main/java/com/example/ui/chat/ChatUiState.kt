package com.example.ui.chat

import com.example.core.diff.CodeDiffPair
import com.example.core.network.ChatAttachmentPayload
import com.example.core.network.MemoryDto
import com.example.core.network.ScheduleDto
import com.example.data.repository.ChatMessageModel
import com.example.data.repository.ConversationModel
import com.example.data.repository.SyncStatus

enum class OcongTool(
  val apiKey: String,
  val label: String,
  val subtitle: String,
) {
  NONE("", "Normal", "Chat debugging umum"),
  ANALYZE("analyze", "Analyze Code", "Bedah arsitektur & edge case"),
  DEBUG("debug", "Debug Error", "Lacak akar bug & perbaikan minimal"),
  REVIEW("review", "Review Code", "Code review & refactoring bersih"),
  OPTIMIZE("optimize", "Optimize Code", "Optimasi performa & memori"),
  EXPLAIN("explain", "Explain Error", "Jelasin stack trace & solusi"),
}

enum class OcongFeatureModal(val title: String) {
  GAMBAR("Foto, Video & Lampiran"),
  TERJADWAL("Audit Terjadwal"),
  PUSTAKA("Pustaka Perbaikan"),
  PLUGIN("Alat & Analyzer"),
  JELAJAHI("Jelajahi Template"),
}

enum class AttachmentUploadState {
  UPLOADING,
  READY,
  FAILED,
}

data class PendingChatAttachment(
  val id: String,
  val payload: ChatAttachmentPayload,
  val previewBytes: ByteArray? = null,
  val fileCount: Int? = null,
  val uploadState: AttachmentUploadState = AttachmentUploadState.READY,
  val errorMessage: String? = null,
  val localCachePath: String? = null,
  val sourceUriString: String? = null,
)

data class FailedChatRequest(
  val prompt: String,
  val tool: OcongTool,
  val regenerateMessageId: String? = null,
  val editMessageId: String? = null,
  val thinkingMode: Boolean = false,
  val temporary: Boolean = false,
  val projectId: String? = null,
  val activeFilePath: String? = null,
  val attachments: List<ChatAttachmentPayload> = emptyList(),
  val attachmentsMeta: List<com.example.core.network.UploadedFileDto> = emptyList(),
)

data class ChatUiState(
  val ownerUserId: Long? = null,
  val isOnline: Boolean = true,
  val isProOrAdmin: Boolean = false,
  val isDarkTheme: Boolean = true,
  val enterToSend: Boolean = true,
  val fontSize: String = "medium",
  val codeFontSize: String = "13px",
  val activeConversationId: String? = null,
  val activeConversationTitle: String = "Ocong AI",
  val temporaryMode: Boolean = false,
  val activeTool: OcongTool = OcongTool.NONE,
  val thinkingMode: Boolean = false,
  val activeProjectId: String = "",
  val activeFilePath: String = "",
  val composerInput: String = "",
  val pendingAttachments: List<PendingChatAttachment> = emptyList(),
  val isUploadingAttachment: Boolean = false,
  val isStreaming: Boolean = false,
  val streamingStatusLabel: String = "Ocong AI sedang berpikir...",
  val messages: List<ChatMessageModel> = emptyList(),
  val editingMessageId: String? = null,
  val editingMessageText: String = "",
  val conversations: List<ConversationModel> = emptyList(),
  val showArchived: Boolean = false,
  val searchQuery: String = "",
  val syncStatus: SyncStatus = SyncStatus.Idle,
  val isLoadingDetail: Boolean = false,
  val chatError: String? = null,
  val lastFailedRequest: FailedChatRequest? = null,
  val activeDiffPair: CodeDiffPair? = null,
  val isDiffDialogVisible: Boolean = false,
  val isWorkspaceContextDialogVisible: Boolean = false,
  val shareUrl: String? = null,
  val shareConvId: String? = null,
  val isShareDialogVisible: Boolean = false,
  val memories: List<MemoryDto> = emptyList(),
  val isLoadingMemories: Boolean = false,
  val isMemoryDialogVisible: Boolean = false,
  val schedules: List<ScheduleDto> = emptyList(),
  val isLoadingSchedules: Boolean = false,
  val activeFeatureModal: OcongFeatureModal? = null,
  val toastMessage: String? = null,
)
