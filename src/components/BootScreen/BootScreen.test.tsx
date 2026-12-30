import { act, fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { useProjectsStore } from '../../stores/projectsStore'
import { BootScreen } from '.'

describe('BootScreen', () => {
  beforeEach(() => {
    useProjectsStore.setState({ hydrated: false })
    // jsdom has no canvas; the drawing has its own tests.
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null)
  })

  it('announces the start and stays up while the workspace loads', () => {
    render(<BootScreen />)
    const boot = screen.getByRole('status')
    expect(boot).not.toHaveAttribute('data-leaving')
    fireEvent.animationEnd(boot.firstElementChild!)
    expect(boot).toBeInTheDocument()
  })

  it('fades out over the app and then leaves the page', () => {
    const { container } = render(<BootScreen />)
    act(() => useProjectsStore.setState({ hydrated: true }))
    const boot = container.firstElementChild!
    expect(boot).toHaveAttribute('data-leaving')
    fireEvent.animationEnd(boot)
    expect(container).toBeEmptyDOMElement()
  })
})
