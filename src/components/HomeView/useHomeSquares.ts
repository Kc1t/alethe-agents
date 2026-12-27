import { type RefObject, useEffect } from 'react'

import { squareKey } from './homeSquares'
import {
  SQUARE_BEAT_JITTER_MS,
  SQUARE_BEAT_MS,
  SQUARE_EDGE_PX,
  SQUARE_LIT_SHARE,
  SQUARE_LOGO_SHARE,
  SQUARE_MIN_LIT_MS,
  SQUARE_PITCH_PX,
  SQUARE_RESUME_MS,
  SQUARE_SEED_AGE_MS,
  SQUARE_SIZE_PX,
} from './homeSquares.constants'

type Cell = { x: number; y: number; logo: string; el: HTMLElement; since: number }

const NEIGHBOURS = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
] as const

const HERO_SELECTOR = '[data-home-hero]'

function contentBounds(hero: HTMLElement): DOMRect | null {
  const rects = Array.from(hero.children, (child) => child.getBoundingClientRect()).filter(
    (rect) => rect.width > 0 && rect.height > 0,
  )
  if (rects.length === 0) return null
  const left = Math.min(...rects.map((rect) => rect.left))
  const top = Math.min(...rects.map((rect) => rect.top))
  const right = Math.max(...rects.map((rect) => rect.right))
  const bottom = Math.max(...rects.map((rect) => rect.bottom))
  return new DOMRect(left, top, right - left, bottom - top)
}

export function useHomeSquares(
  rootRef: RefObject<HTMLDivElement | null>,
  reducedMotion: boolean,
): void {
  useEffect(() => {
    const root = rootRef.current
    const box = root?.parentElement
    const hero = box?.parentElement?.querySelector<HTMLElement>(HERO_SELECTOR)
    if (!root || !box || !hero) return

    const cells: Cell[] = Array.from(root.children, (child) => {
      const el = child as HTMLElement
      return {
        x: Number(el.dataset.x),
        y: Number(el.dataset.y),
        logo: el.dataset.logo ?? '',
        el,
        since: 0,
      }
    })
    const grid = new Map(cells.map((cell) => [squareKey(cell.x, cell.y), cell]))
    const isOn = (cell: Cell) => cell.el.hasAttribute('data-on')
    const around = (cell: Cell) =>
      NEIGHBOURS.flatMap(([dx, dy]) => grid.get(squareKey(cell.x + dx, cell.y + dy)) ?? [])
    let room: Cell[] = []

    const turnOff = (cell: Cell) => {
      cell.el.removeAttribute('data-on')
      cell.el.removeAttribute('data-logo-shown')
    }
    const turnOn = (cell: Cell, since: number) => {
      const repeated = room.some(
        (other) =>
          other !== cell &&
          other.logo === cell.logo &&
          other.x < 0 === cell.x < 0 &&
          (other.el.hasAttribute('data-logo-shown') || other.el.dataset.light === 'hot'),
      )
      cell.since = since
      cell.el.toggleAttribute('data-logo-shown', !repeated && Math.random() < SQUARE_LOGO_SHARE)
      cell.el.setAttribute('data-on', '')
    }
    const freeCell = () => {
      const free = room.filter((cell) => !isOn(cell) && around(cell).filter(isOn).length < 2)
      return free[Math.floor(Math.random() * free.length)]
    }
    const target = () => Math.round(room.length * SQUARE_LIT_SHARE)

    const measure = () => {
      const area = box.getBoundingClientRect()
      const content = contentBounds(hero)
      const floor = Math.min(area.height, hero.getBoundingClientRect().bottom - area.top)
      const originLeft = root.offsetLeft
      const originTop = root.offsetTop
      const next: Cell[] = []
      for (const cell of cells) {
        // The grid uses fixed CSS dimensions. Do not force layout after each attribute write.
        const left = originLeft + cell.x * SQUARE_PITCH_PX
        const top = originTop + cell.y * SQUARE_PITCH_PX
        const right = left + SQUARE_SIZE_PX
        const bottom = top + SQUARE_SIZE_PX
        const beside =
          !content ||
          right < content.left - area.left - SQUARE_EDGE_PX ||
          left > content.right - area.left + SQUARE_EDGE_PX
        const behind =
          !beside &&
          content !== null &&
          bottom > content.top - area.top - SQUARE_EDGE_PX &&
          top < content.bottom - area.top + SQUARE_EDGE_PX
        const visible =
          left >= SQUARE_EDGE_PX &&
          right <= area.width - SQUARE_EDGE_PX &&
          bottom <= floor - SQUARE_EDGE_PX
        cell.el.toggleAttribute('data-behind', behind)
        if (visible && beside) next.push(cell)
        else if (isOn(cell)) turnOff(cell)
      }
      room = next
    }
    const seed = () => {
      const now = performance.now()
      while (room.filter(isOn).length < target()) {
        const cell = freeCell()
        if (!cell) break
        turnOn(cell, now - Math.random() * SQUARE_SEED_AGE_MS)
      }
    }

    const resize = new ResizeObserver(() => {
      measure()
      seed()
    })
    resize.observe(box)
    resize.observe(hero)

    let timer = 0
    let onScreen = true
    const beat = () => {
      const now = performance.now()
      const on = room.filter(isOn)
      if (on.length >= target()) {
        const oldest = on
          .filter((cell) => now - cell.since > SQUARE_MIN_LIT_MS)
          .sort((a, b) => a.since - b.since)[0]
        if (oldest) turnOff(oldest)
      }
      if (on.length <= target()) {
        const cell = freeCell()
        if (cell) turnOn(cell, now)
      }
      timer = window.setTimeout(beat, SQUARE_BEAT_MS + Math.random() * SQUARE_BEAT_JITTER_MS)
    }
    const visibility = new IntersectionObserver(([entry]) => {
      onScreen = entry?.isIntersecting ?? false
      window.clearTimeout(timer)
      if (onScreen && !reducedMotion) timer = window.setTimeout(beat, SQUARE_RESUME_MS)
    })
    visibility.observe(box)

    let lit: Cell[] = []
    const light = (cell?: Cell) => {
      if (cell && lit[0] === cell) return
      for (const other of lit) delete other.el.dataset.light
      lit = cell ? [cell, ...around(cell)] : []
      lit.forEach((other, index) => {
        other.el.dataset.light = index === 0 ? 'hot' : 'near'
      })
    }
    let pointerFrame = 0
    let pointer: { x: number; y: number } | null = null
    const updatePointer = () => {
      pointerFrame = 0
      if (!pointer || !onScreen) return
      const area = box.getBoundingClientRect()
      const inside =
        pointer.x >= area.left &&
        pointer.x <= area.right &&
        pointer.y >= area.top &&
        pointer.y <= area.bottom
      if (!inside) {
        light()
        return
      }
      const origin = root.getBoundingClientRect()
      const x = Math.floor((pointer.x - origin.left) / SQUARE_PITCH_PX)
      const y = Math.floor((pointer.y - origin.top) / SQUARE_PITCH_PX)
      light(grid.get(squareKey(x, y)))
    }
    const move = (event: PointerEvent) => {
      if (event.pointerType !== 'mouse' || !onScreen) return
      pointer = { x: event.clientX, y: event.clientY }
      if (!pointerFrame) pointerFrame = window.requestAnimationFrame(updatePointer)
    }
    const leave = () => {
      pointer = null
      light()
    }
    window.addEventListener('pointermove', move, { passive: true })
    document.documentElement.addEventListener('pointerleave', leave)

    return () => {
      window.clearTimeout(timer)
      window.cancelAnimationFrame(pointerFrame)
      resize.disconnect()
      visibility.disconnect()
      window.removeEventListener('pointermove', move)
      document.documentElement.removeEventListener('pointerleave', leave)
    }
  }, [rootRef, reducedMotion])
}
