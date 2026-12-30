import { act, cleanup, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { GRID_RESIZING_ATTRIBUTE } from '../lib/layout/gridLayout'
import type { GridLayout } from '../lib/types'
import { useGridCellDrag } from './useGridCellDrag'

const POINTER_ID = 1
const FRAME_TIME = 16

function layout(cols = 2): GridLayout {
  return {
    cols,
    rows: 1,
    cells: {
      a: { col: 1, row: 1, colSpan: 1, rowSpan: 1 },
      ...(cols === 2 ? { b: { col: 2, row: 1, colSpan: 1, rowSpan: 1 } } : {}),
    },
    colSizes: Array.from({ length: cols }, () => 1),
  }
}

function setup(initialLayout = layout()) {
  const grid = document.createElement('div')
  grid.style.display = 'grid'
  grid.style.gridTemplateColumns = Array.from({ length: initialLayout.cols }, () => '100px').join(
    ' ',
  )
  grid.style.gridTemplateRows = '100px'
  grid.getBoundingClientRect = () =>
    ({ left: 0, top: 0, right: 300, bottom: 100, width: 300, height: 100 }) as DOMRect
  const handle = document.createElement('div')
  grid.append(handle)
  document.body.append(grid)
  const capture = vi.fn()
  const release = vi.fn()
  Object.defineProperty(handle, 'setPointerCapture', { value: capture })
  Object.defineProperty(handle, 'releasePointerCapture', { value: release })
  Object.defineProperty(handle, 'hasPointerCapture', { value: () => true })
  const onUpdate = vi.fn()
  const hook = renderHook(
    (current) =>
      useGridCellDrag({
        cellId: 'a',
        childIds: initialLayout.cols === 2 ? ['a', 'b'] : ['a'],
        layout: current,
        onUpdate,
      }),
    { initialProps: initialLayout },
  )
  return { ...hook, grid, handle, onUpdate, release }
}

function pointer(type: string, clientX: number): void {
  const event = new Event(type)
  Object.defineProperties(event, {
    pointerId: { value: POINTER_ID },
    clientX: { value: clientX },
    clientY: { value: 0 },
  })
  window.dispatchEvent(event)
}

function press(result: { current: ReturnType<typeof useGridCellDrag> }, handle: HTMLElement): void {
  act(() =>
    result.current.onPointerDown('right')({
      currentTarget: handle,
      button: 0,
      pointerId: POINTER_ID,
      clientX: 100,
      clientY: 0,
      preventDefault: vi.fn(),
      stopPropagation: vi.fn(),
    } as never),
  )
}

let frames: Map<number, FrameRequestCallback>
let nextFrame: number

beforeEach(() => {
  frames = new Map()
  nextFrame = 0
  const requestFrame = (callback: FrameRequestCallback) => {
    nextFrame += 1
    frames.set(nextFrame, callback)
    return nextFrame
  }
  const cancelFrame = (id: number) => frames.delete(id)
  vi.stubGlobal('requestAnimationFrame', requestFrame)
  vi.stubGlobal('cancelAnimationFrame', cancelFrame)
  window.requestAnimationFrame = requestFrame
  window.cancelAnimationFrame = cancelFrame
})

afterEach(() => {
  cleanup()
  document.body.innerHTML = ''
  vi.unstubAllGlobals()
})

function flushFrame(): void {
  const pending = [...frames.values()]
  frames.clear()
  act(() => pending.forEach((callback) => callback(FRAME_TIME)))
}

describe('useGridCellDrag track shifting', () => {
  it('previews once per frame without updating until release', () => {
    const { result, grid, handle, onUpdate } = setup()
    press(result, handle)
    expect(grid.hasAttribute(GRID_RESIZING_ATTRIBUTE)).toBe(true)
    pointer('pointermove', 110)
    pointer('pointermove', 120)
    expect(frames.size).toBe(1)
    expect(onUpdate).not.toHaveBeenCalled()
    flushFrame()
    expect(grid.style.gridTemplateColumns).toBe('minmax(0, 1.2fr) minmax(0, 0.8fr)')
    expect(onUpdate).not.toHaveBeenCalled()
    pointer('pointerup', 120)
    expect(onUpdate).toHaveBeenCalledTimes(1)
    expect(onUpdate.mock.calls[0][0].colSizes).toEqual([1.2, 0.8])
    expect(grid.hasAttribute(GRID_RESIZING_ATTRIBUTE)).toBe(false)
  })

  it('flushes the final pointer position on release when no frame ran', () => {
    const { result, handle, onUpdate } = setup()
    press(result, handle)
    pointer('pointermove', 130)
    pointer('pointerup', 130)
    expect(onUpdate).toHaveBeenCalledTimes(1)
    expect(onUpdate.mock.calls[0][0].colSizes?.[0]).toBeCloseTo(1.3)
  })

  it('commits on pointercancel and clears the drag attribute', () => {
    const { result, grid, handle, onUpdate, release } = setup()
    press(result, handle)
    expect(grid.hasAttribute(GRID_RESIZING_ATTRIBUTE)).toBe(true)
    pointer('pointermove', 120)
    pointer('pointercancel', 120)
    expect(onUpdate).toHaveBeenCalledTimes(1)
    expect(grid.hasAttribute(GRID_RESIZING_ATTRIBUTE)).toBe(false)
    expect(release).toHaveBeenCalledWith(POINTER_ID)
  })

  it('does not commit when the pointer did not move', () => {
    const { result, handle, onUpdate } = setup()
    press(result, handle)
    pointer('pointerup', 100)
    expect(onUpdate).not.toHaveBeenCalled()
  })

  it('restores its own preview on unmount and preserves a later React style write', () => {
    const first = setup()
    press(first.result, first.handle)
    pointer('pointermove', 120)
    flushFrame()
    first.unmount()
    expect(first.grid.style.gridTemplateColumns).toBe('100px 100px')
    expect(first.grid.hasAttribute(GRID_RESIZING_ATTRIBUTE)).toBe(false)

    const second = setup()
    press(second.result, second.handle)
    pointer('pointermove', 120)
    flushFrame()
    second.grid.style.gridTemplateColumns = '70px 130px'
    second.unmount()
    expect(second.grid.style.gridTemplateColumns).toBe('70px 130px')
    expect(second.onUpdate).not.toHaveBeenCalled()
  })

  it('does not commit stale sizes after the track count changes', () => {
    const { result, rerender, handle, onUpdate } = setup()
    press(result, handle)
    pointer('pointermove', 120)
    rerender({ ...layout(3), cells: { a: { col: 1, row: 1, colSpan: 1, rowSpan: 1 } } })
    pointer('pointerup', 120)
    expect(onUpdate).not.toHaveBeenCalled()
  })

  it('drops the previous drag when a new one starts', () => {
    const { result, grid, handle, onUpdate } = setup()
    press(result, handle)
    pointer('pointermove', 120)
    flushFrame()
    press(result, handle)
    expect(grid.style.gridTemplateColumns).toBe('100px 100px')
    pointer('pointerup', 100)
    expect(onUpdate).not.toHaveBeenCalled()
  })

  it('follows the pointer back to where the drag started', () => {
    const { result, grid, handle, onUpdate } = setup()
    press(result, handle)
    pointer('pointermove', 120)
    flushFrame()
    pointer('pointermove', 100)
    flushFrame()
    expect(grid.style.gridTemplateColumns).toBe('minmax(0, 1fr) minmax(0, 1fr)')
    pointer('pointerup', 100)
    expect(onUpdate).toHaveBeenCalledTimes(1)
    expect(onUpdate.mock.calls[0][0].colSizes).toEqual([1, 1])
  })

  it('restores the initial sizes when released there before the next frame', () => {
    const { result, grid, handle } = setup()
    press(result, handle)
    pointer('pointermove', 120)
    flushFrame()
    pointer('pointermove', 100)
    pointer('pointerup', 100)
    expect(grid.style.gridTemplateColumns).toBe('minmax(0, 1fr) minmax(0, 1fr)')
  })

  it.each([
    ['the window loses focus', () => window.dispatchEvent(new Event('blur'))],
    [
      'the handle loses the pointer',
      (handle: HTMLElement) => handle.dispatchEvent(new Event('lostpointercapture')),
    ],
  ])('ends the drag when %s', (_label, interrupt) => {
    const { result, grid, handle, onUpdate } = setup()
    press(result, handle)
    pointer('pointermove', 120)
    interrupt(handle)
    expect(grid.hasAttribute(GRID_RESIZING_ATTRIBUTE)).toBe(false)
    pointer('pointermove', 150)
    expect(frames.size).toBe(0)
    expect(onUpdate).toHaveBeenCalledTimes(1)
  })

  it('snaps span mode at most once per frame and flushes the release position', () => {
    const spanLayout = layout(3)
    const { result, handle, onUpdate } = setup(spanLayout)
    press(result, handle)
    pointer('pointermove', 150)
    pointer('pointermove', 250)
    expect(onUpdate).not.toHaveBeenCalled()
    flushFrame()
    expect(onUpdate).toHaveBeenCalledTimes(1)
    expect(onUpdate.mock.calls[0][0].cells.a.colSpan).toBe(3)
    pointer('pointermove', 150)
    pointer('pointerup', 150)
    expect(onUpdate).toHaveBeenCalledTimes(2)
    expect(onUpdate.mock.calls[1][0].cells.a.colSpan).toBe(2)
  })
})
