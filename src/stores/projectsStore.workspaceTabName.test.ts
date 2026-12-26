import { nanoid } from 'nanoid'
import { afterEach, describe, expect, it } from 'vitest'

import { makeDefaultTerminal, newContainer } from '../lib/terminals/terminalFactory'
import type { Project, WorkspaceTab } from '../lib/types'
import { workspaceTabLabel } from '../lib/workspace/workspaceNavigation'
import { useProjectsStore } from './projectsStore'

function projectWithChat(name: string): Project {
  return {
    id: nanoid(),
    name,
    groupId: null,
    terminals: [
      makeDefaultTerminal({
        name: `${name} chat`,
        cwd: '/tmp',
        firstTab: { type: 'shell', cwd: '/tmp' },
      }),
    ],
    layoutMode: 'auto',
    collapsed: false,
    createdAt: Date.now(),
  }
}

function openChatTab(project: Project): WorkspaceTab {
  const terminal = project.terminals[0]
  const tab: WorkspaceTab = {
    id: nanoid(),
    kind: 'terminal',
    sourceId: terminal.id,
    sourceProjectId: project.id,
    label: terminal.name,
    snapshot: {
      containers: [newContainer(project.id, [terminal.id], 'auto')],
      activeProjectId: project.id,
      activeGroupId: null,
      focusedTerminalId: terminal.id,
      workspaceFlat: false,
      fullscreenContainerId: null,
    },
    createdAt: Date.now(),
    updatedAt: Date.now(),
  }
  useProjectsStore.setState({
    workspace: {
      ...useProjectsStore.getState().workspace,
      containers: tab.snapshot.containers,
      tabs: [tab],
      activeTabId: tab.id,
      activeGroupId: null,
    },
  })
  return tab
}

function shownName(tabId: string): string | undefined {
  const tab = useProjectsStore.getState().workspace.tabs.find((item) => item.id === tabId)
  return tab && workspaceTabLabel(tab)
}

describe('renaming a top-bar tab', () => {
  const initialProjects = useProjectsStore.getState().projects

  afterEach(() => {
    useProjectsStore.setState({
      projects: initialProjects,
      workspace: {
        ...useProjectsStore.getState().workspace,
        containers: [],
        tabs: [],
        activeTabId: null,
        activeGroupId: null,
        history: [],
        historyIndex: -1,
      },
    })
  })

  it('keeps the chosen name after a chat from another project joins the tab', () => {
    const riskEngine = projectWithChat('Risk Engine')
    const charts = projectWithChat('Charts')
    useProjectsStore.setState({ projects: [riskEngine, charts] })
    const tab = openChatTab(riskEngine)

    useProjectsStore.getState().renameWorkspaceTab(tab.id, '  Order flow  ')
    useProjectsStore.getState().addTerminalToWorkspace(charts.id, charts.terminals[0].id)

    const updated = useProjectsStore.getState().workspace.tabs.find((item) => item.id === tab.id)
    expect(updated?.kind).toBe('composition')
    expect(shownName(tab.id)).toBe('Order flow')
  })

  it('goes back to the automatic name when the name is cleared', () => {
    const riskEngine = projectWithChat('Risk Engine')
    useProjectsStore.setState({ projects: [riskEngine] })
    const tab = openChatTab(riskEngine)

    useProjectsStore.getState().renameWorkspaceTab(tab.id, 'Order flow')
    useProjectsStore.getState().renameWorkspaceTab(tab.id, '   ')

    expect(shownName(tab.id)).toBe('Risk Engine chat')
  })

  it('leaves a renamed chat tab on its own name when the chat is renamed', () => {
    const riskEngine = projectWithChat('Risk Engine')
    useProjectsStore.setState({ projects: [riskEngine] })
    const tab = openChatTab(riskEngine)

    useProjectsStore.getState().renameWorkspaceTab(tab.id, 'Order flow')
    useProjectsStore.getState().renameTerminal(riskEngine.id, riskEngine.terminals[0].id, 'other')

    expect(shownName(tab.id)).toBe('Order flow')
  })
})
