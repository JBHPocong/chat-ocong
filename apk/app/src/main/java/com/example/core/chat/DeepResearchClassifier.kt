package com.example.core.chat

import com.example.core.network.GroundingSourceDto
import java.net.URI

enum class GroundingSourceTier(val label: String) {
  PRIMER("Primer"),
  SEKUNDER("Sekunder"),
  CUPLIKAN_INDEKS("Cuplikan Indeks"),
}

data class ClassifiedGroundingSource(
  val source: GroundingSourceDto,
  val tier: GroundingSourceTier,
  val host: String,
)

object DeepResearchClassifier {
  private val PRIMARY_DOMAINS =
    setOf(
      "developer.android.com",
      "developer.mozilla.org",
      "developer.apple.com",
      "developers.cloudflare.com",
      "developers.google.com",
      "ai.google.dev",
      "docs.github.com",
      "github.com",
      "gitlab.com",
      "kotlinlang.org",
      "php.net",
      "python.org",
      "nodejs.org",
      "typescriptlang.org",
      "react.dev",
      "nextjs.org",
      "go.dev",
      "rust-lang.org",
      "w3.org",
      "ietf.org",
      "rfc-editor.org",
      "arxiv.org",
      "openai.com",
      "platform.openai.com",
      "docs.anthropic.com",
      "anthropic.com",
    )

  private val INDEX_SNIPPET_HOSTS =
    setOf(
      "vertexaisearch.cloud.google.com",
      "google.com",
      "bing.com",
      "duckduckgo.com",
      "search.yahoo.com",
    )

  fun classify(source: GroundingSourceDto): ClassifiedGroundingSource {
    val rawUrl = source.resolvedUrl.trim()
    val host = extractHost(rawUrl)
    val titleLower = source.title.lowercase()
    val urlLower = rawUrl.lowercase()

    val tier =
      when {
        host in INDEX_SNIPPET_HOSTS ||
          urlLower.contains("grounding-api-redirect") ||
          urlLower.contains("webcache") ||
          titleLower.contains("snippet") ||
          titleLower.contains("cuplikan") -> GroundingSourceTier.CUPLIKAN_INDEKS

        host in PRIMARY_DOMAINS ||
          host.startsWith("docs.") ||
          host.startsWith("developer.") ||
          host.startsWith("developers.") ||
          host.startsWith("spec.") ||
          host.endsWith(".gov") ||
          host.endsWith(".gov.id") ||
          host.endsWith(".edu") ||
          host.endsWith(".ac.id") -> GroundingSourceTier.PRIMER

        else -> GroundingSourceTier.SEKUNDER
      }

    return ClassifiedGroundingSource(
      source = source,
      tier = tier,
      host = host.ifBlank { "sumber web" },
    )
  }

  fun classifyAll(sources: List<GroundingSourceDto>): List<ClassifiedGroundingSource> =
    sources.map(::classify)

  fun extractHost(rawUrl: String): String {
    if (rawUrl.isBlank()) return ""
    return runCatching {
      val host = URI(rawUrl).host.orEmpty().lowercase()
      host.removePrefix("www.")
    }.getOrDefault("")
  }
}
