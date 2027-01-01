import { create } from 'zustand'

import { readScopedStorage, writeScopedStorage } from '../lib/storageNamespace'

const SEEN_NEWS_KEY = 'home.openedNewsVersion'
type HomeLearnState = { openedVersion: string | null; markOpened: (version: string) => void }
export const useHomeLearnStore = create<HomeLearnState>((set) => ({
  openedVersion: readScopedStorage(SEEN_NEWS_KEY),
  markOpened: (version) => {
    writeScopedStorage(SEEN_NEWS_KEY, version)
    set({ openedVersion: version })
  },
}))
