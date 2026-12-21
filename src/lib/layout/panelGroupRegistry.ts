import type { GroupImperativeHandle, Layout } from 'react-resizable-panels'

/** A mounted resizable panel group, reachable by its DOM id (the Group's `id` prop). */
export type RegisteredPanelGroup = {
  handle: () => GroupImperativeHandle | null
  /** False while the group is frozen (focus emphasis), when a drag could not resize it either. */
  resizable: boolean
}

const groups = new Map<string, RegisteredPanelGroup>()

/** Registers a group; the returned function removes it again, if it is still the same entry. */
export function registerPanelGroup(id: string, entry: RegisteredPanelGroup): () => void {
  groups.set(id, entry)
  return () => {
    if (groups.get(id) === entry) groups.delete(id)
  }
}

export function panelGroupById(id: string): RegisteredPanelGroup | undefined {
  return groups.get(id)
}

/**
 * The layout after growing one panel by `delta` percentage points, the others giving or taking
 * room in proportion to their size. Null when nothing would change.
 */
export function resizedPanelLayout(layout: Layout, panelId: string, delta: number): Layout | null {
  const current = layout[panelId]
  if (current === undefined) return null
  const othersTotal = 100 - current
  if (othersTotal <= 0) return null
  const next = Math.min(100, Math.max(0, current + delta))
  if (next === current) return null
  const scale = (100 - next) / othersTotal
  return Object.fromEntries(
    Object.entries(layout).map(([id, size]) => [id, id === panelId ? next : size * scale]),
  )
}
