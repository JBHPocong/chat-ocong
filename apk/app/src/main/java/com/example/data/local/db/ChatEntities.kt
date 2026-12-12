package com.example.data.local.db

import androidx.room.Entity
import androidx.room.Index
import androidx.room.PrimaryKey

@Entity(
  tableName = "cached_conversations",
  indices = [Index(value = ["ownerUserId", "updatedAt"])],
)
data class CachedConversationEntity(
  @PrimaryKey val id: String,
  val ownerUserId: Long,
  val title: String,
  val archived: Int,
  val pinned: Int,
  val projectName: String,
  val projectId: String,
  val shareToken: String?,
  val createdAt: String,
  val updatedAt: String,
  val lastSyncedAt: Long,
)

@Entity(
  tableName = "cached_messages",
  indices = [Index(value = ["ownerUserId", "conversationId", "sortOrder"])],
)
data class CachedMessageEntity(
  @PrimaryKey val id: String,
  val ownerUserId: Long,
  val conversationId: String,
  val role: String,
  val content: String,
  val toolUsed: String,
  val originalCode: String,
  val fixedCode: String,
  val sourcesJson: String,
  val queriesJson: String,
  val attachmentsMetaJson: String,
  val userRating: String?,
  val warning: String,
  val sortOrder: Long,
  val createdAt: String,
)
