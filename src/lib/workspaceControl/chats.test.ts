import { afterEach, beforeEach, expect, it, vi } from 'vitest'

import {
  CHAT_TYPING_PAUSE_MS,
  resetChatDraftsForTests,
  saveChatDraft,
} from '../../components/ChatView/chatDrafts'
import { useChatStore } from '../../stores/chatStore'
import { processes } from '../../stores/chatStore.runtime'
import { useProjectsStore } from '../../stores/projectsStore'
import { IDLE_LIVE } from '../chat/chatStream'
import type { ChatConversation } from '../types'
import { handleWorkspaceRequest } from '.'
import { FOLDER, loadedStore, projectOf } from './testUtils'

const deliverNotice = vi.fn()
const CHAT: ChatConversation = {
  id: 'c1',
  agent: 'claude',
  title: 'Cart',
  cwd: FOLDER,
  projectId: 'p1',
  model: 'opus',
  permissionMode: 'default',
  sessionId: 's1',
  createdAt: 1,
  updatedAt: 1,
  messages: [],
}
const PLANNER = 'chat-c1'
const look = (plannerId = PLANNER) => handleWorkspaceRequest({ kind: 'chat', plannerId })
const wake = () => handleWorkspaceRequest({ kind: 'wake', plannerId: PLANNER, notice: 'News' })

beforeEach(() => {
  vi.useFakeTimers()
  deliverNotice.mockClear()
  resetChatDraftsForTests()
  useProjectsStore.setState(loadedStore(projectOf([])))
  processes.set('c1', { model: 'opus', permissionMode: 'default', effort: '' })
  useChatStore.setState({
    loaded: true,
    conversations: [CHAT],
    live: {},
    approvals: {},
    queued: {},
    deliverNotice,
  })
})

afterEach(() => {
  processes.clear()
  vi.useRealTimers()
})

it('sends the notice as a message to a chat that has nothing to do', async () => {
  expect(await look()).toEqual({ project: 'Shop', isFree: true })
  expect(await wake()).toBe(true)
  expect(deliverNotice).toHaveBeenCalledWith('c1', 'News')
})

it('leaves alone a chat that works, asks, waits with messages or was opened in a terminal', async () => {
  const approval = { requestId: 1, agent: 'claude', tool: 'Bash', detail: 'ls', at: 1 } as const
  const states = [
    { live: { c1: { ...IDLE_LIVE, busy: true } } },
    { approvals: { c1: [approval] } },
    { queued: { c1: [{ id: 'q', text: 'next', attachments: [] }] } },
    { conversations: [{ ...CHAT, openedInTerminalAt: 1 }] },
  ]
  for (const state of states) {
    const before = useChatStore.getState()
    useChatStore.setState(state)
    expect(await look()).toMatchObject({ isFree: false })
    expect(await wake()).toBe(false)
    useChatStore.setState(before)
  }
  expect(deliverNotice).not.toHaveBeenCalled()
})

it('never starts a chat whose agent is not running', async () => {
  processes.clear()
  expect(await wake()).toBe(false)
})

it('waits while the person writes there', async () => {
  saveChatDraft('0:c1', 'and the')
  vi.advanceTimersByTime(60_000)
  expect(await wake()).toBe(false)
  saveChatDraft('0:c1', '')
  expect(await wake()).toBe(false)
  vi.advanceTimersByTime(CHAT_TYPING_PAUSE_MS)
  expect(await wake()).toBe(true)
})

it('knows a chat that is gone from one not read yet', async () => {
  useChatStore.setState({ conversations: [] })
  expect(await look()).toBeNull()
  useChatStore.setState({ loaded: false })
  expect(await look()).toEqual({ project: null, isFree: false })
  // A closed terminal is no chat, whether or not the chats were read.
  expect(await look('tab-1')).toBeNull()
})
