type OrderedTab = { id: string; pinned?: boolean }
type Slot = { left: number; width: number }

/** Moves a tab to `toIndex`, clamped so pinned tabs stay before unpinned ones. */
export function moveWorkspaceTab<T extends OrderedTab>(
  tabs: readonly T[],
  tabId: string,
  toIndex: number,
): T[] {
  const from = tabs.findIndex((tab) => tab.id === tabId)
  if (from === -1) return tabs as T[]
  const pinnedCount = tabs.filter((tab) => tab.pinned).length
  const [min, max] = tabs[from].pinned ? [0, pinnedCount - 1] : [pinnedCount, tabs.length - 1]
  const to = Math.min(Math.max(toIndex, min), max)
  if (to === from) return tabs as T[]
  const next = tabs.filter((_, index) => index !== from)
  next.splice(to, 0, tabs[from])
  return next
}

/** An already open tab keeps its place; a new one goes last. */
export function placeOpenedTab<T extends OrderedTab>(tabs: readonly T[], tab: T): T[] {
  const index = tabs.findIndex((item) => item.id === tab.id)
  if (index === -1) return [...tabs, tab]
  return tabs.map((item, position) => (position === index ? tab : item))
}

/**
 * The tab to drop when the bar is over its limit: the unpinned tab used least recently, by its
 * last visit in `history` (never visited counts as oldest, then the leftmost wins). Strip order is
 * left to the user, so it no longer says which tab is oldest. Falls back to pinned tabs, and never
 * picks `keepId`.
 */
export function tabToDrop<T extends OrderedTab>(
  tabs: readonly T[],
  history: readonly { tabId: string }[],
  keepId: string,
): T | undefined {
  const lastVisit = new Map<string, number>()
  history.forEach((entry, index) => lastVisit.set(entry.tabId, index))
  const oldest = (candidates: readonly T[]): T | undefined =>
    candidates.reduce<T | undefined>((best, tab) => {
      if (!best) return tab
      return (lastVisit.get(tab.id) ?? -1) < (lastVisit.get(best.id) ?? -1) ? tab : best
    }, undefined)
  const others = tabs.filter((tab) => tab.id !== keepId)
  return oldest(others.filter((tab) => !tab.pinned)) ?? oldest(others)
}

/** The slot a dragged tab lands in: one per neighbour whose centre its centre has passed. */
export function dropIndexFor(slots: readonly Slot[], from: number, deltaX: number): number {
  const dragged = slots[from]
  const centre = dragged.left + dragged.width / 2 + deltaX
  let index = from
  for (let i = from + 1; i < slots.length && centre > slots[i].left + slots[i].width / 2; i++) {
    index = i
  }
  for (let i = from - 1; i >= 0 && centre < slots[i].left + slots[i].width / 2; i--) {
    index = i
  }
  return index
}

/** How far a neighbour slides while a tab is dragged from `from` towards `to`. */
export function shiftForNeighbour(index: number, from: number, to: number, step: number): number {
  if (from < to && index > from && index <= to) return -step
  if (to < from && index >= to && index < from) return step
  return 0
}
