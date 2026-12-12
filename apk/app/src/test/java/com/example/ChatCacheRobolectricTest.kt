package com.example

import android.content.Context
import androidx.room.Room
import androidx.test.core.app.ApplicationProvider
import com.example.data.local.db.CachedConversationEntity
import com.example.data.local.db.CachedMessageEntity
import com.example.data.local.db.ChatDao
import com.example.data.local.db.ChatOcongDatabase
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.test.runTest
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [36])
class ChatCacheRobolectricTest {

  private lateinit var db: ChatOcongDatabase
  private lateinit var dao: ChatDao

  @Before
  fun setUp() {
    val context = ApplicationProvider.getApplicationContext<Context>()
    db = Room.inMemoryDatabaseBuilder(context, ChatOcongDatabase::class.java)
      .allowMainThreadQueries()
      .build()
    dao = db.chatDao()
  }

  @After
  fun tearDown() {
    db.close()
  }

  @Test
  fun cache_isolatesConversationsAndMessagesByOwnerUserId() = runTest {
    dao.upsertConversations(
      listOf(
        CachedConversationEntity(
          id = "conv_a",
          ownerUserId = 101L,
          title = "Debug Kotlin Flow",
          archived = 0,
          pinned = 1,
          projectName = "AppAndroid",
          projectId = "proj_1",
          shareToken = null,
          createdAt = "2026-11-28T01:00:00Z",
          updatedAt = "2026-11-28T02:00:00Z",
          lastSyncedAt = 1000L,
        ),
        CachedConversationEntity(
          id = "conv_b",
          ownerUserId = 202L,
          title = "Rahasia Akun Kedua",
          archived = 0,
          pinned = 0,
          projectName = "",
          projectId = "",
          shareToken = null,
          createdAt = "2026-11-28T01:00:00Z",
          updatedAt = "2026-11-28T02:00:00Z",
          lastSyncedAt = 1000L,
        ),
      ),
    )

    dao.upsertMessages(
      listOf(
        CachedMessageEntity(
          id = "msg_1",
          ownerUserId = 101L,
          conversationId = "conv_a",
          role = "user",
          content = "Halo Ocong user 101",
          toolUsed = "debug",
          originalCode = "",
          fixedCode = "",
          sourcesJson = "[]",
          queriesJson = "[]",
          attachmentsMetaJson = "[]",
          userRating = null,
          warning = "",
          sortOrder = 0L,
          createdAt = "2026-11-28T01:00:00Z",
        ),
        CachedMessageEntity(
          id = "msg_2",
          ownerUserId = 202L,
          conversationId = "conv_b",
          role = "user",
          content = "Halo Ocong user 202",
          toolUsed = "",
          originalCode = "",
          fixedCode = "",
          sourcesJson = "[]",
          queriesJson = "[]",
          attachmentsMetaJson = "[]",
          userRating = null,
          warning = "",
          sortOrder = 0L,
          createdAt = "2026-11-28T01:00:00Z",
        ),
      ),
    )

    val user101Convs = dao.observeConversations(101L, archived = 0).first()
    val user202Convs = dao.observeConversations(202L, archived = 0).first()
    assertEquals(1, user101Convs.size)
    assertEquals("conv_a", user101Convs.first().id)
    assertEquals(1, user202Convs.size)
    assertEquals("conv_b", user202Convs.first().id)

    // User 202 must never see user 101's conversation or messages, even via search or direct convId
    val search202 = dao.searchConversations(202L, "Kotlin").first()
    assertTrue(search202.isEmpty())
    val leakedMessages = dao.observeMessages(202L, "conv_a").first()
    assertTrue(leakedMessages.isEmpty())

    // Updating rating & clearing user 101 cache on logout leaves user 202 intact
    dao.updateMessageRating(101L, "msg_1", "like")
    assertEquals("like", dao.getMessagesOnce(101L, "conv_a").first().userRating)

    dao.clearAllForUser(101L)
    assertTrue(dao.observeConversations(101L, 0).first().isEmpty())
    assertTrue(dao.getMessagesOnce(101L, "conv_a").isEmpty())
    assertEquals(1, dao.observeConversations(202L, 0).first().size)
  }
}
