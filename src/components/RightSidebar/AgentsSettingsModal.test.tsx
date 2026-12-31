import { fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { EMPTY_PROJECTS_FILE } from '../../lib/types'
import { useProjectsStore } from '../../stores/projectsStore'
import { AgentsSettingsModal } from './AgentsSettingsModal'

vi.mock('../CallableTools', () => ({ CallableTools: () => <div>tools of every planner</div> }))
vi.mock('../../lib/tauri/orchestrator', () => ({
  orchestratorCodexModels: vi.fn(async () => []),
  orchestratorDefaultRuleSets: vi.fn(async () => []),
  orchestratorPlaybooks: vi.fn(async () => ({ text: '', path: 'playbooks.yaml', custom: false })),
}))

beforeEach(() => {
  useProjectsStore.setState({ ...structuredClone(EMPTY_PROJECTS_FILE), hydrated: true })
})

describe('AgentsSettingsModal', () => {
  it('shows one section at a time, picked by its tab', () => {
    render(<AgentsSettingsModal open onClose={() => {}} />)

    expect(screen.getByRole('tab', { name: 'Limits' }).getAttribute('aria-selected')).toBe('true')
    expect(screen.getByRole('switch', { name: 'Show workers on screen' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Execution profiles' })).toBeNull()

    fireEvent.click(screen.getByRole('tab', { name: 'Routing' }))
    fireEvent.click(screen.getByRole('button', { name: 'Execution profiles' }))

    expect(screen.getByRole('button', { name: 'Add role' })).toBeTruthy()
    expect(screen.queryByRole('switch', { name: 'Show workers on screen' })).toBeNull()
  })

  it('asks the agents for their models only once the tools show', () => {
    render(<AgentsSettingsModal open onClose={() => {}} />)
    expect(screen.queryByText('tools of every planner')).toBeNull()

    fireEvent.click(screen.getByRole('tab', { name: 'Tools' }))
    expect(screen.getByText('tools of every planner')).toBeTruthy()
  })
})
