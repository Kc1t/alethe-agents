import type { OpenCodeGoUsage } from './tauri'

/**
 * How close the tightest OpenCode Go allowance is to running out, from calm to spent. The three
 * windows share one plan allowance, so the worst window is the one that will block requests first.
 */
export type OpenCodeGoAlertLevel = 'none' | 'low' | 'critical' | 'empty'

const LEVEL_RANK: Record<OpenCodeGoAlertLevel, number> = { none: 0, low: 1, critical: 2, empty: 3 }

export const OPENCODE_GO_LOW_PERCENT = 80
export const OPENCODE_GO_CRITICAL_PERCENT = 95

/** The window closest to its limit, or null before the first reading. */
export function openCodeGoWorstWindow(usage: OpenCodeGoUsage | null) {
  if (!usage || usage.windows.length === 0) return null
  return usage.windows.reduce((worst, window) => (window.percent > worst.percent ? window : worst))
}

export function openCodeGoAlertLevel(usage: OpenCodeGoUsage | null): OpenCodeGoAlertLevel {
  const worst = openCodeGoWorstWindow(usage)
  if (!worst) return 'none'
  if (worst.status === 'rate-limited' || worst.percent >= 100) return 'empty'
  if (worst.percent >= OPENCODE_GO_CRITICAL_PERCENT) return 'critical'
  if (worst.percent >= OPENCODE_GO_LOW_PERCENT) return 'low'
  return 'none'
}

/** Whether moving from the level last warned about to `next` deserves a new warning. */
export function shouldWarn(lastWarned: OpenCodeGoAlertLevel, next: OpenCodeGoAlertLevel): boolean {
  return LEVEL_RANK[next] > LEVEL_RANK[lastWarned]
}

/** A window id as the card and the topbar name it. */
export function openCodeGoWindowLabelKey(
  id: string,
): 'widget.usage5h' | 'widget.week' | 'widget.month' {
  return id === 'rolling' ? 'widget.usage5h' : id === 'weekly' ? 'widget.week' : 'widget.month'
}
