import { describe, expect, it } from 'vitest'

import type { ChatAssistantMessage, ChatConversation } from '../types'
import {
  acpTool,
  applyAcpModel,
  applyAcpUpdate,
  type ChatLive,
  finishAcpTurn,
  IDLE_LIVE,
  replayAcpUpdate,
} from './chatStream'

type Step = { conv: ChatConversation; live: ChatLive }
type Update = Record<string, unknown>

const DEEPSEEK = 'DeepSeek V4.1 Flash Free'
const CWD = '/repo'

const start = (): Step => ({
  conv: {
    id: 'c',
    agent: 'opencode',
    title: 'Chat',
    cwd: CWD,
    projectId: null,
    model: '',
    resolvedModel: DEEPSEEK,
    permissionMode: 'default',
    sessionId: 'ses_1',
    createdAt: 0,
    updatedAt: 0,
    messages: [
      { role: 'user', id: 'u-0', text: 'go', at: 0 },
      { role: 'assistant', id: 'a-0', blocks: [], startedAt: 0 },
    ],
  },
  live: { ...IDLE_LIVE, busy: true },
})
const thought = (text: string): Update => ({
  sessionUpdate: 'agent_thought_chunk',
  content: { type: 'text', text },
})
const said = (text: string): Update => ({
  sessionUpdate: 'agent_message_chunk',
  content: { type: 'text', text },
})
const retry = (status: number, nextRetryAt = '2026-12-29T20:15:36.497Z'): Update => ({
  sessionUpdate: 'session_info_update',
  _meta: { 'opencode/retry': { attempt: 2, nextRetryAt, error: { status } } },
})
const run = (step: Step, updates: Update[], from = 10) =>
  updates.reduce((at, update, i) => applyAcpUpdate(at.conv, at.live, update, from + i), step)
const reply = ({ conv }: Step) => conv.messages.at(-1) as ChatAssistantMessage

describe('a turn of OpenCode', () => {
  it('keeps text and thoughts live, and settles each when something else starts', () => {
    const thinking = run(start(), [thought('Let me '), thought('look')])
    expect(thinking.live).toMatchObject({ thinking: 'Let me look', thinkingSince: 10 })
    expect(reply(thinking).blocks).toEqual([])

    const writing = run(thinking, [said('Do'), said('ne')], 20)
    expect(writing.live).toMatchObject({ draft: 'Done', thinking: '', thinkingSince: null })
    expect(reply(writing).blocks).toEqual([
      { kind: 'thinking', text: 'Let me look', durationMs: 10 },
    ])

    const result = { stopReason: 'end_turn', usage: { totalTokens: 42 } }
    const done = finishAcpTurn(writing.conv, writing.live, result, 30)
    expect(done.live).toEqual(IDLE_LIVE)
    expect(reply(done)).toMatchObject({ endedAt: 30, tokens: 42 })
    expect(reply(done).interrupted).toBeUndefined()
    expect(reply(done).blocks.at(-1)).toEqual({ kind: 'text', text: 'Done' })
  })

  it('follows a command from its first word to its exit code', () => {
    const step = run(start(), [
      { sessionUpdate: 'tool_call', toolCallId: 't', name: 'shell', status: 'pending' },
      {
        sessionUpdate: 'tool_call_update',
        toolCallId: 't',
        status: 'in_progress',
        rawInput: { command: 'npm test', timeout: 1000 },
      },
      {
        sessionUpdate: 'tool_call_update',
        toolCallId: 't',
        status: 'completed',
        content: [{ type: 'content', content: { type: 'text', text: '1 failed' } }],
        rawOutput: { metadata: { exit: 1 } },
      },
    ])
    expect(reply(step).blocks).toEqual([
      expect.objectContaining({
        name: 'Bash',
        input: { command: 'npm test' },
        result: '1 failed',
        exitCode: 1,
        isError: true,
        endedAt: 12,
      }),
    ])
  })

  it('shows what an edit changed', () => {
    const tool = acpTool({
      toolCallId: 't',
      name: 'edit',
      locations: [{ path: '/repo/a.txt' }],
      rawInput: { path: 'a.txt', oldString: 'one', newString: 'two' },
      content: [{ type: 'diff', path: '/repo/a.txt', oldText: 'one', newText: 'two' }],
    })
    expect(tool).toMatchObject({
      name: 'Edit',
      input: { file_path: '/repo/a.txt', old_string: 'one', new_string: 'two' },
      paths: ['/repo/a.txt'],
    })
    expect(tool.diffs?.[0].hunks[0].lines).toEqual(['-one', '+two'])
  })

  it('marks a turn the person stopped, and closes what was running', () => {
    const step = run(start(), [{ sessionUpdate: 'tool_call', toolCallId: 't', name: 'shell' }])
    const done = finishAcpTurn(step.conv, step.live, { stopReason: 'cancelled' }, 30)
    expect(reply(done)).toMatchObject({ interrupted: true, blocks: [{ endedAt: 30 }] })
  })

  it('reads the size of the context', () => {
    const step = run(start(), [{ sessionUpdate: 'usage_update', used: 5000, size: 200_000 }])
    expect(step.conv.context).toEqual({ used: 5000, window: 200_000 })
  })
})

describe('the model that is answering', () => {
  const switchTo = (step: Step, name: string, now = 50) =>
    applyAcpModel(step.conv, step.live, name, now, true)

  it('is named on the reply without a notice when the chat chose it', () => {
    const step = start()
    const chosen = applyAcpModel(step.conv, step.live, 'Hy4', 5, false)
    expect(chosen.conv.resolvedModel).toBe('Hy4')
    expect(reply(chosen)).toMatchObject({ model: 'Hy4', blocks: [] })
  })

  it('leaves a line when the agent changes it, with the reason that comes right after', () => {
    const switched = switchTo(run(start(), [said('Half')]), 'Hy4')
    const step = run(switched, [retry(429)])
    expect(reply(step)).toMatchObject({
      model: 'Hy4',
      blocks: [
        { kind: 'text', text: 'Half' },
        { kind: 'notice', notice: 'modelSwitched', from: DEEPSEEK, to: 'Hy4', reason: 'quota' },
      ],
    })
  })

  it('skips the models that failed on the way to the one that answers', () => {
    const first = run(switchTo(start(), 'Hy4'), [retry(429)])
    const second = run(switchTo(first, 'Kilo Auto'), [retry(500)])
    expect(reply(second).blocks).toEqual([
      {
        kind: 'notice',
        notice: 'modelSwitched',
        from: DEEPSEEK,
        to: 'Kilo Auto',
        reason: 'quota',
      },
    ])
    expect(reply(switchTo(second, DEEPSEEK)).blocks).toEqual([])
  })

  it('tells how long the wait is, until something arrives', () => {
    const at = '2026-12-29T20:15:49.000Z'
    const waiting = run(start(), [retry(429, at)])
    expect(waiting.live.retry).toEqual({ attempt: 2, crowded: true, at: Date.parse(at) })
    expect(run(waiting, [said('Hi')]).live.retry).toBeNull()
    const over = { sessionUpdate: 'session_info_update', _meta: { 'opencode/retry': null } }
    expect(run(waiting, [over]).live.retry).toBeNull()
  })
})

describe('a session read back', () => {
  it('rebuilds both sides of the thread', () => {
    const user = (messageId: string, text: string): Update => ({
      sessionUpdate: 'user_message_chunk',
      messageId,
      content: { type: 'text', text },
    })
    const empty = start()
    const updates = [user('m1', 'first'), user('m1', ' ask'), said('answer'), user('m2', 'again')]
    const step = updates.reduce<Step>(
      (at, update, i) => replayAcpUpdate(at.conv, at.live, update, i),
      { conv: { ...empty.conv, messages: [] }, live: IDLE_LIVE },
    )
    expect(step.conv.messages).toMatchObject([
      { role: 'user', text: 'first ask' },
      { role: 'assistant', blocks: [{ text: 'answer' }], endedAt: 3 },
      { role: 'user', text: 'again' },
    ])
  })
})
