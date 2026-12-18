import { beforeEach, describe, expect, it, vi } from 'vitest'

import { cleanupPtys } from '../lib/terminals/terminalLifecycle'
import { EMPTY_PROJECTS_FILE } from '../lib/types'
import { useChatStore } from './chatStore'
import { canSwitchTerminalToChat, switchTerminalToChat } from './chatStore.terminalSwitch'
import { useProjectsStore } from './projectsStore'

vi.mock('../lib/terminals/terminalLifecycle', () => ({ cleanupPtys: vi.fn() }))

const CWD = 'C:\\repo'
const store = () => useProjectsStore.getState()
const terminals = (projectId: string) =>
  store().projects.find((item) => item.id === projectId)?.terminals ?? []
const continueSession = vi.fn(async () => 'conv-1')

function agentTerminal(projectId: string, sessionId?: string) {
  const terminal = store().createTerminal(projectId, {
    name: 'Claude',
    cwd: CWD,
    firstTab: { type: 'claude', cwd: CWD },
  })
  store().setSubTabPtyId(projectId, terminal.id, terminal.activeTabId, 'pty-1')
  if (sessionId) store().setSubTabSessionId(projectId, terminal.id, terminal.activeTabId, sessionId)
  return terminals(projectId).find((item) => item.id === terminal.id)!
}

function shellTerminal(projectId: string) {
  return store().createTerminal(projectId, {
    name: 'Shell',
    cwd: CWD,
    firstTab: { type: 'shell', cwd: CWD },
  })
}

beforeEach(() => {
  vi.clearAllMocks()
  useProjectsStore.setState({ ...structuredClone(EMPTY_PROJECTS_FILE), hydrated: false })
  useChatStore.setState({ continueSession, reclaim: vi.fn() })
})

describe('switching a terminal to chat', () => {
  it('turns the terminal into a chat pane in the same place and stops its process', async () => {
    const p = store().createProject({ name: 'App' })
    const first = shellTerminal(p.id)
    const agent = agentTerminal(p.id, 'session-1')
    const last = shellTerminal(p.id)

    await switchTerminalToChat(p.id, agent.id)

    expect(continueSession).toHaveBeenCalledWith(
      expect.objectContaining({ agent: 'claude', cwd: CWD, sessionId: 'session-1' }),
      false,
    )
    expect(cleanupPtys).toHaveBeenCalledWith(['pty-1'])
    expect(terminals(p.id).map((item) => item.id)).toEqual([first.id, agent.id, last.id])
    expect(terminals(p.id)[1]).toMatchObject({
      kind: 'chat',
      chatConversationId: 'conv-1',
      tabs: [],
    })
  })

  it('closes the terminal when a chat pane already shows the session', async () => {
    const p = store().createProject({ name: 'App' })
    const agent = agentTerminal(p.id, 'session-1')
    const chat = store().createChatPane(p.id, { conversationId: 'conv-1', name: 'Chat', cwd: CWD })

    await switchTerminalToChat(p.id, agent.id)

    expect(terminals(p.id).map((item) => item.id)).toEqual([chat.id])
  })

  it('is offered only for one Claude or Codex tab that has a session', () => {
    const p = store().createProject({ name: 'App' })
    const shell = shellTerminal(p.id)
    const fresh = agentTerminal(p.id)
    const resumable = agentTerminal(p.id, 'session-1')
    expect(canSwitchTerminalToChat(p.id, shell)).toBe(false)
    expect(canSwitchTerminalToChat(p.id, fresh)).toBe(false)
    expect(canSwitchTerminalToChat(p.id, resumable)).toBe(true)

    store().createSubTab(p.id, resumable.id, { type: 'shell', cwd: CWD })
    const withTwoTabs = terminals(p.id).find((item) => item.id === resumable.id)!
    expect(canSwitchTerminalToChat(p.id, withTwoTabs)).toBe(false)
  })
})
