import { describe, expect, it } from 'vitest'

import type { ChatAssistantMessage, ChatConversation } from '../types'
import {
  applyClaudeEvent,
  applyCodexEvent,
  applyProcessExit,
  type ChatLive,
  closeOpenTurns,
  codexCommandText,
  codexTurnsToMessages,
  conversationMarkdown,
  handoffContext,
  IDLE_LIVE,
  modelLabel,
  titleFromPrompt,
  transcriptToMessages,
} from './chatStream'

function conversation(): ChatConversation {
  return {
    id: 'c1',
    agent: 'claude',
    title: 'fix the parser',
    cwd: 'D:\\repo',
    projectId: null,
    model: 'opus',
    permissionMode: 'acceptEdits',
    sessionId: null,
    createdAt: 0,
    updatedAt: 0,
    messages: [{ role: 'user', id: 'u1', text: 'fix the parser', at: 0 }],
  }
}

function run(events: Record<string, unknown>[]) {
  let state: { conv: ChatConversation; live: ChatLive } = {
    conv: conversation(),
    live: { ...IDLE_LIVE, busy: true },
  }
  events.forEach((event, index) => {
    state = applyClaudeEvent(state.conv, state.live, event, 1000 + index * 1000)
  })
  return state
}

function lastAssistant(conv: ChatConversation): ChatAssistantMessage {
  const last = conv.messages[conv.messages.length - 1]
  if (last.role !== 'assistant') throw new Error('no assistant message')
  return last
}

describe('applyClaudeEvent', () => {
  it('takes the session and model from init', () => {
    const { conv } = run([
      { type: 'system', subtype: 'init', session_id: 'abc-1', model: 'claude-opus-5-5' },
    ])
    expect(conv.sessionId).toBe('abc-1')
    expect(conv.resolvedModel).toBe('claude-opus-5-5')
  })

  it('streams text into the draft and moves it into a block when the message lands', () => {
    const streaming = run([
      {
        type: 'stream_event',
        event: { type: 'content_block_start', content_block: { type: 'text' } },
      },
      {
        type: 'stream_event',
        event: { type: 'content_block_delta', delta: { type: 'text_delta', text: 'Fou' } },
      },
      {
        type: 'stream_event',
        event: { type: 'content_block_delta', delta: { type: 'text_delta', text: 'nd it.' } },
      },
    ])
    expect(streaming.live.draft).toBe('Found it.')

    const landed = applyClaudeEvent(
      streaming.conv,
      streaming.live,
      { type: 'assistant', message: { content: [{ type: 'text', text: 'Found it.' }] } },
      9000,
    )
    expect(landed.live.draft).toBe('')
    expect(lastAssistant(landed.conv).blocks).toEqual([{ kind: 'text', text: 'Found it.' }])
  })

  it('pairs a tool result with its call and times it', () => {
    const { conv } = run([
      {
        type: 'assistant',
        message: {
          content: [{ type: 'tool_use', id: 't1', name: 'Read', input: { file_path: 'a.rs' } }],
        },
      },
      {
        type: 'user',
        message: {
          content: [
            {
              type: 'tool_result',
              tool_use_id: 't1',
              content: [{ type: 'text', text: 'fn main() {}' }],
            },
          ],
        },
      },
    ])
    const [tool] = lastAssistant(conv).blocks
    expect(tool).toMatchObject({
      kind: 'tool',
      name: 'Read',
      result: 'fn main() {}',
      isError: false,
      startedAt: 1000,
      endedAt: 2000,
    })
  })

  it('measures thinking from its first streamed block', () => {
    const { conv } = run([
      {
        type: 'stream_event',
        event: { type: 'content_block_start', content_block: { type: 'thinking' } },
      },
      { type: 'assistant', message: { content: [{ type: 'thinking', thinking: 'hmm' }] } },
    ])
    expect(lastAssistant(conv).blocks[0]).toEqual({
      kind: 'thinking',
      text: 'hmm',
      durationMs: 1000,
    })
  })

  it('closes the turn on result with duration and tokens', () => {
    const { conv, live } = run([
      { type: 'assistant', message: { content: [{ type: 'text', text: 'Done.' }] } },
      {
        type: 'result',
        subtype: 'success',
        session_id: 'abc-1',
        duration_ms: 4800,
        usage: { input_tokens: 100, cache_read_input_tokens: 2000, output_tokens: 300 },
      },
    ])
    expect(live.busy).toBe(false)
    expect(conv.sessionId).toBe('abc-1')
    expect(lastAssistant(conv)).toMatchObject({ endedAt: 2000, durationMs: 4800, tokens: 2400 })
  })

  it('marks a turn we interrupted without calling it an error', () => {
    const { conv } = applyClaudeEvent(
      conversation(),
      { ...IDLE_LIVE, busy: true, interrupting: true },
      { type: 'result', subtype: 'error_during_execution', is_error: true },
      1000,
    )
    expect(lastAssistant(conv)).toMatchObject({ interrupted: true, error: undefined })
  })

  it('reports a failure nobody asked for as an error', () => {
    const { conv } = run([
      { type: 'result', subtype: 'error_during_execution', errors: ['tool crashed'] },
    ])
    expect(lastAssistant(conv)).toMatchObject({ error: 'tool crashed' })
    expect(lastAssistant(conv).interrupted).toBeUndefined()
  })
})

describe('applyProcessExit', () => {
  it('fails the open turn with the last stderr line', () => {
    const live: ChatLive = { ...IDLE_LIVE, busy: true, stderr: 'Invalid API key' }
    const { conv, live: after } = applyProcessExit(conversation(), live, 1, 5000)
    expect(after.busy).toBe(false)
    expect(lastAssistant(conv).error).toBe('Invalid API key')
  })

  it('leaves an idle conversation alone', () => {
    const before = conversation()
    expect(applyProcessExit(before, IDLE_LIVE, 0, 5000).conv).toBe(before)
  })
})

describe('labels', () => {
  it('names models the way people say them', () => {
    expect(modelLabel('claude-opus-5-5')).toBe('Opus 5.5')
    expect(modelLabel('claude-sonnet-4-20250514')).toBe('Sonnet 4')
    expect(modelLabel('claude-opus-4-1-20250805')).toBe('Opus 4.1')
    expect(modelLabel('opus')).toBe('Opus')
  })

  it('titles a conversation by the first line of its prompt', () => {
    expect(titleFromPrompt('  fix the parser\nit drops events')).toBe('fix the parser')
    expect(titleFromPrompt('x'.repeat(80))).toHaveLength(60)
  })
})

describe('closeOpenTurns', () => {
  it('ends a reply the app closed on so it does not load as still streaming', () => {
    const conv: ChatConversation = {
      ...conversation(),
      messages: [
        ...conversation().messages,
        { role: 'assistant', id: 'a1', blocks: [], startedAt: 10 },
      ],
    }
    const [, reply] = closeOpenTurns(conv).messages
    expect(reply).toMatchObject({ endedAt: 10, interrupted: true })
  })
})

describe('transcriptToMessages', () => {
  it('rebuilds a terminal session as chat turns', () => {
    const base = { ...conversation(), messages: [] }
    const result = transcriptToMessages(base, [
      {
        type: 'user',
        timestamp: '2026-12-08T10:00:00Z',
        message: { role: 'user', content: 'fix the parser' },
      },
      { type: 'user', isMeta: true, message: { role: 'user', content: 'Caveat: ignore' } },
      {
        type: 'assistant',
        timestamp: '2026-12-08T10:00:02Z',
        message: {
          model: 'claude-opus-5-5',
          content: [{ type: 'tool_use', id: 't1', name: 'Read', input: {} }],
        },
      },
      {
        type: 'user',
        timestamp: '2026-12-08T10:00:03Z',
        message: { content: [{ type: 'tool_result', tool_use_id: 't1', content: 'ok' }] },
      },
      {
        type: 'assistant',
        timestamp: '2026-12-08T10:00:05Z',
        message: { model: 'claude-opus-5-5', content: [{ type: 'text', text: 'Fixed.' }] },
      },
      {
        type: 'user',
        timestamp: '2026-12-08T10:01:00Z',
        message: { role: 'user', content: '<command-name>/clear</command-name>' },
      },
    ])
    expect(result.resolvedModel).toBe('claude-opus-5-5')
    expect(result.messages.map((message) => message.role)).toEqual(['user', 'assistant'])
    const reply = result.messages[1]
    if (reply.role !== 'assistant') throw new Error('expected a reply')
    expect(reply.blocks.map((block) => block.kind)).toEqual(['tool', 'text'])
    expect(reply.endedAt).toBeDefined()
  })
})

describe('applyCodexEvent', () => {
  function runCodex(events: Record<string, unknown>[]) {
    let state: { conv: ChatConversation; live: ChatLive } = {
      conv: { ...conversation(), agent: 'codex' },
      live: { ...IDLE_LIVE, busy: true },
    }
    events.forEach((event, index) => {
      state = applyCodexEvent(state.conv, state.live, event, 1000 + index * 1000)
    })
    return state
  }

  it('streams a reply, runs a command and closes the turn', () => {
    const { conv, live } = runCodex([
      { method: 'turn/started', params: { turn: { id: 'turn-1' } } },
      { method: 'item/started', params: { item: { type: 'agentMessage', id: 'm1' } } },
      { method: 'item/agentMessage/delta', params: { itemId: 'm1', delta: 'Listing' } },
      {
        method: 'item/completed',
        params: { item: { type: 'agentMessage', id: 'm1', text: 'Listing.' } },
      },
      {
        method: 'item/started',
        params: {
          item: {
            type: 'commandExecution',
            id: 'c1',
            command: String.raw`"C:\Program Files\PowerShell\7\pwsh.exe" -Command dir`,
          },
        },
      },
      { method: 'item/commandExecution/outputDelta', params: { itemId: 'c1', delta: 'a.txt\n' } },
      {
        method: 'item/completed',
        params: {
          item: { type: 'commandExecution', id: 'c1', exitCode: 0, aggregatedOutput: 'a.txt\n' },
        },
      },
      {
        method: 'thread/tokenUsage/updated',
        params: { tokenUsage: { last: { totalTokens: 1700 } } },
      },
      {
        method: 'turn/completed',
        params: { turn: { id: 'turn-1', status: 'completed', durationMs: 5569 } },
      },
    ])
    expect(live.busy).toBe(false)
    const reply = lastAssistant(conv)
    expect(reply.blocks).toMatchObject([
      { kind: 'text', text: 'Listing.' },
      { kind: 'tool', name: 'Bash', input: { command: 'dir' }, result: 'a.txt\n', isError: false },
    ])
    expect(reply).toMatchObject({ durationMs: 5569, tokens: 1700 })
  })

  it('keeps the turn id so it can be interrupted', () => {
    const { live } = runCodex([{ method: 'turn/started', params: { turn: { id: 'turn-9' } } }])
    expect(live.turnId).toBe('turn-9')
  })

  it('marks a failed command and an interrupted turn', () => {
    const { conv } = runCodex([
      {
        method: 'item/started',
        params: { item: { type: 'commandExecution', id: 'c1', command: 'npm test' } },
      },
      {
        method: 'item/completed',
        params: { item: { type: 'commandExecution', id: 'c1', exitCode: 1 } },
      },
      { method: 'turn/completed', params: { turn: { status: 'interrupted' } } },
    ])
    const reply = lastAssistant(conv)
    expect(reply.blocks[0]).toMatchObject({ isError: true })
    expect(reply.interrupted).toBe(true)
  })

  it('strips the shell wrapper Codex puts around commands', () => {
    expect(codexCommandText(String.raw`"C:\x\pwsh.exe" -Command "git status"`)).toBe('git status')
    expect(codexCommandText('bash -lc ls')).toBe('bash -lc ls')
  })
})

describe('handoffContext', () => {
  it('carries prompts, replies and tool calls to the next agent', () => {
    const conv: ChatConversation = {
      ...conversation(),
      messages: [
        { role: 'user', id: 'u1', text: 'fix the parser', at: 0 },
        {
          role: 'assistant',
          id: 'a1',
          startedAt: 0,
          endedAt: 1,
          blocks: [
            {
              kind: 'tool',
              id: 't1',
              name: 'Bash',
              input: { command: 'npm test' },
              isError: true,
              startedAt: 0,
            },
            { kind: 'text', text: 'The test fails on chunked input.' },
          ],
        },
      ],
    }
    const context = handoffContext(conv, 'Claude Code')
    expect(context).toContain('started with Claude Code')
    expect(context).toContain('User: fix the parser')
    expect(context).toContain('[tools: Bash npm test (failed)]')
    expect(context).toContain('The test fails on chunked input.')
    expect(context).not.toContain('left out')
  })

  it('keeps the most recent messages when the conversation is long', () => {
    const messages = Array.from({ length: 40 }, (_, index) => ({
      role: 'user' as const,
      id: `u${index}`,
      text: `message ${index} ${'x'.repeat(600)}`,
      at: index,
    }))
    const context = handoffContext({ ...conversation(), messages }, 'Codex')
    expect(context).toContain('message 39')
    expect(context).not.toContain('message 0 ')
    expect(context).toContain('left out')
  })
})

describe('codexTurnsToMessages', () => {
  it('rebuilds bubbles from a resumed thread', () => {
    const turns = [
      {
        id: 't1',
        status: 'completed',
        durationMs: 4712,
        items: [
          {
            type: 'userMessage',
            id: 'i1',
            content: [
              { type: 'text', text: 'Describe this image.' },
              { type: 'localImage', path: String.raw`D:\docs\logo.png` },
            ],
            startedAtMs: 1000,
            completedAtMs: 1000,
          },
          {
            type: 'commandExecution',
            id: 'i2',
            command: 'ls',
            aggregatedOutput: 'a.txt',
            exitCode: 0,
            startedAtMs: 2000,
            completedAtMs: 2500,
          },
          {
            type: 'agentMessage',
            id: 'i3',
            text: 'A logo.',
            startedAtMs: 3000,
            completedAtMs: 3200,
          },
        ],
      },
    ]
    const result = codexTurnsToMessages({ ...conversation(), agent: 'codex', messages: [] }, turns)
    expect(result.messages).toHaveLength(2)
    const [user, reply] = result.messages
    expect(user).toMatchObject({ role: 'user', text: 'Describe this image.' })
    expect(user.role === 'user' && user.attachments?.[0]?.name).toBe('logo.png')
    const assistant = reply as ChatAssistantMessage
    expect(assistant.durationMs).toBe(4712)
    expect(assistant.blocks.map((block) => block.kind)).toEqual(['tool', 'text'])
    expect(result.updatedAt).toBe(3200)
  })
})

describe('conversationMarkdown', () => {
  it('writes prompts, replies and tool lines in order', () => {
    const conv: ChatConversation = {
      ...conversation(),
      messages: [
        { role: 'user', id: 'u1', text: 'fix the parser', at: 0 },
        {
          role: 'assistant',
          id: 'a1',
          startedAt: 0,
          endedAt: 1,
          blocks: [
            {
              kind: 'tool',
              id: 't1',
              name: 'Bash',
              input: { command: 'npm test' },
              startedAt: 0,
              endedAt: 1,
            },
            { kind: 'text', text: 'Fixed.' },
          ],
        },
      ],
    }
    expect(conversationMarkdown(conv, { user: 'You', agent: 'Claude Code' })).toBe(
      [
        '# fix the parser',
        '',
        '`D:\\repo`',
        '',
        '## You',
        '',
        'fix the parser',
        '',
        '## Claude Code',
        '',
        '> Bash npm test',
        '',
        'Fixed.',
        '',
      ].join('\n'),
    )
  })
})

describe('context usage', () => {
  it('counts the last Claude call and takes the window from the result', () => {
    const { conv } = run([
      {
        type: 'assistant',
        message: {
          model: 'claude-opus-5-5',
          content: [{ type: 'text', text: 'ok' }],
          usage: {
            input_tokens: 10,
            cache_read_input_tokens: 17000,
            cache_creation_input_tokens: 900,
            output_tokens: 90,
          },
        },
      },
      {
        type: 'result',
        subtype: 'success',
        modelUsage: { 'claude-opus-5-5': { contextWindow: 200000 } },
      },
    ])
    expect(conv.context).toEqual({ used: 18000, window: 200000 })
  })

  it('reads the Codex token usage and its context window', () => {
    const { conv } = applyCodexEvent(
      conversation(),
      IDLE_LIVE,
      {
        method: 'thread/tokenUsage/updated',
        params: { tokenUsage: { last: { totalTokens: 52000 }, modelContextWindow: 258000 } },
      },
      1000,
    )
    expect(conv.context).toEqual({ used: 52000, window: 258000 })
  })
})
