import {
  type CSSProperties,
  type KeyboardEvent,
  type MouseEvent,
  type PointerEvent,
  useCallback,
  useRef,
  useState,
} from 'react'

import { dropIndexFor, shiftForNeighbour } from '../../lib/workspace/workspaceTabOrder'

const DRAG_THRESHOLD_PX = 4
const SETTLE_MS = 140
/** The click that ends a drag fires right after pointerup, so the flag only needs to outlive it. */
const SUPPRESS_CLICK_MS = 0

type ReorderTab = { id: string; pinned?: boolean }
type Slot = { left: number; width: number }
type Drag = {
  id: string
  from: number
  to: number
  deltaX: number
  step: number
  slots: Slot[]
  settling: boolean
  dropped?: boolean
}

type TabReorderHandlers = {
  onPointerDown: (event: PointerEvent<HTMLElement>) => void
  onPointerMove: (event: PointerEvent<HTMLElement>) => void
  onPointerUp: () => void
  onPointerCancel: () => void
  onClickCapture: (event: MouseEvent<HTMLElement>) => void
  onKeyDown: (event: KeyboardEvent<HTMLElement>) => void
}

export type TabReorder = {
  /** The tab being dragged, or null when none is. */
  draggingId: string | null
  /** A ref callback that records the tab's node, to measure the slots when a drag starts. */
  register: (id: string) => (node: HTMLElement | null) => void
  handlers: (id: string) => TabReorderHandlers
  styleFor: (id: string, index: number) => CSSProperties | undefined
}

function prefersReducedMotion(): boolean {
  return window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false
}

/** Chrome-style drag and keyboard reordering for a horizontal tab strip. */
export function useTabReorder(
  tabs: readonly ReorderTab[],
  onMove: (tabId: string, toIndex: number) => void,
): TabReorder {
  const [drag, setDrag] = useState<Drag | null>(null)
  const nodes = useRef(new Map<string, HTMLElement>())
  const pending = useRef<{ id: string; startX: number } | null>(null)
  const suppressClick = useRef(false)

  const groupBounds = useCallback(
    (index: number): [number, number] => {
      const pinnedCount = tabs.filter((tab) => tab.pinned).length
      return tabs[index]?.pinned ? [0, pinnedCount - 1] : [pinnedCount, tabs.length - 1]
    },
    [tabs],
  )

  const register = useCallback(
    (id: string) => (node: HTMLElement | null) => {
      if (node) nodes.current.set(id, node)
      else nodes.current.delete(id)
    },
    [],
  )

  const startDrag = (id: string, event: PointerEvent<HTMLElement>): Drag | null => {
    const from = tabs.findIndex((tab) => tab.id === id)
    const slots = tabs.map((tab) => {
      const rect = nodes.current.get(tab.id)?.getBoundingClientRect()
      return { left: rect?.left ?? 0, width: rect?.width ?? 0 }
    })
    if (from === -1) return null
    const next = slots[from + 1] ?? slots[from - 1]
    const gap = next ? Math.abs(next.left - slots[from].left) - slots[from].width : 0
    event.currentTarget.setPointerCapture(event.pointerId)
    return { id, from, to: from, deltaX: 0, step: slots[from].width + gap, slots, settling: false }
  }

  const finish = (current: Drag) => {
    // Eat the click that ends this drag, and only that one: if none comes, the flag clears itself.
    suppressClick.current = true
    window.setTimeout(() => {
      suppressClick.current = false
    }, SUPPRESS_CLICK_MS)
    // The reorder and the transform reset land together with transitions off, so nothing slides back.
    const commit = () => {
      setDrag({ ...current, dropped: true })
      if (current.to !== current.from) onMove(current.id, current.to)
      requestAnimationFrame(() => requestAnimationFrame(() => setDrag(null)))
    }
    if (prefersReducedMotion()) {
      commit()
      return
    }
    const target = current.slots[current.to]
    const origin = current.slots[current.from]
    const landingLeft =
      current.to > current.from ? target.left + target.width - origin.width : target.left
    const slotOffset = landingLeft - origin.left
    setDrag({ ...current, deltaX: slotOffset, settling: true })
    window.setTimeout(commit, SETTLE_MS)
  }

  const handlers = (id: string): TabReorderHandlers => ({
    onPointerDown: (event: PointerEvent<HTMLElement>) => {
      // A new press starts a new gesture; a flag left by an earlier drag must not eat its click.
      suppressClick.current = false
      if (event.button !== 0 || drag) return
      if ((event.target as HTMLElement).closest('[data-tab-no-drag]')) return
      pending.current = { id, startX: event.clientX }
    },
    onPointerMove: (event: PointerEvent<HTMLElement>) => {
      const start = pending.current
      if (!start || start.id !== id || drag?.settling) return
      const deltaX = event.clientX - start.startX
      const current = drag ?? (Math.abs(deltaX) > DRAG_THRESHOLD_PX ? startDrag(id, event) : null)
      if (!current) return
      const [min, max] = groupBounds(current.from)
      const to = Math.min(Math.max(dropIndexFor(current.slots, current.from, deltaX), min), max)
      setDrag({ ...current, deltaX, to })
    },
    // Only the press that started the drag ends it; a quick press while the drop lands does not.
    onPointerUp: () => {
      const pressed = pending.current
      pending.current = null
      if (pressed && drag && !drag.settling) finish(drag)
    },
    onPointerCancel: () => {
      const pressed = pending.current
      pending.current = null
      if (pressed && drag && !drag.settling) setDrag(null)
    },
    onClickCapture: (event: MouseEvent<HTMLElement>) => {
      if (!suppressClick.current) return
      suppressClick.current = false
      event.preventDefault()
      event.stopPropagation()
    },
    onKeyDown: (event: KeyboardEvent<HTMLElement>) => {
      if (!event.ctrlKey || !event.shiftKey) return
      if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
      const index = tabs.findIndex((tab) => tab.id === id)
      event.preventDefault()
      onMove(id, index + (event.key === 'ArrowLeft' ? -1 : 1))
    },
  })

  const styleFor = (id: string, index: number): CSSProperties | undefined => {
    if (!drag) return undefined
    if (drag.dropped) return { transition: 'none' }
    if (id === drag.id) {
      return {
        transform: `translateX(${drag.deltaX}px)`,
        transition: drag.settling ? undefined : 'none',
        zIndex: 2,
      }
    }
    const shift = shiftForNeighbour(index, drag.from, drag.to, drag.step)
    return shift ? { transform: `translateX(${shift}px)` } : undefined
  }

  return { draggingId: drag && !drag.dropped ? drag.id : null, register, handlers, styleFor }
}
