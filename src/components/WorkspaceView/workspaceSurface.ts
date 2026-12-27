import { createContext, createElement, type ReactNode, useContext, useMemo } from 'react'

export type WorkspaceSurfaceInfo = {
  tabId: string | null
  active: boolean
}

const WorkspaceSurfaceContext = createContext<WorkspaceSurfaceInfo | null>(null)

export function WorkspaceSurfaceProvider({
  tabId,
  active,
  children,
}: WorkspaceSurfaceInfo & { children: ReactNode }) {
  const value = useMemo(() => ({ tabId, active }), [tabId, active])
  return createElement(WorkspaceSurfaceContext.Provider, { value }, children)
}

export function useWorkspaceSurface(): WorkspaceSurfaceInfo | null {
  return useContext(WorkspaceSurfaceContext)
}

/**
 * The surfaces in an order that does not depend on which tab is active. Rendered active-first,
 * a tab switch makes React move the other tab's DOM node, and a moved node loses the scroll
 * position of everything inside it: chats came back at their first message.
 */
export function inMountOrder<T extends { key: string }>(surfaces: readonly T[]): T[] {
  return [...surfaces].sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0))
}
