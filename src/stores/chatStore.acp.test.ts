import { beforeEach, describe, expect, it, vi } from 'vitest'

import { chatStart, chatStop } from '../lib/tauri'
import type { ChatAssistantMessage, ChatConversation } from '../lib/types'
import { useChatStore } from './chatStore'
import { ACP_GUARD_TIMEOUT_MS } from './chatStore.constants'
import { liveOf } from './chatStore.helpers'

type Json = Record<string, unknown>
type Sent = { id?: number; method?: string; params?: Json; result?: Json }

const agent = vi.hoisted(() => ({
  emit: (_event: Record<string, unknown>) => {},
  sent: [] as unknown[],
  guard: true,
}))

const MODELS = [
  { value: 'opencode/deepseek', name: 'opencode/DeepSeek' },
  { value: 'opencode/hy4', name: 'opencode/Hy4' },
]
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

/** Answers the handshake the way `opencode acp` does; a prompt stays open until the test ends it. */
function answer({ id, method, params }: Sent) {
  const reply = (result: Json) => queueMicrotask(() => agent.emit({ id, result }))
  if (method === 'initialize') reply({})
  if (method === 'session/new' || method === 'session/resume') {
    reply({ sessionId: 'ses_1', configOptions: configOptions() })
    const names = ['review', ...(agent.guard ? ['alethe-guard'] : [])]
    const availableCommands = names.map((name) => ({ name, description: name }))
    queueMicrotask(() => update({ sessionUpdate: 'available_commands_update', availableCommands }))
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
  chatWrite: vi.fn(async (_id: string, message: Sent) => {
    agent.sent.push(message)
    answer(message)
  }),
  listenChatEvents: vi.fn(async (_id: string, emit: typeof agent.emit) => {
    agent.emit = emit
    return () => {}
  }),
  listenChatExit: vi.fn(async () => () => {}),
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

describe('a chat with OpenCode', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    agent.sent = []
    agent.guard = true
    Object.assign(session, { model: 'opencode/deepseek', mode: 'build', effort: 'default' })
  })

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

  it('answers by itself with full access', async () => {
    const id = openChat('bypassPermissions')
    await store().send(id, 'run it')
    askToRun('npm test', 7)
    expect(store().approvals[id] ?? []).toEqual([])
    expect(agent.sent.at(-1)).toMatchObject({ id: 7, result: { outcome: { optionId: 'once' } } })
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
