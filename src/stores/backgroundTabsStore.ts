import { create } from 'zustand'

/** A tab started for an agent. Without a pane showing it, a hidden terminal runs it. */
export type BackgroundTab = {
  projectId: string
  terminalId: string
  tabId: string
  /** Counts the starts, so the same tab can be started again. */
  run: number
}

type TabRef = Omit<BackgroundTab, 'run'>

type BackgroundTabsState = {
  tabs: BackgroundTab[]
  /** For each tab a pane shows, how that pane starts it again. */
  shown: Record<string, readonly (() => void)[]>
  /** Keeps a new tab running out of sight while no pane shows it. */
  keep: (tab: TabRef) => void
  /** Starts a tab whose process ended, in the pane that shows it or out of sight. */
  restart: (tab: TabRef) => void
  drop: (tabId: string) => void
  /** Called by a pane while it shows the tab. Returns how to stop. */
  show: (tabId: string, relaunch: () => void) => () => void
}

export const useBackgroundTabsStore = create<BackgroundTabsState>((set, get) => ({
  tabs: [],
  shown: {},

  keep: (tab) =>
    set((state) => {
      const previous = state.tabs.find((item) => item.tabId === tab.tabId)
      const kept = { ...tab, run: (previous?.run ?? 0) + 1 }
      return { tabs: [...state.tabs.filter((item) => item !== previous), kept] }
    }),

  restart: (tab) => {
    get().keep(tab)
    get().shown[tab.tabId]?.at(-1)?.()
  },

  drop: (tabId) =>
    set((state) =>
      state.tabs.some((item) => item.tabId === tabId)
        ? { tabs: state.tabs.filter((item) => item.tabId !== tabId) }
        : state,
    ),

  show: (tabId, relaunch) => {
    set((state) => ({
      shown: { ...state.shown, [tabId]: [...(state.shown[tabId] ?? []), relaunch] },
    }))
    return () =>
      set((state) => {
        const rest = (state.shown[tabId] ?? []).filter((item) => item !== relaunch)
        const { [tabId]: _hidden, ...others } = state.shown
        return { shown: rest.length > 0 ? { ...others, [tabId]: rest } : others }
      })
  },
}))
