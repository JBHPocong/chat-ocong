package com.example.data.local.db

import android.content.Context
import androidx.room.Database
import androidx.room.Room
import androidx.room.RoomDatabase
import androidx.room.migration.Migration
import androidx.sqlite.db.SupportSQLiteDatabase

@Database(
  entities = [
    CachedConversationEntity::class,
    CachedMessageEntity::class,
    LocalProjectEntity::class,
    LocalProjectFileEntity::class,
    LocalProjectFileVersionEntity::class,
  ],
  version = 3,
  exportSchema = false,
)
abstract class ChatOcongDatabase : RoomDatabase() {
  abstract fun chatDao(): ChatDao
  abstract fun localProjectDao(): LocalProjectDao

  companion object {
    val MIGRATION_1_2 =
      object : Migration(1, 2) {
        override fun migrate(db: SupportSQLiteDatabase) {
          db.execSQL(
            "CREATE TABLE IF NOT EXISTS local_projects (id TEXT NOT NULL PRIMARY KEY, name TEXT NOT NULL, description TEXT NOT NULL, template TEXT NOT NULL, entryFile TEXT NOT NULL, linkedCloudProjectId TEXT, createdAt INTEGER NOT NULL, updatedAt INTEGER NOT NULL)",
          )
          db.execSQL(
            "CREATE INDEX IF NOT EXISTS index_local_projects_updatedAt ON local_projects (updatedAt)",
          )
          db.execSQL(
            "CREATE TABLE IF NOT EXISTS local_project_files (id TEXT NOT NULL PRIMARY KEY, projectId TEXT NOT NULL, relativePath TEXT NOT NULL, language TEXT NOT NULL, sizeBytes INTEGER NOT NULL, dirty INTEGER NOT NULL, createdAt INTEGER NOT NULL, updatedAt INTEGER NOT NULL, FOREIGN KEY(projectId) REFERENCES local_projects(id) ON UPDATE NO ACTION ON DELETE CASCADE)",
          )
          db.execSQL(
            "CREATE INDEX IF NOT EXISTS index_local_project_files_projectId ON local_project_files (projectId)",
          )
          db.execSQL(
            "CREATE UNIQUE INDEX IF NOT EXISTS index_local_project_files_projectId_relativePath ON local_project_files (projectId, relativePath)",
          )
          db.execSQL(
            "CREATE TABLE IF NOT EXISTS local_project_file_versions (id TEXT NOT NULL PRIMARY KEY, projectId TEXT NOT NULL, fileId TEXT NOT NULL, relativePath TEXT NOT NULL, content TEXT NOT NULL, summary TEXT NOT NULL, createdAt INTEGER NOT NULL, FOREIGN KEY(projectId) REFERENCES local_projects(id) ON UPDATE NO ACTION ON DELETE CASCADE)",
          )
          db.execSQL(
            "CREATE INDEX IF NOT EXISTS index_local_project_file_versions_projectId_relativePath_createdAt ON local_project_file_versions (projectId, relativePath, createdAt)",
          )
        }
      }

    val MIGRATION_2_3 =
      object : Migration(2, 3) {
        override fun migrate(db: SupportSQLiteDatabase) {
          db.execSQL("ALTER TABLE local_projects ADD COLUMN ownerUserId INTEGER NOT NULL DEFAULT 0")
          db.execSQL("ALTER TABLE local_projects ADD COLUMN storageMode TEXT NOT NULL DEFAULT 'INTERNAL'")
          db.execSQL("ALTER TABLE local_projects ADD COLUMN safTreeUri TEXT")
          db.execSQL("CREATE INDEX IF NOT EXISTS index_local_projects_ownerUserId ON local_projects(ownerUserId)")
        }
      }

    @Volatile private var instance: ChatOcongDatabase? = null

    fun getInstance(context: Context): ChatOcongDatabase {
      return instance
        ?: synchronized(this) {
          instance
            ?: Room.databaseBuilder(
                context.applicationContext,
                ChatOcongDatabase::class.java,
                "chat_ocong_cache.db",
              )
              .addMigrations(MIGRATION_1_2, MIGRATION_2_3)
              .build()
              .also { instance = it }
        }
    }
  }
}
