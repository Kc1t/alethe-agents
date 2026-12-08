import { renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { SessionCost } from '../lib/tauri'

const getTranscriptCost = vi.fn<(path: string, agent?: string) => Promise<SessionCost>>()

vi.mock('../lib/tauri', () => ({
  getTranscriptCost: (path: string, agent?: string) => getTranscriptCost(path, agent),
}))

const { useNodeCostPolling, useNodeCostStore } = await import('./nodeCostStore')

const cost = (totalTokens: number, costUsd: number | null = null): SessionCost => ({
  session_id: 's',
  agent: 'claude',
  input: 0,
  output: 0,
  cache_read: 0,
  cache_write_5m: 0,
  cache_write_1h: 0,
  total_tokens: totalTokens,
  cost_usd: costUsd,
  model: null,
  by_model: [],
})

const setVisibility = (state: DocumentVisibilityState) => {
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => state })
  document.dispatchEvent(new Event('visibilitychange'))
}

beforeEach(() => {
  vi.useFakeTimers()
  getTranscriptCost.mockReset()
  getTranscriptCost.mockResolvedValue(cost(10, 0.5))
  useNodeCostStore.getState().clear()
})

afterEach(() => {
  setVisibility('visible')
  vi.useRealTimers()
})

describe('nodeCostStore refresh', () => {
  it('keeps the same state when no node total changed', async () => {
    const nodes = [{ id: 'a', transcriptPath: '/a.jsonl' }]
    await useNodeCostStore.getState().refresh(nodes)
    const before = useNodeCostStore.getState().byNodeId
    await useNodeCostStore.getState().refresh(nodes)
    expect(useNodeCostStore.getState().byNodeId).toBe(before)
  })

  it('replaces the state when a node total changed', async () => {
    const nodes = [{ id: 'a', transcriptPath: '/a.jsonl' }]
    await useNodeCostStore.getState().refresh(nodes)
    const before = useNodeCostStore.getState().byNodeId
    getTranscriptCost.mockResolvedValue(cost(20, 0.9))
    await useNodeCostStore.getState().refresh(nodes)
    expect(useNodeCostStore.getState().byNodeId).not.toBe(before)
    expect(useNodeCostStore.getState().byNodeId.a.total_tokens).toBe(20)
  })
})

describe('useNodeCostPolling', () => {
  it('polls each transcript once across consumers', () => {
    const nodes = [{ id: 'a', transcriptPath: '/a.jsonl' }]
    const first = renderHook(() => useNodeCostPolling(nodes))
    const second = renderHook(() => useNodeCostPolling([...nodes]))
    expect(getTranscriptCost).toHaveBeenCalledTimes(1)
    vi.advanceTimersByTime(4_000)
    expect(getTranscriptCost).toHaveBeenCalledTimes(2)
    first.unmount()
    vi.advanceTimersByTime(4_000)
    expect(getTranscriptCost).toHaveBeenCalledTimes(3)
    second.unmount()
    vi.advanceTimersByTime(8_000)
    expect(getTranscriptCost).toHaveBeenCalledTimes(3)
  })

  it('does not restart when only the node array identity changes', () => {
    const { rerender, unmount } = renderHook(
      ({ nodes }) => useNodeCostPolling(nodes),
      { initialProps: { nodes: [{ id: 'a', transcriptPath: '/a.jsonl' }] } },
    )
    rerender({ nodes: [{ id: 'a', transcriptPath: '/a.jsonl' }] })
    expect(getTranscriptCost).toHaveBeenCalledTimes(1)
    unmount()
  })

  it('pauses while the document is hidden', () => {
    const { unmount } = renderHook(() =>
      useNodeCostPolling([{ id: 'a', transcriptPath: '/a.jsonl' }]),
    )
    setVisibility('hidden')
    vi.advanceTimersByTime(12_000)
    expect(getTranscriptCost).toHaveBeenCalledTimes(1)
    setVisibility('visible')
    expect(getTranscriptCost).toHaveBeenCalledTimes(2)
    unmount()
  })

  it('stays idle without transcripts', () => {
    const { unmount } = renderHook(() => useNodeCostPolling([{ id: 'a', transcriptPath: null }]))
    vi.advanceTimersByTime(8_000)
    expect(getTranscriptCost).not.toHaveBeenCalled()
    unmount()
  })
})
