import { beforeEach, describe, expect, it, vi } from 'vitest'

import { chatWrite } from '../lib/tauri'
import type { ChatApproval, ChatConversation } from '../lib/types'
import { useChatStore } from './chatStore'
import { approvalsSkippedBy, skipsApproval, switchesLive } from './chatStore.approvals'

vi.mock('../lib/tauri', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/tauri')>()),
  chatWrite: vi.fn(async () => {}),
  chatStoreSave: vi.fn(async () => {}),
}))

const approval = (requestId: string, tool: string, questions?: ChatApproval['questions']) => ({
  requestId,
  agent: 'claude' as const,
  tool,
  detail: tool,
  input: {},
  questions,
})

const question = {
  id: 'q',
  header: 'Q',
  question: 'Q?',
  options: [],
  multiSelect: false,
  allowOther: true,
}

const conversation: ChatConversation = {
  id: 'conv-1',
  agent: 'claude',
  title: 'Chat',
  cwd: 'C:\\repo',
  projectId: null,
  model: 'opus',
  permissionMode: 'default',
  sessionId: 'session-1',
  createdAt: 0,
  updatedAt: 0,
  messages: [],
}

describe('bypassing permissions in a running chat', () => {
  beforeEach(() => {
    vi.mocked(chatWrite).mockClear()
    useChatStore.setState({
      conversations: [conversation],
      panes: [conversation.id],
      approvals: {
        [conversation.id]: [
          approval('bash', 'Bash'),
          approval('ask', 'AskUserQuestion', [question]),
        ],
      },
    })
  })

  it('lets every tool through without asking, except a question for the person', () => {
    expect(skipsApproval('bypassPermissions', 'Bash')).toBe(true)
    expect(skipsApproval('bypassPermissions', 'AskUserQuestion')).toBe(false)
    expect(skipsApproval('acceptEdits', 'Bash')).toBe(false)
  })

  it('restarts the chat to enter bypass, since Claude refuses that switch live', () => {
    expect(switchesLive('bypassPermissions')).toBe(false)
    expect(switchesLive('plan')).toBe(true)
  })

  it('allows the tool calls already waiting and keeps the questions', async () => {
    useChatStore.getState().setPermissionMode(0, 'bypassPermissions')
    await vi.waitFor(() => expect(chatWrite).toHaveBeenCalledTimes(1))

    expect(chatWrite).toHaveBeenCalledWith(conversation.id, {
      type: 'control_response',
      response: expect.objectContaining({
        request_id: 'bash',
        response: expect.objectContaining({ behavior: 'allow' }),
      }),
    })
    expect(
      useChatStore.getState().approvals[conversation.id].map((item) => item.requestId),
    ).toEqual(['ask'])
    expect(useChatStore.getState().conversations[0].permissionMode).toBe('bypassPermissions')
  })

  it('picks only the waiting tool calls that bypass covers', () => {
    const waiting = [approval('bash', 'Bash'), approval('ask', 'AskUserQuestion', [question])]
    expect(approvalsSkippedBy('bypassPermissions', waiting).map((item) => item.requestId)).toEqual([
      'bash',
    ])
    expect(approvalsSkippedBy('default', waiting)).toEqual([])
  })
})
