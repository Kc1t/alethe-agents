import { describe, expect, it, vi } from 'vitest'

const store = vi.hoisted(() => ({
  createTerminal: vi.fn(),
  createAgentTerminal: vi.fn(),
  setSubTabSessionId: vi.fn(),
}))

vi.mock('../../../stores/projectsStore', () => ({
  useProjectsStore: { getState: () => store },
}))

import type { Project } from '../../../lib/types'
import { createResumedTerminal, findOpenChat, recentTerminalFolders } from './newTerminalResume'

describe('createResumedTerminal', () => {
  it('opens the pane in the chat folder and points its tab at the chosen chat', () => {
    store.createTerminal.mockReturnValue({ id: 'terminal-9', activeTabId: 'tab-9' })
    const creation = {
      name: 'Claude Code',
      cwd: 'C:/repo',
      gridId: 'grid-1',
      firstTab: { type: 'claude' as const, cwd: 'C:/repo', extraArgs: ['--yolo'] },
    }

    const terminal = createResumedTerminal('project-1', creation, {
      id: 'session-1',
      title: 'Risk on AWS',
    })

    expect(terminal.id).toBe('terminal-9')
    expect(store.createAgentTerminal).not.toHaveBeenCalled()
    expect(store.createTerminal).toHaveBeenCalledWith('project-1', {
      ...creation,
      name: 'Risk on AWS',
    })
    expect(store.setSubTabSessionId).toHaveBeenCalledWith(
      'project-1',
      'terminal-9',
      'tab-9',
      'session-1',
    )
  })
})

describe('recentTerminalFolders', () => {
  it('keeps one entry per folder, most recently used first', () => {
    const projects = [
      {
        terminals: [
          { cwd: 'C:/old', lastUsedAt: 1, tabs: [{ cwd: 'c:/OLD/' }] },
          { cwd: 'C:/new', lastUsedAt: 5, tabs: [] },
          { cwd: 'C:/mid', lastUsedAt: 3, tabs: [] },
        ],
      },
    ] as unknown as Project[]

    expect(recentTerminalFolders(projects)).toEqual(['C:/new', 'C:/mid', 'C:/old'])
  })
})

describe('findOpenChat', () => {
  const projects = [
    {
      id: 'project-1',
      terminals: [
        { id: 'terminal-1', tabs: [{ id: 'tab-1', type: 'codex', sessionId: 'session-1' }] },
        { id: 'terminal-2', tabs: [{ id: 'tab-2', type: 'claude', sessionId: 'session-1' }] },
      ],
    },
  ] as unknown as Project[]

  it('finds the tab that already holds the chat', () => {
    expect(findOpenChat(projects, 'claude', 'session-1')).toEqual({
      projectId: 'project-1',
      terminalId: 'terminal-2',
      tabId: 'tab-2',
    })
  })

  it('ignores a closed chat and another agent with the same id', () => {
    expect(findOpenChat(projects, 'claude', 'session-2')).toBeNull()
    expect(findOpenChat(projects, 'gemini', 'session-1')).toBeNull()
  })
})
