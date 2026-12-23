import { describe, expect, it } from 'vitest'

import type { ChatConversation, ChatToolBlock, ChatUserMessage } from '../types'
import { interjectMessage, joinsRunningTurn } from './chatInterject'
import { applyClaudeEvent, applyCodexEvent, IDLE_LIVE } from './chatStream'

const tool: ChatToolBlock = { kind: 'tool', id: 't1', name: 'Bash', input: {}, startedAt: 1 }
const message: ChatUserMessage = { role: 'user', id: 'u-2', text: 'also this', at: 50 }

function conversation(blocks: ChatToolBlock[]): ChatConversation {
  return {
    id: 'c',
    agent: 'claude',
    title: 'Chat',
    cwd: 'C:\\repo',
    projectId: null,
    model: 'opus',
    permissionMode: 'default',
    sessionId: 's',
    createdAt: 0,
    updatedAt: 0,
    messages: [
      { role: 'user', id: 'u-1', text: 'go', at: 0 },
      { role: 'assistant', id: 'a-1', blocks, startedAt: 0 },
    ],
  }
}

describe('joinsRunningTurn', () => {
  it('keeps slash commands and shell runs for the end of the turn', () => {
    expect(joinsRunningTurn('use the other file')).toBe(true)
    expect(joinsRunningTurn('/compact')).toBe(false)
    expect(joinsRunningTurn('!git status')).toBe(false)
  })
})

describe('interjectMessage', () => {
  const busy = { ...IDLE_LIVE, busy: true }

  it('puts the message after what was done and opens a reply below it', () => {
    const { conv, live } = interjectMessage(conversation([tool]), busy, message)
    expect(conv.messages.map((item) => item.id)).toEqual(['u-1', 'a-1', 'u-2', 'a-u-2'])
    expect(conv.messages[1]).toMatchObject({ endedAt: 50 })
    expect(live.busy).toBe(true)
    const next = applyClaudeEvent(
      conv,
      live,
      { type: 'assistant', message: { content: [{ type: 'text', text: 'ok' }] } },
      60,
    )
    expect(next.conv.messages.at(-1)).toMatchObject({ blocks: [{ kind: 'text', text: 'ok' }] })
  })

  it('leaves no empty reply behind when nothing was answered yet', () => {
    const { conv } = interjectMessage(conversation([]), busy, message)
    expect(conv.messages.map((item) => item.id)).toEqual(['u-1', 'u-2', 'a-u-2'])
  })

  it('still records the output of a Codex command that was running', () => {
    const { conv, live } = interjectMessage(conversation([tool]), busy, message)
    const item = {
      id: 't1',
      type: 'commandExecution',
      command: 'ls',
      aggregatedOutput: 'files',
      exitCode: 0,
    }
    const next = applyCodexEvent(conv, live, { method: 'item/completed', params: { item } }, 60)
    expect(next.conv.messages[1]).toMatchObject({ blocks: [{ id: 't1', result: 'files' }] })
  })
})
