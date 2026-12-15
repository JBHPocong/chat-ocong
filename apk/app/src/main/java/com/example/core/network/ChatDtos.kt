package com.example.core.network

import com.squareup.moshi.JsonClass

@JsonClass(generateAdapter = true)
data class ChatAttachmentPayload(
  val id: String? = null,
  val name: String,
  val type: String = "code",
  val size: Long = 0L,
  val content: String? = null,
  val mimeType: String? = null,
  val mediaKind: String? = null,
  val isMedia: Boolean = false,
  val url: String? = null,
  val dataBase64: String? = null,
)

@JsonClass(generateAdapter = true)
data class ClientHistoryItem(
  val role: String,
  val content: String,
  val original_code: String = "",
  val sources: List<GroundingSourceDto>? = null,
)

@JsonClass(generateAdapter = true)
data class ChatStreamRequest(
  val conversationId: String? = null,
  val projectId: String? = null,
  val activeFilePath: String? = null,
  val message: String,
  val tool: String = "",
  val thinkingMode: Boolean = false,
  val temporary: Boolean = false,
  val attachments: List<ChatAttachmentPayload> = emptyList(),
  val regenerateMessageId: String? = null,
  val editMessageId: String? = null,
  val clientHistory: List<ClientHistoryItem>? = null,
)

@JsonClass(generateAdapter = true)
data class GroundingSourceDto(
  val title: String = "",
  val url: String = "",
  val uri: String? = null,
  val domain: String? = null,
) {
  val resolvedUrl: String
    get() = url.ifBlank { uri.orEmpty() }
}

@JsonClass(generateAdapter = true)
data class SseEventPayload(
  val type: String = "",
  val conversationId: String? = null,
  val userMessageId: String? = null,
  val assistantMessageId: String? = null,
  val temporary: Boolean? = null,
  val provider: String? = null,
  val text: String? = null,
  val message: String? = null,
  val sources: List<GroundingSourceDto>? = null,
  val queries: List<String>? = null,
  val fixedCode: String? = null,
  val originalCode: String? = null,
  val plan: String? = null,
  val warning: String? = null,
  val error: String? = null,
  val autoExpandSources: Boolean? = null,
)

@JsonClass(generateAdapter = true)
data class ConversationDto(
  val id: String,
  val title: String = "Obrolan Baru",
  val archived: Int = 0,
  val pinned: Int = 0,
  val project_name: String? = null,
  val project_id: String? = null,
  val share_token: String? = null,
  val created_at: String? = null,
  val updated_at: String? = null,
)

@JsonClass(generateAdapter = true)
data class ConversationsListResponse(
  val conversations: List<ConversationDto> = emptyList(),
  val page: Int = 1,
  val limit: Int = 30,
)

@JsonClass(generateAdapter = true)
data class MessageDto(
  val id: String,
  val conversation_id: String = "",
  val role: String = "assistant",
  val content: String = "",
  val tool_used: String? = null,
  val original_code: String? = null,
  val fixed_code: String? = null,
  val attachments_meta: String? = null,
  val sources_json: String? = null,
  val queries_json: String? = null,
  val user_rating: String? = null,
  val created_at: String? = null,
)

@JsonClass(generateAdapter = true)
data class ConversationDetailResponse(
  val conversation: ConversationDto,
  val messages: List<MessageDto> = emptyList(),
)

@JsonClass(generateAdapter = true)
data class ConversationSingleResponse(
  val conversation: ConversationDto,
)

@JsonClass(generateAdapter = true)
data class UpdateConversationRequest(
  val title: String? = null,
  val pinned: Boolean? = null,
  val archived: Boolean? = null,
  val project_name: String? = null,
)

@JsonClass(generateAdapter = true)
data class FeedbackRequest(
  val messageId: String,
  val rating: String,
  val note: String = "",
)

@JsonClass(generateAdapter = true)
data class FeedbackResponse(
  val ok: Boolean = false,
  val rating: String = "",
)

@JsonClass(generateAdapter = true)
data class OkResponse(
  val ok: Boolean = false,
)
