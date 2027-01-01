import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const pickDirectory = vi.hoisted(() => vi.fn())
vi.mock('../../lib/platform/dialog', () => ({ pickDirectory }))
vi.mock('../../lib/tauri', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../lib/tauri')>()),
  readProjectMarker: async () => null,
}))

import { useProjectsStore } from '../../stores/projectsStore'
import { useUiStore } from '../../stores/uiStore'
import { NoWorkspace } from './NoWorkspace'

const FOLDER = '/home/marina/loja-web'
const projects = () => useProjectsStore.getState().projects
const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }))

beforeEach(() => useProjectsStore.setState(useProjectsStore.getInitialState(), true))
afterEach(() => {
  cleanup()
  vi.clearAllMocks()
  useUiStore.getState().closeModal()
})

describe('without a project', () => {
  it('opens the chosen folder with the chosen agent, and only once per folder', async () => {
    pickDirectory.mockResolvedValue(FOLDER)
    render(<NoWorkspace project={null} group={null} onAddTerminal={() => {}} />)
    press('Codex')
    press('Choose folder')
    await waitFor(() => expect(projects()[0]?.terminals).toHaveLength(1))
    expect(projects()[0]).toMatchObject({ name: 'loja-web', defaultCwd: FOLDER })
    expect(projects()[0]?.terminals[0]?.tabs[0]).toMatchObject({ type: 'codex', cwd: FOLDER })

    press('Choose folder')
    await waitFor(() => expect(projects()[0]?.terminals).toHaveLength(2))
    expect(projects()).toHaveLength(1)
  })

  it('creates nothing when the person gives up on the folder', async () => {
    pickDirectory.mockResolvedValue(null)
    const useForm = vi.fn()
    render(<NoWorkspace project={null} group={null} onAddTerminal={useForm} />)
    press('Choose folder')
    const choose = screen.getByRole<HTMLButtonElement>('button', { name: 'Choose folder' })
    await waitFor(() => expect(choose.disabled).toBe(false))
    expect(projects()).toHaveLength(0)
    press('or fill in the project form')
    expect(useForm).toHaveBeenCalledTimes(1)
  })
})

describe('with a project', () => {
  it('asks for the first terminal, or offers to open the closed ones', () => {
    const store = useProjectsStore.getState()
    const project = store.createProject({ name: 'loja-web', defaultCwd: FOLDER })
    const addTerminal = vi.fn()
    const view = render(<NoWorkspace project={project} group={null} onAddTerminal={addTerminal} />)
    expect(screen.getByRole('heading').textContent).toBe('This project has no terminals yet')
    press('New terminal')
    expect(addTerminal).toHaveBeenCalledTimes(1)

    store.createTerminal(project.id, {
      name: 'Shell',
      cwd: FOLDER,
      firstTab: { type: 'shell', cwd: FOLDER },
    })
    view.rerender(
      <NoWorkspace project={projects()[0] ?? null} group={null} onAddTerminal={addTerminal} />,
    )
    expect(screen.getByRole('heading').textContent).toBe('Nothing open here')
    expect(screen.getByRole('button', { name: 'Open all panes' })).toBeTruthy()
  })
})
