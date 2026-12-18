package com.example

import android.content.Context
import android.database.sqlite.SQLiteDatabase
import android.database.sqlite.SQLiteOpenHelper
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.room.Room
import androidx.test.core.app.ApplicationProvider
import com.example.core.network.NetworkClient
import com.example.core.network.NetworkMonitor
import com.example.core.workspace.WorkspaceFileEntry
import com.example.data.local.LocalProjectFileStore
import com.example.data.local.db.ChatOcongDatabase
import com.example.data.local.db.LocalProjectEntity
import com.example.data.repository.LocalProjectRepository
import com.example.ui.theme.ChatOcongTheme
import com.example.ui.workspace.LocalWorkspaceScreen
import com.example.ui.workspace.LocalWorkspaceUiState
import com.example.ui.workspace.LocalWorkspaceViewModel
import com.example.ui.workspace.ZipConflictStrategy
import com.example.ui.workspace.resolveZipImportEntries
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import java.io.File

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [36], qualifiers = "w411dp-h891dp-xxhdpi")
class LocalProjectSafAndMigrationTests {

  @get:Rule
  val composeRule = createComposeRule()

  @Test
  fun migration2To3_preservesExistingLocalProjectsAndAddsSafAndOwnerColumns() = runTest {
    val ctx = ApplicationProvider.getApplicationContext<Context>()
    val dbName = "test_migration_2_to_3_${System.nanoTime()}.db"
    ctx.deleteDatabase(dbName)

    val v2Helper =
      object : SQLiteOpenHelper(ctx, dbName, null, 2) {
        override fun onCreate(db: SQLiteDatabase) {
          db.execSQL(
            "CREATE TABLE IF NOT EXISTS cached_conversations (id TEXT NOT NULL PRIMARY KEY, ownerUserId INTEGER NOT NULL, title TEXT NOT NULL, archived INTEGER NOT NULL, pinned INTEGER NOT NULL, projectName TEXT NOT NULL, projectId TEXT NOT NULL, shareToken TEXT, createdAt TEXT NOT NULL, updatedAt TEXT NOT NULL, lastSyncedAt INTEGER NOT NULL)",
          )
          db.execSQL(
            "CREATE INDEX IF NOT EXISTS index_cached_conversations_ownerUserId_updatedAt ON cached_conversations (ownerUserId, updatedAt)",
          )
          db.execSQL(
            "CREATE TABLE IF NOT EXISTS cached_messages (id TEXT NOT NULL PRIMARY KEY, ownerUserId INTEGER NOT NULL, conversationId TEXT NOT NULL, role TEXT NOT NULL, content TEXT NOT NULL, toolUsed TEXT NOT NULL, originalCode TEXT NOT NULL, fixedCode TEXT NOT NULL, sourcesJson TEXT NOT NULL, queriesJson TEXT NOT NULL, attachmentsMetaJson TEXT NOT NULL, userRating TEXT, warning TEXT NOT NULL, sortOrder INTEGER NOT NULL, createdAt TEXT NOT NULL)",
          )
          db.execSQL(
            "CREATE INDEX IF NOT EXISTS index_cached_messages_ownerUserId_conversationId_sortOrder ON cached_messages (ownerUserId, conversationId, sortOrder)",
          )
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

          db.execSQL(
            "INSERT INTO local_projects (id, name, description, template, entryFile, linkedCloudProjectId, createdAt, updatedAt) VALUES ('lp_legacy', 'Legacy Web', 'Tetap ada', 'web', 'index.html', NULL, 1000, 2000)",
          )
          db.execSQL(
            "INSERT INTO local_project_files (id, projectId, relativePath, language, sizeBytes, dirty, createdAt, updatedAt) VALUES ('lf_legacy', 'lp_legacy', 'index.html', 'html', 12, 0, 1000, 2000)",
          )
        }

        override fun onUpgrade(db: SQLiteDatabase, oldVersion: Int, newVersion: Int) = Unit
      }
    v2Helper.writableDatabase.close()
    v2Helper.close()

    val roomDb =
      Room.databaseBuilder(ctx, ChatOcongDatabase::class.java, dbName)
        .addMigrations(ChatOcongDatabase.MIGRATION_2_3)
        .allowMainThreadQueries()
        .build()
    try {
      val projects = roomDb.localProjectDao().listProjects()
      assertEquals(1, projects.size)
      val migrated = projects.first()
      assertEquals("lp_legacy", migrated.id)
      assertEquals("Legacy Web", migrated.name)
      assertEquals(0L, migrated.ownerUserId)
      assertEquals("INTERNAL", migrated.storageMode)
      assertEquals(null, migrated.safTreeUri)

      val files = roomDb.localProjectDao().listFiles("lp_legacy")
      assertEquals(1, files.size)
      assertEquals("index.html", files.first().relativePath)
    } finally {
      roomDb.close()
      ctx.deleteDatabase(dbName)
    }
  }

  @Test
  fun migration1To3_createsLocalProjectTablesAndPreservesCachedChat() = runTest {
    val ctx = ApplicationProvider.getApplicationContext<Context>()
    val dbName = "test_migration_1_to_3_${System.nanoTime()}.db"
    ctx.deleteDatabase(dbName)

    val v1Helper =
      object : SQLiteOpenHelper(ctx, dbName, null, 1) {
        override fun onCreate(db: SQLiteDatabase) {
          db.execSQL(
            "CREATE TABLE IF NOT EXISTS cached_conversations (id TEXT NOT NULL PRIMARY KEY, ownerUserId INTEGER NOT NULL, title TEXT NOT NULL, archived INTEGER NOT NULL, pinned INTEGER NOT NULL, projectName TEXT NOT NULL, projectId TEXT NOT NULL, shareToken TEXT, createdAt TEXT NOT NULL, updatedAt TEXT NOT NULL, lastSyncedAt INTEGER NOT NULL)",
          )
          db.execSQL(
            "CREATE INDEX IF NOT EXISTS index_cached_conversations_ownerUserId_updatedAt ON cached_conversations (ownerUserId, updatedAt)",
          )
          db.execSQL(
            "CREATE TABLE IF NOT EXISTS cached_messages (id TEXT NOT NULL PRIMARY KEY, ownerUserId INTEGER NOT NULL, conversationId TEXT NOT NULL, role TEXT NOT NULL, content TEXT NOT NULL, toolUsed TEXT NOT NULL, originalCode TEXT NOT NULL, fixedCode TEXT NOT NULL, sourcesJson TEXT NOT NULL, queriesJson TEXT NOT NULL, attachmentsMetaJson TEXT NOT NULL, userRating TEXT, warning TEXT NOT NULL, sortOrder INTEGER NOT NULL, createdAt TEXT NOT NULL)",
          )
          db.execSQL(
            "CREATE INDEX IF NOT EXISTS index_cached_messages_ownerUserId_conversationId_sortOrder ON cached_messages (ownerUserId, conversationId, sortOrder)",
          )
          db.execSQL(
            "INSERT INTO cached_conversations (id, ownerUserId, title, archived, pinned, projectName, projectId, shareToken, createdAt, updatedAt, lastSyncedAt) VALUES ('conv_v1', 7, 'Obrolan Lama', 0, 0, '', '', NULL, '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z', 1000)",
          )
        }

        override fun onUpgrade(db: SQLiteDatabase, oldVersion: Int, newVersion: Int) = Unit
      }
    v1Helper.writableDatabase.close()
    v1Helper.close()

    val roomDb =
      Room.databaseBuilder(ctx, ChatOcongDatabase::class.java, dbName)
        .addMigrations(ChatOcongDatabase.MIGRATION_1_2, ChatOcongDatabase.MIGRATION_2_3)
        .allowMainThreadQueries()
        .build()
    try {
      val convs = roomDb.chatDao().observeConversations(7L, 0).first()
      assertEquals(1, convs.size)
      assertEquals("conv_v1", convs.first().id)
      assertEquals("Obrolan Lama", convs.first().title)
      assertTrue(roomDb.localProjectDao().listProjects().isEmpty())
    } finally {
      roomDb.close()
      ctx.deleteDatabase(dbName)
    }
  }

  @Test
  fun localRepository_isolatesUsers_movesFiles_andAppliesZipConflictStrategies() = runTest {
    val ctx = ApplicationProvider.getApplicationContext<Context>()
    val db =
      Room.inMemoryDatabaseBuilder(ctx, ChatOcongDatabase::class.java)
        .allowMainThreadQueries()
        .build()
    val fileStore = LocalProjectFileStore(ctx)
    try {
      val repo =
        LocalProjectRepository(
          dao = db.localProjectDao(),
          fileStore = fileStore,
          networkClient = NetworkClient(),
          networkMonitor = NetworkMonitor(ctx),
        )

      val pUser1 = repo.createProject("Proj User 1", "", "web", ownerUserId = 101L).getOrThrow()
      val pUser2 = repo.createProject("Proj User 2", "", "web", ownerUserId = 202L).getOrThrow()
      assertEquals(listOf(pUser1.id), db.localProjectDao().listProjectsByOwner(101L).map { it.id })
      assertEquals(listOf(pUser2.id), db.localProjectDao().listProjectsByOwner(202L).map { it.id })

      // Move file within pUser1
      val idxFile = db.localProjectDao().listFiles(pUser1.id).first { it.relativePath == "index.html" }
      val moved = repo.moveFile(pUser1.id, idxFile.id, "pages/home.html").getOrThrow()
      assertEquals("pages/home.html", moved.relativePath)
      val updatedMeta = db.localProjectDao().getProject(pUser1.id)
      assertEquals("pages/home.html", updatedMeta?.entryFile)

      // ZIP conflict handling: SKIP vs AUTO_RENAME
      val existingPaths = db.localProjectDao().listFiles(pUser1.id).map { it.relativePath }.toSet()
      val zipEntries =
        listOf(
          WorkspaceFileEntry("pages/home.html", "<h1>Timpa</h1>", "html"),
          WorkspaceFileEntry("extra.css", "body{}", "css"),
        )
      val skippedResolved = resolveZipImportEntries(zipEntries, existingPaths, ZipConflictStrategy.SKIP)
      val skippedCount = repo.importZipEntriesIntoProject(pUser1.id, skippedResolved).getOrThrow()
      assertEquals(1, skippedCount)
      assertFalse(repo.readFileContent(pUser1.id, "pages/home.html").contains("Timpa"))

      val updatedExisting = db.localProjectDao().listFiles(pUser1.id).map { it.relativePath }.toSet()
      val renamedResolved = resolveZipImportEntries(zipEntries, updatedExisting, ZipConflictStrategy.AUTO_RENAME)
      val renamedCount = repo.importZipEntriesIntoProject(pUser1.id, renamedResolved).getOrThrow()
      assertEquals(2, renamedCount)
      assertTrue(db.localProjectDao().listFiles(pUser1.id).any { it.relativePath == "pages/home_copy.html" })
    } finally {
      db.close()
    }
  }

  @Test
  fun safRevokedPermissionBanner_rendersWhenActiveProjectSafAccessMissing() {
    val ctx = ApplicationProvider.getApplicationContext<Context>()
    val db =
      Room.inMemoryDatabaseBuilder(ctx, ChatOcongDatabase::class.java)
        .allowMainThreadQueries()
        .build()
    val vmStore = androidx.lifecycle.ViewModelStore()
    try {
      val repo =
        LocalProjectRepository(
          dao = db.localProjectDao(),
          fileStore = LocalProjectFileStore(ctx),
          networkClient = NetworkClient(),
          networkMonitor = NetworkMonitor(ctx),
        )
      val vm = LocalWorkspaceViewModel(repo)
      vmStore.put("local", vm)
      val safProject =
        LocalProjectEntity(
          id = "saf_1",
          name = "Folder External Saya",
          template = "web",
          entryFile = "index.html",
          createdAt = 100L,
          updatedAt = 200L,
          ownerUserId = 7L,
          storageMode = "SAF",
          safTreeUri = "content://com.android.externalstorage.documents/tree/primary%3ADemo",
        )

      composeRule.setContent {
        ChatOcongTheme(darkTheme = true) {
          LocalWorkspaceScreen(
            state =
              LocalWorkspaceUiState(
                projects = listOf(safProject),
                activeProject = safProject,
                safPermissionMissing = true,
              ),
            isOnline = false,
            isProOrAdmin = false,
            isLoggedIn = false,
            viewModel = vm,
            onAskAiWithFile = { _, _ -> },
            onSyncedToCloud = {},
          )
        }
      }

      composeRule.onNodeWithTag("saf_permission_missing_banner").assertIsDisplayed()
      composeRule.onNodeWithTag("saf_relink_button").assertIsDisplayed()
      composeRule.onNodeWithText("Pulihkan Akses Folder").assertIsDisplayed()
    } finally {
      vmStore.clear()
      Thread.sleep(60)
      org.robolectric.shadows.ShadowLooper.idleMainLooper()
      db.close()
    }
  }
}
