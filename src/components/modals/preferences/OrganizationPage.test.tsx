import { fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { OrganizationPage } from './OrganizationPage'

const state = vi.hoisted(() => ({
  preferences: { language: 'en' },
  groups: [] as { id: string; name: string; archived: boolean; projectIds: string[] }[],
  projects: [] as { id: string; name: string; archived: boolean; terminals: unknown[] }[],
  unarchiveGroup: vi.fn(),
  deleteGroup: vi.fn(),
  unarchiveProject: vi.fn(),
}))
vi.mock('../../../stores/projectsStore', () => ({
  useProjectsStore: (select: (value: typeof state) => unknown) => select(state),
}))

describe('OrganizationPage', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    state.groups = []
    state.projects = []
  })

  it('uses separate shared sections for empty archived groups and projects', () => {
    render(<OrganizationPage />)
    expect(document.querySelector('[data-setting-id="archived-groups"]')).toBeTruthy()
    expect(document.querySelector('[data-setting-id="archived-projects"]')).toBeTruthy()
    expect(screen.getAllByRole('heading', { level: 2 })).toHaveLength(2)
  })

  it('keeps restore actions available for archived entries', () => {
    state.groups = [{ id: 'group', name: 'Archived group', archived: true, projectIds: [] }]
    state.projects = [{ id: 'project', name: 'Archived project', archived: true, terminals: [] }]
    render(<OrganizationPage />)
    fireEvent.click(screen.getByRole('button', { name: 'Restore' }))
    fireEvent.click(screen.getByRole('button', { name: /restore project/i }))
    expect(state.unarchiveGroup).toHaveBeenCalledWith('group')
    expect(state.unarchiveProject).toHaveBeenCalledWith('project')
  })
})
