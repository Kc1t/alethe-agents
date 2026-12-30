import type React from 'react'
import { useEffect, useRef } from 'react'

import {
  expandCell,
  fillFreeSpace,
  freeSpanFor,
  GRID_RESIZING_ATTRIBUTE,
  type GridEdge,
  gridTrackStyle,
} from '../lib/layout/gridLayout'
import type { GridLayout } from '../lib/types'

export type GridCellDragOptions = {
  cellId: string
  childIds: string[]
  layout: GridLayout | null
  onUpdate: (layout: GridLayout) => void
}

const MIN_FR = 0.1

/** What one drag does on each frame, on release, and when it is dropped without a release. */
type DragMode = {
  preview: (position: number) => unknown
  commit: (position: number) => void
  revert: () => void
}

type TrackGeometry = { sizes: number[]; gap: number; offset: number; extent: number }

function trackGeometry(gridEl: HTMLElement, horizontal: boolean): TrackGeometry {
  const computed = getComputedStyle(gridEl)
  const raw = horizontal ? computed.gridTemplateColumns : computed.gridTemplateRows
  const sizes = raw
    .split(' ')
    .map((part) => Number.parseFloat(part))
    .filter((value) => Number.isFinite(value))
  const gap = Number.parseFloat(horizontal ? computed.columnGap : computed.rowGap) || 0
  const offset = Number.parseFloat(horizontal ? computed.paddingLeft : computed.paddingTop) || 0
  const extent = sizes.reduce((a, b) => a + b, 0)
  return { sizes, gap, offset, extent }
}

/** 1-based track index under `position`, measured from the grid's border box. */
function trackAt({ sizes, gap, offset }: TrackGeometry, position: number): number {
  let acc = offset
  for (let i = 0; i < sizes.length; i++) {
    acc += sizes[i] + (i < sizes.length - 1 ? gap : 0)
    if (position <= acc) return i + 1
  }
  return sizes.length
}

function closestGrid(node: HTMLElement | null): HTMLElement | null {
  let current = node?.parentElement ?? null
  while (current && getComputedStyle(current).display !== 'grid') {
    current = current.parentElement
  }
  return current
}

/**
 * Edge dragging for a cell of a `GridLayout`.
 *
 * When there is free space past the edge — or the cell spans more than one slot — the drag
 * snaps the span cell by cell, so a pane can swallow the empty area next to it. Otherwise it
 * falls back to shifting `fr` between the two neighbouring tracks, which is the classic
 * splitter behaviour.
 */
export function useGridCellDrag({ cellId, childIds, layout, onUpdate }: GridCellDragOptions) {
  const stateRef = useRef({ layout, childIds, onUpdate })
  useEffect(() => {
    stateRef.current = { layout, childIds, onUpdate }
  })
  const abortDragRef = useRef<(() => void) | null>(null)
  useEffect(() => () => abortDragRef.current?.(), [])

  const canDrag = (edge: GridEdge) => {
    if (!layout?.cells[cellId]) return false
    const horizontal = edge === 'left' || edge === 'right'
    const cell = layout.cells[cellId]
    if (freeSpanFor(layout, childIds, cellId, edge) > 0) return true
    if ((horizontal ? cell.colSpan : cell.rowSpan) > 1) return true
    const growIdx =
      edge === 'right'
        ? cell.col + cell.colSpan - 2
        : edge === 'left'
          ? cell.col - 2
          : edge === 'bottom'
            ? cell.row + cell.rowSpan - 2
            : cell.row - 2
    const count = horizontal ? layout.cols : layout.rows
    return growIdx >= 0 && growIdx + 1 < count
  }

  const onPointerDown = (edge: GridEdge) => (event: React.PointerEvent) => {
    if (event.button !== 0) return
    const current = stateRef.current.layout
    const cell = current?.cells[cellId]
    if (!current || !cell) return
    event.preventDefault()
    event.stopPropagation()

    const handle = event.currentTarget as HTMLElement
    const gridEl = closestGrid(handle)
    if (!gridEl) return

    const horizontal = edge === 'left' || edge === 'right'
    const spanMode =
      freeSpanFor(current, stateRef.current.childIds, cellId, edge) > 0 ||
      (horizontal ? cell.colSpan : cell.rowSpan) > 1
    const start = horizontal ? event.clientX : event.clientY

    const snapSpan = (position: number) => {
      const live = stateRef.current.layout
      const liveCell = live?.cells[cellId]
      if (!live || !liveCell) return
      const rect = gridEl.getBoundingClientRect()
      const geometry = trackGeometry(gridEl, horizontal)
      if (!geometry.sizes.length) return
      const track = trackAt(geometry, position - (horizontal ? rect.left : rect.top))
      const steps =
        edge === 'right'
          ? track - (liveCell.col + liveCell.colSpan - 1)
          : edge === 'bottom'
            ? track - (liveCell.row + liveCell.rowSpan - 1)
            : edge === 'left'
              ? liveCell.col - track
              : liveCell.row - track
      if (!steps) return
      const next = expandCell(live, stateRef.current.childIds, cellId, edge, steps)
      if (next !== live) stateRef.current.onUpdate(next)
    }

    const trackMode = (): DragMode | null => {
      const growIdx =
        edge === 'right'
          ? cell.col + cell.colSpan - 2
          : edge === 'left'
            ? cell.col - 2
            : edge === 'bottom'
              ? cell.row + cell.rowSpan - 2
              : cell.row - 2
      const shrinkIdx = growIdx + 1
      const count = horizontal ? current.cols : current.rows
      const { extent } = trackGeometry(gridEl, horizontal)
      if (growIdx < 0 || shrinkIdx >= count || !extent) return null
      const stored = horizontal ? current.colSizes : current.rowSizes
      const initial = (stored && stored.length === count ? stored : Array(count).fill(1)).slice()
      const total = initial.reduce((a, b) => a + b, 0)
      const combined = initial[growIdx] + initial[shrinkIdx]
      const property = horizontal ? 'gridTemplateColumns' : 'gridTemplateRows'
      const initialTemplate = gridEl.style[property]
      let previewed: string | null = null

      const layoutAt = (position: number): GridLayout | null => {
        const live = stateRef.current.layout
        // A pane added or removed mid-drag makes the sizes captured at the start stale.
        if (!live || (horizontal ? live.cols : live.rows) !== count) return null
        const deltaFr = ((position - start) * total) / extent
        const grown = Math.max(MIN_FR, Math.min(combined - MIN_FR, initial[growIdx] + deltaFr))
        const sizes = initial.slice()
        sizes[growIdx] = grown
        sizes[shrinkIdx] = combined - grown
        return horizontal ? { ...live, colSizes: sizes } : { ...live, rowSizes: sizes }
      }
      const revert = () => {
        // Anything else in the style is what React rendered meanwhile.
        if (previewed !== null && gridEl.style[property] === previewed)
          gridEl.style[property] = initialTemplate
      }
      const preview = (position: number): GridLayout | null => {
        const next = layoutAt(position)
        if (!next) return null
        gridEl.style[property] = String(gridTrackStyle(next)[property])
        previewed = gridEl.style[property]
        return next
      }
      return {
        preview,
        commit: (position) => {
          // Back at the initial sizes React has nothing to update, so the style is ours to set.
          const next = preview(position)
          if (next) stateRef.current.onUpdate(next)
          else revert()
        },
        revert,
      }
    }

    const mode = spanMode
      ? { preview: snapSpan, commit: snapSpan, revert: () => undefined }
      : trackMode()
    if (!mode) return

    let position = start
    let moved = false
    let frame: number | null = null
    const onMove = (moveEvent: PointerEvent) => {
      if (moveEvent.pointerId !== event.pointerId) return
      position = horizontal ? moveEvent.clientX : moveEvent.clientY
      moved ||= position !== start
      if (!moved || frame !== null) return
      frame = window.requestAnimationFrame(() => {
        frame = null
        mode.preview(position)
      })
    }
    const stop = () => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      window.removeEventListener('pointercancel', onUp)
      window.removeEventListener('blur', finish)
      handle.removeEventListener('lostpointercapture', finish)
      if (frame !== null) window.cancelAnimationFrame(frame)
      gridEl.removeAttribute(GRID_RESIZING_ATTRIBUTE)
      if (handle.hasPointerCapture(event.pointerId)) handle.releasePointerCapture(event.pointerId)
      abortDragRef.current = null
    }
    const finish = () => {
      stop()
      if (moved) mode.commit(position)
    }
    const onUp = (upEvent: PointerEvent) => {
      if (upEvent.pointerId === event.pointerId) finish()
    }

    abortDragRef.current?.()
    abortDragRef.current = () => {
      stop()
      mode.revert()
    }
    handle.setPointerCapture(event.pointerId)
    gridEl.setAttribute(GRID_RESIZING_ATTRIBUTE, '')
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
    window.addEventListener('pointercancel', onUp)
    // Terminals wait for the attribute to go away, so a drag must end even without a pointerup.
    window.addEventListener('blur', finish)
    handle.addEventListener('lostpointercapture', finish)
  }

  const onDoubleClick = () => {
    const { layout: live, childIds: ids, onUpdate: update } = stateRef.current
    if (!live?.cells[cellId]) return
    const next = fillFreeSpace(live, ids, cellId)
    if (next !== live) update(next)
  }

  return { onPointerDown, onDoubleClick, canDrag }
}
