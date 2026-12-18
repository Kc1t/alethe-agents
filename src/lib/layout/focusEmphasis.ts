export const FOCUS_EMPHASIS_MIN_PANES = 5
export const FOCUS_EMPHASIS_MIN_SHARE = 0.1

const FOCUSED_TRACK_WEIGHT = 3
const MAX_FOCUSED_SHARE = 0.75

export function focusEmphasisApplies(paneCount: number): boolean {
  return paneCount >= FOCUS_EMPHASIS_MIN_PANES
}

// Share of the axis (0..1) per track, or null when the axis has nothing to emphasize
export function emphasisShares(
  count: number,
  focused: readonly number[],
  minShare = FOCUS_EMPHASIS_MIN_SHARE,
): number[] | null {
  const focusedTracks = new Set(focused.filter((index) => index >= 0 && index < count))
  const others = count - focusedTracks.size
  if (focusedTracks.size === 0 || others <= 0 || minShare <= 0) return null
  const roomy = 1 / minShare - others
  const capped = (others * MAX_FOCUSED_SHARE) / (1 - MAX_FOCUSED_SHARE)
  const total = Math.min(FOCUSED_TRACK_WEIGHT * focusedTracks.size, capped, roomy)
  if (total <= focusedTracks.size) return null
  const share = total / focusedTracks.size
  const sum = total + others
  return Array.from({ length: count }, (_, index) =>
    focusedTracks.has(index) ? share / sum : 1 / sum,
  )
}

// Emphasized shares for an axis whose current shares are `base`; null keeps the base
export function emphasizeAxis(
  base: readonly number[],
  focused: readonly number[],
  minShare = FOCUS_EMPHASIS_MIN_SHARE,
): number[] | null {
  const shares = emphasisShares(base.length, focused, minShare)
  if (!shares) return null
  const total = base.reduce((sum, value) => sum + value, 0)
  const focusedBase = focused.reduce((sum, index) => sum + (base[index] ?? 0), 0)
  const focusedNext = focused.reduce((sum, index) => sum + (shares[index] ?? 0), 0)
  if (total > 0 && focusedNext <= focusedBase / total + 0.001) return null
  return shares
}

// react-resizable-panels layout (panel id → percent) with the focused panels emphasized
export function emphasizedPanelLayout(
  panelIds: readonly string[],
  base: Readonly<Record<string, number>>,
  focusedIds: readonly string[],
  minShare = FOCUS_EMPHASIS_MIN_SHARE,
): Record<string, number> | null {
  const even = 100 / Math.max(1, panelIds.length)
  const baseShares = panelIds.map((id) => base[id] ?? even)
  const focused = focusedIds.map((id) => panelIds.indexOf(id)).filter((index) => index >= 0)
  const shares = emphasizeAxis(baseShares, focused, minShare)
  if (!shares) return null
  return Object.fromEntries(panelIds.map((id, index) => [id, shares[index] * 100]))
}

// CSS grid track sizes (fr) with the tracks spanned by the focused cell emphasized
export function emphasizedTracks(
  sizes: readonly number[] | undefined,
  count: number,
  start: number,
  span: number,
  minShare = FOCUS_EMPHASIS_MIN_SHARE,
): number[] | null {
  const base = sizes && sizes.length === count ? sizes.map((size) => Math.max(0.1, size)) : null
  const focused = Array.from({ length: Math.max(1, span) }, (_, offset) => start + offset)
  return emphasizeAxis(base ?? Array.from({ length: count }, () => 1), focused, minShare)
}
