import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { useProjectsStore } from '../../stores/projectsStore'
import { BootScreen } from '.'
import { BOOT_MIN_VISIBLE_MS } from './bootScreen.constants'

describe('BootScreen', () => {
  beforeEach(() => {
    useProjectsStore.setState({ hydrated: false })
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('announces the start and stays up while the workspace loads', () => {
    render(<BootScreen />)
    const boot = screen.getByRole('status')
    expect(boot).not.toHaveAttribute('data-leaving')
    fireEvent.animationEnd(boot.firstElementChild!)
    expect(boot).toBeInTheDocument()
  })

  it('fills the window with squares, some carrying a logo', () => {
    render(<BootScreen />)
    const wave = screen.getByRole('status').firstElementChild!
    const squares = wave.children.length
    const logos = wave.querySelectorAll('svg, img').length
    expect(squares).toBeGreaterThan(20)
    expect(logos).toBeGreaterThan(0)
    expect(logos).toBeLessThan(squares)
  })

  it('stays up for a moment even when the workspace is ready at once', () => {
    useProjectsStore.setState({ hydrated: true })
    render(<BootScreen />)
    const boot = screen.getByRole('status')
    expect(boot).not.toHaveAttribute('data-leaving')
    act(() => vi.advanceTimersByTime(BOOT_MIN_VISIBLE_MS))
    expect(boot).toHaveAttribute('data-leaving')
  })

  it('fades out over the app and then leaves the page', () => {
    const { container } = render(<BootScreen />)
    act(() => vi.advanceTimersByTime(BOOT_MIN_VISIBLE_MS))
    act(() => useProjectsStore.setState({ hydrated: true }))
    const boot = container.firstElementChild!
    expect(boot).toHaveAttribute('data-leaving')
    fireEvent.animationEnd(boot)
    expect(container).toBeEmptyDOMElement()
  })
})
