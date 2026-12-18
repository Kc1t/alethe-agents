import { fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { EMPTY_PROJECTS_FILE } from '../../lib/types'
import { useProjectsStore } from '../../stores/projectsStore'
import { AgentsSettingsModal } from './AgentsSettingsModal'

vi.mock('../../lib/tauri/orchestrator', () => ({
  orchestratorCodexModels: vi.fn(async () => []),
}))

beforeEach(() => {
  useProjectsStore.setState({ ...structuredClone(EMPTY_PROJECTS_FILE), hydrated: true })
})

describe('AgentsSettingsModal', () => {
  it('shows one section at a time, picked by its tab', () => {
    render(<AgentsSettingsModal open onClose={() => {}} />)

    expect(screen.getByRole('tab', { name: 'Workers' }).getAttribute('aria-selected')).toBe('true')
    expect(screen.getByRole('switch', { name: 'Show workers on screen' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Add role' })).toBeNull()

    fireEvent.click(screen.getByRole('tab', { name: 'Roles' }))

    expect(screen.getByRole('button', { name: 'Add role' })).toBeTruthy()
    expect(screen.queryByRole('switch', { name: 'Show workers on screen' })).toBeNull()
  })
})
