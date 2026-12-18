import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { DEFAULT_GRID_ID } from '../../lib/layout/projectGrids'
import { EMPTY_PROJECTS_FILE } from '../../lib/types'
import { useProjectsStore } from '../../stores/projectsStore'
import { useUiStore } from '../../stores/uiStore'
import { ProjectGridTabs } from './ProjectGridTabs'

vi.mock('../../lib/terminals/terminalLifecycle', () => ({ cleanupPtys: vi.fn() }))

const store = () => useProjectsStore.getState()

function Bar() {
  const project = useProjectsStore((state) => state.projects[0])
  return <ProjectGridTabs project={project} />
}

function setup() {
  const project = store().createProject({ name: 'App' })
  store().createTerminal(project.id, {
    name: 'Shell',
    cwd: 'C:\\repo',
    firstTab: { type: 'shell', cwd: 'C:\\repo' },
  })
  store().openProjectWorkspace(project.id)
  store().setProjectGridTabs(project.id, true)
  return project.id
}

beforeEach(() => {
  useProjectsStore.setState({ ...structuredClone(EMPTY_PROJECTS_FILE), hydrated: false })
  useUiStore.getState().closeModal()
})
afterEach(cleanup)

describe('grid tabs bar', () => {
  it('offers a labeled New grid button while the project only has Default', () => {
    const projectId = setup()
    render(<Bar />)
    expect(screen.getByRole('tab', { name: 'Default 1' })).toHaveAttribute('aria-selected', 'true')
    fireEvent.click(screen.getByRole('button', { name: 'Create grid' }))
    expect(useUiStore.getState().openModal).toBe('projectGrid')
    expect(useUiStore.getState().modalContext).toEqual({ projectId, action: 'create' })
  })

  it('switches grids in place and hides a tab from its menu', () => {
    const projectId = setup()
    const backend = store().createProjectGrid(projectId, 'Backend')!
    render(<Bar />)
    fireEvent.click(screen.getByRole('tab', { name: 'Default 1' }))
    expect(store().workspace.containers[0].gridId).toBe(DEFAULT_GRID_ID)
    fireEvent.contextMenu(screen.getByRole('tab', { name: 'Backend 0' }))
    fireEvent.click(screen.getByRole('menuitem', { name: 'Hide tab' }))
    expect(screen.queryByRole('tab', { name: 'Backend 0' })).not.toBeInTheDocument()
    expect(store().projects[0].grids?.find((grid) => grid.id === backend)?.tabHidden).toBe(true)
  })

  it('renames a grid with a double click', () => {
    const projectId = setup()
    store().createProjectGrid(projectId, 'Backend')
    render(<Bar />)
    fireEvent.doubleClick(screen.getByRole('tab', { name: 'Backend 0' }))
    const input = screen.getByDisplayValue('Backend')
    fireEvent.change(input, { target: { value: 'API' } })
    fireEvent.keyDown(input, { key: 'Enter' })
    expect(screen.getByRole('tab', { name: 'API 0' })).toBeInTheDocument()
  })

  it('turns itself off from its lit toggle', () => {
    setup()
    render(<Bar />)
    fireEvent.click(screen.getByRole('button', { name: 'Turn off grid tabs' }))
    expect(store().projects[0].gridTabs).toBeUndefined()
  })
})
