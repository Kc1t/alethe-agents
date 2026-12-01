import { useEffect, useMemo, useState } from 'react'

import {
  listenOrchestratorJobActivity,
  type OrchestratorActivityItem,
  orchestratorJobActivity,
} from '../../lib/tauri'

type ActivityState = {
  jobId: string
  byId: ReadonlyMap<string, OrchestratorActivityItem>
  available: boolean | null
}

export type WorkerActivity = {
  items: OrchestratorActivityItem[]
  // Null until the first answer; false when this build's core has no activity stream.
  available: boolean | null
}

export function useWorkerActivity(jobId: string): WorkerActivity {
  const [state, setState] = useState<ActivityState>(() => ({
    jobId,
    byId: new Map(),
    available: null,
  }))

  useEffect(() => {
    let cancelled = false
    let settled = false
    let unlisten: (() => void) | undefined
    const early: OrchestratorActivityItem[][] = []
    const merge = (
      batches: readonly (readonly OrchestratorActivityItem[])[],
      available?: boolean,
    ) =>
      setState((prev) => {
        const byId = new Map(prev.jobId === jobId ? prev.byId : [])
        for (const batch of batches) for (const item of batch) byId.set(item.id, item)
        return { jobId, byId, available: available ?? true }
      })

    const listening = listenOrchestratorJobActivity((update) => {
      if (cancelled || update.jobId !== jobId || update.items.length === 0) return
      if (settled) merge([update.items])
      else early.push(update.items)
    })
      .then((off) => {
        if (cancelled) off()
        else unlisten = off
      })
      .catch(() => {
        if (!cancelled) merge([], false)
      })

    // Pushes that arrived while the buffer was being read are newer than it, so they go last.
    const settle = (buffer: readonly OrchestratorActivityItem[], available: boolean) => {
      if (cancelled) return
      settled = true
      merge([buffer, ...early], available)
      early.length = 0
    }
    void listening
      .then(() => (cancelled ? null : orchestratorJobActivity(jobId)))
      .then(
        (activity) => {
          if (activity) settle(activity.items, true)
        },
        () => settle([], false),
      )

    return () => {
      cancelled = true
      unlisten?.()
    }
  }, [jobId])

  const items = useMemo(
    () =>
      state.jobId === jobId
        ? [...state.byId.values()].sort((a, b) => a.seq - b.seq || a.at - b.at)
        : [],
    [state.byId, state.jobId, jobId],
  )
  return { items, available: state.jobId === jobId ? state.available : null }
}
