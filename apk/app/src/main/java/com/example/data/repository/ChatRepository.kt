package com.example.data.repository

import com.example.core.media.MediaAttachmentHelper
import com.example.core.media.ReadAttachmentFile
import com.example.core.network.ApiConfig
import com.example.core.network.ChatAttachmentPayload
import com.example.core.network.ChatOcongApi
import com.example.core.network.ChatSseClient
import com.example.core.network.ChatStreamEvent
import com.example.core.network.ChatStreamRequest
import com.example.core.network.ConversationDto
import com.example.core.network.CreateMemoryRequest
import com.example.core.network.CreateScheduleRequest
import com.example.core.network.FeedbackRequest
import com.example.core.network.GroundingSourceDto
import com.example.core.network.MemoryDto
import com.example.core.network.MessageDto
import com.example.core.network.NetworkClient
import com.example.core.network.NetworkMonitor
import com.example.core.network.ScheduleDto
import com.example.core.network.UpdateConversationRequest
import com.example.core.network.UploadRequest
import com.example.core.network.UploadedFileDto
import com.example.data.local.db.CachedConversationEntity
import com.example.data.local.db.CachedMessageEntity
import com.example.data.local.db.ChatDao
import com.squareup.moshi.Moshi
import com.squareup.moshi.Types
import java.io.File
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.flowOf
import kotlinx.coroutines.flow.map

data class UploadedAttachmentResult(
  val payload: ChatAttachmentPayload,
  val fileCount: Int? = null,
  val localCachePath: String? = null,
)

data class ChatMessageModel(
  val id: String,
  val conversationId: String,
  val role: String,
  val content: String,
  val toolUsed: String = "",
  val originalCode: String = "",
  val fixedCode: String = "",
  val sources: List<GroundingSourceDto> = emptyList(),
  val queries: List<String> = emptyList(),
  val attachmentsMeta: List<UploadedFileDto> = emptyList(),
  val userRating: String? = null,
  val warning: String = "",
  val streaming: Boolean = false,
  val autoExpandSources: Boolean = false,
  val createdAt: String = "",
)

data class ConversationModel(
  val id: String,
  val ownerUserId: Long,
  val title: String,
  val archived: Boolean,
  val pinned: Boolean,
  val projectName: String,
  val projectId: String,
  val shareToken: String?,
  val createdAt: String,
  val updatedAt: String,
)

sealed interface SyncStatus {
  data object Idle : SyncStatus

  data object Syncing : SyncStatus

  data object Synced : SyncStatus

  data class Failed(
    val message: String,
    val isOffline: Boolean,
  ) : SyncStatus
}

class ChatRepository(
  private val networkClient: NetworkClient,
  private val chatDao: ChatDao,
  private val networkMonitor: NetworkMonitor,
  private val attachmentCacheDir: File? = null,
) {
  private val api: ChatOcongApi = networkClient.api
  private val moshi: Moshi = networkClient.moshi
  private val sseClient = ChatSseClient(networkClient.okHttpClient, moshi)

  private val sourcesListType =
    Types.newParameterizedType(List::class.java, GroundingSourceDto::class.java)
  private val sourcesAdapter by lazy { moshi.adapter<List<GroundingSourceDto>>(sourcesListType) }
  private val stringListType = Types.newParameterizedType(List::class.java, String::class.java)
  private val queriesAdapter by lazy { moshi.adapter<List<String>>(stringListType) }
  private val attachmentsMetaType = Types.newParameterizedType(List::class.java, UploadedFileDto::class.java)
  private val attachmentsMetaAdapter by lazy { moshi.adapter<List<UploadedFileDto>>(attachmentsMetaType) }
  private val convListType = Types.newParameterizedType(List::class.java, ConversationDto::class.java)
  private val convExportAdapter by lazy { moshi.adapter<List<ConversationDto>>(convListType).indent("  ") }

  fun observeConversations(
    ownerUserId: Long?,
    archived: Boolean,
    searchQuery: String,
  ): Flow<List<ConversationModel>> {
    if (ownerUserId == null || ownerUserId <= 0L) return flowOf(emptyList())
    val source =
      if (searchQuery.isNotBlank()) {
        chatDao.searchConversations(ownerUserId, searchQuery.trim())
      } else {
        chatDao.observeConversations(ownerUserId, if (archived) 1 else 0)
      }
    return source.map { rows -> rows.map { it.toModel() } }
  }

  fun observeMessages(
    ownerUserId: Long?,
    conversationId: String?,
  ): Flow<List<ChatMessageModel>> {
    if (ownerUserId == null || ownerUserId <= 0L || conversationId.isNullOrBlank()) {
      return flowOf(emptyList())
    }
    return chatDao.observeMessages(ownerUserId, conversationId).map { rows ->
      rows.map { it.toModel() }
    }
  }

  fun streamChat(request: ChatStreamRequest): Flow<ChatStreamEvent> = sseClient.streamChat(request)

  suspend fun syncConversations(
    ownerUserId: Long,
    archived: Boolean,
    searchQuery: String? = null,
    page: Int = 1,
    limit: Int = 25,
  ): SyncStatus {
    if (!networkMonitor.refresh()) {
      return SyncStatus.Failed(
        message = "Offline — menampilkan riwayat percakapan dari cache lokal.",
        isOffline = true,
      )
    }
    return try {
      val archivedParam = if (archived) "1" else "0"
      val response =
        api.getConversations(
          page = page,
          limit = limit,
          archived = if (searchQuery.isNullOrBlank()) archivedParam else "all",
          search = searchQuery?.takeIf { it.isNotBlank() },
        )
      val now = System.currentTimeMillis()
      val entities = response.conversations.map { it.toEntity(ownerUserId, now) }
      if (searchQuery.isNullOrBlank() && page == 1) {
        chatDao.replaceConversationsForArchiveBucket(
          ownerUserId = ownerUserId,
          archived = if (archived) 1 else 0,
          items = entities,
        )
      } else if (entities.isNotEmpty()) {
        chatDao.upsertConversations(entities)
      }
      SyncStatus.Synced
    } catch (t: Throwable) {
      if (t is CancellationException) throw t
      val classified = networkClient.classifyError(t)
      val errText =
        when (classified) {
          is com.example.core.network.ApiCallException.Blocked -> classified.message
          is com.example.core.network.ApiCallException.HttpError -> classified.message
          is com.example.core.network.ApiCallException.NetworkError -> classified.message
          is com.example.core.network.ApiCallException.RateLimited -> classified.message
          is com.example.core.network.ApiCallException.SetupRequired -> classified.message
        }
      SyncStatus.Failed(
        message = "Sinkronisasi gagal: $errText",
        isOffline = classified is com.example.core.network.ApiCallException.NetworkError,
      )
    }
  }

  suspend fun syncConversationDetail(
    ownerUserId: Long,
    conversationId: String,
  ): SyncStatus {
    if (!networkMonitor.refresh()) {
      val cachedCount = chatDao.getMessagesOnce(ownerUserId, conversationId).size
      return SyncStatus.Failed(
        message =
          if (cachedCount > 0) "Offline — menampilkan $cachedCount pesan dari cache lokal."
          else "Offline — detail percakapan ini belum tersedia di cache lokal.",
        isOffline = true,
      )
    }
    return try {
      val detail = api.getConversationDetail(conversationId)
      val now = System.currentTimeMillis()
      chatDao.upsertConversation(detail.conversation.toEntity(ownerUserId, now))

      val existingEntities = chatDao.getMessagesOnce(ownerUserId, conversationId)
      val existingById = existingEntities.associateBy { it.id }
      val existingUsersByContent =
        existingEntities.filter { it.role == "user" }.groupBy { it.content.trim() }

      val messageEntities =
        detail.messages.mapIndexed { idx, msg ->
          val cachedMsg =
            existingById[msg.id]
              ?: if (msg.role == "user") {
                existingUsersByContent[msg.content.trim()]?.firstOrNull()
              } else {
                null
              }
          val mergedAttachmentsJson =
            mergeAttachmentsMetaJson(
              serverJson = msg.attachments_meta,
              cachedJson = cachedMsg?.attachmentsMetaJson,
              role = msg.role,
            )
          msg.toEntity(
            ownerUserId = ownerUserId,
            sortOrder = idx.toLong(),
            mergedAttachmentsMetaJson = mergedAttachmentsJson,
          )
        }
      chatDao.replaceMessagesForConversation(ownerUserId, conversationId, messageEntities)
      SyncStatus.Synced
    } catch (t: Throwable) {
      if (t is CancellationException) throw t
      val classified = networkClient.classifyError(t)
      val errText =
        when (classified) {
          is com.example.core.network.ApiCallException.Blocked -> classified.message
          is com.example.core.network.ApiCallException.HttpError -> classified.message
          is com.example.core.network.ApiCallException.NetworkError -> classified.message
          is com.example.core.network.ApiCallException.RateLimited -> classified.message
          is com.example.core.network.ApiCallException.SetupRequired -> classified.message
        }
      SyncStatus.Failed(
        message = errText,
        isOffline = classified is com.example.core.network.ApiCallException.NetworkError,
      )
    }
  }

  suspend fun cacheConversationMessages(
    ownerUserId: Long,
    conversationId: String,
    title: String,
    projectId: String?,
    messages: List<ChatMessageModel>,
  ) {
    if (conversationId.isBlank() || conversationId.startsWith("temp_")) return
    val now = System.currentTimeMillis()
    chatDao.upsertConversation(
      CachedConversationEntity(
        id = conversationId,
        ownerUserId = ownerUserId,
        title = title.ifBlank { "Obrolan Baru" },
        archived = 0,
        pinned = 0,
        projectName = "",
        projectId = projectId.orEmpty(),
        shareToken = null,
        createdAt = "",
        updatedAt = "",
        lastSyncedAt = now,
      ),
    )
    val entities =
      messages.mapIndexed { idx, msg ->
        CachedMessageEntity(
          id = msg.id,
          ownerUserId = ownerUserId,
          conversationId = conversationId,
          role = msg.role,
          content = msg.content,
          toolUsed = msg.toolUsed,
          originalCode = msg.originalCode,
          fixedCode = msg.fixedCode,
          sourcesJson = runCatching { sourcesAdapter.toJson(msg.sources) }.getOrDefault("[]"),
          queriesJson = runCatching { queriesAdapter.toJson(msg.queries) }.getOrDefault("[]"),
          attachmentsMetaJson =
            runCatching { attachmentsMetaAdapter.toJson(msg.attachmentsMeta) }.getOrDefault("[]"),
          userRating = msg.userRating,
          warning = msg.warning,
          sortOrder = idx.toLong(),
          createdAt = msg.createdAt,
        )
      }
    chatDao.replaceMessagesForConversation(ownerUserId, conversationId, entities)
  }

  suspend fun renameConversation(
    ownerUserId: Long,
    conversationId: String,
    newTitle: String,
  ): Result<ConversationModel> {
    return runCatchingSafe {
      val updated =
        api.updateConversation(
          conversationId,
          UpdateConversationRequest(title = newTitle.trim().take(120)),
        ).conversation
      chatDao.upsertConversation(updated.toEntity(ownerUserId, System.currentTimeMillis()))
      updated.toEntity(ownerUserId, System.currentTimeMillis()).toModel()
    }
  }

  suspend fun togglePinConversation(
    ownerUserId: Long,
    conv: ConversationModel,
  ): Result<Unit> {
    return runCatchingSafe {
      val updated =
        api.updateConversation(
          conv.id,
          UpdateConversationRequest(pinned = !conv.pinned),
        ).conversation
      chatDao.upsertConversation(updated.toEntity(ownerUserId, System.currentTimeMillis()))
    }
  }

  suspend fun toggleArchiveConversation(
    ownerUserId: Long,
    conv: ConversationModel,
  ): Result<Unit> {
    return runCatchingSafe {
      val updated =
        api.updateConversation(
          conv.id,
          UpdateConversationRequest(archived = !conv.archived),
        ).conversation
      chatDao.upsertConversation(updated.toEntity(ownerUserId, System.currentTimeMillis()))
    }
  }

  suspend fun deleteConversation(
    ownerUserId: Long,
    conversationId: String,
  ): Result<Unit> {
    return runCatchingSafe {
      api.deleteConversation(conversationId)
      chatDao.deleteMessagesForConversation(ownerUserId, conversationId)
      chatDao.deleteConversationById(ownerUserId, conversationId)
    }
  }

  suspend fun deleteAllConversations(ownerUserId: Long): Result<Unit> {
    return runCatchingSafe {
      api.deleteAllConversations()
      chatDao.clearAllForUser(ownerUserId)
    }
  }

  suspend fun deleteMessage(
    ownerUserId: Long,
    messageId: String,
  ): Result<Unit> {
    return runCatchingSafe {
      api.deleteMessage(messageId)
      chatDao.deleteMessageById(ownerUserId, messageId)
    }
  }

  suspend fun submitFeedback(
    ownerUserId: Long,
    messageId: String,
    rating: String,
  ): Result<String> {
    return runCatchingSafe {
      val res = api.submitFeedback(FeedbackRequest(messageId = messageId, rating = rating))
      chatDao.updateMessageRating(ownerUserId, messageId, res.rating)
      res.rating
    }
  }

  suspend fun uploadAttachment(
    file: ReadAttachmentFile,
    conversationId: String?,
  ): Result<Pair<ChatAttachmentPayload, Int?>> =
    uploadAttachmentDetailed(file, conversationId).map { it.payload to it.fileCount }

  suspend fun uploadAttachmentDetailed(
    file: ReadAttachmentFile,
    conversationId: String?,
  ): Result<UploadedAttachmentResult> {
    if (!networkMonitor.refresh()) {
      return Result.failure(
        IllegalStateException("Sedang offline. Hubungkan ke internet untuk mengunggah lampiran."),
      )
    }
    return try {
      val cleanBase64 = MediaAttachmentHelper.normalizeCleanBase64(MediaAttachmentHelper.toBase64(file.bytes))
      if (file.mediaKind == "image" && cleanBase64.isBlank()) {
        return Result.failure(IllegalStateException("Data gambar tidak valid atau kosong."))
      }

      val cachedFile =
        if (attachmentCacheDir != null && file.mediaKind == "image") {
          MediaAttachmentHelper.saveAttachmentToCache(
            cacheDir = attachmentCacheDir,
            fileName = file.name,
            extension = file.extension,
            bytes = file.bytes,
          )
        } else {
          null
        }

      val response =
        api.uploadFile(
          UploadRequest(
            name = file.name,
            mimeType = file.mimeType,
            contentBase64 = cleanBase64,
            conversationId = conversationId,
          ),
        )
      val dto =
        response.file
          ?: return Result.failure(
            IllegalStateException("Server tidak mengembalikan metadata file hasil unggahan."),
          )

      val effectiveIsMedia = dto.isMedia || file.isMedia
      val effectiveMediaKind = dto.mediaKind ?: file.mediaKind
      val resolvedBase64 =
        if (effectiveIsMedia) {
          val fromDto = MediaAttachmentHelper.normalizeCleanBase64(dto.dataBase64)
          fromDto.ifBlank { cleanBase64 }
        } else {
          dto.dataBase64?.let(MediaAttachmentHelper::normalizeCleanBase64)?.takeIf { it.isNotBlank() }
        }

      if (effectiveMediaKind == "image" &&
        resolvedBase64.isNullOrBlank() &&
        dto.url.isNullOrBlank() &&
        dto.id.isNullOrBlank()
      ) {
        return Result.failure(
          IllegalStateException("Data gambar kosong setelah proses unggah. Coba pilih ulang gambar."),
        )
      }

      val payload =
        ChatAttachmentPayload(
          id = dto.id?.takeIf { it.isNotBlank() },
          name = dto.name.ifBlank { file.name },
          type = dto.type.ifBlank { file.extension },
          size = if (dto.size > 0) dto.size else file.bytes.size.toLong(),
          content = dto.content,
          mimeType = dto.mimeType ?: file.mimeType,
          mediaKind = effectiveMediaKind,
          isMedia = effectiveIsMedia,
          url = dto.url?.takeIf { it.isNotBlank() } ?: dto.previewUrl?.takeIf { it.isNotBlank() },
          dataBase64 = resolvedBase64,
        )
      Result.success(
        UploadedAttachmentResult(
          payload = payload,
          fileCount = dto.fileCount,
          localCachePath = cachedFile?.absolutePath,
        ),
      )
    } catch (e: CancellationException) {
      throw e
    } catch (t: Throwable) {
      val classified = networkClient.classifyError(t)
      val errMsg =
        when (classified) {
          is com.example.core.network.ApiCallException.Blocked -> classified.message
          is com.example.core.network.ApiCallException.RateLimited -> classified.message
          is com.example.core.network.ApiCallException.SetupRequired -> classified.message
          is com.example.core.network.ApiCallException.NetworkError -> classified.message
          is com.example.core.network.ApiCallException.HttpError ->
            when (classified.code) {
              401 -> "Sesi login berakhir saat mengunggah lampiran. Silakan login ulang."
              413 -> "Ukuran file terlalu besar untuk diunggah. Pilih gambar yang lebih kecil."
              else -> classified.message
            }
        }
      Result.failure(IllegalStateException(errMsg, t))
    }
  }

  suspend fun shareConversation(conversationId: String): Result<String> {
    return runCatchingSafe {
      val res = api.shareConversation(conversationId)
      val token = res.shareToken.trim()
      require(token.isNotEmpty()) { "Token share kosong dari server." }
      "${ApiConfig.WEB_PRODUCTION_ORIGIN}/?share=$token"
    }
  }

  suspend fun revokeShareConversation(conversationId: String): Result<Unit> {
    return runCatchingSafe {
      api.revokeShareConversation(conversationId)
      Unit
    }
  }

  suspend fun exportAllConversationsJson(ownerUserId: Long): Result<String> {
    return runCatchingSafe {
      if (networkMonitor.refresh()) {
        val remote = api.getConversations(page = 1, limit = 50, archived = "all")
        convExportAdapter.toJson(remote.conversations)
      } else {
        val active = chatDao.observeConversations(ownerUserId, 0).first()
        val archived = chatDao.observeConversations(ownerUserId, 1).first()
        val cachedDtos = (active + archived).distinctBy { it.id }.map { it.toDto() }
        convExportAdapter.toJson(cachedDtos)
      }
    }
  }

  suspend fun getMemories(): Result<List<MemoryDto>> = runCatchingSafe { api.getMemories().memories }

  suspend fun createMemory(
    content: String,
    category: String,
  ): Result<MemoryDto> =
    runCatchingSafe {
      api.createMemory(CreateMemoryRequest(content = content.trim(), category = category)).memory
        ?: MemoryDto(content = content.trim(), category = category)
    }

  suspend fun deleteMemory(memoryId: String): Result<Unit> =
    runCatchingSafe {
      api.deleteMemory(memoryId)
      Unit
    }

  suspend fun clearMemories(): Result<Unit> =
    runCatchingSafe {
      api.clearMemories()
      Unit
    }

  suspend fun getSchedules(): Result<List<ScheduleDto>> = runCatchingSafe { api.getSchedules().schedules }

  suspend fun createSchedule(
    title: String,
    tool: String,
    prompt: String,
  ): Result<ScheduleDto> =
    runCatchingSafe {
      api.createSchedule(
        CreateScheduleRequest(
          title = title.trim(),
          tool = tool,
          prompt = prompt.trim(),
        ),
      ).schedule ?: ScheduleDto(title = title.trim(), tool = tool, prompt = prompt.trim())
    }

  suspend fun runSchedule(scheduleId: String): Result<ScheduleDto?> =
    runCatchingSafe { api.runSchedule(scheduleId).schedule }

  suspend fun deleteSchedule(scheduleId: String): Result<Unit> =
    runCatchingSafe {
      api.deleteSchedule(scheduleId)
      Unit
    }

  suspend fun clearLocalCacheForUser(ownerUserId: Long) {
    chatDao.clearAllForUser(ownerUserId)
    MediaAttachmentHelper.clearAttachmentCache(attachmentCacheDir)
  }

  private inline fun <T> runCatchingSafe(block: () -> T): Result<T> =
    try {
      Result.success(block())
    } catch (e: CancellationException) {
      throw e
    } catch (t: Throwable) {
      Result.failure(t)
    }

  private fun CachedConversationEntity.toDto() =
    ConversationDto(
      id = id,
      title = title,
      archived = archived,
      pinned = pinned,
      project_name = projectName.takeIf { it.isNotBlank() },
      project_id = projectId.takeIf { it.isNotBlank() },
      share_token = shareToken,
      created_at = createdAt.takeIf { it.isNotBlank() },
      updated_at = updatedAt.takeIf { it.isNotBlank() },
    )

  private fun ConversationDto.toEntity(
    ownerUserId: Long,
    now: Long,
  ) =
    CachedConversationEntity(
      id = id,
      ownerUserId = ownerUserId,
      title = title,
      archived = archived,
      pinned = pinned,
      projectName = project_name.orEmpty(),
      projectId = project_id.orEmpty(),
      shareToken = share_token,
      createdAt = created_at.orEmpty(),
      updatedAt = updated_at.orEmpty(),
      lastSyncedAt = now,
    )

  private fun CachedConversationEntity.toModel() =
    ConversationModel(
      id = id,
      ownerUserId = ownerUserId,
      title = title,
      archived = archived == 1,
      pinned = pinned == 1,
      projectName = projectName,
      projectId = projectId,
      shareToken = shareToken,
      createdAt = createdAt,
      updatedAt = updatedAt,
    )

  private fun mergeAttachmentsMetaJson(
    serverJson: String?,
    cachedJson: String?,
    role: String,
  ): String {
    val serverList =
      serverJson?.takeIf { it.isNotBlank() }?.let { raw ->
        runCatching { attachmentsMetaAdapter.fromJson(raw).orEmpty() }.getOrDefault(emptyList())
      }.orEmpty()
    val cachedList =
      cachedJson?.takeIf { it.isNotBlank() }?.let { raw ->
        runCatching { attachmentsMetaAdapter.fromJson(raw).orEmpty() }.getOrDefault(emptyList())
      }.orEmpty()

    if (cachedList.isEmpty()) {
      return serverJson?.takeIf { it.isNotBlank() } ?: "[]"
    }
    if (serverList.isEmpty()) {
      return if (role == "user") {
        runCatching { attachmentsMetaAdapter.toJson(cachedList) }.getOrDefault("[]")
      } else {
        "[]"
      }
    }

    val merged =
      serverList.mapIndexed { idx, srv ->
        val cachedMatch =
          srv.id?.takeIf { it.isNotBlank() }?.let { sid ->
            cachedList.firstOrNull { it.id == sid }
          }
            ?: cachedList.getOrNull(idx)?.takeIf {
              it.name == srv.name || (srv.size > 0L && it.size == srv.size)
            }
            ?: cachedList.firstOrNull { it.name == srv.name && (srv.size <= 0L || it.size == srv.size) }

        if (cachedMatch == null) {
          srv
        } else {
          val validCachedPath =
            cachedMatch.localCachePath?.takeIf { MediaAttachmentHelper.isReadableCacheFile(it) }
              ?: srv.localCachePath?.takeIf { MediaAttachmentHelper.isReadableCacheFile(it) }
          srv.copy(
            id = srv.id?.takeIf { it.isNotBlank() } ?: cachedMatch.id,
            url = srv.url?.takeIf { it.isNotBlank() } ?: cachedMatch.url,
            previewUrl = srv.previewUrl?.takeIf { it.isNotBlank() } ?: cachedMatch.previewUrl,
            localCachePath = validCachedPath,
            dataBase64 = srv.dataBase64?.takeIf { it.isNotBlank() } ?: cachedMatch.dataBase64,
          )
        }
      }

    return runCatching { attachmentsMetaAdapter.toJson(merged) }.getOrDefault("[]")
  }

  private fun MessageDto.toEntity(
    ownerUserId: Long,
    sortOrder: Long,
    mergedAttachmentsMetaJson: String? = null,
  ) =
    CachedMessageEntity(
      id = id,
      ownerUserId = ownerUserId,
      conversationId = conversation_id,
      role = role,
      content = content,
      toolUsed = tool_used.orEmpty(),
      originalCode = original_code.orEmpty(),
      fixedCode = fixed_code.orEmpty(),
      sourcesJson = sources_json?.takeIf { it.isNotBlank() } ?: "[]",
      queriesJson = queries_json?.takeIf { it.isNotBlank() } ?: "[]",
      attachmentsMetaJson =
        mergedAttachmentsMetaJson?.takeIf { it.isNotBlank() }
          ?: attachments_meta?.takeIf { it.isNotBlank() }
          ?: "[]",
      userRating = user_rating,
      warning = "",
      sortOrder = sortOrder,
      createdAt = created_at.orEmpty(),
    )

  private fun CachedMessageEntity.toModel(): ChatMessageModel {
    val parsedSources =
      runCatching { sourcesAdapter.fromJson(sourcesJson).orEmpty() }.getOrDefault(emptyList())
    val parsedQueries =
      runCatching { queriesAdapter.fromJson(queriesJson).orEmpty() }.getOrDefault(emptyList())
    val parsedAttachments =
      runCatching { attachmentsMetaAdapter.fromJson(attachmentsMetaJson).orEmpty() }
        .getOrDefault(emptyList())
    return ChatMessageModel(
      id = id,
      conversationId = conversationId,
      role = role,
      content = content,
      toolUsed = toolUsed,
      originalCode = originalCode,
      fixedCode = fixedCode,
      sources = parsedSources,
      queries = parsedQueries,
      attachmentsMeta = parsedAttachments,
      userRating = userRating,
      warning = warning,
      streaming = false,
      createdAt = createdAt,
    )
  }
}
