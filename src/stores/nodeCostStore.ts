import { useEffect, useRef } from 'react'
import { create } from 'zustand'

import { startVisibleInterval } from '../hooks/usePolling'
import { COST_POLL_MS, COST_SETTLE_MS } from '../lib/agents/agentCanvasConfig'
import { getTranscriptCost, type SessionCost } from '../lib/tauri'

type NodeLike = {
  id: string
  transcriptPath: string | null
  sourceAgent?: string
  /** A node that is not running and has an end time stops being polled once its cost settles. */
  status?: string
  endedAt?: number | null
}

/** Finished nodes whose cost was read after they settled; their transcripts no longer change. */
const settledNodeIds = new Set<string>()

function hasSettled(node: NodeLike, now: number): boolean {
  if (node.status === undefined || node.status === 'running' || node.endedAt == null) return false
  return now - node.endedAt >= COST_SETTLE_MS
}

type NodeCostState = {
  byNodeId: Record<string, SessionCost>

  refresh: (nodes: NodeLike[]) => Promise<void>
  forget: (nodeIds: readonly string[]) => void
  clear: () => void
}

export const useNodeCostStore = create<NodeCostState>((set) => ({
  byNodeId: {},

  refresh: async (nodes) => {
    const targets = nodes.filter(
      (n): n is { id: string; transcriptPath: string; sourceAgent?: string } =>
        Boolean(n.transcriptPath),
    )
    if (targets.length === 0) return

    const results = await Promise.all(
      targets.map(async (n) => {
        try {
          const cost = await getTranscriptCost(n.transcriptPath, n.sourceAgent)
          return [n.id, cost] as const
        } catch {
          return null
        }
      }),
    )

    set((state) => {
      let next: Record<string, SessionCost> | null = null
      for (const r of results) {
        if (!r) continue
        const [id, cost] = r
        const previous = state.byNodeId[id]
        if (
          previous &&
          previous.total_tokens === cost.total_tokens &&
          previous.cost_usd === cost.cost_usd
        ) {
          continue
        }
        next ??= { ...state.byNodeId }
        next[id] = cost
      }
      return next ? { byNodeId: next } : state
    })
  },

  forget: (nodeIds) => {
    for (const id of nodeIds) settledNodeIds.delete(id)
    set((state) => {
      if (!nodeIds.some((id) => id in state.byNodeId)) return state
      const next = { ...state.byNodeId }
      for (const id of nodeIds) delete next[id]
      return { byNodeId: next }
    })
  },

  clear: () => {
    settledNodeIds.clear()
    set({ byNodeId: {} })
  },
}))

const pollerNodes = new Map<number, readonly NodeLike[]>()
let nextPollerId = 0
let polledPathsKey = ''
let stopCostPolling: (() => void) | null = null

function polledNodes(): NodeLike[] {
  const byId = new Map<string, NodeLike>()
  for (const nodes of pollerNodes.values()) {
    for (const node of nodes) {
      // A teammate that starts another turn runs again, so its cost moves again.
      if (node.status === 'running') settledNodeIds.delete(node.id)
      if (node.transcriptPath && !settledNodeIds.has(node.id)) byId.set(node.id, node)
    }
  }
  return [...byId.values()]
}

/** Stops polling the nodes of `polled` that had settled before this read; true when any did. */
function settleFinished(polled: readonly NodeLike[], readAt: number): boolean {
  let settled = false
  for (const node of polled) {
    if (!hasSettled(node, readAt)) continue
    settledNodeIds.add(node.id)
    settled = true
  }
  return settled
}

function syncCostPolling() {
  const nodes = polledNodes()
  const key = [...new Set(nodes.map((node) => node.transcriptPath))].sort().join('\n')
  if (key === polledPathsKey) return
  polledPathsKey = key
  stopCostPolling?.()
  stopCostPolling = null
  if (!key) return
  const tick = () => {
    const polled = polledNodes()
    const readAt = Date.now()
    void useNodeCostStore
      .getState()
      .refresh(polled)
      .then(() => {
        if (settleFinished(polled, readAt)) syncCostPolling()
      })
  }
  tick()
  stopCostPolling = startVisibleInterval(tick, COST_POLL_MS)
}

export function retainNodeCostPolling(): {
  update: (nodes: readonly NodeLike[]) => void
  release: () => void
} {
  const id = nextPollerId++
  pollerNodes.set(id, [])
  return {
    update: (nodes) => {
      if (!pollerNodes.has(id)) return
      pollerNodes.set(id, nodes)
      syncCostPolling()
    },
    release: () => {
      if (!pollerNodes.delete(id)) return
      syncCostPolling()
    },
  }
}

export function useNodeCostPolling(nodes: readonly NodeLike[]): void {
  const poller = useRef<ReturnType<typeof retainNodeCostPolling> | null>(null)
  useEffect(() => {
    const retained = retainNodeCostPolling()
    poller.current = retained
    return () => {
      retained.release()
      poller.current = null
    }
  }, [])
  useEffect(() => poller.current?.update(nodes), [nodes])
}

export function selectNodeCostTotals(byNodeId: Record<string, SessionCost>): {
  costUsd: number
  totalTokens: number
} {
  let costUsd = 0
  let totalTokens = 0
  for (const cost of Object.values(byNodeId)) {
    totalTokens += cost.total_tokens
    if (cost.cost_usd != null) costUsd += cost.cost_usd
  }
  return { costUsd, totalTokens }
}
