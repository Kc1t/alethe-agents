import { useEffect, useRef } from 'react'
import { create } from 'zustand'

import { startVisibleInterval } from '../hooks/usePolling'
import { COST_POLL_MS } from '../lib/agentCanvasConfig'
import { getTranscriptCost, type SessionCost } from '../lib/tauri'

type NodeLike = { id: string; transcriptPath: string | null; sourceAgent?: string }

type NodeCostState = {
  byNodeId: Record<string, SessionCost>

  refresh: (nodes: NodeLike[]) => Promise<void>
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

  clear: () => set({ byNodeId: {} }),
}))

const pollerNodes = new Map<number, readonly NodeLike[]>()
let nextPollerId = 0
let polledPathsKey = ''
let stopCostPolling: (() => void) | null = null

function polledNodes(): NodeLike[] {
  const byId = new Map<string, NodeLike>()
  for (const nodes of pollerNodes.values()) {
    for (const node of nodes) if (node.transcriptPath) byId.set(node.id, node)
  }
  return [...byId.values()]
}

function syncCostPolling() {
  const nodes = polledNodes()
  const key = [...new Set(nodes.map((node) => node.transcriptPath))].sort().join('\n')
  if (key === polledPathsKey) return
  polledPathsKey = key
  stopCostPolling?.()
  stopCostPolling = null
  if (!key) return
  const tick = () => void useNodeCostStore.getState().refresh(polledNodes())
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
