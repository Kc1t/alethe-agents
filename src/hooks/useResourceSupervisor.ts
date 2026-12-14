import { useEffect } from 'react'

import { releaseHiddenPanesNow } from '../components/XTermView/hiddenPaneRelease'
import { getLocale, translate } from '../lib/i18n'
import { isArchivedGridTerminal } from '../lib/layout/projectGrids'
import { ptyLastIoAt } from '../lib/pty/ptyIoClock'
import { computeVisibleFocusedPtyIds } from '../lib/pty/ptyVisibility'
import {
  getMemoryStats,
  getRuntimeSnapshot,
  listenMemoryRelief,
  listenPtySuspended,
  type MemoryReliefLevel,
  type PtyRuntimeMeta,
  type ResourcePolicyInput,
  setResourcePolicy,
  updatePtyRuntimeMeta,
} from '../lib/tauri'
import { clearAllTtlCaches } from '../lib/ttlCache'
import type { Project, Terminal } from '../lib/types'
import { useProjectsStore } from '../stores/projectsStore'
import { useTerminalsStore } from '../stores/terminalsStore'
import { useUiStore } from '../stores/uiStore'
import { startVisibleInterval } from './usePolling'

const SAMPLE_INTERVAL_MS = 5_000
const MEMORY_WARNING_INTERVAL_MS = 120_000

function currentPolicy(): ResourcePolicyInput {
  const policy = useProjectsStore.getState().preferences.resourcePolicy
  return {
    mode: 'manual',
    memoryBudgetMb: policy.memoryBudgetMb,
    warningThresholdMb: policy.warningThresholdMb,
    recoveryTargetMb: policy.recoveryTargetMb,
    hiddenAgentIdleMinutes: policy.hiddenAgentIdleMinutes,
    hiddenShellIdleMinutes: policy.hiddenShellIdleMinutes,
    spawnGraceSeconds: policy.spawnGraceSeconds,
  }
}

function findPtyOwner(ptyId: string): { project: Project; terminal: Terminal } | null {
  for (const project of useProjectsStore.getState().projects) {
    for (const terminal of project.terminals) {
      if (terminal.tabs.some((tab) => tab.ptyId === ptyId)) return { project, terminal }
    }
  }
  return null
}

function collectRuntimeMetas(): PtyRuntimeMeta[] {
  const projectsState = useProjectsStore.getState()
  const terminalsState = useTerminalsStore.getState()
  const ui = useUiStore.getState()
  const now = Date.now()
  const { visible: visiblePtys, focused: focusedPtys } = computeVisibleFocusedPtyIds()
  // Mounted tabs are one Ctrl+Tab away. Suspending them turns a switch back into a restart.
  const mountedPaneIds = new Set(ui.mountedPaneIds)
  const known = new Set<string>()
  const metas: PtyRuntimeMeta[] = []

  for (const project of projectsState.projects) {
    for (const terminal of project.terminals) {
      for (const tab of terminal.tabs) {
        if (!tab.ptyId) continue
        known.add(tab.ptyId)
        const runtime = terminalsState.byPtyId[tab.ptyId]
        const lastUsedAt = tab.lastUsedAt ?? terminal.lastUsedAt ?? project.createdAt
        const visible = visiblePtys.has(tab.ptyId)
        const focused = focusedPtys.has(tab.ptyId)
        metas.push({
          id: tab.ptyId,
          kind: tab.type,
          status: runtime?.status ?? 'waiting',
          visible,
          focused,
          protected: visible || focused || mountedPaneIds.has(terminal.id),
          lastIoAtMs: runtime ? (ptyLastIoAt(tab.ptyId) ?? lastUsedAt) : lastUsedAt,
          spawnedAtMs: runtime?.spawnedAt ?? now,
          lastUsedAtMs: lastUsedAt,
          reportedAtMs: now,
        })
      }
    }
  }

  for (const runtime of Object.values(terminalsState.byPtyId)) {
    if (known.has(runtime.ptyId)) continue
    const lastIoAt = ptyLastIoAt(runtime.ptyId) ?? runtime.spawnedAt
    metas.push({
      id: runtime.ptyId,
      kind: 'agent',
      status: runtime.status,
      visible: false,
      focused: false,
      protected: false,
      lastIoAtMs: lastIoAt,
      spawnedAtMs: runtime.spawnedAt,
      lastUsedAtMs: lastIoAt,
      reportedAtMs: now,
    })
  }

  return metas
}

/** Keeps one resource sampler for the UI without suspending or blocking runtimes. */
export function useResourceSupervisor(hydrated: boolean): void {
  useEffect(() => {
    if (!hydrated) return

    let cancelled = false
    let running = false
    let nativeAvailable: boolean | null = null
    let lastPolicy = ''
    const unlisteners: Array<() => void> = []

    // Parking kills the process tree, so the pane simply falls silent. Without a word about it a
    // terminal that stopped on its own is indistinguishable from one that froze, and the way back
    // is a restart the reader has no reason to try.
    const onSuspended = (id: string) => {
      useTerminalsStore.getState().markSuspended(id)
      const owner = findPtyOwner(id)
      // Archiving a grid parks its terminals on purpose
      if (owner && isArchivedGridTerminal(owner.project, owner.terminal)) return
      useUiStore.getState().pushToast({
        title: translate(getLocale(), 'resources.parkedTitle'),
        body: translate(getLocale(), 'resources.parkedBody', {
          name: owner?.terminal.name ?? id,
        }),
      })
    }

    const tick = async () => {
      if (running || cancelled) return
      running = true
      const policy = currentPolicy()
      try {
        const policyKey = JSON.stringify(policy)
        if (nativeAvailable !== false && policyKey !== lastPolicy) {
          await setResourcePolicy(policy)
          lastPolicy = policyKey
          nativeAvailable = true
        }

        if (nativeAvailable !== false) {
          await updatePtyRuntimeMeta(collectRuntimeMetas())
          const snapshot = await getRuntimeSnapshot()
          if (cancelled) return
          nativeAvailable = true
          useUiStore.getState().setRuntimeSnapshot(snapshot)
          useUiStore.getState().addMemorySample(snapshot.memory)
          useUiStore.getState().setRamMb(snapshot.effectiveTotalMb)
          return
        }
      } catch {
        nativeAvailable = false
      } finally {
        running = false
      }

      try {
        const stats = await getMemoryStats()
        if (cancelled) return
        useUiStore.getState().setRuntimeSnapshot(null)
        useUiStore.getState().addMemorySample(stats)
        useUiStore.getState().setRamMb(stats.total_mb)
      } catch {
        // Sampling is best effort: a failed poll must not take the UI down with it.
      }
    }

    // The resource manager raises these as free memory falls. Nothing listened to them, so every
    // relief level was a no-op and the app watched the machine run out of RAM.
    let lastWarnedAt = 0
    const onRelief = (level: MemoryReliefLevel) => {
      if (cancelled || level === 'low') return
      clearAllTtlCaches()
      releaseHiddenPanesNow()
      if (level !== 'critical') return
      // A freeze with no warning is the part that costs the user work; rate-limit but do tell them.
      const now = Date.now()
      if (now - lastWarnedAt < MEMORY_WARNING_INTERVAL_MS) return
      lastWarnedAt = now
      const stats = useUiStore.getState().runtimeSnapshot
      useUiStore.getState().pushToast({
        title: translate(getLocale(), 'resources.criticalTitle'),
        body: translate(getLocale(), 'resources.criticalBody', {
          free: String(stats?.memory.system_available_mb ?? 0),
          ptys: String(stats?.memory.ptys_mb ?? 0),
        }),
      })
    }

    void listenMemoryRelief(onRelief).then((unlisten) => {
      if (cancelled) unlisten()
      else unlisteners.push(unlisten)
    })

    void listenPtySuspended((payload) => {
      if (cancelled) return
      onSuspended(payload.id)
    }).then((unlisten) => {
      if (cancelled) unlisten()
      else unlisteners.push(unlisten)
    })

    void tick()
    const stopSampling = startVisibleInterval(() => void tick(), SAMPLE_INTERVAL_MS)
    return () => {
      cancelled = true
      stopSampling()
      for (const unlisten of unlisteners) unlisten()
    }
  }, [hydrated])
}
