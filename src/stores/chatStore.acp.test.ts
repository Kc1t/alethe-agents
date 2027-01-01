import { beforeEach, describe, expect, it, vi } from 'vitest'

import { chatEditsInside, chatStart, chatStop, type FreewayStatus } from '../lib/tauri'
import type { ChatAssistantMessage, ChatConversation } from '../lib/types'
import { useChatStore } from './chatStore'
import { ACP_GUARD_TIMEOUT_MS } from './chatStore.constants'
import { liveOf } from './chatStore.helpers'

type Json = Record<string, unknown>
type Sent = { id?: number; method?: string; params?: Json; result?: Json }

const agent = vi.hoisted(() => ({
  emit: (_event: Record<string, unknown>) => {},
  exit: (_payload: { code: number | null; pid?: number }) => {},
  sent: [] as unknown[],
  guard: true,
  /** Methods the agent leaves without an answer. */
  silent: [] as string[],
}))

const MODELS = [
  { value: 'opencode/deepseek', name: 'OpenCode Zen / DeepSeek' },
  { value: 'opencode/hy4', name: 'OpenCode Zen / Hy4' },
]
const COMBO = { value: 'freeway/work', name: 'Alethe Freeway / Work' }
const session = { model: 'opencode/deepseek', mode: 'build', effort: 'default' }
const configOptions = () => [
  { id: 'model', currentValue: session.model, options: MODELS },
  {
    id: 'effort',
    currentValue: session.effort,
    options: [{ value: 'default' }, { value: 'high' }],
  },
  { id: 'mode', currentValue: session.mode, options: [{ value: 'build' }, { value: 'plan' }] },
]
const update = (change: Json) =>
  agent.emit({ method: 'session/update', params: { update: change } })

function showCommands(guard: boolean) {
  const names = ['review', ...(guard ? ['alethe-guard'] : [])]
  const availableCommands = names.map((name) => ({ name, description: name }))
  update({ sessionUpdate: 'available_commands_update', availableCommands })
}

/** Answers the handshake the way `opencode acp` does; a prompt stays open until the test ends it. */
function answer({ id, method, params }: Sent) {
  if (method && agent.silent.includes(method)) return
  const reply = (result: Json) => queueMicrotask(() => agent.emit({ id, result }))
  if (method === 'initialize') reply({})
  if (method === 'session/new' || method === 'session/resume') {
    reply({ sessionId: 'ses_1', configOptions: configOptions() })
    queueMicrotask(() => showCommands(agent.guard))
  }
  if (method === 'session/set_config_option' && params?.value === 'freeway/deleted') {
    queueMicrotask(() => agent.emit({ id, error: { message: 'model not found' } }))
    return
  }
  if (method === 'session/set_config_option') {
    session[params?.configId as keyof typeof session] = params?.value as string
    reply({ configOptions: configOptions() })
  }
  if (method === '_session/steering') reply({ outcome: 'injected' })
}

vi.mock('../lib/tauri', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/tauri')>()),
  chatStart: vi.fn(async () => 1),
  chatStop: vi.fn(async () => {}),
  chatEditsInside: vi.fn(async () => true),
  chatStoreLoad: vi.fn(async () => null),
  chatStoreSave: vi.fn(async () => {}),
  chatWrite: vi.fn(async (_id: string, message: Sent) => {
    agent.sent.push(message)
    answer(message)
  }),
  listenChatEvents: vi.fn(async (_id: string, emit: typeof agent.emit) => {
    agent.emit = emit
    return () => {}
  }),
  listenChatExit: vi.fn(async (_id: string, exit: typeof agent.exit) => {
    agent.exit = exit
    return () => {}
  }),
}))
vi.mock('../lib/platform/notifications', () => ({ notifyAgentDone: vi.fn() }))

const store = () => useChatStore.getState()
const sent = (method: string) => (agent.sent as Sent[]).filter((item) => item.method === method)
const conversation = (id: string) =>
  store().conversations.find((conv) => conv.id === id) as ChatConversation
const lastReply = (id: string) => conversation(id).messages.at(-1) as ChatAssistantMessage

function openChat(permissionMode: ChatConversation['permissionMode'] = 'default', model = '') {
  const id = store().createConversation({
    agent: 'opencode',
    model,
    cwd: '/repo',
    projectId: null,
    permissionMode,
  })
  store().bindGridPane(id, id)
  return id
}

async function endTurn(id: string, stopReason = 'end_turn') {
  const { messages } = conversation(id)
  agent.emit({ id: sent('session/prompt').at(-1)?.id, result: { stopReason } })
  const reply = messages.length - 1
  await vi.waitFor(() =>
    expect((conversation(id).messages[reply] as ChatAssistantMessage).endedAt).toBeDefined(),
  )
}

const askToRun = (command: string, requestId = 0) =>
  agent.emit({
    id: requestId,
    method: 'session/request_permission',
    params: { toolCall: { toolCallId: 't', name: 'shell', rawInput: { command } } },
  })

const askToWrite = (path: string, requestId = 0) =>
  agent.emit({
    id: requestId,
    method: 'session/request_permission',
    params: { toolCall: { toolCallId: 't', name: 'write', locations: [{ path }] } },
  })

beforeEach(() => {
  vi.clearAllMocks()
  agent.sent = []
  agent.guard = true
  agent.silent = []
  Object.assign(session, { model: 'opencode/deepseek', mode: 'build', effort: 'default' })
  useChatStore.setState({ openCodeFreeway: null })
})

describe('a chat with OpenCode', () => {
  it('opens a session, names the model and sends the prompt', async () => {
    const id = openChat()
    await store().send(id, 'hello')
    expect(sent('session/prompt')[0].params).toEqual({
      sessionId: 'ses_1',
      prompt: [{ type: 'text', text: 'hello' }],
    })
    expect(chatStart).toHaveBeenCalledWith(
      expect.objectContaining({ agent: 'opencode', model: null, resumeSessionId: null }),
    )
    expect(conversation(id)).toMatchObject({ sessionId: 'ses_1', resolvedModel: 'DeepSeek' })
    expect(store().openCodeModels).toEqual([
      { id: 'opencode/deepseek', name: 'DeepSeek' },
      { id: 'opencode/hy4', name: 'Hy4' },
    ])
    expect(store().openCodeCommands['/repo'].map((command) => command.name)).toEqual(['review'])
    await endTurn(id)
    expect(liveOf(store(), id).busy).toBe(false)
  })

  it('sends nothing when OpenCode does not confirm that it will ask first', async () => {
    agent.guard = false
    vi.useFakeTimers()
    const id = openChat()
    const sending = store().send(id, 'hello')
    await vi.advanceTimersByTimeAsync(ACP_GUARD_TIMEOUT_MS)
    await sending
    vi.useRealTimers()
    expect(sent('session/prompt')).toEqual([])
    expect(store().errors[id]).toBe('opencode_guard_missing')
    expect(chatStop).toHaveBeenCalledWith(id)

    // By then OpenCode may be another version, which does not have that empty session
    agent.guard = true
    await store().send(id, 'hello')
    expect(sent('session/resume')).toEqual([])
    expect(sent('session/new')).toHaveLength(2)
    expect(conversation(id).sessionId).toBe('ses_1')
    await endTurn(id)
  })

  it('takes a new model, effort and mode without starting again', async () => {
    const id = openChat()
    await store().send(id, 'one')
    await endTurn(id)
    store().setModel(id, 'opencode/hy4')
    store().setEffort(id, 'high')
    store().setPermissionMode(id, 'plan')
    await store().send(id, 'two')
    expect(sent('session/set_config_option').map((item) => item.params)).toEqual([
      { sessionId: 'ses_1', configId: 'model', value: 'opencode/hy4' },
      { sessionId: 'ses_1', configId: 'mode', value: 'plan' },
      { sessionId: 'ses_1', configId: 'effort', value: 'high' },
    ])
    expect(chatStart).toHaveBeenCalledTimes(1)
    expect(lastReply(id)).toMatchObject({ model: 'Hy4', blocks: [] })
    await endTurn(id)
  })

  it('stays on the model the agent moved to, until the person picks one', async () => {
    const id = openChat('default', 'opencode/deepseek')
    await store().send(id, 'one')
    session.model = 'opencode/hy4'
    update({ sessionUpdate: 'config_option_update', configOptions: configOptions() })
    expect(lastReply(id).blocks).toMatchObject([{ notice: 'modelSwitched', to: 'Hy4' }])
    await endTurn(id)
    await store().send(id, 'two')
    expect(sent('session/set_config_option')).toEqual([])
    await endTurn(id)
    store().setModel(id, 'opencode/deepseek')
    await store().send(id, 'three')
    expect(sent('session/set_config_option')).toHaveLength(1)
    await endTurn(id)
  })

  /** Sends a message to a session that Freeway moves from its combo to a real model. */
  const sendOnCombo = async (id: string, prompt: string, model = 'opencode/hy4') => {
    const sending = store().send(id, prompt)
    await vi.waitFor(() => expect(session.model).toBe(COMBO.value))
    expect(sent('session/prompt').at(-1)?.params?.prompt).not.toEqual([
      { type: 'text', text: prompt },
    ])
    session.model = model
    update({ sessionUpdate: 'config_option_update', configOptions: configOptions() })
    await sending
  }
  const work = { id: 'work', name: 'Work', order: ['opencode/hy4'] }
  const other = { id: 'other', name: 'Other', order: ['opencode/deepseek'] }
  const freeway: FreewayStatus = {
    model: null,
    combos: [work, other],
    active: 'work',
    state: null,
  }
  const showPanel = (changes: Partial<FreewayStatus>) =>
    useChatStore.setState({ openCodeFreeway: { ...freeway, ...changes } })

  it('waits for Freeway to turn a combo into a model, which is not a change to tell', async () => {
    const id = openChat('default', COMBO.value)
    await sendOnCombo(id, 'one')
    expect(sent('session/prompt')).toHaveLength(1)
    expect(lastReply(id)).toMatchObject({ model: 'Hy4', blocks: [] })
    await endTurn(id)
  })

  it('follows what the panel of Freeway is on while the person picked nothing', async () => {
    showPanel({})
    const id = openChat()
    await sendOnCombo(id, 'one')
    await endTurn(id)

    showPanel({ model: 'opencode/deepseek' })
    await store().send(id, 'two')
    expect(session.model).toBe('opencode/deepseek')
    await endTurn(id)

    // One that failed is left alone until its pause is over
    const spent = { 'opencode/deepseek': { until: Date.now() + 60_000 } }
    const state = { effective: 'opencode/hy4', models: [], spent }
    showPanel({ model: 'opencode/deepseek', state })
    await store().send(id, 'three')
    expect(session.model).toBe('opencode/hy4')
    await endTurn(id)
    expect(chatStart).toHaveBeenCalledTimes(1)
  })

  it('asks for the combo again once the person changed what is in it', async () => {
    showPanel({})
    const id = openChat()
    await sendOnCombo(id, 'one')
    await endTurn(id)

    showPanel({ combos: [work, { ...other, order: [] }] })
    await store().send(id, 'two')
    expect(session.model).toBe('opencode/hy4')
    await endTurn(id)

    showPanel({ combos: [{ ...work, order: ['opencode/deepseek'] }, other] })
    await sendOnCombo(id, 'three', 'opencode/deepseek')
    expect(lastReply(id)).toMatchObject({ model: 'DeepSeek', blocks: [] })
    await endTurn(id)
    expect(chatStart).toHaveBeenCalledTimes(1)
  })

  it('tells which combo went on when a model fails', async () => {
    showPanel({})
    const id = openChat()
    await sendOnCombo(id, 'one')
    session.model = 'opencode/deepseek'
    update({ sessionUpdate: 'config_option_update', configOptions: configOptions() })
    expect(lastReply(id).blocks).toMatchObject([{ from: 'Hy4', to: 'DeepSeek', combo: 'Work' }])
    await endTurn(id)
  })

  it('goes on without a combo that was deleted', async () => {
    const id = openChat('default', 'freeway/deleted')
    await store().send(id, 'one')
    expect(sent('session/prompt')).toHaveLength(1)
    expect(lastReply(id)).toMatchObject({ model: 'DeepSeek' })
    await endTurn(id)
  })

  it('asks the person, and sends what they answered', async () => {
    const id = openChat()
    await store().send(id, 'run it')
    askToRun('rm -rf build')
    expect(store().approvals[id]).toMatchObject([
      { agent: 'opencode', tool: 'Bash', detail: 'rm -rf build' },
    ])
    await store().answerApproval(id, 0, { decision: 'allow' })
    expect(agent.sent.at(-1)).toEqual({
      jsonrpc: '2.0',
      id: 0,
      result: { outcome: { outcome: 'selected', optionId: 'once' } },
    })
    await endTurn(id)
  })

  it('goes on with the reason of a refusal once the turn it ended is over', async () => {
    const id = openChat()
    await store().send(id, 'run it')
    askToRun('rm -rf build')
    await store().answerApproval(id, 0, { decision: 'deny', message: 'Use trash' })
    await endTurn(id, 'cancelled')
    await vi.waitFor(() => expect(sent('session/prompt')).toHaveLength(2))
    expect(sent('session/prompt')[1].params?.prompt).toEqual([{ type: 'text', text: 'Use trash' }])
    await endTurn(id)
  })

  it('sends the reason also when both turns start in the same millisecond', async () => {
    vi.spyOn(Date, 'now').mockReturnValue(1_800_000_000_000)
    const id = openChat()
    await store().send(id, 'run it')
    askToRun('rm -rf build')
    await store().answerApproval(id, 0, { decision: 'deny', message: 'Use trash' })
    agent.emit({ id: sent('session/prompt')[0].id, result: { stopReason: 'cancelled' } })
    await vi.waitFor(() => expect(sent('session/prompt')).toHaveLength(2))
    vi.mocked(Date.now).mockRestore()
  })

  it('keeps the reason of a refusal when another request is refused without one', async () => {
    const id = openChat()
    await store().send(id, 'run both')
    askToRun('rm -rf build', 1)
    askToRun('rm -rf dist', 2)
    await store().answerApproval(id, 1, { decision: 'deny', message: 'Use trash' })
    await store().answerApproval(id, 2, { decision: 'deny' })
    await endTurn(id, 'cancelled')
    await vi.waitFor(() => expect(sent('session/prompt')).toHaveLength(2))
    await endTurn(id)
  })

  it('answers by itself with full access', async () => {
    const id = openChat('bypassPermissions')
    await store().send(id, 'run it')
    askToRun('npm test', 7)
    expect(store().approvals[id] ?? []).toEqual([])
    expect(agent.sent.at(-1)).toMatchObject({ id: 7, result: { outcome: { optionId: 'once' } } })
    await endTurn(id)
  })

  it('does not ask about the offer of a side chat, which is a question itself', async () => {
    const id = openChat()
    await store().send(id, 'plan it')
    const toolCall = { toolCallId: 't', name: 'alethe_alethe_offer_chat', rawInput: {} }
    agent.emit({ id: 8, method: 'session/request_permission', params: { toolCall } })
    expect(store().approvals[id] ?? []).toEqual([])
    expect(agent.sent.at(-1)).toMatchObject({ id: 8, result: { outcome: { optionId: 'once' } } })
    await endTurn(id)
  })

  it('stops the turn, and the questions still open with it', async () => {
    const id = openChat()
    await store().send(id, 'run it')
    askToRun('npm test')
    await store().interrupt(id)
    expect(agent.sent.slice(-2)).toMatchObject([
      { id: 0, result: { outcome: { outcome: 'cancelled' } } },
      { method: 'session/cancel', params: { sessionId: 'ses_1' } },
    ])
    await endTurn(id, 'cancelled')
    expect(lastReply(id).interrupted).toBe(true)
  })

  it('hands a queued message to the turn that is running', async () => {
    const id = openChat()
    await store().send(id, 'one')
    const text = { type: 'text', text: 'Half' }
    agent.emit({
      method: 'session/update',
      params: { update: { sessionUpdate: 'agent_message_chunk', content: text } },
    })
    await store().send(id, 'also this')
    await store().sendQueued(id, store().queued[id][0].id)
    expect(sent('_session/steering')[0].params?.prompt).toEqual([
      { type: 'text', text: 'also this' },
    ])
    expect(store().queued[id]).toEqual([])
    expect(conversation(id).messages.slice(-3)).toMatchObject([
      { blocks: [{ kind: 'text', text: 'Half' }] },
      { role: 'user', text: 'also this' },
      { role: 'assistant', blocks: [] },
    ])
    await endTurn(id)
  })

  it('shows the error of a turn the provider refused', async () => {
    const id = openChat()
    await store().send(id, 'one')
    agent.emit({ id: sent('session/prompt')[0].id, error: { code: -32603, message: 'No credits' } })
    await vi.waitFor(() => expect(lastReply(id).error).toBe('No credits'))
  })
})

describe('accept edits in a chat with OpenCode', () => {
  it('answers by itself for a file that is really in the project', async () => {
    const id = openChat('acceptEdits')
    await store().send(id, 'write it')
    askToWrite('/repo/a.ts', 3)
    await vi.waitFor(() =>
      expect(agent.sent.at(-1)).toMatchObject({ id: 3, result: { outcome: { optionId: 'once' } } }),
    )
    expect(chatEditsInside).toHaveBeenCalledWith('/repo', ['/repo/a.ts'])
    await endTurn(id)
  })

  it.each([
    ['a link leads out of the project', async () => false],
    ['the disk cannot tell', () => Promise.reject(new Error('gone'))],
  ])('asks the person when %s', async (_case, inside) => {
    vi.mocked(chatEditsInside).mockImplementationOnce(inside)
    const id = openChat('acceptEdits')
    await store().send(id, 'write it')
    askToWrite('/repo/link/a.ts')
    await vi.waitFor(() => expect(store().approvals[id]).toMatchObject([{ tool: 'Write' }]))
    expect(agent.sent.at(-1)).toMatchObject({ method: 'session/prompt' })
    await store().interrupt(id)
    await endTurn(id, 'cancelled')
  })

  it('answers nothing for a request that is over before the disk was read', async () => {
    let found: (inside: boolean) => void = () => undefined
    const slow = () => new Promise<boolean>((resolve) => (found = resolve))
    const id = openChat('acceptEdits')
    await store().send(id, 'write it')

    vi.mocked(chatEditsInside).mockImplementationOnce(slow)
    askToWrite('/repo/a.ts', 4)
    agent.emit({ method: '$/cancel_request', params: { requestId: 4 } })
    found(true)

    vi.mocked(chatEditsInside).mockImplementationOnce(slow)
    askToWrite('/repo/b.ts', 5)
    await store().interrupt(id)
    found(true)
    await endTurn(id, 'cancelled')

    expect((agent.sent as Sent[]).filter((item) => item.result)).toMatchObject([
      { id: 5, result: { outcome: { outcome: 'cancelled' } } },
    ])
    expect(store().approvals[id] ?? []).toEqual([])
  })
})

describe('the guard of a chat with OpenCode', () => {
  it('stops the turn when it is gone, and holds the next one until it is back', async () => {
    const id = openChat()
    await store().send(id, 'one')
    showCommands(false)
    await vi.waitFor(() => expect(sent('session/cancel')).toHaveLength(1))
    await endTurn(id, 'cancelled')
    expect(lastReply(id).error).toBe('opencode_guard_missing')

    const sending = store().send(id, 'two')
    await Promise.resolve()
    expect(sent('session/prompt')).toHaveLength(1)
    showCommands(true)
    await sending
    expect(sent('session/prompt')).toHaveLength(2)
    await endTurn(id)
  })

  it('is not waited for once the process has ended', async () => {
    agent.guard = false
    const id = openChat()
    const sending = store().send(id, 'hello')
    await vi.waitFor(() => expect(store().openCodeCommands['/repo']).toBeDefined())
    await vi.waitFor(() => expect(conversation(id).resolvedModel).toBe('DeepSeek'))
    agent.exit({ code: 3, pid: 1 })
    await sending
    expect(lastReply(id).error).toBe('exit code 3')
    expect(sent('session/prompt')).toEqual([])
  })
})

describe('stopping and sending at the same time in a chat with OpenCode', () => {
  it('starts again only after the start that was stopped is over', async () => {
    agent.guard = false
    const id = openChat()
    const first = store().send(id, 'one')
    await vi.waitFor(() => expect(conversation(id).resolvedModel).toBe('DeepSeek'))
    await store().interrupt(id)
    agent.guard = true
    await store().send(id, 'two')
    await first
    expect(chatStart).toHaveBeenCalledTimes(2)
    expect(vi.mocked(chatStop).mock.invocationCallOrder).toEqual([
      expect.toSatisfy((order) => order < vi.mocked(chatStart).mock.invocationCallOrder[1]),
    ])
    expect(sent('session/prompt').map((item) => item.params?.prompt)).toEqual([
      [{ type: 'text', text: 'two' }],
    ])
    await endTurn(id)
  })

  it('does not send a prompt stopped while the model was being changed', async () => {
    const id = openChat()
    await store().send(id, 'one')
    await endTurn(id)
    agent.silent = ['session/set_config_option']
    store().setModel(id, 'opencode/hy4')
    const sending = store().send(id, 'two')
    await vi.waitFor(() => expect(sent('session/set_config_option')).toHaveLength(1))
    await store().interrupt(id)
    expect(liveOf(store(), id).busy).toBe(false)
    agent.emit({
      id: sent('session/set_config_option')[0].id,
      result: { configOptions: configOptions() },
    })
    await sending
    expect(sent('session/prompt')).toHaveLength(1)
    expect(sent('session/cancel')).toEqual([])
    expect(lastReply(id)).toMatchObject({ interrupted: true, blocks: [] })
  })

  it('puts a message sent while a session opens after its history', async () => {
    agent.silent = ['session/load']
    const id = await store().continueSession({
      agent: 'opencode',
      cwd: '/repo',
      projectId: null,
      sessionId: 'ses_old',
    })
    store().bindGridPane(id, id)
    await vi.waitFor(() => expect(sent('session/load')).toHaveLength(1))
    await store().send(id, 'and now?')
    expect(store().queued[id]).toHaveLength(1)

    const old = { messageId: 'm1', content: { type: 'text', text: 'before' } }
    update({ sessionUpdate: 'user_message_chunk', ...old })
    showCommands(true)
    agent.emit({ id: sent('session/load')[0].id, result: { configOptions: configOptions() } })
    await vi.waitFor(() => expect(sent('session/prompt')).toHaveLength(1))
    const asked = conversation(id).messages.filter((message) => message.role === 'user')
    expect(asked).toMatchObject([{ text: 'before' }, { text: 'and now?' }])
    expect(chatStart).toHaveBeenCalledTimes(1)
    await endTurn(id)
  })

  it('sends a message again when the turn ended before reading it', async () => {
    const id = openChat()
    await store().send(id, 'one')
    await store().send(id, 'also this')
    agent.silent = ['_session/steering']
    const steering = store().sendQueued(id, store().queued[id][0].id)
    await vi.waitFor(() => expect(sent('_session/steering')).toHaveLength(1))
    await endTurn(id)
    agent.emit({ id: sent('_session/steering')[0].id, result: { outcome: 'injected' } })
    await steering
    await vi.waitFor(() => expect(sent('session/prompt')).toHaveLength(2))
    expect(sent('session/prompt')[1].params?.prompt).toEqual([{ type: 'text', text: 'also this' }])
    await endTurn(id)
    expect(liveOf(store(), id).busy).toBe(false)
  })
})

describe('a subagent of OpenCode that outlives the turn', () => {
  it('still gets an answer, and the reason of a refusal is sent', async () => {
    const id = openChat()
    await store().send(id, 'start it')
    askToRun('npm test')
    await endTurn(id)
    expect(store().approvals[id]).toHaveLength(1)
    await store().answerApproval(id, 0, { decision: 'deny', message: 'Not now' })
    await vi.waitFor(() => expect(sent('session/prompt')).toHaveLength(2))
    expect(sent('session/prompt')[1].params?.prompt).toEqual([{ type: 'text', text: 'Not now' }])
    await endTurn(id)
  })

  it('takes its question away when the process ends', async () => {
    const id = openChat()
    await store().send(id, 'start it')
    await endTurn(id)
    askToRun('npm test')
    expect(store().approvals[id]).toHaveLength(1)
    agent.exit({ code: 0, pid: 1 })
    expect(store().approvals[id]).toEqual([])
  })
})
