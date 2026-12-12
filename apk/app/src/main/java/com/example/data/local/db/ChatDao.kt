package com.example.data.local.db

import androidx.room.Dao
import androidx.room.Insert
import androidx.room.OnConflictStrategy
import androidx.room.Query
import androidx.room.Transaction
import kotlinx.coroutines.flow.Flow

@Dao
interface ChatDao {
  @Query(
    """
    SELECT * FROM cached_conversations
    WHERE ownerUserId = :ownerUserId AND archived = :archived
    ORDER BY pinned DESC, updatedAt DESC
    """,
  )
  fun observeConversations(
    ownerUserId: Long,
    archived: Int,
  ): Flow<List<CachedConversationEntity>>

  @Query(
    """
    SELECT * FROM cached_conversations
    WHERE ownerUserId = :ownerUserId AND title LIKE '%' || :query || '%'
    ORDER BY pinned DESC, updatedAt DESC
    """,
  )
  fun searchConversations(
    ownerUserId: Long,
    query: String,
  ): Flow<List<CachedConversationEntity>>

  @Query(
    """
    SELECT * FROM cached_messages
    WHERE ownerUserId = :ownerUserId AND conversationId = :conversationId
    ORDER BY sortOrder ASC, createdAt ASC
    """,
  )
  fun observeMessages(
    ownerUserId: Long,
    conversationId: String,
  ): Flow<List<CachedMessageEntity>>

  @Query(
    """
    SELECT * FROM cached_messages
    WHERE ownerUserId = :ownerUserId AND conversationId = :conversationId
    ORDER BY sortOrder ASC, createdAt ASC
    """,
  )
  suspend fun getMessagesOnce(
    ownerUserId: Long,
    conversationId: String,
  ): List<CachedMessageEntity>

  @Insert(onConflict = OnConflictStrategy.REPLACE)
  suspend fun upsertConversations(items: List<CachedConversationEntity>)

  @Insert(onConflict = OnConflictStrategy.REPLACE)
  suspend fun upsertConversation(item: CachedConversationEntity)

  @Insert(onConflict = OnConflictStrategy.REPLACE)
  suspend fun upsertMessages(items: List<CachedMessageEntity>)

  @Insert(onConflict = OnConflictStrategy.REPLACE)
  suspend fun upsertMessage(item: CachedMessageEntity)

  @Query("DELETE FROM cached_conversations WHERE ownerUserId = :ownerUserId AND archived = :archived")
  suspend fun deleteConversationsByArchived(
    ownerUserId: Long,
    archived: Int,
  )

  @Query("DELETE FROM cached_conversations WHERE ownerUserId = :ownerUserId AND id = :conversationId")
  suspend fun deleteConversationById(
    ownerUserId: Long,
    conversationId: String,
  )

  @Query("DELETE FROM cached_messages WHERE ownerUserId = :ownerUserId AND conversationId = :conversationId")
  suspend fun deleteMessagesForConversation(
    ownerUserId: Long,
    conversationId: String,
  )

  @Query("DELETE FROM cached_messages WHERE ownerUserId = :ownerUserId AND id = :messageId")
  suspend fun deleteMessageById(
    ownerUserId: Long,
    messageId: String,
  )

  @Query("UPDATE cached_messages SET userRating = :rating WHERE ownerUserId = :ownerUserId AND id = :messageId")
  suspend fun updateMessageRating(
    ownerUserId: Long,
    messageId: String,
    rating: String,
  )

  @Query("DELETE FROM cached_conversations WHERE ownerUserId = :ownerUserId")
  suspend fun clearConversationsForUser(ownerUserId: Long)

  @Query("DELETE FROM cached_messages WHERE ownerUserId = :ownerUserId")
  suspend fun clearMessagesForUser(ownerUserId: Long)

  @Transaction
  suspend fun replaceConversationsForArchiveBucket(
    ownerUserId: Long,
    archived: Int,
    items: List<CachedConversationEntity>,
  ) {
    deleteConversationsByArchived(ownerUserId, archived)
    if (items.isNotEmpty()) {
      upsertConversations(items)
    }
  }

  @Transaction
  suspend fun replaceMessagesForConversation(
    ownerUserId: Long,
    conversationId: String,
    items: List<CachedMessageEntity>,
  ) {
    deleteMessagesForConversation(ownerUserId, conversationId)
    if (items.isNotEmpty()) {
      upsertMessages(items)
    }
  }

  @Transaction
  suspend fun clearAllForUser(ownerUserId: Long) {
    clearMessagesForUser(ownerUserId)
    clearConversationsForUser(ownerUserId)
  }
}
