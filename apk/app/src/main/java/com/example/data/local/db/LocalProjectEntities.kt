package com.example.data.local.db

import androidx.room.Entity
import androidx.room.ForeignKey
import androidx.room.Index
import androidx.room.PrimaryKey

@Entity(
  tableName = "local_projects",
  indices = [
    Index(value = ["updatedAt"]),
    Index(value = ["ownerUserId"]),
  ],
)
data class LocalProjectEntity(
  @PrimaryKey val id: String,
  val name: String,
  val description: String = "",
  val template: String = "web",
  val entryFile: String = "index.html",
  val linkedCloudProjectId: String? = null,
  val createdAt: Long,
  val updatedAt: Long,
  val ownerUserId: Long = 0L,
  val storageMode: String = "INTERNAL",
  val safTreeUri: String? = null,
)

@Entity(
  tableName = "local_project_files",
  foreignKeys = [
    ForeignKey(
      entity = LocalProjectEntity::class,
      parentColumns = ["id"],
      childColumns = ["projectId"],
      onDelete = ForeignKey.CASCADE,
    ),
  ],
  indices = [
    Index(value = ["projectId"]),
    Index(value = ["projectId", "relativePath"], unique = true),
  ],
)
data class LocalProjectFileEntity(
  @PrimaryKey val id: String,
  val projectId: String,
  val relativePath: String,
  val language: String,
  val sizeBytes: Long,
  val dirty: Boolean = false,
  val createdAt: Long,
  val updatedAt: Long,
)

@Entity(
  tableName = "local_project_file_versions",
  foreignKeys = [
    ForeignKey(
      entity = LocalProjectEntity::class,
      parentColumns = ["id"],
      childColumns = ["projectId"],
      onDelete = ForeignKey.CASCADE,
    ),
  ],
  indices = [
    Index(value = ["projectId", "relativePath", "createdAt"]),
  ],
)
data class LocalProjectFileVersionEntity(
  @PrimaryKey val id: String,
  val projectId: String,
  val fileId: String,
  val relativePath: String,
  val content: String,
  val summary: String = "Simpan lokal",
  val createdAt: Long,
)
