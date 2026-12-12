package com.example.data.local.db

import androidx.room.Dao
import androidx.room.Insert
import androidx.room.OnConflictStrategy
import androidx.room.Query
import androidx.room.Upsert
import kotlinx.coroutines.flow.Flow

@Dao
interface LocalProjectDao {
  @Query("SELECT * FROM local_projects ORDER BY updatedAt DESC")
  fun observeProjects(): Flow<List<LocalProjectEntity>>

  @Query("SELECT * FROM local_projects WHERE ownerUserId = :ownerUserId ORDER BY updatedAt DESC")
  fun observeProjectsByOwner(ownerUserId: Long): Flow<List<LocalProjectEntity>>

  @Query("SELECT * FROM local_projects ORDER BY updatedAt DESC")
  suspend fun listProjects(): List<LocalProjectEntity>

  @Query("SELECT * FROM local_projects WHERE ownerUserId = :ownerUserId ORDER BY updatedAt DESC")
  suspend fun listProjectsByOwner(ownerUserId: Long): List<LocalProjectEntity>

  @Query("SELECT * FROM local_projects WHERE id = :projectId LIMIT 1")
  suspend fun getProject(projectId: String): LocalProjectEntity?

  @Upsert
  suspend fun upsertProject(project: LocalProjectEntity)

  @Query("UPDATE local_projects SET updatedAt = :updatedAt WHERE id = :projectId")
  suspend fun touchProjectUpdatedAt(projectId: String, updatedAt: Long)

  @Query("DELETE FROM local_projects WHERE id = :projectId")
  suspend fun deleteProject(projectId: String)

  @Query("SELECT * FROM local_project_files WHERE projectId = :projectId ORDER BY relativePath ASC")
  fun observeFiles(projectId: String): Flow<List<LocalProjectFileEntity>>

  @Query("SELECT * FROM local_project_files WHERE projectId = :projectId ORDER BY relativePath ASC")
  suspend fun listFiles(projectId: String): List<LocalProjectFileEntity>

  @Query("SELECT * FROM local_project_files WHERE id = :fileId LIMIT 1")
  suspend fun getFileById(fileId: String): LocalProjectFileEntity?

  @Query("SELECT * FROM local_project_files WHERE projectId = :projectId AND relativePath = :relativePath LIMIT 1")
  suspend fun getFileByPath(projectId: String, relativePath: String): LocalProjectFileEntity?

  @Upsert
  suspend fun upsertFile(file: LocalProjectFileEntity)

  @Upsert
  suspend fun upsertFiles(files: List<LocalProjectFileEntity>)

  @Query("DELETE FROM local_project_files WHERE id = :fileId")
  suspend fun deleteFile(fileId: String)

  @Query("DELETE FROM local_project_files WHERE id IN (:fileIds)")
  suspend fun deleteFilesByIds(fileIds: List<String>)

  @Query("DELETE FROM local_project_files WHERE projectId = :projectId")
  suspend fun deleteFilesForProject(projectId: String)

  @Query(
    """
    SELECT * FROM local_project_file_versions
    WHERE projectId = :projectId AND relativePath = :relativePath
    ORDER BY createdAt DESC, rowid DESC LIMIT 20
    """,
  )
  suspend fun listVersions(projectId: String, relativePath: String): List<LocalProjectFileVersionEntity>

  @Query("SELECT * FROM local_project_file_versions WHERE id = :versionId LIMIT 1")
  suspend fun getVersionById(versionId: String): LocalProjectFileVersionEntity?

  @Insert(onConflict = OnConflictStrategy.REPLACE)
  suspend fun insertVersion(version: LocalProjectFileVersionEntity)
}
