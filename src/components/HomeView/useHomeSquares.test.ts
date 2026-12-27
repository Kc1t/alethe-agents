import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

import { homeSquares } from './homeSquares'
import { useHomeSquares } from './useHomeSquares'

let resize: () => void

beforeEach(() => {
  vi.useFakeTimers()
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(callback: () => void) {
        resize = callback
      }
      observe() {}
      disconnect() {}
    },
  )
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      observe() {}
      disconnect() {}
    },
  )
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

function backdrop() {
  const page = document.createElement('div')
  const box = document.createElement('div')
  const hero = document.createElement('div')
  hero.dataset.homeHero = ''
  hero.getBoundingClientRect = () => new DOMRect(0, 0, 1200, 500)
  const content = document.createElement('div')
  content.getBoundingClientRect = () => new DOMRect(400, 0, 400, 400)
  hero.append(content)
  const root = document.createElement('div')
  box.getBoundingClientRect = vi.fn(() => new DOMRect(0, 0, 1200, 600))
  root.getBoundingClientRect = vi.fn(() => new DOMRect(600, 10, 0, 0))
  Object.defineProperty(root, 'offsetLeft', { get: () => 600 })
  Object.defineProperty(root, 'offsetTop', { get: () => 10 })
  const geometryRead = vi.fn(() => 0)
  for (const cell of homeSquares()) {
    const element = document.createElement('span')
    Object.assign(element.dataset, { x: String(cell.x), y: String(cell.y), logo: cell.logo })
    for (const key of ['offsetLeft', 'offsetTop', 'offsetWidth', 'offsetHeight']) {
      Object.defineProperty(element, key, { get: geometryRead })
    }
    root.append(element)
  }
  box.append(root)
  page.append(box, hero)
  return { root, box, geometryRead }
}

it('places and seeds the grid without measuring individual cells after style writes', () => {
  const { root, geometryRead } = backdrop()
  renderHook(() => useHomeSquares({ current: root }, true))
  act(() => resize())
  expect(geometryRead).not.toHaveBeenCalled()
  expect(root.querySelector('[data-x="0"][data-y="0"]')).toHaveAttribute('data-behind')
  expect(root.querySelector('[data-x="-6"][data-y="0"]')).not.toHaveAttribute('data-behind')
  expect(root.querySelectorAll('[data-on]').length).toBeGreaterThan(0)
  expect(root.querySelector('[data-x="12"][data-y="0"]')).not.toHaveAttribute('data-on')
})

it('coalesces mouse events into one measurement and cancels the frame on unmount', () => {
  const { root, box } = backdrop()
  const { unmount } = renderHook(() => useHomeSquares({ current: root }, true))
  const move = () => {
    const event = new MouseEvent('pointermove', { clientX: 620, clientY: 30 })
    Object.defineProperty(event, 'pointerType', { value: 'mouse' })
    window.dispatchEvent(event)
  }
  for (let index = 0; index < 30; index++) move()
  expect(box.getBoundingClientRect).not.toHaveBeenCalled()
  act(() => vi.advanceTimersByTime(20))
  expect(box.getBoundingClientRect).toHaveBeenCalledTimes(1)
  expect(root.querySelector('[data-x="0"][data-y="0"]')).toHaveAttribute('data-light', 'hot')
  move()
  unmount()
  act(() => vi.advanceTimersByTime(20))
  expect(box.getBoundingClientRect).toHaveBeenCalledTimes(1)
})
