export type TabBounds = { id: string; left: number; right: number }

// The grid the dragged tab lands before: null for the end, undefined when the order would not change
export function gridTabDropTarget(
  tabs: TabBounds[],
  draggedId: string,
  pointerX: number,
): string | null | undefined {
  const from = tabs.findIndex((tab) => tab.id === draggedId)
  if (from === -1) return undefined
  const others = tabs.filter((tab) => tab.id !== draggedId)
  const before = others.find((tab) => pointerX < (tab.left + tab.right) / 2)
  const target = before?.id ?? null
  const current = tabs[from + 1]?.id ?? null
  return target === current ? undefined : target
}
