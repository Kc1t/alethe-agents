/** Chats picked with Ctrl/Cmd+click in the sidebar, to open or add them together. */
import { create } from 'zustand'

import type { WorkspacePaneRef } from '../lib/types'

type SidebarPickState = {
  picked: WorkspacePaneRef[]
  toggle: (pane: WorkspacePaneRef) => void
  clear: () => void
}

export const isSamePane = (a: WorkspacePaneRef, b: WorkspacePaneRef): boolean =>
  a.projectId === b.projectId && a.terminalId === b.terminalId

export const useSidebarPickStore = create<SidebarPickState>((set) => ({
  picked: [],
  toggle: (pane) =>
    set((state) => ({
      picked: state.picked.some((item) => isSamePane(item, pane))
        ? state.picked.filter((item) => !isSamePane(item, pane))
        : [...state.picked, pane],
    })),
  clear: () => set((state) => (state.picked.length === 0 ? state : { picked: [] })),
}))
