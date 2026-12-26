import { beforeEach, describe, expect, it } from 'vitest'

import { useProjectsStore } from '../../stores/projectsStore'
import { useTerminalsStore } from '../../stores/terminalsStore'
import { EMPTY_PROJECTS_FILE } from '../types'
import { recordWorkingAgents, takeWorkingAgentsSnapshot } from './workingAgents'

const projects = () => useProjectsStore.getState()
const terminals = () => useTerminalsStore.getState()

function agentTab(
  projectId: string,
  name: string,
  type: 'claude' | 'shell' = 'claude',
  sessionId: string | null = `session-${name}`,
) {
  const terminal = projects().createTerminal(projectId, {
    name,
    cwd: 'C:\\repo',
    firstTab: { type, cwd: 'C:\\repo' },
  })
  const ptyId = `pty-${name}`
  projects().setSubTabPtyId(projectId, terminal.id, terminal.activeTabId, ptyId)
  projects().setSubTabSessionId(
    projectId,
    terminal.id,
    terminal.activeTabId,
    sessionId ?? undefined,
  )
  terminals().registerPty(ptyId)
  return { terminalId: terminal.id, tabId: terminal.activeTabId, ptyId }
}

beforeEach(() => {
  localStorage.clear()
  useProjectsStore.setState({ ...structuredClone(EMPTY_PROJECTS_FILE), hydrated: false })
  terminals().reset()
})

describe('working agents snapshot', () => {
  it('keeps only the agents that were working when the app stopped, across a restart', () => {
    const project = projects().createProject({ name: 'App' })
    const busy = agentTab(project.id, 'busy')
    agentTab(project.id, 'idle')
    const shell = agentTab(project.id, 'shell', 'shell')
    const stop = recordWorkingAgents()

    terminals().setStatus(busy.ptyId, 'working')
    terminals().setStatus(shell.ptyId, 'working')
    stop()

    expect(takeWorkingAgentsSnapshot()).toEqual([
      { projectId: project.id, terminalId: busy.terminalId, tabId: busy.tabId },
    ])
    expect(takeWorkingAgentsSnapshot()).toEqual([])
  })

  it('forgets an agent once it stops working', () => {
    const project = projects().createProject({ name: 'App' })
    const busy = agentTab(project.id, 'busy')
    const stop = recordWorkingAgents()

    terminals().setStatus(busy.ptyId, 'working')
    terminals().setStatus(busy.ptyId, 'waiting')
    stop()

    expect(takeWorkingAgentsSnapshot()).toEqual([])
  })

  it('leaves out a working agent with no saved conversation until one is saved', () => {
    const project = projects().createProject({ name: 'App' })
    const fresh = agentTab(project.id, 'fresh', 'claude', null)
    const stop = recordWorkingAgents()

    terminals().setStatus(fresh.ptyId, 'working')
    expect(takeWorkingAgentsSnapshot()).toEqual([])

    projects().setSubTabSessionId(project.id, fresh.terminalId, fresh.tabId, 'session-fresh')
    stop()

    expect(takeWorkingAgentsSnapshot()).toEqual([
      { projectId: project.id, terminalId: fresh.terminalId, tabId: fresh.tabId },
    ])
  })

  it('ignores a stored value that is not a list of agent references', () => {
    localStorage.setItem('alethe:default:crash-resume:working-agents', '{"projectId":1}')
    expect(takeWorkingAgentsSnapshot()).toEqual([])
    localStorage.setItem('alethe:default:crash-resume:working-agents', 'not json')
    expect(takeWorkingAgentsSnapshot()).toEqual([])
  })
})
