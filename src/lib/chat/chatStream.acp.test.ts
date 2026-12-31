import { describe, expect, it } from 'vitest'

import type { ChatAssistantMessage, ChatConversation } from '../types'
import {
  acpModel,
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
type Failure = { type?: string; message?: string; status?: number }
/** A try that failed; `inMs` is how long OpenCode waits before the next one. */
const failed = (error: Failure, inMs = 0, child?: string): Update => ({
  sessionUpdate: 'session_info_update',
  _meta: {
    'opencode/retry': { attempt: 2, nextRetryAt: new Date(inMs).toISOString(), error },
    ...(child ? { 'opencode/child-session': { title: child } } : {}),
  },
})
const tryingAgain = (child?: string): Update => ({
  sessionUpdate: 'session_info_update',
  _meta: {
    'opencode/retry': null,
    ...(child ? { 'opencode/child-session': { title: child } } : {}),
  },
})
const QUOTA = { type: 'provider.rate-limit', message: 'Rate limit exceeded', status: 429 }
const run = (step: Step, updates: Update[], from = 10) =>
  updates.reduce((at, update, i) => applyAcpUpdate(at.conv, at.live, update, from + i), step)
const reply = ({ conv }: Step) => conv.messages.at(-1) as ChatAssistantMessage

const switchTo = (step: Step, name: string, now = 50) =>
  applyAcpModel(step.conv, step.live, { name, switched: true, combo: 'Work' }, now)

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
  it.each(['opencode/Big Pickle', 'OpenCode Zen / Big Pickle', 'Big Pickle'])(
    'goes by its own name when OpenCode calls it %s',
    (name) => {
      const id = 'opencode/big-pickle'
      const model = { id: 'model', currentValue: id, options: [{ value: id, name }] }
      expect(acpModel([model])).toEqual({ id, name: 'Big Pickle' })
    },
  )

  it('is named on the reply without a notice when the chat chose it', () => {
    const step = start()
    const chosen = applyAcpModel(step.conv, step.live, { name: 'Hy4', switched: false }, 5)
    expect(chosen.conv.resolvedModel).toBe('Hy4')
    expect(reply(chosen)).toMatchObject({ model: 'Hy4', blocks: [] })
  })

  it('keeps every model it left, with the error that OpenCode tells right after', () => {
    const asked = start()
    asked.live.waitingSince = 10
    const first = run(switchTo(asked, 'Hy4', 2_010), [failed(QUOTA)], 2_011)
    expect(first.live).toMatchObject({ waitingSince: 2_010, retry: null })

    const down = { message: 'upstream is down', status: 500 }
    const second = run(switchTo(first, 'Kilo Auto', 5_010), [failed(down)], 5_011)
    const left = { kind: 'notice', notice: 'modelSwitched', combo: 'Work' }
    expect(reply(second)).toMatchObject({ model: 'Kilo Auto' })
    expect(reply(second).blocks).toEqual([
      {
        ...left,
        from: DEEPSEEK,
        to: 'Hy4',
        reason: 'quota',
        error: 'Rate limit exceeded',
        waitedMs: 2_000,
      },
      {
        ...left,
        from: 'Hy4',
        to: 'Kilo Auto',
        reason: 'failing',
        error: 'upstream is down',
        waitedMs: 3_000,
      },
    ])
  })

  it('settles what was written before the change', () => {
    const switched = switchTo(run(start(), [said('Half')]), 'Hy4')
    expect(reply(switched).blocks).toMatchObject([{ kind: 'text', text: 'Half' }, { to: 'Hy4' }])
  })

  it.each<[string, Failure]>([
    ['quota', { status: 429 }],
    ['refused', { status: 401 }],
    ['gone', { status: 404 }],
    ['failing', { status: 503 }],
    ['silent', { type: 'provider.transport', message: 'Timed out waiting for response headers' }],
    ['offline', { type: 'provider.transport', message: 'Unable to connect' }],
    ['noTools', { status: 400, message: 'This model does not support tools' }],
    ['noTools', { status: 404, message: 'No endpoints found that support tool use' }],
  ])('tells a failure by %s from the others', (reason, error) => {
    const step = run(switchTo(start(), 'Hy4'), [failed(error)])
    expect(reply(step).blocks).toMatchObject([{ reason }])
  })

  it('takes a tool call written as an answer for a model without tools', () => {
    const wrote = run(start(), [said('Let me look.\n<tool_call>{"name":"read"}</tool_call>')])
    expect(reply(switchTo(wrote, 'Hy4')).blocks[1]).toMatchObject({ reason: 'noTools' })
  })
})

describe('the wait for the model', () => {
  it('counts from the last thing the model had to answer', () => {
    const asked = start()
    asked.live.waitingSince = 1
    const call = { sessionUpdate: 'tool_call', toolCallId: 't', name: 'shell' }
    const working = run(asked, [call])
    expect(working.live.waitingSince).toBeNull()
    const result = { sessionUpdate: 'tool_call_update', toolCallId: 't', status: 'completed' }
    expect(run(working, [result], 30).live.waitingSince).toBe(30)
    expect(run(asked, [thought('Hm')]).live.waitingSince).toBeNull()
  })

  it('tells what failed until something arrives, also while the next try runs', () => {
    const known = { attempt: 2, reason: 'quota', error: 'Rate limit exceeded' }
    const paused = run(start(), [failed(QUOTA, 9_000)])
    expect(paused.live.retry).toEqual({ ...known, at: 9_000 })
    const again = run(paused, [tryingAgain()])
    expect(again.live.retry).toEqual(known)
    expect(run(again, [said('Hi')]).live.retry).toBeNull()
  })

  it('does not take a pause of the new model for the reason of the change', () => {
    const switched = switchTo(start(), 'Hy4')
    const step = run(switched, [failed(QUOTA, 9_000)])
    expect(reply(step).blocks).toMatchObject([{ from: DEEPSEEK, to: 'Hy4' }])
    expect(reply(step).blocks[0]).not.toHaveProperty('reason')
    expect(step.live.retry).toMatchObject({ reason: 'quota' })
  })

  it('names the subagent that failed, and leaves the conversation out of it', () => {
    const switched = switchTo(start(), 'Hy4')
    const moved = run(switched, [failed(QUOTA, 0, 'Read the docs')])
    expect(moved).toEqual(switched)

    const paused = run(switched, [failed(QUOTA, 9_000, 'Read the docs')])
    expect(paused.live.retry).toMatchObject({ subagent: 'Read the docs', at: 9_000 })
    expect(run(paused, [tryingAgain()]).live.retry).toEqual(paused.live.retry)
    expect(run(paused, [tryingAgain('Read the docs')]).live.retry).toBeNull()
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
