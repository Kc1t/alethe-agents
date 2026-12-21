import { beforeEach, describe, expect, it, vi } from 'vitest'

import { EMPTY_PROJECTS_FILE, type WorkspaceTab } from '../lib/types'
import { MAX_WORKSPACE_TABS } from '../lib/workspace/workspaceNavigation'
import { useProjectsStore } from './projectsStore'

vi.mock('../lib/terminals/terminalLifecycle', () => ({ cleanupPtys: vi.fn() }))

const store = () => useProjectsStore.getState()
const activeTab = (): WorkspaceTab | undefined =>
  store().workspace.tabs.find((tab) => tab.id === store().workspace.activeTabId)
const livePanes = (): string[] =>
  store().workspace.containers.flatMap((container) => container.paneIds)
const tabPanes = (tab: WorkspaceTab | undefined): string[] =>
  tab?.snapshot.containers.flatMap((container) => container.paneIds) ?? []
const tabOf = (projectId: string) =>
  store().workspace.tabs.find((tab) => tab.kind === 'project' && tab.sourceId === projectId)

function terminal(projectId: string, name: string): string {
  return store().createTerminal(projectId, {
    name,
    cwd: 'C:\\repo',
    firstTab: { type: 'shell', cwd: 'C:\\repo' },
  }).id
}

/** Two projects, each with its own project tab; project A's tab is the open one. */
function twoProjectTabs() {
  const a = store().createProject({ name: 'Alpha' }).id
  const b = store().createProject({ name: 'Beta' }).id
  const b1 = terminal(b, 'b1')
  store().openProjectWorkspace(b)
  const a1 = terminal(a, 'a1')
  const a2 = terminal(a, 'a2')
  store().openProjectWorkspace(a)
  return { a, b, a1, a2, b1 }
}

beforeEach(() => {
  useProjectsStore.setState({ ...structuredClone(EMPTY_PROJECTS_FILE), hydrated: false })
})

describe('new pane placement', () => {
  it('opens a pane of another project in that project tab instead of the open one', () => {
    const { a, b, a1, a2, b1 } = twoProjectTabs()
    expect(activeTab()?.sourceId).toBe(a)

    const b2 = terminal(b, 'b2')

    expect(activeTab()).toMatchObject({ kind: 'project', sourceId: b, id: tabOf(b)?.id })
    expect(livePanes()).toEqual([b1, b2])
    expect(store().workspace.focusedTerminalId).toBe(b2)
    expect(tabPanes(tabOf(a))).toEqual([a1, a2])
    expect(tabOf(a)?.kind).toBe('project')
  })

  it('creates the project tab when the project has none yet', () => {
    const a = store().createProject({ name: 'Alpha' }).id
    const b = store().createProject({ name: 'Beta' }).id
    terminal(a, 'a1')
    store().openProjectWorkspace(a)

    const b1 = terminal(b, 'b1')

    expect(store().workspace.tabs).toHaveLength(2)
    expect(activeTab()).toMatchObject({ kind: 'project', sourceId: b, label: 'Beta' })
    expect(livePanes()).toEqual([b1])
  })

  it('opens a chat pane of another project in that project tab too', () => {
    const { b, b1 } = twoProjectTabs()

    const chat = store().createChatPane(b, { conversationId: 'conv-1', name: 'Chat', cwd: '' })

    expect(activeTab()?.sourceId).toBe(b)
    expect(livePanes()).toEqual([b1, chat.id])
  })

  it('joins the open tab when it already shows the project', () => {
    const { a, a1, a2 } = twoProjectTabs()
    const before = activeTab()?.id

    const a3 = terminal(a, 'a3')

    expect(activeTab()?.id).toBe(before)
    expect(livePanes()).toEqual([a1, a2, a3])
  })

  it('reuses the project tab after its panes were edited in place', () => {
    const { a, b, b1 } = twoProjectTabs()
    const bTab = tabOf(b)!.id
    store().activateWorkspaceTab(bTab)
    const b2 = terminal(b, 'b2')
    store().activateWorkspaceTab(tabOf(a)!.id)

    const b3 = terminal(b, 'b3')

    expect(store().workspace.tabs).toHaveLength(2)
    expect(store().workspace.activeTabId).toBe(bTab)
    expect(livePanes()).toEqual([b1, b2, b3])
  })

  it('shares the open tab when the preference is off', () => {
    const { a, b, a1, a2 } = twoProjectTabs()
    store().setPreferences({ paneOpensInProjectTab: false })
    const before = activeTab()?.id

    const b2 = terminal(b, 'b2')

    expect(activeTab()?.id).toBe(before)
    expect(store().workspace.containers.map((container) => container.projectId)).toEqual([a, b])
    expect(livePanes()).toEqual([a1, a2, b2])
  })
})

describe('moving a pane between tabs', () => {
  it('moves a pane to a new tab of its own and out of the open one', () => {
    const { a, a1, a2 } = twoProjectTabs()
    const sourceId = activeTab()?.id

    store().movePaneToNewTab(a, a2)

    expect(activeTab()).toMatchObject({ kind: 'terminal', sourceId: a2, sourceProjectId: a })
    expect(livePanes()).toEqual([a2])
    const source = store().workspace.tabs.find((tab) => tab.id === sourceId)
    expect(tabPanes(source)).toEqual([a1])
    expect(source?.kind).toBe('project')
  })

  it('moves a pane into another tab under its own project container', () => {
    const { a, b, a1, a2, b1 } = twoProjectTabs()
    const sourceId = activeTab()?.id

    store().movePaneToTab(a, a2, tabOf(b)!.id)

    expect(activeTab()?.kind).toBe('composition')
    expect(store().workspace.containers.map((c) => [c.projectId, c.paneIds])).toEqual([
      [b, [b1]],
      [a, [a2]],
    ])
    expect(tabPanes(store().workspace.tabs.find((tab) => tab.id === sourceId))).toEqual([a1])
  })

  it('closes the source tab when its last pane leaves', () => {
    const { b, b1, a } = twoProjectTabs()
    store().activateWorkspaceTab(tabOf(b)!.id)
    const sourceId = activeTab()?.id

    store().movePaneToTab(b, b1, tabOf(a)!.id)

    expect(store().workspace.tabs.some((tab) => tab.id === sourceId)).toBe(false)
    expect(store().workspace.history.some((entry) => entry.tabId === sourceId)).toBe(false)
    expect(livePanes()).toContain(b1)
  })

  it('keeps the moved pane in the target tab once the workspace syncs again', () => {
    const { a, b, a2 } = twoProjectTabs()
    store().movePaneToTab(a, a2, tabOf(b)!.id)

    store().setPreferences({ workspaceFlat: true })

    expect(tabPanes(activeTab())).toContain(a2)
  })

  it('stays within the tab cap when a move opens a new tab', () => {
    const { a, a2 } = twoProjectTabs()
    for (let index = store().workspace.tabs.length; index < MAX_WORKSPACE_TABS; index += 1) {
      const extra = store().createProject({ name: `Extra ${index}` }).id
      terminal(extra, `x${index}`)
    }
    store().activateWorkspaceTab(tabOf(a)!.id)
    expect(store().workspace.tabs).toHaveLength(MAX_WORKSPACE_TABS)

    store().movePaneToNewTab(a, a2)

    expect(store().workspace.tabs).toHaveLength(MAX_WORKSPACE_TABS)
    expect(activeTab()?.sourceId).toBe(a2)
  })

  it('moves the focused pane to the next and previous tab, wrapping', () => {
    const { a, b, a2 } = twoProjectTabs()
    const aTab = tabOf(a)!.id
    const bTab = tabOf(b)!.id

    expect(store().moveFocusedPaneToNextTab(a2)).toBe(true)
    expect(store().workspace.activeTabId).toBe(bTab)
    expect(livePanes()).toContain(a2)

    expect(store().moveFocusedPaneToPreviousTab(a2)).toBe(true)
    expect(store().workspace.activeTabId).toBe(aTab)
    expect(livePanes()).toContain(a2)
  })

  it('does nothing for a pane that is not on screen or with a single tab', () => {
    const { b1 } = twoProjectTabs()
    expect(store().moveFocusedPaneToNextTab(b1)).toBe(false)

    useProjectsStore.setState({ ...structuredClone(EMPTY_PROJECTS_FILE), hydrated: false })
    const solo = store().createProject({ name: 'Solo' }).id
    const s1 = terminal(solo, 's1')
    store().openProjectWorkspace(solo)
    expect(store().moveFocusedPaneToNextTab(s1)).toBe(false)
  })
})
