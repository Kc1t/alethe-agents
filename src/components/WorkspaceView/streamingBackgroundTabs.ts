import { useEffect, useMemo, useRef, useState } from 'react'

import type { WorkspaceContainer } from '../../lib/types'

/** This many of the most recent hidden tabs keep receiving their PTYs' output. */
export const MAX_STREAMING_BACKGROUND_TABS = 2
/**
 * How long a hidden tab keeps streaming. After this it is treated like any older hidden tab: its
 * output waits in the backend, and five minutes later its terminal buffers are freed and rebuilt
 * from the replay when the tab comes back.
 */
export const BACKGROUND_STREAM_MS = 5 * 60_000

export type StreamingSurface = {
  tabId: string | null
  active: boolean
  containers: readonly Pick<WorkspaceContainer, 'collapsed' | 'paneIds'>[]
}

/** Hidden tabs that still stream at `now`, most recent first. */
export function streamingBackgroundSurfaces<T extends StreamingSurface>(
  surfaces: readonly T[],
  hiddenSince: ReadonlyMap<string, number>,
  now: number,
): T[] {
  return surfaces
    .filter((surface) => !surface.active)
    .slice(0, MAX_STREAMING_BACKGROUND_TABS)
    .filter((surface) => {
      const since = surface.tabId === null ? undefined : hiddenSince.get(surface.tabId)
      return since === undefined || now - since < BACKGROUND_STREAM_MS
    })
}

/** Panes of the hidden tabs that still stream; they keep their output live while off screen. */
export function useKeptAlivePaneIds(surfaces: readonly StreamingSurface[]): string[] {
  const hiddenSince = useRef(new Map<string, number>())
  const [now, setNow] = useState(() => Date.now())

  useEffect(() => {
    const since = hiddenSince.current
    const current = Date.now()
    const hidden = new Set<string>()
    for (const surface of surfaces) {
      if (surface.active || surface.tabId === null) continue
      hidden.add(surface.tabId)
      // A tab seen hidden for the first time starts its five minutes now.
      if (!since.has(surface.tabId)) since.set(surface.tabId, current)
    }
    for (const id of since.keys()) if (!hidden.has(id)) since.delete(id)

    // Wake up when the next streaming tab runs out of time, so it stops streaming then.
    const ends = streamingBackgroundSurfaces(surfaces, since, current).map((surface) => {
      const start = surface.tabId === null ? undefined : since.get(surface.tabId)
      return (start ?? current) + BACKGROUND_STREAM_MS
    })
    if (ends.length === 0) return
    const timer = setTimeout(() => setNow(Date.now()), Math.max(0, Math.min(...ends) - current))
    return () => clearTimeout(timer)
  }, [surfaces, now])

  return useMemo(
    () =>
      streamingBackgroundSurfaces(surfaces, hiddenSince.current, now).flatMap((surface) =>
        surface.containers.filter((c) => !c.collapsed).flatMap((c) => c.paneIds),
      ),
    [surfaces, now],
  )
}
