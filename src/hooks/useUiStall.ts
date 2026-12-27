import { useEffect, useState, useSyncExternalStore } from 'react'

import { busiestTerminalOutput } from '../components/XTermView/terminalOutputScheduler'
import {
  createUiStallMonitor,
  UI_STALL_SHOW_MS,
  type UiStall,
} from '../lib/responsiveness/uiStallMonitor'
import { describeUiStall, type UiStallContext } from '../lib/responsiveness/uiStallReport'
import { recordAppEvent } from '../lib/tauri'
import { useChatStore } from '../stores/chatStore'
import { useProjectsStore } from '../stores/projectsStore'
import { useUiStore } from '../stores/uiStore'

/** Stalls are written to the app log at most this often, so a slow hour does not flood it. */
const STALL_LOG_INTERVAL_MS = 60_000
const UI_STALL_EVENT = 'ui.stall'

let monitor: ReturnType<typeof createUiStallMonitor> | null = null

function stallContext(): UiStallContext {
  const { tabs, activeTabId } = useProjectsStore.getState().workspace
  return {
    view: useUiStore.getState().activeView,
    tabKind: tabs.find((tab) => tab.id === activeTabId)?.kind,
    tabCount: tabs.length,
    busyChats: Object.values(useChatStore.getState().live).filter((live) => live.busy).length,
  }
}

function sharedMonitor() {
  if (monitor) return monitor
  const created = createUiStallMonitor({
    now: () => performance.now(),
    setInterval: (callback, ms) => window.setInterval(callback, ms),
    clearInterval: (handle) => window.clearInterval(handle),
    isHidden: () => document.hidden,
    busiest: busiestTerminalOutput,
  })
  let lastLoggedAt = Number.NEGATIVE_INFINITY
  created.subscribe(() => {
    const stall = created.current()
    if (!stall || stall.at - lastLoggedAt < STALL_LOG_INTERVAL_MS) return
    lastLoggedAt = stall.at
    void recordAppEvent(UI_STALL_EVENT, describeUiStall(stall, stallContext())).catch(
      () => undefined,
    )
  })
  monitor = created
  return created
}

/** The interface's last stall while it is recent, or null when the interface is answering. */
export function useUiStall(): UiStall | null {
  const stallMonitor = sharedMonitor()
  const stall = useSyncExternalStore(stallMonitor.subscribe, stallMonitor.current)
  const [, setExpiredAt] = useState(0)

  // Re-render once the report ages out, since nothing else changes at that moment.
  useEffect(() => {
    if (!stall) return
    const timer = window.setTimeout(
      () => setExpiredAt(performance.now()),
      Math.max(0, stall.at + UI_STALL_SHOW_MS - performance.now()) + 50,
    )
    return () => window.clearTimeout(timer)
  }, [stall])

  return stall
}
