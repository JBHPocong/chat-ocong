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
              .addMigrations(MIGRATION_2_3)
              .build()
              .also { instance = it }
        }
    }
  }
}
