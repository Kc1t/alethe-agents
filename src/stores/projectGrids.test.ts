import { beforeEach, describe, expect, it, vi } from 'vitest'

import { autoGridLayout } from '../lib/layout/gridLayout'
import {
  DEFAULT_GRID_ID,
  gridTerminals,
  namedProjectGrids,
  terminalsHiddenInSidebar,
} from '../lib/layout/projectGrids'
import { cleanupPtys } from '../lib/terminals/terminalLifecycle'
import { EMPTY_PROJECTS_FILE } from '../lib/types'
import { useProjectsStore } from './projectsStore'
import { migrate } from './projectsStore.migrations'

vi.mock('../lib/terminals/terminalLifecycle', () => ({ cleanupPtys: vi.fn() }))

const store = () => useProjectsStore.getState()
const project = (id: string) => store().projects.find((item) => item.id === id)!
const createTerminal = (projectId: string, name: string, gridId?: string) =>
  store().createTerminal(projectId, {
    name,
    gridId,
    cwd: 'C:\\repo',
    firstTab: { type: 'shell', cwd: 'C:\\repo' },
  })

beforeEach(() => {
  useProjectsStore.setState({ ...structuredClone(EMPTY_PROJECTS_FILE), hydrated: false })
  vi.clearAllMocks()
})

describe('named project grids', () => {
  it('migrates existing terminals and layout history to Default and survives a save/load round trip', () => {
    const p = store().createProject({ name: 'App' })
    const terminal = createTerminal(p.id, 'Shell')
    const layout = autoGridLayout([terminal.id], 3)
    const legacy = {
      ...project(p.id),
      grids: undefined,
      activeGridId: undefined,
      gridLayout: layout,
      layoutMode: 'grid',
      gridLayoutHistory: [{ id: 'layout', savedAt: 1, layout }],
      terminals: [{ ...terminal, gridId: undefined }],
    }
    const migrated = migrate({ ...EMPTY_PROJECTS_FILE, version: 8, projects: [legacy] })
    expect(migrated.version).toBe(9)
    expect(migrated.projects[0]).toMatchObject({
      activeGridId: undefined,
      grids: undefined,
      layoutMode: 'grid',
      gridLayout: layout,
      terminals: [{ id: terminal.id, gridId: undefined }],
    })
    expect(migrated.projects[0].gridLayoutHistory).toEqual(legacy.gridLayoutHistory)
    expect(migrate(JSON.parse(JSON.stringify(migrated))).projects).toEqual(migrated.projects)
  })

  it('opens empty grids, keeps one project tab, and restores grids through history and reopening', () => {
    const p = store().createProject({ name: 'App' })
    const original = createTerminal(p.id, 'Default shell')
    store().openProjectWorkspace(p.id)
    const tabId = store().workspace.activeTabId
    const backend = store().createProjectGrid(p.id, 'Backend')!
    expect(store().activeProjectId).toBe(p.id)
    expect(store().workspace.containers[0]).toMatchObject({ gridId: backend, paneIds: [] })
    const terminal = createTerminal(p.id, 'Backend shell')
    expect(project(p.id).terminals.find((item) => item.id === terminal.id)?.gridId).toBe(backend)
    expect(store().workspace.tabs).toHaveLength(1)
    expect(store().workspace.activeTabId).toBe(tabId)
    store().navigateWorkspaceHistory(-1)
    expect(store().workspace.containers[0].paneIds).toEqual([original.id])
    store().navigateWorkspaceHistory(1)
    expect(project(p.id).activeGridId).toBe(backend)
    expect(store().workspace.containers[0].paneIds).toEqual([terminal.id])
    store().openProjectWorkspace(p.id)
    expect(store().workspace.containers[0].gridId).toBe(backend)
    const restored = migrate(JSON.parse(JSON.stringify(store())))
    expect(restored.projects[0].activeGridId).toBe(backend)
    expect(restored.workspace.containers[0].paneIds).toEqual([terminal.id])
    expect(cleanupPtys).not.toHaveBeenCalled()
  })

  it('keeps layouts and their history independent', () => {
    const p = store().createProject({ name: 'App' })
    const a = createTerminal(p.id, 'A')
    store().openProjectWorkspace(p.id)
    const frontend = store().createProjectGrid(p.id, 'Frontend')!
    const firstLayout = autoGridLayout([a.id], 3)
    store().setProjectGridLayout(p.id, firstLayout, true)
    const backend = store().createProjectGrid(p.id, 'Backend')!
    const b = createTerminal(p.id, 'B')
    const secondLayout = autoGridLayout([b.id], 1)
    store().setProjectGridLayout(p.id, secondLayout, true)
    store().openProjectGrid(p.id, frontend)
    expect(project(p.id).gridLayout).toEqual(firstLayout)
    expect(project(p.id).gridLayoutHistory).toHaveLength(1)
    store().openProjectGrid(p.id, backend)
    expect(project(p.id).gridLayout).toEqual(secondLayout)
    expect(project(p.id).gridLayoutHistory).toHaveLength(1)
  })

  it('moves related panes without changing session identifiers and preserves explicit compositions', () => {
    const p = store().createProject({ name: 'App' })
    const a = createTerminal(p.id, 'A')
    const b = createTerminal(p.id, 'B')
    store().setSubTabPtyId(p.id, a.id, a.activeTabId, 'running-pty')
    store().groupPanes(p.id, [a.id, b.id])
    store().openProjectWorkspace(p.id)
    const backend = store().createProjectGrid(p.id, 'Backend')!
    const c = createTerminal(p.id, 'C')
    store().addTerminalToWorkspace(p.id, a.id)
    expect(store().workspace.containers[0].gridId).toBeUndefined()
    store().moveTerminalToGrid(p.id, a.id, backend)
    expect(gridTerminals(project(p.id), backend).map((item) => item.id)).toEqual([a.id, b.id, c.id])
    expect(store().workspace.containers[0].paneIds).toEqual([c.id, a.id])
    expect(project(p.id).terminals[0].tabs[0].ptyId).toBe('running-pty')
    expect(cleanupPtys).not.toHaveBeenCalled()
  })

  it('preserves terminals or deletes them using the existing cleanup flow and removes stale grid references', async () => {
    const p = store().createProject({ name: 'App' })
    const backend = store().createProjectGrid(p.id, 'Backend')!
    const a = createTerminal(p.id, 'A')
    store().setSubTabPtyId(p.id, a.id, a.activeTabId, 'running-pty')
    await store().deleteProjectGrid(p.id, backend, 'move')
    expect(project(p.id).terminals[0]).toMatchObject({ id: a.id, gridId: undefined })
    expect(cleanupPtys).not.toHaveBeenCalled()
    expect(JSON.stringify(store().workspace)).not.toContain(backend)
    const second = store().createProjectGrid(p.id, 'Second')!
    store().moveTerminalToGrid(p.id, a.id, second)
    await store().deleteProjectGrid(p.id, second, 'delete')
    expect(project(p.id).terminals).toEqual([])
    expect(cleanupPtys).toHaveBeenCalledWith(['running-pty'])
    expect(JSON.stringify(store().workspace)).not.toContain(second)
    expect(project(p.id).activeGridId).toBeUndefined()
  })

  it('falls back to Default after deleting the last named grid and still saves and loads', async () => {
    const p = store().createProject({ name: 'App' })
    const backend = store().createProjectGrid(p.id, 'Backend')!
    createTerminal(p.id, 'A')
    store().openProjectWorkspace(p.id)
    await store().deleteProjectGrid(p.id, backend, 'move')
    expect(project(p.id).grids).toBeUndefined()
    const restored = migrate(JSON.parse(JSON.stringify(store())))
    expect(restored.projects[0].grids).toBeUndefined()
    expect(restored.workspace.containers[0].paneIds).toEqual(
      project(p.id).terminals.map((t) => t.id),
    )
  })

  it('loads a saved file whose project kept an empty grid list', () => {
    const p = store().createProject({ name: 'App' })
    const terminal = createTerminal(p.id, 'A')
    store().openProjectWorkspace(p.id)
    const saved = JSON.parse(JSON.stringify(store()))
    saved.projects[0] = { ...saved.projects[0], grids: [], activeGridId: undefined }
    const restored = migrate(saved)
    expect(restored.projects[0].grids).toBeUndefined()
    expect(restored.workspace.containers[0].paneIds).toEqual([terminal.id])
  })

  it('validates names and protects Default', async () => {
    const p = store().createProject({ name: 'App' })
    expect(store().createProjectGrid(p.id, ' ')).toBeNull()
    const backend = store().createProjectGrid(p.id, 'Backend')!
    expect(store().createProjectGrid(p.id, ' backend ')).toBeNull()
    expect(store().createProjectGrid(p.id, 'Default')).toBeNull()
    // The default grid's name in the other languages is taken too.
    expect(store().createProjectGrid(p.id, 'Padrão')).toBeNull()
    expect(store().createProjectGrid(p.id, '默认')).toBeNull()
    expect(store().renameProjectGrid(p.id, backend, 'API')).toBe(true)
    expect(store().renameProjectGrid(p.id, DEFAULT_GRID_ID, 'Other')).toBe(false)
    await store().deleteProjectGrid(p.id, DEFAULT_GRID_ID, 'delete')
    expect(namedProjectGrids(project(p.id))).toHaveLength(1)
  })

  it('does not insert a delayed terminal into a different grid after navigating away', () => {
    const p = store().createProject({ name: 'App' })
    const backend = store().createProjectGrid(p.id, 'Backend')!
    store().createProjectGrid(p.id, 'Frontend')
    const delayed = createTerminal(p.id, 'Delayed', backend)
    expect(store().workspace.containers[0].paneIds).toEqual([])
    store().openProjectGrid(p.id, backend)
    expect(store().workspace.containers[0].paneIds).toEqual([delayed.id])
  })

  it('keeps the project tab and selected grid after deleting its last terminal', () => {
    const p = store().createProject({ name: 'App' })
    const backend = store().createProjectGrid(p.id, 'Backend')!
    const terminal = createTerminal(p.id, 'Shell')
    const tabId = store().workspace.activeTabId
    store().deleteTerminal(p.id, terminal.id)
    expect(store().workspace.containers[0]).toMatchObject({ gridId: backend, paneIds: [] })
    expect(store().workspace.tabs[0]).toMatchObject({ id: tabId, kind: 'project' })
    store().openProjectWorkspace(p.id)
    expect(store().workspace.tabs).toHaveLength(1)
    expect(project(p.id).activeGridId).toBe(backend)
  })

  it('opens a group using the latest selected grid of each project', () => {
    const group = store().createGroup('Work')
    const p = store().createProject({ name: 'App', groupId: group.id })
    const original = createTerminal(p.id, 'Default shell')
    store().openGroupWorkspace(group.id, 'only')
    expect(store().workspace.containers[0].paneIds).toEqual([original.id])
    const backend = store().createProjectGrid(p.id, 'Backend')!
    const terminal = createTerminal(p.id, 'Backend shell')
    store().openGroupWorkspace(group.id, 'only')
    expect(store().workspace.containers[0]).toMatchObject({
      gridId: backend,
      paneIds: [terminal.id],
    })
  })

  it('keeps worktree viewers with their owner and leaves Agent Sandbox projects unchanged', () => {
    const p = store().createProject({ name: 'App' })
    const backend = store().createProjectGrid(p.id, 'Backend')!
    const owner = store().createTerminal(p.id, {
      name: 'Owner',
      cwd: 'C:\\worktree',
      worktreeAgentId: 'agent',
      firstTab: { type: 'shell', cwd: 'C:\\worktree' },
    })
    store().createProjectGrid(p.id, 'Frontend')
    const viewer = store().createTerminal(p.id, {
      name: 'Viewer',
      cwd: 'C:\\worktree',
      gsdSyncViewer: true,
      firstTab: { type: 'shell', cwd: 'C:\\worktree' },
    })
    expect(project(p.id).terminals.find((item) => item.id === viewer.id)?.gridId).toBe(backend)
    store().moveTerminalToGrid(p.id, owner.id, DEFAULT_GRID_ID)
    expect(project(p.id).terminals.every((item) => item.gridId === undefined)).toBe(true)
    const sandbox = store().createProject({ name: 'Sandbox', mode: 'agentSandbox' })
    expect(sandbox.grids).toBeUndefined()
    expect(store().createProjectGrid(sandbox.id, 'Backend')).toBeNull()
  })
})

describe('grid tabs', () => {
  it('shows Default as its own grid and keeps its layout apart from the named grids', () => {
    const p = store().createProject({ name: 'App' })
    const main = createTerminal(p.id, 'Main shell')
    store().openProjectWorkspace(p.id)
    store().setLayoutMode(p.id, 'spotlight')
    const backend = store().createProjectGrid(p.id, 'Backend')!
    expect(project(p.id).grids?.map((grid) => grid.id)).toEqual([DEFAULT_GRID_ID, backend])
    store().setLayoutMode(p.id, 'sidebar')
    store().showProjectGrid(p.id, DEFAULT_GRID_ID)
    expect(project(p.id)).toMatchObject({ activeGridId: DEFAULT_GRID_ID, layoutMode: 'spotlight' })
    expect(store().workspace.containers[0]).toMatchObject({
      gridId: DEFAULT_GRID_ID,
      paneIds: [main.id],
    })
    const added = createTerminal(p.id, 'Second main shell', DEFAULT_GRID_ID)
    expect(project(p.id).terminals.find((item) => item.id === added.id)?.gridId).toBeUndefined()
    store().showProjectGrid(p.id, backend)
    expect(project(p.id).layoutMode).toBe('sidebar')
  })

  it('reads the Default entry written by the macOS app', () => {
    const p = store().createProject({ name: 'App' })
    const written = {
      ...project(p.id),
      activeGridId: undefined,
      layoutMode: 'grid' as const,
      grids: [
        {
          id: DEFAULT_GRID_ID,
          name: 'default',
          collapsed: false,
          layoutMode: 'spotlight' as const,
        },
        { id: 'api', name: 'API', collapsed: false, layoutMode: 'grid' as const, archived: true },
      ],
    }
    const migrated = migrate({ ...EMPTY_PROJECTS_FILE, version: 9, projects: [written] })
    expect(migrated.projects[0]).toMatchObject({
      activeGridId: DEFAULT_GRID_ID,
      layoutMode: 'spotlight',
    })
  })

  it('archives a grid out of view and restores it when shown', () => {
    const p = store().createProject({ name: 'App' })
    store().openProjectWorkspace(p.id)
    const backend = store().createProjectGrid(p.id, 'Backend')!
    const terminal = createTerminal(p.id, 'Backend shell')
    store().archiveProjectGrid(p.id, backend)
    expect(namedProjectGrids(project(p.id))[0].archived).toBe(true)
    expect(project(p.id).activeGridId).toBe(DEFAULT_GRID_ID)
    expect(store().workspace.containers[0]).toMatchObject({ gridId: DEFAULT_GRID_ID, paneIds: [] })
    store().showProjectGrid(p.id, backend)
    expect(namedProjectGrids(project(p.id))[0].archived).toBe(false)
    expect(store().workspace.containers[0].paneIds).toEqual([terminal.id])
    expect(cleanupPtys).not.toHaveBeenCalled()
  })

  it('reorders named grids behind Default and hides a shown tab by going back to Default', () => {
    const p = store().createProject({ name: 'App' })
    store().openProjectWorkspace(p.id)
    const a = store().createProjectGrid(p.id, 'A')!
    const b = store().createProjectGrid(p.id, 'B')!
    const c = store().createProjectGrid(p.id, 'C')!
    store().moveProjectGrid(p.id, c, a)
    expect(namedProjectGrids(project(p.id)).map((grid) => grid.id)).toEqual([c, a, b])
    store().moveProjectGrid(p.id, a, DEFAULT_GRID_ID)
    expect(project(p.id).grids?.map((grid) => grid.id)).toEqual([DEFAULT_GRID_ID, a, c, b])
    store().moveProjectGrid(p.id, a, null)
    expect(namedProjectGrids(project(p.id)).map((grid) => grid.id)).toEqual([c, b, a])
    store().showProjectGrid(p.id, b)
    store().setProjectGridTabHidden(p.id, b, true)
    expect(project(p.id).activeGridId).toBe(DEFAULT_GRID_ID)
    expect(namedProjectGrids(project(p.id)).find((grid) => grid.id === b)?.tabHidden).toBe(true)
    store().showHiddenProjectGridTabs(p.id)
    expect(namedProjectGrids(project(p.id)).some((grid) => grid.tabHidden)).toBe(false)
  })

  it('turns the tab bar on and off per project', () => {
    const p = store().createProject({ name: 'App' })
    const other = store().createProject({ name: 'Other' })
    store().setProjectGridTabs(p.id, true)
    expect(project(p.id).gridTabs).toBe(true)
    expect(project(other.id).gridTabs).toBeUndefined()
    store().setProjectGridTabs(p.id, false)
    expect(project(p.id).gridTabs).toBeUndefined()
  })

  it('hides from the sidebar only the terminals behind a collapsed project or grid', () => {
    const p = store().createProject({ name: 'App' })
    const loose = createTerminal(p.id, 'Loose')
    const backend = store().createProjectGrid(p.id, 'Backend')!
    const api = createTerminal(p.id, 'API', backend)
    const hidden = () => terminalsHiddenInSidebar(project(p.id)).map((terminal) => terminal.id)
    expect(hidden()).toEqual([])
    store().toggleProjectGridCollapsed(p.id, backend)
    expect(hidden()).toEqual([api.id])
    store().setProjectGridTabs(p.id, true)
    store().toggleProjectGridCollapsed(p.id, DEFAULT_GRID_ID)
    expect(hidden()).toEqual([loose.id, api.id])
    store().toggleProjectGridCollapsed(p.id, backend)
    store().archiveProjectGrid(p.id, backend)
    expect(hidden()).toEqual([loose.id, api.id])
    store().toggleProjectGridCollapsed(p.id, DEFAULT_GRID_ID)
    expect(hidden()).toEqual([api.id])
    store().toggleProjectCollapsed(p.id)
    expect(hidden()).toEqual([loose.id, api.id])
  })
})
