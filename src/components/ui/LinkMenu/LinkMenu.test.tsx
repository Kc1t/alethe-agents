import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { LinkMenu } from '.'
import { linkMenuPosition } from './linkMenuPosition'

afterEach(cleanup)

describe('LinkMenu', () => {
  it('runs the chosen action and then closes', () => {
    const onSelect = vi.fn()
    const onClose = vi.fn()
    render(
      <LinkMenu
        text="https://example.com"
        position={{ x: 10, y: 20 }}
        items={[{ id: 'copy', icon: null, label: 'Copy', onSelect }]}
        label="Link actions"
        closeLabel="Close"
        onClose={onClose}
      />,
    )
    fireEvent.click(screen.getByRole('menuitem', { name: 'Copy' }))
    expect(onSelect).toHaveBeenCalledOnce()
    expect(onClose).toHaveBeenCalledOnce()
    fireEvent.click(screen.getByRole('button', { name: 'Close' }))
    expect(onClose).toHaveBeenCalledTimes(2)
  })
})

describe('linkMenuPosition', () => {
  it('opens below the anchor when it fits and above it near the bottom edge', () => {
    vi.stubGlobal('innerWidth', 1000)
    vi.stubGlobal('innerHeight', 800)
    expect(linkMenuPosition({ left: 100, top: 100, bottom: 120 })).toEqual({ x: 100, y: 126 })
    expect(linkMenuPosition({ left: 990, top: 700, bottom: 720 })).toEqual({ x: 718, y: 418 })
    vi.unstubAllGlobals()
  })
})
