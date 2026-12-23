import { nanoid } from 'nanoid'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { makeDefaultTerminal } from '../lib/terminals/terminalFactory'
import type { Project } from '../lib/types'
import { MAX_WORKSPACE_TABS } from '../lib/workspace/workspaceNavigation'
import { useProjectsStore } from './projectsStore'

function project(name: string): Project {
  return {
    id: nanoid(),
    name,
    groupId: null,
    terminals: [
      makeDefaultTerminal({ name: 'shell', cwd: '/tmp', firstTab: { type: 'shell', cwd: '/tmp' } }),
    ],
    layoutMode: 'auto',
    collapsed: false,
    createdAt: Date.now(),
  }
}

const labels = () => useProjectsStore.getState().workspace.tabs.map((tab) => tab.label)

describe('workspace tab order', () => {
  let restore: ReturnType<typeof useProjectsStore.getState>

  beforeEach(() => {
    restore = useProjectsStore.getState()
    const projects = ['alpha', 'beta', 'gamma'].map(project)
    useProjectsStore.setState({
      projects,
      groups: [],
      workspace: {
        ...restore.workspace,
        containers: [],
        tabs: [],
        activeTabId: null,
        activeGroupId: null,
        history: [],
        historyIndex: -1,
      },
    })
    for (const item of projects) useProjectsStore.getState().openProjectWorkspace(item.id)
  })

  afterEach(() => {
    useProjectsStore.setState({
      projects: restore.projects,
      groups: restore.groups,
      workspace: restore.workspace,
    })
  })

  it('moves a tab to where it is dropped', () => {
    const gamma = useProjectsStore.getState().workspace.tabs[2]
    useProjectsStore.getState().moveWorkspaceTab(gamma.id, 0)
    expect(labels()).toEqual(['gamma', 'alpha', 'beta'])
  })

  it('keeps the order when a project already in the bar is opened again', () => {
    const [alpha] = useProjectsStore.getState().projects
    useProjectsStore.getState().openProjectWorkspace(alpha.id)
    expect(labels()).toEqual(['alpha', 'beta', 'gamma'])
    expect(useProjectsStore.getState().workspace.activeTabId).toBe(
      useProjectsStore.getState().workspace.tabs[0].id,
    )
  })

  it('drops the tab used least recently when the bar is full, not the leftmost', () => {
    const extra = Array.from({ length: MAX_WORKSPACE_TABS - 3 }, (_, index) =>
      project(`extra-${index}`),
    )
    useProjectsStore.setState({ projects: [...useProjectsStore.getState().projects, ...extra] })
    for (const item of extra) useProjectsStore.getState().openProjectWorkspace(item.id)
    const [alpha, beta] = useProjectsStore.getState().workspace.tabs
    useProjectsStore.getState().activateWorkspaceTab(alpha.id)
    useProjectsStore.getState().moveWorkspaceTab(beta.id, MAX_WORKSPACE_TABS - 1)

    const next = project('next')
    useProjectsStore.setState({ projects: [...useProjectsStore.getState().projects, next] })
    useProjectsStore.getState().openProjectWorkspace(next.id)

    expect(labels()).toHaveLength(MAX_WORKSPACE_TABS)
    expect(labels()).not.toContain('beta')
    expect(labels()[0]).toBe('alpha')
    expect(labels().at(-1)).toBe('next')
  })
})
