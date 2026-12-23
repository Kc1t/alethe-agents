import type { PaneRef } from './paneFocus'

export type PaneDirection = 'left' | 'right' | 'up' | 'down'

export type PaneBox = PaneRef & {
  left: number
  top: number
  right: number
  bottom: number
}

/** Attributes the workspace puts on every pane's outer element. */
export const PANE_ID_ATTRIBUTE = 'data-pane-id'
export const PANE_PROJECT_ATTRIBUTE = 'data-pane-project-id'
const PANE_SELECTOR = `[${PANE_ID_ATTRIBUTE}]`
const HIDDEN_SURFACE_SELECTOR = '[aria-hidden="true"]'
/** Pixels two edges may overlap and still count as side by side (dividers, rounding). */
const EDGE_TOLERANCE_PX = 4

function overlap(aStart: number, aEnd: number, bStart: number, bEnd: number): number {
  return Math.min(aEnd, bEnd) - Math.max(aStart, bStart)
}

/** Distance past `from`'s edge, or null when `box` is not on that side of it. */
function gapToward(from: PaneBox, box: PaneBox, direction: PaneDirection): number | null {
  const gap =
    direction === 'right'
      ? box.left - from.right
      : direction === 'left'
        ? from.left - box.right
        : direction === 'down'
          ? box.top - from.bottom
          : from.top - box.bottom
  return gap >= -EDGE_TOLERANCE_PX ? Math.max(0, gap) : null
}

/**
 * The pane next to `from` in a direction, as the eye sees it: the closest one past that edge,
 * preferring panes that share some of its span on the other axis.
 */
export function nearestPaneInDirection(
  from: PaneBox,
  boxes: readonly PaneBox[],
  direction: PaneDirection,
): PaneBox | null {
  const horizontal = direction === 'left' || direction === 'right'
  const center = horizontal ? (from.top + from.bottom) / 2 : (from.left + from.right) / 2
  let best: { box: PaneBox; rank: [number, number, number] } | null = null
  for (const box of boxes) {
    if (box.terminalId === from.terminalId) continue
    const gap = gapToward(from, box, direction)
    if (gap === null) continue
    const shared = horizontal
      ? overlap(from.top, from.bottom, box.top, box.bottom)
      : overlap(from.left, from.right, box.left, box.right)
    const boxCenter = horizontal ? (box.top + box.bottom) / 2 : (box.left + box.right) / 2
    const rank: [number, number, number] = [shared > 0 ? 0 : 1, gap, Math.abs(boxCenter - center)]
    if (!best || compareRanks(rank, best.rank) < 0) best = { box, rank }
  }
  return best?.box ?? null
}

function compareRanks(a: [number, number, number], b: [number, number, number]): number {
  for (let index = 0; index < a.length; index += 1) {
    if (a[index] !== b[index]) return a[index] - b[index]
  }
  return 0
}

/**
 * The on-screen boxes of every visible pane. A pane group's head wraps its members, so only
 * innermost panes count, and panes on a hidden workspace tab are skipped.
 */
export function visiblePaneBoxes(root: ParentNode = document): PaneBox[] {
  return Array.from(root.querySelectorAll<HTMLElement>(PANE_SELECTOR)).flatMap((element) => {
    if (element.querySelector(PANE_SELECTOR)) return []
    if (element.closest(HIDDEN_SURFACE_SELECTOR)) return []
    const terminalId = element.getAttribute(PANE_ID_ATTRIBUTE)
    const projectId = element.getAttribute(PANE_PROJECT_ATTRIBUTE)
    const rect = element.getBoundingClientRect()
    if (!terminalId || !projectId || rect.width <= 0 || rect.height <= 0) return []
    return [
      {
        projectId,
        terminalId,
        left: rect.left,
        top: rect.top,
        right: rect.right,
        bottom: rect.bottom,
      },
    ]
  })
}

/** The visible element of a pane, if it is on screen. */
export function visiblePaneElement(
  terminalId: string,
  root: ParentNode = document,
): HTMLElement | null {
  const matches = Array.from(root.querySelectorAll<HTMLElement>(PANE_SELECTOR)).filter(
    (element) =>
      element.getAttribute(PANE_ID_ATTRIBUTE) === terminalId &&
      !element.closest(HIDDEN_SURFACE_SELECTOR),
  )
  return matches[0] ?? null
}
