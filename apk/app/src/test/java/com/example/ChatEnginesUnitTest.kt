package com.example

import com.example.core.diff.DiffEngine
import com.example.core.diff.DiffLineType
import com.example.core.markdown.CodeHighlighter
import com.example.core.markdown.InlineSpan
import com.example.core.markdown.MarkdownBlock
import com.example.core.markdown.MarkdownParser
import com.example.core.network.ChatStreamEvent
import com.example.core.network.ChatStreamRequest
import com.example.core.network.SseLineParser
import com.example.data.repository.ChatMessageModel
import com.squareup.moshi.Moshi
import com.squareup.moshi.kotlin.reflect.KotlinJsonAdapterFactory
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class ChatEnginesUnitTest {

  private val moshi: Moshi = Moshi.Builder().addLast(KotlinJsonAdapterFactory()).build()

  @Test
  fun sseParser_parsesMetaChunkSourcesDoneAndError() {
    val metaJson =
      """data: {"type":"meta","conversationId":"conv_1","userMessageId":"u_1","assistantMessageId":"a_1","temporary":false,"provider":"gemini"}"""
    val meta = SseLineParser.parseDataLine(metaJson, moshi) as ChatStreamEvent.Meta
    assertEquals("conv_1", meta.conversationId)
    assertEquals("u_1", meta.userMessageId)
    assertEquals("a_1", meta.assistantMessageId)
    assertFalse(meta.temporary)
    assertEquals("gemini", meta.provider)

    val chunk = SseLineParser.parseDataLine("""data: {"type":"chunk","text":"Halo **Ocong**"}""", moshi)
      as ChatStreamEvent.Chunk
    assertEquals("Halo **Ocong**", chunk.text)

    assertNull(SseLineParser.parseDataLine("""data: {"type":"chunk","text":""}""", moshi))
    assertNull(SseLineParser.parseDataLine("data: [DONE]", moshi))
    assertNull(SseLineParser.parseDataLine(": keep-alive", moshi))
    assertNull(SseLineParser.parseDataLine("data: {broken json", moshi))

    val sourcesJson =
      """data: {"type":"sources","sources":[{"title":"Kotlin Docs","url":"https://kotlinlang.org"}],"queries":["kotlin flow"]}"""
    val sources = SseLineParser.parseDataLine(sourcesJson, moshi) as ChatStreamEvent.Sources
    assertEquals(1, sources.sources.size)
    assertEquals("Kotlin Docs", sources.sources.first().title)
    assertEquals("https://kotlinlang.org", sources.sources.first().url)
    assertEquals(listOf("kotlin flow"), sources.queries)

    val doneJson =
      """data: {"type":"done","conversationId":"conv_1","assistantMessageId":"a_1","originalCode":"val x = 1","fixedCode":"val x = 2","warning":"Periksa nullability","provider":"groq"}"""
    val done = SseLineParser.parseDataLine(doneJson, moshi) as ChatStreamEvent.Done
    assertEquals("val x = 1", done.originalCode)
    assertEquals("val x = 2", done.fixedCode)
    assertEquals("Periksa nullability", done.warning)

    val err = SseLineParser.parseDataLine("""data: {"type":"error","error":"Quota limit"}""", moshi)
      as ChatStreamEvent.Error
    assertEquals("Quota limit", err.message)

    val status =
      SseLineParser.parseDataLine(
        """data: {"type":"status","text":"Mencari informasi terbaru di internet..."}""",
        moshi,
      ) as ChatStreamEvent.Status
    assertEquals("Mencari informasi terbaru di internet...", status.text)

    val uriSources =
      SseLineParser.parseDataLine(
        """data: {"type":"sources","sources":[{"title":"Android Developers","uri":"https://developer.android.com"}],"queries":["android news"]}""",
        moshi,
      ) as ChatStreamEvent.Sources
    assertEquals("https://developer.android.com", uriSources.sources.first().resolvedUrl)
  }

  @Test
  fun chatStreamRequest_omitsManualSearchAndRagFlags() {
    val adapter = moshi.adapter(ChatStreamRequest::class.java)
    val json =
      adapter.toJson(
        ChatStreamRequest(
          conversationId = "conv_123",
          message = "Berita rilis Kotlin terbaru hari ini",
          thinkingMode = true,
        ),
      )
    assertFalse(json.contains("searchMode", ignoreCase = true))
    assertFalse(json.contains("useSearch", ignoreCase = true))
    assertFalse(json.contains("\"rag\"", ignoreCase = true))
    assertTrue(json.contains("\"message\":\"Berita rilis Kotlin terbaru hari ini\""))
    assertTrue(json.contains("\"thinkingMode\":true"))
  }

  @Test
  fun markdownParser_parsesHeadingsListsTablesLinksAndStreamingCodeBlocks() {
    val sample =
      """
      # Judul Utama

      Paragraf dengan **tebal**, *miring*, `inline()`, dan [Link](https://chat-ocongai.netlify.app/).

      - Item satu
      - Item dua

      1. Langkah pertama
      2. Langkah kedua

      > Kutipan penting

      | Kolom A | Kolom B |
      | --- | --- |
      | Nilai 1 | Nilai 2 |

      ---

      ```kotlin
      fun greet() = println("Hi")
      ```

      ```python
      def streaming_incomplete():
      """.trimIndent()

    val blocks = MarkdownParser.parse(sample)
    assertTrue(blocks[0] is MarkdownBlock.Heading)
    assertEquals(1, (blocks[0] as MarkdownBlock.Heading).level)

    val para = blocks[1] as MarkdownBlock.Paragraph
    assertTrue(para.spans.any { it is InlineSpan.Bold && it.text == "tebal" })
    assertTrue(para.spans.any { it is InlineSpan.Italic && it.text == "miring" })
    assertTrue(para.spans.any { it is InlineSpan.Code && it.text == "inline()" })
    assertTrue(para.spans.any { it is InlineSpan.Link && it.url == "https://chat-ocongai.netlify.app/" })

    assertEquals(2, (blocks[2] as MarkdownBlock.BulletList).items.size)
    assertEquals(2, (blocks[3] as MarkdownBlock.OrderedList).items.size)
    assertTrue(blocks[4] is MarkdownBlock.Blockquote)

    val table = blocks[5] as MarkdownBlock.Table
    assertEquals(listOf("Kolom A", "Kolom B"), table.headers)
    assertEquals(listOf("Nilai 1", "Nilai 2"), table.rows.first())

    assertTrue(blocks[6] is MarkdownBlock.HorizontalRule)

    val closedCode = blocks[7] as MarkdownBlock.CodeBlock
    assertEquals("kotlin", closedCode.language)
    assertTrue(closedCode.isClosed)
    assertTrue(closedCode.code.contains("fun greet()"))

    val streamingCode = blocks[8] as MarkdownBlock.CodeBlock
    assertEquals("python", streamingCode.language)
    assertFalse(streamingCode.isClosed)
    assertTrue(streamingCode.code.contains("def streaming_incomplete():"))
  }

  @Test
  fun codeHighlighter_appliesSpansWithoutErrors() {
    val annotated =
      CodeHighlighter.highlight(
        code = "fun test() { val msg = \"ok\" // comment\n val count = 42 }",
        language = "kotlin",
        isDark = true,
      )
    assertTrue(annotated.text.contains("fun test()"))
    assertTrue(annotated.spanStyles.isNotEmpty())
  }

  @Test
  fun diffEngine_computesUnifiedDiffAndExtractsCodePairsAndChangelog() {
    val diff = DiffEngine.computeLineDiff("line1\noldLine\nline3", "line1\nnewLine\nline3\nline4")
    assertEquals(DiffLineType.CONTEXT, diff[0].type)
    assertEquals(1, diff[0].oldLineNumber)
    assertEquals(1, diff[0].newLineNumber)

    assertTrue(diff.any { it.type == DiffLineType.DELETE && it.text == "oldLine" })
    assertTrue(diff.any { it.type == DiffLineType.ADD && it.text == "newLine" })
    assertTrue(diff.any { it.type == DiffLineType.ADD && it.text == "line4" })

    val messages =
      listOf(
        ChatMessageModel(
          id = "u1",
          conversationId = "c1",
          role = "user",
          content = "Tolong cek:\n```js\nconst a = 1;\n```",
        ),
        ChatMessageModel(
          id = "a1",
          conversationId = "c1",
          role = "assistant",
          content =
            """
            ### 🔍 Analisis
            Variabel perlu `let`.

            ### 🛠️ Perbaikan
            ```js
            let a = 2;
            ```

            ### 📝 Perubahan
            - Mengganti `const` ke `let`
            """.trimIndent(),
        ),
      )

    val pair = DiffEngine.extractCodePairFromMessages(messages[1], 1, messages)
    assertNotNull(pair)
    assertEquals("const a = 1;", pair!!.original)
    assertEquals("let a = 2;", pair.fixed)
    assertEquals("js", pair.language)
    assertTrue(pair.changelogMarkdown.contains("Mengganti `const` ke `let`"))

    // Huge file guard (> 250_000 DP cells)
    val bigBefore = (1..600).joinToString("\n") { "old_$it" }
    val bigAfter = (1..600).joinToString("\n") { "new_$it" }
    val bigDiff = DiffEngine.computeLineDiff(bigBefore, bigAfter)
    assertEquals(1200, bigDiff.size)
  }
}
