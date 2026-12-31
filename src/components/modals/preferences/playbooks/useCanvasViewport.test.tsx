import { act, fireEvent, render, screen } from '@testing-library/react'
import { useRef, useState } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { zoomAt } from '../../../../lib/playbooks/graph'
import { type CanvasViewport, useCanvasViewport } from './useCanvasViewport'

type HarnessApi = CanvasViewport & { bump: () => void }

type RafQueue = {
  requestSpy: ReturnType<typeof vi.fn<(cb: FrameRequestCallback) => number>>
  cancelSpy: ReturnType<typeof vi.fn<(id: number) => void>>
  pendingIds: () => number[]
  runCallbacks: () => void
  flush: () => void
}

function installRafStub(): RafQueue {
  let nextId = 1
  const pending = new Map<number, FrameRequestCallback>()
  const requestSpy = vi.fn((cb: FrameRequestCallback): number => {
    const id = nextId++
    pending.set(id, cb)
    return id
  })
  const cancelSpy = vi.fn((id: number): void => {
    pending.delete(id)
  })
  vi.stubGlobal('requestAnimationFrame', requestSpy)
  vi.stubGlobal('cancelAnimationFrame', cancelSpy)
  const runCallbacks = () => {
    const callbacks = Array.from(pending.values())
    pending.clear()
    callbacks.forEach((callback) => callback(16))
  }
  return {
    requestSpy,
    cancelSpy,
    pendingIds: () => Array.from(pending.keys()),
    runCallbacks,
    flush: () => act(runCallbacks),
  }
}

function createHarness() {
  let renders = 0
  let api: HarnessApi | null = null

  function Harness() {
    renders += 1
    const svgRef = useRef<SVGSVGElement>(null)
    const viewport = useCanvasViewport(svgRef)
    const [, setTick] = useState(0)
    api = { ...viewport, bump: () => setTick((n) => n + 1) }
    return <svg ref={svgRef} data-testid="canvas" />
  }

  const utils = render(<Harness />)
  return {
    ...utils,
    svg: () => screen.getByTestId('canvas'),
    renders: () => renders,
    api: (): HarnessApi => {
      if (!api) throw new Error('Harness not mounted')
      return api
    },
  }
}

describe('useCanvasViewport', () => {
  let raf: RafQueue

  beforeEach(() => {
    raf = installRafStub()
    vi.spyOn(SVGElement.prototype, 'getBoundingClientRect').mockReturnValue({
      x: 0,
      y: 0,
      top: 0,
      left: 0,
      right: 800,
      bottom: 600,
      width: 800,
      height: 600,
      toJSON: () => ({}),
    })
  })

  afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  it('coalesces three wheel events into one frame, one extra render, and summed deltaY', () => {
    const h = createHarness()
    const initial = { k: 1, x: 10, y: 20 }
    act(() => h.api().show(initial))
    const rendersBeforeWheel = h.renders()

    fireEvent.wheel(h.svg(), { clientX: 200, clientY: 150, deltaY: -100 })
    fireEvent.wheel(h.svg(), { clientX: 200, clientY: 150, deltaY: -150 })
    fireEvent.wheel(h.svg(), { clientX: 200, clientY: 150, deltaY: -50 })

    expect(raf.requestSpy).toHaveBeenCalledTimes(1)
    expect(h.renders()).toBe(rendersBeforeWheel)

    raf.flush()

    expect(h.renders()).toBe(rendersBeforeWheel + 1)
    const expected = zoomAt(initial, 200, 150, initial.k * Math.exp(-(-100 + -150 + -50) * 0.0015))
    expect(h.api().view?.k).toBeCloseTo(expected.k, 6)
    expect(h.api().view?.x).toBeCloseTo(expected.x, 6)
    expect(h.api().view?.y).toBeCloseTo(expected.y, 6)
  })

  it('commits only the last panTo position in a frame and updates toWorld immediately', () => {
    const h = createHarness()
    act(() => h.api().show({ k: 2, x: 10, y: 20 }))
    const rendersBeforePan = h.renders()

    act(() => {
      h.api().panTo(30, 40)
      h.api().panTo(50, 60)
      h.api().panTo(100, 140)
    })

    expect(raf.requestSpy).toHaveBeenCalledTimes(1)
    expect(h.renders()).toBe(rendersBeforePan)
    expect(h.api().toWorld(200, 260)).toEqual([50, 60])

    raf.flush()

    expect(h.renders()).toBe(rendersBeforePan + 1)
    expect(h.api().view).toEqual({ k: 2, x: 100, y: 140 })
  })

  it('keeps a pending viewport change across an unrelated re-render', () => {
    const h = createHarness()
    act(() => h.api().show({ k: 1, x: 0, y: 0 }))

    act(() => h.api().panTo(80, 120))
    act(() => h.api().bump())

    expect(h.api().view).toEqual({ k: 1, x: 0, y: 0 })
    expect(h.api().latestView()).toEqual({ k: 1, x: 80, y: 120 })

    raf.flush()

    expect(h.api().view).toEqual({ k: 1, x: 80, y: 120 })
  })

  it('lets show() win over an older pending frame change', () => {
    const h = createHarness()
    act(() => h.api().show({ k: 1, x: 0, y: 0 }))

    act(() => h.api().panTo(50, 60))
    const forced = { k: 1.5, x: 200, y: 300 }
    act(() => h.api().show(forced))

    expect(h.api().view).toEqual(forced)
    expect(h.api().latestView()).toEqual(forced)

    raf.flush()

    expect(h.api().view).toEqual(forced)
    expect(h.api().latestView()).toEqual(forced)
  })

  it('has rendered the change by the time the frame callback returns', () => {
    const h = createHarness()
    act(() => h.api().show({ k: 1, x: 0, y: 0 }))
    act(() => h.api().panTo(50, 60))

    // act() would flush a late render too, so the callback runs outside it.
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', false)
    raf.runCallbacks()

    expect(h.api().view).toEqual({ k: 1, x: 50, y: 60 })
  })

  it('cancels a pending animation frame on unmount', () => {
    const h = createHarness()
    act(() => h.api().show({ k: 1, x: 0, y: 0 }))
    act(() => h.api().panTo(50, 60))

    const [pendingId] = raf.pendingIds()
    expect(pendingId).toBeDefined()

    h.unmount()

    expect(raf.cancelSpy).toHaveBeenCalledWith(pendingId)
    expect(raf.pendingIds()).toEqual([])
  })
})
