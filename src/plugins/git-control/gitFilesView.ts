import { create } from 'zustand'

import type { PluginStorage } from '../../lib/plugins'

export type FilesView = 'tree' | 'list'

const STORAGE_KEY = 'filesView'

type FilesViewState = {
  view: FilesView
  toggle: () => void
}

let storage: PluginStorage | null = null

export const useGitFilesView = create<FilesViewState>((set, get) => ({
  view: 'tree',
  toggle: () => {
    const view: FilesView = get().view === 'tree' ? 'list' : 'tree'
    set({ view })
    void storage?.set(STORAGE_KEY, view)
  },
}))

export function loadGitFilesView(pluginStorage: PluginStorage): void {
  storage = pluginStorage
  void pluginStorage
    .get<unknown>(STORAGE_KEY, null)
    .then((value) => useGitFilesView.setState({ view: value === 'list' ? 'list' : 'tree' }))
    .catch(() => undefined)
}
