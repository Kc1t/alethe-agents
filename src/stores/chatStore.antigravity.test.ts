import { beforeEach, describe, expect, it, vi } from 'vitest'

import {
  chatStart,
  chatWrite,
  listenChatEvents,
  orchestratorAntigravitySession,
} from '../lib/tauri'
import type { ChatConversation, ChatPermissionMode } from '../lib/types'
import { useChatStore } from './chatStore'
import { detach } from './chatStore.runtime'
import { useProjectsStore } from './projectsStore'

type Message = Record<string, unknown>

const agent = vi.hoisted(() => ({
  emit: (_message: Record<string, unknown>): void => undefined,
  sent: [] as Record<string, unknown>[],
  failing: null as string | null,
}))

const PLANNER = vi.hoisted(() => ({
  mcpServers: [
    { type: 'http' as const, name: 'alethe', url: 'http://127.0.0.1:1/mcp', headers: [] },
  ],
  instructions: 'You are a planner',
}))
const PLANNER_PARAMS = {
  mcpServers: PLANNER.mcpServers,
  _meta: { antigravity: { systemPrompt: { append: PLANNER.instructions } } },
}

const RESULTS: Record<string, Message> = {
  'session/new': { sessionId: 'session-1' },
  'session/resume': { sessionId: 'session-1' },
}

vi.mock('../lib/tauri', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/tauri')>()),
  chatStart: vi.fn(async () => 7),
  chatStop: vi.fn(async () => {}),
  chatStoreSave: vi.fn(async () => {}),
  chatWrite: vi.fn(),
  listenChatEvents: vi.fn(),
  listenChatExit: vi.fn(async () => () => undefined),
  orchestratorAntigravitySession: vi.fn(async () => PLANNER),
}))

const ID = 'chat-a'

function seed(overrides: Partial<ChatConversation> = {}) {
  const conversation: ChatConversation = {
    id: ID,
    agent: 'antigravity',
    title: 'Chat',
    cwd: 'C:\\repo',
    projectId: null,
    model: '',
    permissionMode: 'default',
    sessionId: null,
    createdAt: 0,
    updatedAt: 0,
    messages: [],
    ...overrides,
  }
  useChatStore.setState({
    conversations: [conversation],
    panes: [ID],
    approvals: {},
    live: {},
    queued: {},
  })
}

const sentTo = (method: string) => agent.sent.filter((message) => message.method === method)
const replyTo = (id: string) => agent.sent.find((message) => message.id === id && message.result)
const live = () => useChatStore.getState().live[ID]
const approvals = () => useChatStore.getState().approvals[ID] ?? []

const ask = (id: string, toolCall: Message) =>
  agent.emit({
    id,
    method: 'session/request_permission',
    params: {
      toolCall,
      options: [
        { optionId: 'allow', kind: 'allow_once' },
        { optionId: 'deny', kind: 'reject_once' },
      ],
    },
  })
const mcp = (ToolName: string) => ({
  name: 'call_mcp_tool',
  rawInput: { ServerName: 'alethe_alethe', ToolName, Arguments: {} },
})
const selected = (optionId: string) => ({ outcome: { outcome: 'selected', optionId } })

describe('Antigravity chats', () => {
  beforeEach(() => {
    detach(ID)
    agent.sent.length = 0
    agent.failing = null
    vi.mocked(chatStart).mockClear()
    vi.mocked(orchestratorAntigravitySession).mockClear()
    vi.mocked(listenChatEvents).mockImplementation(async (_id, handler) => {
      agent.emit = handler
      return () => undefined
    })
    vi.mocked(chatWrite).mockImplementation(async (_id, message) => {
      agent.sent.push(message)
      const method = String(message.method ?? '')
      if (!method || message.id === undefined || method === 'session/prompt') return
      if (method === agent.failing)
        agent.emit({ id: message.id, error: { code: -32000, message: 'Sign in first' } })
      else agent.emit({ id: message.id, result: RESULTS[method] ?? {} })
    })
    const { preferences, setPreferences } = useProjectsStore.getState()
    setPreferences({ enabledFeatures: { ...preferences.enabledFeatures, orchestrator: true } })
  })

  it('opens a session as a planner and closes the turn with the answer', async () => {
    seed()
    await useChatStore.getState().send(0, 'hello')
    expect(orchestratorAntigravitySession).toHaveBeenCalledWith(`chat-${ID}`, 'Chat', 'C:\\repo')
    expect(sentTo('session/new')[0].params).toEqual({
      cwd: 'C:\\repo',
      ...PLANNER_PARAMS,
    })
    expect(useChatStore.getState().conversations[0].sessionId).toBe('session-1')
    expect(live()?.busy).toBe(true)

    const [prompt] = sentTo('session/prompt')
    expect(prompt).toMatchObject({ jsonrpc: '2.0', params: { sessionId: 'session-1' } })
    agent.emit({ id: prompt.id, result: { stopReason: 'end_turn' } })
    await vi.waitFor(() => expect(live()?.busy).toBe(false))
  })

  it('stays a plain chat while orchestration is off', async () => {
    const { preferences, setPreferences } = useProjectsStore.getState()
    setPreferences({ enabledFeatures: { ...preferences.enabledFeatures, orchestrator: false } })
    seed()
    await useChatStore.getState().send(0, 'hello')
    expect(orchestratorAntigravitySession).not.toHaveBeenCalled()
    expect(sentTo('session/new')[0].params).toEqual({ cwd: 'C:\\repo', mcpServers: [] })
  })

  it('resumes its session with the planner tools, mode, model and thinking level', async () => {
    seed({
      sessionId: 'session-1',
      model: 'gemini-helium',
      effort: 'low',
      permissionMode: 'acceptEdits',
    })
    await useChatStore.getState().send(0, 'again')
    expect(sentTo('session/new')).toEqual([])
    expect(sentTo('session/resume')[0].params).toMatchObject({
      sessionId: 'session-1',
      ...PLANNER_PARAMS,
    })
    expect(sentTo('session/set_mode')[0].params).toMatchObject({ modeId: 'accept-edits' })
    expect(sentTo('session/set_config_option').map((message) => message.params)).toMatchObject([
      { configId: 'model', value: 'gemini-helium' },
      { configId: 'thought_level', value: 'low' },
    ])
  })

  it('ends the turn with the reason when the session does not open', async () => {
    agent.failing = 'session/new'
    seed()
    await useChatStore.getState().send(0, 'hello')
    expect(live()?.busy).toBe(false)
    expect(useChatStore.getState().errors[0]).toBe('Sign in first')
  })

  it('asks before a tool and answers with the option the agent offered', async () => {
    seed()
    await useChatStore.getState().send(0, 'hello')
    ask('p1', { name: 'run_command', rawInput: { CommandLine: 'git status' } })
    expect(approvals()).toMatchObject([{ tool: 'Bash', detail: 'git status' }])
    expect(approvals()[0].suggestions).toBeUndefined()
    await useChatStore.getState().answerApproval(ID, 'p1', { decision: 'deny' })
    expect(replyTo('p1')?.result).toEqual(selected('deny'))
  })

  it('asks once for an orchestrator tool allowed for the session', async () => {
    seed()
    await useChatStore.getState().send(0, 'hello')
    ask('p1', mcp('alethe_check'))
    await useChatStore.getState().answerApproval(ID, 'p1', { decision: 'allowSession' })
    ask('p2', mcp('alethe_check'))
    expect(approvals()).toEqual([])
    expect(replyTo('p2')?.result).toEqual(selected('allow'))
    ask('p3', mcp('alethe_delegate'))
    expect(approvals()).toHaveLength(1)
  })

  it.each<[ChatPermissionMode, Message]>([
    ['bypassPermissions', { name: 'run_command', rawInput: { CommandLine: 'ls' } }],
    ['default', mcp('alethe_offer_chat')],
  ])('does not ask in %s mode when the answer is known', async (permissionMode, toolCall) => {
    seed({ permissionMode })
    await useChatStore.getState().send(0, 'hello')
    ask('p1', toolCall)
    expect(approvals()).toEqual([])
    expect(replyTo('p1')?.result).toEqual(selected('allow'))
  })

  it('cancels the turn, answering what was waiting', async () => {
    seed()
    await useChatStore.getState().send(0, 'hello')
    ask('p1', mcp('alethe_check'))
    await useChatStore.getState().interrupt(ID)
    expect(replyTo('p1')?.result).toEqual({ outcome: { outcome: 'cancelled' } })
    expect(sentTo('session/cancel')[0].params).toEqual({ sessionId: 'session-1' })
    agent.emit({ id: sentTo('session/prompt')[0].id, result: { stopReason: 'cancelled' } })
    await vi.waitFor(() => expect(live()?.busy).toBe(false))
    expect(approvals()).toEqual([])
  })
})
