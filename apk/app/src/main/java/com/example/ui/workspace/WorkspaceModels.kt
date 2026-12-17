package com.example.ui.workspace

import android.net.Uri
import com.example.core.workspace.ZipImportPreviewReport

enum class WorkspaceLayoutMode(val label: String, val shortLabel: String, val tag: String) {
  EDITOR_ONLY("Editor Only", "Editor", "workspace_mode_editor_only"),
  SPLIT_VIEW("Split View", "Split", "workspace_mode_split_view"),
  PREVIEW_ONLY("Preview Only", "Preview", "workspace_mode_preview_only"),
  FOCUS_MODE("Focus Mode", "Focus", "workspace_mode_focus_mode"),
}

enum class WorkspaceExplorerTab(val label: String, val tag: String) {
  FILES("Files", "explorer_tab_files"),
  SEARCH("Search", "explorer_tab_search"),
  SYMBOL("Symbol", "explorer_tab_symbol"),
  GITHUB("GitHub", "explorer_tab_github"),
}

enum class WorkspaceRightTab(val label: String, val tag: String) {
  PREVIEW("Live Preview", "workspace_right_tab_preview"),
  AGENT("Agentic Coding", "workspace_right_tab_agent"),
  PROBLEMS("Problems", "workspace_right_tab_problems"),
}

enum class PreviewViewportMode(val label: String, val tag: String) {
  DESKTOP("Desktop", "preview_viewport_desktop"),
  MOBILE("Mobile", "preview_viewport_mobile"),
  RESPONSIVE("Responsive", "preview_viewport_responsive"),
}

data class IdeFileNode(
  val id: String,
  val path: String,
  val language: String,
  val sizeBytes: Long,
  val dirty: Boolean = false,
)

data class EditorTabState(
  val fileId: String,
  val path: String,
  val language: String,
  val content: String,
  val savedContent: String,
) {
  val isDirty: Boolean get() = content != savedContent
}

data class WorkspaceVersionItem(
  val id: String,
  val path: String,
  val summary: String,
  val createdAtLabel: String,
  val previewSnippet: String,
)

data class ConsoleLogEntry(
  val id: Long,
  val level: String,
  val message: String,
)

data class WorkspaceGitHubUiState(
  val connected: Boolean = false,
  val account: com.example.core.network.GitHubAccountDto? = null,
  val oauthAvailable: Boolean = false,
  val repos: List<com.example.core.network.GitHubRepoDto> = emptyList(),
  val branches: List<com.example.core.network.GitHubBranchDto> = emptyList(),
  val link: com.example.core.network.GitHubProjectLinkDto? = null,
  val selectedOwnerRepo: String = "",
  val selectedBranch: String = "",
  val repoFilter: String = "",
  val commitMessage: String = "",
  val isLoadingStatus: Boolean = false,
  val isConnecting: Boolean = false,
  val isLoadingRepos: Boolean = false,
  val isLoadingBranches: Boolean = false,
  val isSyncing: Boolean = false,
  val errorMessage: String? = null,
  val statusMessage: String? = null,
  val lastCommitUrl: String? = null,
  val pendingOAuthUrl: String? = null,
  val awaitingOAuthReturn: Boolean = false,
)

data class PhpPreviewDiagnostics(
  val httpStatus: Int? = null,
  val durationMs: Long = 0L,
  val requestStatus: String = "IDLE",
  val runtimeName: String = "",
  val parseError: String? = null,
  val runnerErrorSummary: String? = null,
  val outputBytes: Int = 0,
  val entryResolved: String = "",
)

data class PhpPreviewRuntimeState(
  val entryPath: String = "index.php",
  val method: String = "GET",
  val query: String = "",
  val postBody: String = "",
  val cookies: Map<String, String> = emptyMap(),
  val sessionStore: Map<String, String> = emptyMap(),
  val redirectedTo: String? = null,
  val errors: List<String> = emptyList(),
  val renderedHtml: String = "",
  val isLoading: Boolean = false,
  val executionCount: Int = 0,
  val diagnostics: PhpPreviewDiagnostics = PhpPreviewDiagnostics(),
) {
  val effectiveEntryPath: String
    get() = redirectedTo?.takeIf { it.isNotBlank() } ?: entryPath
}

fun buildFolderTreeOrder(
  files: List<IdeFileNode>,
  virtualFolders: Set<String>,
): List<TreeRowItem> {
  val folderSet = sortedSetOf<String>()
  for (f in files) {
    val parts = f.path.split('/')
    var acc = ""
    for (i in 0 until parts.lastIndex) {
      acc = if (acc.isEmpty()) parts[i] else "$acc/${parts[i]}"
      folderSet += acc
    }
  }
  for (vf in virtualFolders) {
    val clean = vf.trim('/').trim()
    if (clean.isNotEmpty()) {
      val parts = clean.split('/')
      var acc = ""
      for (part in parts) {
        if (part.isNotBlank()) {
          acc = if (acc.isEmpty()) part else "$acc/$part"
          folderSet += acc
        }
      }
    }
  }

  val rows = mutableListOf<TreeRowItem>()
  fun addChildren(parentFolder: String, depth: Int) {
    val childFolders =
      folderSet.filter { folder ->
        if (parentFolder.isEmpty()) !folder.contains('/')
        else folder.startsWith("$parentFolder/") && !folder.removePrefix("$parentFolder/").contains('/')
      }
    for (cf in childFolders) {
      val folderName = cf.substringAfterLast('/')
      rows += TreeRowItem.FolderRow(fullPath = cf, name = folderName, depth = depth)
      addChildren(cf, depth + 1)
    }

    val childFiles =
      files.filter { file ->
        val dir = if (file.path.contains('/')) file.path.substringBeforeLast('/') else ""
        dir == parentFolder
      }.sortedBy { it.path.lowercase() }

    for (file in childFiles) {
      rows +=
        TreeRowItem.FileRow(
          file = file,
          name = file.path.substringAfterLast('/'),
          depth = depth,
        )
    }
  }
  addChildren("", 0)
  return rows
}

sealed interface TreeRowItem {
  val depth: Int
  val name: String

  data class FolderRow(
    val fullPath: String,
    override val name: String,
    override val depth: Int,
  ) : TreeRowItem

  data class FileRow(
    val file: IdeFileNode,
    override val name: String,
    override val depth: Int,
  ) : TreeRowItem
}

data class ZipImportProgressState(
  val isActive: Boolean = false,
  val phase: String = "",
  val bytesProcessed: Long = 0L,
  val totalBytes: Long = 0L,
  val filesProcessed: Int = 0,
  val currentEntryName: String = "",
)

fun formatByteCount(bytes: Long): String {
  if (bytes <= 0L) return "0 B"
  if (bytes < 1024L) return "$bytes B"
  val kb = bytes / 1024.0
  if (kb < 1024.0) return String.format(java.util.Locale.US, "%.1f KB", kb)
  val mb = kb / 1024.0
  if (mb < 1024.0) return String.format(java.util.Locale.US, "%.1f MB", mb)
  val gb = mb / 1024.0
  return String.format(java.util.Locale.US, "%.2f GB", gb)
}

data class PendingZipImport(
  val uri: Uri,
  val report: ZipImportPreviewReport,
  val cachedBytes: ByteArray? = null,
)

data class WorkspaceCommandAction(
  val id: String,
  val title: String,
  val category: String,
  val shortcutHint: String = "",
  val keywords: String = "",
  val onExecute: () -> Unit,
)

fun filterCommandPaletteActions(
  actions: List<WorkspaceCommandAction>,
  query: String,
): List<WorkspaceCommandAction> {
  val q = query.trim().lowercase()
  if (q.isEmpty()) return actions
  return actions
    .mapNotNull { action ->
      val hay = "${action.title} ${action.category} ${action.keywords}".lowercase()
      val score =
        when {
          action.title.lowercase().startsWith(q) -> 300
          action.title.lowercase().contains(q) -> 200
          hay.contains(q) -> 150
          isSubsequenceMatch(q, hay) -> 80
          else -> -1
        }
      if (score > 0) action to score else null
    }
    .sortedByDescending { it.second }
    .map { it.first }
}

private fun isSubsequenceMatch(needle: String, haystack: String): Boolean {
  var ni = 0
  for (ch in haystack) {
    if (ni < needle.length && ch == needle[ni]) {
      ni++
    }
  }
  return ni == needle.length
}

enum class ZipConflictStrategy(val label: String) {
  OVERWRITE("Timpa"),
  SKIP("Lewati"),
  AUTO_RENAME("Salin Otomatis"),
}

fun resolveZipImportEntries(
  entries: List<com.example.core.workspace.WorkspaceFileEntry>,
  existingPaths: Set<String>,
  strategy: ZipConflictStrategy,
): List<com.example.core.workspace.WorkspaceFileEntry> {
  if (entries.isEmpty()) return emptyList()
  val taken = existingPaths.toMutableSet()
  val resolved = ArrayList<com.example.core.workspace.WorkspaceFileEntry>(entries.size)
  for (entry in entries) {
    val clean = com.example.core.workspace.CodebaseIntelEngine.normalizeProjectPath(entry.path) ?: continue
    if (clean !in taken) {
      taken += clean
      resolved += entry.copy(path = clean)
      continue
    }
    when (strategy) {
      ZipConflictStrategy.OVERWRITE -> {
        resolved += entry.copy(path = clean)
      }
      ZipConflictStrategy.SKIP -> Unit
      ZipConflictStrategy.AUTO_RENAME -> {
        val candidate = buildUniqueCopyPath(clean, taken)
        if (candidate != null) {
          taken += candidate
          resolved += entry.copy(
            path = candidate,
            language = com.example.core.workspace.CodebaseIntelEngine.detectLanguageFromPath(candidate),
          )
        }
      }
    }
  }
  return resolved
}

fun buildUniqueCopyPath(
  originalPath: String,
  existingPaths: Set<String>,
): String? {
  val parent = originalPath.substringBeforeLast('/', "")
  val filename = originalPath.substringAfterLast('/')
  val dotIdx = filename.lastIndexOf('.')
  val stem = if (dotIdx > 0 && dotIdx < filename.length - 1) filename.substring(0, dotIdx) else filename
  val ext = if (dotIdx > 0 && dotIdx < filename.length - 1) ".${filename.substring(dotIdx + 1)}" else ""
  for (idx in 1..200) {
    val suffix = if (idx == 1) "_copy" else "_copy$idx"
    val nextName = "$stem$suffix$ext"
    val rawCandidate = if (parent.isNotEmpty()) "$parent/$nextName" else nextName
    val normalized = com.example.core.workspace.CodebaseIntelEngine.normalizeProjectPath(rawCandidate) ?: continue
    if (normalized !in existingPaths) return normalized
  }
  return null
}

