import { nanoid } from 'nanoid'
import { afterEach, describe, expect, it } from 'vitest'

import { makeDefaultTerminal } from '../lib/terminals/terminalFactory'
import type { Project } from '../lib/types'
import { useProjectsStore } from './projectsStore'

function projectWithChats(name: string, count: number): Project {
  return {
    id: nanoid(),
    name,
    groupId: null,
    terminals: Array.from({ length: count }, (_, index) =>
      makeDefaultTerminal({
        name: `${name} chat ${index + 1}`,
        cwd: '/tmp',
        firstTab: { type: 'shell', cwd: '/tmp' },
      }),
    ),
    layoutMode: 'auto',
    collapsed: false,
    createdAt: Date.now(),
  }
}

const chat = (project: Project, index: number) => ({
  projectId: project.id,
  terminalId: project.terminals[index].id,
})

describe('opening chats from several projects together', () => {
  const initialProjects = useProjectsStore.getState().projects
  const initialPreferences = useProjectsStore.getState().preferences

  afterEach(() => {
    useProjectsStore.setState({
      projects: initialProjects,
      preferences: initialPreferences,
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

  it('opens a new tab with only the picked chats, in one shared grid', () => {
    const riskEngine = projectWithChats('Risk Engine', 3)
    const charts = projectWithChats('Charts', 2)
    useProjectsStore.setState({ projects: [riskEngine, charts] })

    useProjectsStore
      .getState()
      .openTerminalsTogether([chat(riskEngine, 0), chat(charts, 1), chat(riskEngine, 2)])

    const { workspace, preferences } = useProjectsStore.getState()
    const tab = workspace.tabs.find((item) => item.id === workspace.activeTabId)
    expect(tab?.kind).toBe('composition')
    expect(workspace.containers.map((c) => [c.projectId, c.paneIds])).toEqual([
      [riskEngine.id, [riskEngine.terminals[0].id, riskEngine.terminals[2].id]],
      [charts.id, [charts.terminals[1].id]],
    ])
    expect(preferences.workspaceFlat).toBe(true)
    expect(tab?.snapshot.workspaceFlat).toBe(true)
  })

  it('keeps the tab that was open and adds the new one next to it', () => {
    const riskEngine = projectWithChats('Risk Engine', 2)
    const charts = projectWithChats('Charts', 1)
    useProjectsStore.setState({ projects: [riskEngine, charts] })
    useProjectsStore.getState().openTerminalWorkspace(riskEngine.id, riskEngine.terminals[1].id)
    const firstTabId = useProjectsStore.getState().workspace.activeTabId

    useProjectsStore.getState().openTerminalsTogether([chat(riskEngine, 0), chat(charts, 0)])

    const { workspace } = useProjectsStore.getState()
    expect(workspace.tabs.map((item) => item.id)).toContain(firstTabId)
    expect(workspace.activeTabId).not.toBe(firstTabId)
    expect(workspace.tabs).toHaveLength(2)
  })

  it('skips chats that no longer exist and does nothing when none is left', () => {
    const riskEngine = projectWithChats('Risk Engine', 1)
    useProjectsStore.setState({ projects: [riskEngine] })

    useProjectsStore
      .getState()
      .openTerminalsTogether([{ projectId: riskEngine.id, terminalId: 'gone' }])

    expect(useProjectsStore.getState().workspace.tabs).toHaveLength(0)
  })
})
