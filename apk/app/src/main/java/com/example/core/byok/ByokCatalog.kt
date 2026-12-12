package com.example.core.byok

enum class ByokAuthStyle {
  BEARER_OPENAI,
  GOOGLE_GEMINI,
  ANTHROPIC_HEADER,
}

data class ByokProviderSpec(
  val id: String,
  val displayName: String,
  val defaultBaseUrl: String,
  val defaultModel: String,
  val curatedModels: List<String>,
  val authStyle: ByokAuthStyle,
  val requiresCustomEndpoint: Boolean = false,
  val keyPlaceholder: String = "Masukkan API Key...",
)

object ByokCatalog {
  val PROVIDERS: List<ByokProviderSpec> =
    listOf(
      ByokProviderSpec(
        id = "openai",
        displayName = "OpenAI",
        defaultBaseUrl = "https://api.openai.com/v1",
        defaultModel = "gpt-4o-mini",
        curatedModels = listOf("gpt-4o-mini", "gpt-4o", "gpt-4.1-mini", "o3-mini"),
        authStyle = ByokAuthStyle.BEARER_OPENAI,
        keyPlaceholder = "sk-...",
      ),
      ByokProviderSpec(
        id = "gemini",
        displayName = "Google Gemini",
        defaultBaseUrl = "https://generativelanguage.googleapis.com/v1beta",
        defaultModel = "gemini-2.5-flash",
        curatedModels = listOf("gemini-2.5-flash", "gemini-2.5-pro", "gemini-2.0-flash"),
        authStyle = ByokAuthStyle.GOOGLE_GEMINI,
        keyPlaceholder = "AIza...",
      ),
      ByokProviderSpec(
        id = "anthropic",
        displayName = "Anthropic Claude",
        defaultBaseUrl = "https://api.anthropic.com/v1",
        defaultModel = "claude-3-5-sonnet-latest",
        curatedModels =
          listOf(
            "claude-3-5-sonnet-latest",
            "claude-3-7-sonnet-latest",
            "claude-3-5-haiku-latest",
          ),
        authStyle = ByokAuthStyle.ANTHROPIC_HEADER,
        keyPlaceholder = "sk-ant-...",
      ),
      ByokProviderSpec(
        id = "openrouter",
        displayName = "OpenRouter",
        defaultBaseUrl = "https://openrouter.ai/api/v1",
        defaultModel = "openai/gpt-4o-mini",
        curatedModels =
          listOf(
            "openai/gpt-4o-mini",
            "anthropic/claude-3.5-sonnet",
            "google/gemini-2.5-flash",
            "deepseek/deepseek-chat",
          ),
        authStyle = ByokAuthStyle.BEARER_OPENAI,
        keyPlaceholder = "sk-or-...",
      ),
      ByokProviderSpec(
        id = "groq",
        displayName = "Groq",
        defaultBaseUrl = "https://api.groq.com/openai/v1",
        defaultModel = "llama-3.3-70b-versatile",
        curatedModels =
          listOf(
            "llama-3.3-70b-versatile",
            "llama-3.1-8b-instant",
            "deepseek-r1-distill-llama-70b",
          ),
        authStyle = ByokAuthStyle.BEARER_OPENAI,
        keyPlaceholder = "gsk_...",
      ),
      ByokProviderSpec(
        id = "cerebras",
        displayName = "Cerebras",
        defaultBaseUrl = "https://api.cerebras.ai/v1",
        defaultModel = "llama-3.3-70b",
        curatedModels = listOf("llama-3.3-70b", "llama3.1-8b", "qwen-3-32b"),
        authStyle = ByokAuthStyle.BEARER_OPENAI,
        keyPlaceholder = "csk-...",
      ),
      ByokProviderSpec(
        id = "deepseek",
        displayName = "DeepSeek",
        defaultBaseUrl = "https://api.deepseek.com/v1",
        defaultModel = "deepseek-chat",
        curatedModels = listOf("deepseek-chat", "deepseek-reasoner"),
        authStyle = ByokAuthStyle.BEARER_OPENAI,
        keyPlaceholder = "sk-...",
      ),
      ByokProviderSpec(
        id = "moonshot",
        displayName = "Moonshot",
        defaultBaseUrl = "https://api.moonshot.ai/v1",
        defaultModel = "moonshot-v1-8k",
        curatedModels = listOf("moonshot-v1-8k", "moonshot-v1-32k", "kimi-k2-0711-preview"),
        authStyle = ByokAuthStyle.BEARER_OPENAI,
        keyPlaceholder = "sk-...",
      ),
      ByokProviderSpec(
        id = "mistral",
        displayName = "Mistral AI",
        defaultBaseUrl = "https://api.mistral.ai/v1",
        defaultModel = "mistral-small-latest",
        curatedModels = listOf("mistral-small-latest", "mistral-large-latest", "codestral-latest"),
        authStyle = ByokAuthStyle.BEARER_OPENAI,
      ),
      ByokProviderSpec(
        id = "together",
        displayName = "Together AI",
        defaultBaseUrl = "https://api.together.xyz/v1",
        defaultModel = "meta-llama/Llama-3.3-70B-Instruct-Turbo",
        curatedModels =
          listOf(
            "meta-llama/Llama-3.3-70B-Instruct-Turbo",
            "Qwen/Qwen2.5-Coder-32B-Instruct",
            "deepseek-ai/DeepSeek-V3",
          ),
        authStyle = ByokAuthStyle.BEARER_OPENAI,
      ),
      ByokProviderSpec(
        id = "nvidia",
        displayName = "NVIDIA NIM",
        defaultBaseUrl = "https://integrate.api.nvidia.com/v1",
        defaultModel = "meta/llama-3.1-70b-instruct",
        curatedModels =
          listOf(
            "meta/llama-3.1-70b-instruct",
            "qwen/qwen2.5-coder-32b-instruct",
            "deepseek-ai/deepseek-r1",
          ),
        authStyle = ByokAuthStyle.BEARER_OPENAI,
        keyPlaceholder = "nvapi-...",
      ),
      ByokProviderSpec(
        id = "fireworks",
        displayName = "Fireworks AI",
        defaultBaseUrl = "https://api.fireworks.ai/inference/v1",
        defaultModel = "accounts/fireworks/models/llama-v3p3-70b-instruct",
        curatedModels =
          listOf(
            "accounts/fireworks/models/llama-v3p3-70b-instruct",
            "accounts/fireworks/models/deepseek-v3",
          ),
        authStyle = ByokAuthStyle.BEARER_OPENAI,
        keyPlaceholder = "fw_...",
      ),
      ByokProviderSpec(
        id = "custom",
        displayName = "Custom OpenAI-Compatible Endpoint",
        defaultBaseUrl = "",
        defaultModel = "gpt-4o-mini",
        curatedModels = listOf("gpt-4o-mini", "deepseek-chat", "llama-3.3-70b"),
        authStyle = ByokAuthStyle.BEARER_OPENAI,
        requiresCustomEndpoint = true,
        keyPlaceholder = "Token / API Key endpoint kustom...",
      ),
    )

  fun findById(id: String?): ByokProviderSpec {
    val norm = id?.trim()?.lowercase().orEmpty()
    return PROVIDERS.firstOrNull { it.id == norm } ?: PROVIDERS.first()
  }

  fun allIds(): List<String> = PROVIDERS.map { it.id }
}
