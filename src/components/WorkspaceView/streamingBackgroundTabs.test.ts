import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import {
  BACKGROUND_STREAM_MS,
  streamingBackgroundSurfaces,
  type StreamingSurface,
  useKeptAlivePaneIds,
} from './streamingBackgroundTabs'

const surface = (tabId: string, active = false, paneIds = [`${tabId}-pane`]): StreamingSurface => ({
  tabId,
  active,
  containers: [{ collapsed: false, paneIds }],
})

describe('streamingBackgroundSurfaces', () => {
  it('keeps the two most recent hidden tabs while they are fresh', () => {
    const surfaces = [surface('a', true), surface('b'), surface('c'), surface('d')]
    const ids = streamingBackgroundSurfaces(surfaces, new Map(), 0).map((s) => s.tabId)
    expect(ids).toEqual(['b', 'c'])
  })

  it('drops a hidden tab once it has been hidden long enough', () => {
    const surfaces = [surface('a', true), surface('b'), surface('c')]
    const since = new Map([
      ['b', 0],
      ['c', 1000],
    ])
    const ids = streamingBackgroundSurfaces(surfaces, since, BACKGROUND_STREAM_MS + 500)
    expect(ids.map((s) => s.tabId)).toEqual(['c'])
  })
})

describe('useKeptAlivePaneIds', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  it('stops streaming a tab five minutes after it was left', () => {
    const { result, rerender } = renderHook(
      ({ surfaces }: { surfaces: StreamingSurface[] }) => useKeptAlivePaneIds(surfaces),
      { initialProps: { surfaces: [surface('a', true)] } },
    )
    expect(result.current).toEqual([])
    rerender({ surfaces: [surface('b', true), surface('a')] })
    expect(result.current).toEqual(['a-pane'])
    act(() => vi.advanceTimersByTime(BACKGROUND_STREAM_MS - 1))
    expect(result.current).toEqual(['a-pane'])
    act(() => vi.advanceTimersByTime(1))
    expect(result.current).toEqual([])
  })

  it('starts the five minutes for a tab already hidden when first seen', () => {
    const { result } = renderHook(() => useKeptAlivePaneIds([surface('b', true), surface('a')]))
    expect(result.current).toEqual(['a-pane'])
    act(() => vi.advanceTimersByTime(BACKGROUND_STREAM_MS))
    expect(result.current).toEqual([])
  })

  it('streams a tab again when it is left a second time', () => {
    const { result, rerender } = renderHook(
      ({ surfaces }: { surfaces: StreamingSurface[] }) => useKeptAlivePaneIds(surfaces),
      { initialProps: { surfaces: [surface('b', true), surface('a')] } },
    )
    rerender({ surfaces: [surface('a', true), surface('b')] })
    act(() => vi.advanceTimersByTime(BACKGROUND_STREAM_MS))
    expect(result.current).toEqual([])
    rerender({ surfaces: [surface('b', true), surface('a')] })
    expect(result.current).toEqual(['a-pane'])
  })
})
