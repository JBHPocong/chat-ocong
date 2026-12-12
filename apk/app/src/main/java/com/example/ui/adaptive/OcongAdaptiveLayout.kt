package com.example.ui.adaptive

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.BoxWithConstraintsScope
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.systemBarsPadding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.compositionLocalOf
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import com.example.ui.theme.LocalOcongColors
import com.example.ui.theme.LocalOcongLanguagePref
import com.example.ui.theme.ProvideOcongAppLocale

enum class WindowWidthTier {
  COMPACT, // < 600.dp (phone portrait / narrow split)
  MEDIUM, // 600.dp .. 839.dp (phone landscape / small tablet / wide split)
  EXPANDED, // >= 840.dp (tablet / large landscape / desktop)
}

enum class WindowHeightTier {
  COMPACT, // < 480.dp (phone landscape / short split window)
  MEDIUM, // 480.dp .. 899.dp
  EXPANDED, // >= 900.dp
}

@Immutable
data class AdaptiveLayoutSpec(
  val windowWidth: Dp,
  val windowHeight: Dp,
  val widthTier: WindowWidthTier,
  val heightTier: WindowHeightTier,
) {
  val isLandscape: Boolean get() = windowWidth > windowHeight
  val isShortHeight: Boolean get() = heightTier == WindowHeightTier.COMPACT
  val isCompactWidth: Boolean get() = widthTier == WindowWidthTier.COMPACT
  val isMediumWidth: Boolean get() = widthTier == WindowWidthTier.MEDIUM
  val isExpandedWidth: Boolean get() = widthTier == WindowWidthTier.EXPANDED

  /** Bottom/drawer replaced by side NavigationRail on wide/landscape screens */
  val useNavigationRail: Boolean get() = windowWidth >= 600.dp

  /** Phone landscape or tight vertical height: tighter chrome bars, compact NavigationRail */
  val useCompactRail: Boolean get() = useNavigationRail && (isShortHeight || windowWidth < 760.dp)
  val useCompactTopBar: Boolean get() = isShortHeight || (isLandscape && windowHeight < 520.dp)

  /** Multi-column layouts on non-compact screens */
  val useTwoColumnForm: Boolean get() = windowWidth >= 600.dp
  val useTwoColumnCards: Boolean get() = windowWidth >= 680.dp
  val useFourColumnStats: Boolean get() = windowWidth >= 760.dp

  /** Workspace IDE pane breakdown */
  val showIdeTwoPane: Boolean get() = windowWidth >= 600.dp && windowWidth < 880.dp
  val showIdeThreePane: Boolean get() = windowWidth >= 880.dp
  val showPersistentChatSidebar: Boolean get() = windowWidth >= 840.dp
}

fun computeAdaptiveLayoutSpec(
  maxWidth: Dp,
  maxHeight: Dp,
): AdaptiveLayoutSpec {
  val wTier =
    when {
      maxWidth < 600.dp -> WindowWidthTier.COMPACT
      maxWidth < 840.dp -> WindowWidthTier.MEDIUM
      else -> WindowWidthTier.EXPANDED
    }
  val hTier =
    when {
      maxHeight < 480.dp -> WindowHeightTier.COMPACT
      maxHeight < 900.dp -> WindowHeightTier.MEDIUM
      else -> WindowHeightTier.EXPANDED
    }
  return AdaptiveLayoutSpec(
    windowWidth = maxWidth,
    windowHeight = maxHeight,
    widthTier = wTier,
    heightTier = hTier,
  )
}

@Composable
fun rememberAdaptiveLayoutSpec(
  maxWidth: Dp,
  maxHeight: Dp,
): AdaptiveLayoutSpec {
  return remember(maxWidth, maxHeight) {
    computeAdaptiveLayoutSpec(maxWidth, maxHeight)
  }
}

val LocalAdaptiveSpec =
  compositionLocalOf {
    computeAdaptiveLayoutSpec(maxWidth = 411.dp, maxHeight = 891.dp)
  }

@Composable
fun ProvideAdaptiveSpec(
  modifier: Modifier = Modifier,
  content: @Composable BoxWithConstraintsScope.(AdaptiveLayoutSpec) -> Unit,
) {
  BoxWithConstraints(modifier = modifier) {
    val spec = rememberAdaptiveLayoutSpec(maxWidth, maxHeight)
    CompositionLocalProvider(LocalAdaptiveSpec provides spec) {
      content(spec)
    }
  }
}

/**
 * Adaptive Dialog container safe across Portrait, Compact Landscape (360dp height),
 * Split-Screen, Tablet, and active IME Keyboard states.
 * Replaces fixed-height Material3 AlertDialog which clips in landscape or triggers subcomposition stalls.
 */
@Composable
fun OcongAdaptiveDialog(
  onDismissRequest: () -> Unit,
  title: String,
  modifier: Modifier = Modifier,
  maxWidthPortrait: Dp = 480.dp,
  maxWidthLandscape: Dp = 640.dp,
  subtitle: String? = null,
  actions: @Composable RowScope.() -> Unit,
  content: @Composable ColumnScope.(AdaptiveLayoutSpec) -> Unit,
) {
  val ocongColors = LocalOcongColors.current
  val langPref = LocalOcongLanguagePref.current
  Dialog(
    onDismissRequest = onDismissRequest,
    properties = DialogProperties(usePlatformDefaultWidth = false),
  ) {
    ProvideOcongAppLocale(
      aiLanguageMode = langPref.mode,
      aiLanguageCode = langPref.code,
    ) {
      BoxWithConstraints(
      modifier =
        Modifier
          .fillMaxWidth()
          .systemBarsPadding()
          .imePadding()
          .padding(horizontal = 14.dp, vertical = 10.dp),
      contentAlignment = Alignment.Center,
    ) {
      val spec = rememberAdaptiveLayoutSpec(maxWidth, maxHeight)
      val maxDialogWidth = if (spec.isLandscape) maxWidthLandscape else maxWidthPortrait
      val maxDialogHeight = (maxHeight * 0.92f).coerceAtLeast(220.dp)
      val paddingH = if (spec.isShortHeight) 16.dp else 20.dp
      val paddingV = if (spec.isShortHeight) 12.dp else 16.dp

      Surface(
        shape = RoundedCornerShape(20.dp),
        color = ocongColors.bgElevated,
        border = BorderStroke(1.dp, ocongColors.border),
        tonalElevation = 6.dp,
        modifier =
          modifier
            .widthIn(max = maxDialogWidth)
            .fillMaxWidth()
            .heightIn(max = maxDialogHeight),
      ) {
        Column(
          modifier = Modifier.fillMaxWidth().padding(horizontal = paddingH, vertical = paddingV),
          verticalArrangement = Arrangement.spacedBy(if (spec.isShortHeight) 8.dp else 12.dp),
        ) {
          Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Text(
              text = title,
              style = if (spec.isShortHeight) MaterialTheme.typography.titleMedium else MaterialTheme.typography.titleLarge,
              fontWeight = FontWeight.Bold,
              color = ocongColors.textPrimary,
            )
            if (!subtitle.isNullOrBlank()) {
              Text(
                text = subtitle,
                style = MaterialTheme.typography.bodySmall,
                color = ocongColors.textSecondary,
              )
            }
          }

          HorizontalDivider(color = ocongColors.borderSubtle)

          Column(
            modifier = Modifier.fillMaxWidth().weight(1f, fill = false),
            verticalArrangement = Arrangement.spacedBy(8.dp),
          ) {
            content(spec)
          }

          Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.spacedBy(8.dp, Alignment.End),
            verticalAlignment = Alignment.CenterVertically,
            content = actions,
          )
        }
      }
    }
    }
  }
}
