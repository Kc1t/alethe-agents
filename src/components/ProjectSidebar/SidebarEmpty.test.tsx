import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

const openSample = vi.hoisted(() => vi.fn())
vi.mock('../modals/onboarding/openStarter', () => ({ openSample }))

import { useUiStore } from '../../stores/uiStore'
import { NoFiles, NoProjects } from './SidebarEmpty'

afterEach(() => {
  cleanup()
  useUiStore.getState().closeModal()
})

const opened = () => {
  const { openModal, modalContext } = useUiStore.getState()
  return [openModal, modalContext?.projectId]
}

describe('SidebarEmpty', () => {
  it('creates a project, or opens the sample only once per click', async () => {
    let finish = () => {}
    openSample.mockReturnValue(new Promise<void>((resolve) => (finish = resolve)))
    render(<NoProjects />)
    fireEvent.click(screen.getByRole('button', { name: 'New project' }))
    expect(opened()).toEqual(['newProject', undefined])

    const sample = screen.getByRole<HTMLButtonElement>('button', { name: 'or see the sample' })
    fireEvent.click(sample)
    fireEvent.click(sample)
    expect(openSample).toHaveBeenCalledTimes(1)
    finish()
    await waitFor(() => expect(sample.disabled).toBe(false))
  })

  it('asks for a terminal when the project already exists', () => {
    const { rerender } = render(<NoFiles projectId={undefined} />)
    fireEvent.click(screen.getByRole('button', { name: 'New project' }))
    expect(opened()[0]).toBe('newProject')
    rerender(<NoFiles projectId="p" />)
    fireEvent.click(screen.getByRole('button', { name: 'New terminal' }))
    expect(opened()).toEqual(['newTerminal', 'p'])
  })
})
