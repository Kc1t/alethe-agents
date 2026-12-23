import { beforeEach, describe, expect, it, vi } from 'vitest'

import { endLaunch, isBackgroundLaunch } from '../lib/terminals/agentLaunches'
import { EMPTY_PROJECTS_FILE, type Project } from '../lib/types'
import { useProjectsStore } from './projectsStore'
import { migrate } from './projectsStore.migrations'
import { useUiStore } from './uiStore'

vi.mock('../lib/terminals/terminalLifecycle', () => ({ cleanupPtys: vi.fn() }))

const store = () => useProjectsStore.getState()

function projectWith(id: string): Project {
  const project = store().projects.find((item) => item.id === id)
  if (!project) throw new Error(`no project ${id}`)
  return project
}

const terminalArgs = (name: string, gridId?: string) => ({
  name,
  gridId,
  cwd: '/work/shop',
  firstTab: { type: 'claude' as const, cwd: '/work/shop' },
})

function openInBackground(projectId: string, gridId?: string) {
  const terminal = store().createTerminal(projectId, {
    ...terminalArgs('Helper', gridId),
    background: {},
  })
  endLaunch(terminal.activeTabId)
  return terminal
}

/** What the person is looking at. */
function screen() {
  const { workspace, activeProjectId } = store()
  const { activeView, activeTerminal } = useUiStore.getState()
  const shown = workspace.containers.map(({ projectId, gridId }) => ({ projectId, gridId }))
  return { tab: workspace.activeTabId, shown, activeProjectId, activeView, activeTerminal }
}

const panesOf = (projectId: string) =>
  store().workspace.containers.find((item) => item.projectId === projectId)?.paneIds

beforeEach(() => {
  useProjectsStore.setState({ ...structuredClone(EMPTY_PROJECTS_FILE), hydrated: false })
})

describe('describing a project or one of its grids', () => {
  it('keeps the text and when it was written, on that project or grid only', () => {
    const { id } = store().createProject({ name: 'Shop' })
    const grid = store().createProjectGrid(id, 'Checkout')
    const before = Date.now()

    store().describeProject(id, null, '  Cart done.  ')
    store().describeProject(id, grid, 'Coupons next.')

    const project = projectWith(id)
    expect(project.description).toBe('Cart done.')
    expect(project.describedAt).toBeGreaterThanOrEqual(before)
    expect(project.grids?.find((item) => item.id === grid)).toMatchObject({
      description: 'Coupons next.',
      describedAt: expect.any(Number),
    })
    expect(project.grids?.find((item) => item.id !== grid)?.description).toBeUndefined()
  })

  it('survives a save and a load, and leaves nothing behind once cleared', () => {
    const { id } = store().createProject({ name: 'Shop' })
    const grid = store().createProjectGrid(id, 'Checkout')
    store().describeProject(id, null, 'Cart done.')
    store().describeProject(id, grid, 'Coupons next.')
    const saved = JSON.stringify({ ...EMPTY_PROJECTS_FILE, projects: store().projects })
    const [loaded] = migrate(JSON.parse(saved)).projects
    expect(loaded).toMatchObject({
      description: 'Cart done.',
      describedAt: projectWith(id).describedAt,
    })
    expect(loaded.grids).toEqual(projectWith(id).grids)

    store().describeProject(id, null, ' ')
    store().describeProject(id, grid, '')
    expect(JSON.stringify(store().projects)).not.toMatch(/descri/)
  })
})

describe('opening things in the background', () => {
  it('a grid is added without being shown', () => {
    const { id } = store().createProject({ name: 'Shop' })
    store().createTerminal(id, terminalArgs('Mine'))
    const before = screen()

    const grid = store().createProjectGrid(id, 'Checkout', { background: true })

    expect(projectWith(id).grids?.map((item) => item.id)).toContain(grid)
    expect(screen()).toEqual(before)
  })

  it('a terminal of another project leaves the screen where it is', () => {
    const mine = store().createProject({ name: 'Mine' })
    const other = store().createProject({ name: 'Other' })
    store().createTerminal(mine.id, terminalArgs('Mine'))
    const before = screen()

    const terminal = store().createTerminal(other.id, {
      ...terminalArgs('Helper'),
      background: { firstMessage: 'Fix the cart' },
    })

    expect(projectWith(other.id).terminals.map((item) => item.id)).toEqual([terminal.id])
    expect(screen()).toEqual(before)
    // The pane must know before it mounts that it may not take the keyboard.
    expect(isBackgroundLaunch(terminal.activeTabId)).toBe(true)
    expect(JSON.stringify(store().projects)).not.toContain('Fix the cart')
    endLaunch(terminal.activeTabId)
  })

  it('a terminal joins the panes of its grid when that grid is on the screen', () => {
    const { id } = store().createProject({ name: 'Shop' })
    const mine = store().createTerminal(id, terminalArgs('Mine'))
    const before = screen()
    const helper = openInBackground(id)
    expect(panesOf(id)).toEqual([mine.id, helper.id])
    expect(screen()).toEqual(before)
  })

  it('a terminal of a grid that is not on the screen stays out of it', () => {
    const { id } = store().createProject({ name: 'Shop' })
    const mine = store().createTerminal(id, terminalArgs('Mine'))
    const grid = store().createProjectGrid(id, 'Checkout', { background: true }) ?? undefined
    const helper = openInBackground(id, grid)
    expect(projectWith(id).terminals.find((item) => item.id === helper.id)?.gridId).toBe(grid)
    expect(panesOf(id)).toEqual([mine.id])
  })
})
