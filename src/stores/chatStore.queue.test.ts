import { beforeEach, describe, expect, it, vi } from 'vitest'

import { IDLE_LIVE } from '../lib/chat/chatStream'
import type { ChatAgent, ChatConversation } from '../lib/types'
import type { ChatEngineCtx } from './chatStore.engine'
import { createQueue } from './chatStore.queue'
import { processes } from './chatStore.runtime'
import type { ChatState } from './chatStore.types'

const ID = 'c'

function setup(agent: ChatAgent = 'claude', text = 'also this') {
  const conv: ChatConversation = {
    id: ID,
    agent,
    title: 'Chat',
    cwd: 'C:\\repo',
    projectId: null,
    model: 'opus',
    permissionMode: 'default',
    sessionId: 's',
    createdAt: 0,
    updatedAt: 0,
    messages: [{ role: 'user', id: 'u-1', text: 'go', at: 0 }],
  }
  let state = {
    conversations: [conv],
    live: { [ID]: { ...IDLE_LIVE, busy: true, turnId: 'turn-1' } },
    queued: { [ID]: [{ id: 'q-1', text, attachments: [] }] },
    steering: {},
  } as unknown as ChatState
  const set = ((change: (current: ChatState) => Partial<ChatState>) => {
    state = { ...state, ...change(state) }
  }) as ChatEngineCtx['set']
  const update: ChatEngineCtx['update'] = (_id, change) => {
    const next = change(state.conversations[0], state.live[ID])
    state = { ...state, conversations: [next.conv], live: { [ID]: next.live } }
  }
  const deliver = vi.fn(async () => {})
  const deliverTurn = vi.fn(async () => {})
  const claudeControl = vi.fn(async () => true)
  const queue = createQueue({ set, get: () => state, update, deliver, deliverTurn, claudeControl })
  const idle = () => {
    state = { ...state, live: { [ID]: IDLE_LIVE } }
  }
  return { queue, claudeControl, deliver, deliverTurn, idle, get: () => state }
}

describe('sending a queued message now', () => {
  beforeEach(() => {
    processes.clear()
    processes.set(ID, { model: 'opus', permissionMode: 'default', effort: '' })
  })

  it('waits for the end of an Antigravity turn, which takes no message meanwhile', async () => {
    const { queue, deliver, deliverTurn, idle, get } = setup('antigravity')
    await queue.sendQueuedNow(ID, 'q-1')
    expect(deliver).not.toHaveBeenCalled()
    expect(get().queued[ID]).toHaveLength(1)
    idle()
    await queue.sendQueuedNow(ID, 'q-1')
    expect(deliverTurn).toHaveBeenCalledWith(ID, 'also this', [])
  })

  it('stays queued until Claude reports reading it, then joins the thread', async () => {
    const { queue, deliver, get } = setup()
    await queue.sendQueuedNow(ID, 'q-1')
    const uuid = get().steering['q-1']
    expect(queue.hasSteering(ID)).toBe(true)
    expect(deliver).toHaveBeenCalledWith(expect.anything(), 'also this', [], { uuid })
    expect(get().queued[ID]).toHaveLength(1)
    expect(queue.onSteerEvent(ID, { type: 'user', isReplay: true, uuid: 'other' })).toBe(false)
    expect(queue.onSteerEvent(ID, { type: 'user', isReplay: true, uuid })).toBe(true)
    expect(get().queued[ID]).toEqual([])
    expect(queue.hasSteering(ID)).toBe(false)
    expect(get().conversations[0].messages.at(-2)).toMatchObject({ text: 'also this' })
  })

  it('moves running commands to the background so Claude reads it at once', async () => {
    const { queue, claudeControl } = setup()
    const started = { type: 'system', subtype: 'task_started' }
    queue.onSteerEvent(ID, started)
    expect(claudeControl).not.toHaveBeenCalled()
    await queue.sendQueuedNow(ID, 'q-1')
    expect(claudeControl).toHaveBeenCalledWith(ID, { subtype: 'background_tasks' })
    expect(queue.onSteerEvent(ID, started)).toBe(false)
    expect(claudeControl).toHaveBeenCalledTimes(2)
  })

  it('is not sent a second time when the turn ends before it is read', async () => {
    const { queue, deliverTurn, idle, get } = setup()
    await queue.sendQueuedNow(ID, 'q-1')
    idle()
    queue.flushQueue(ID)
    expect(deliverTurn).not.toHaveBeenCalled()
    expect(get().queued[ID]).toHaveLength(1)
  })

  it('goes as a normal turn when the process ended without reading it', async () => {
    const { queue, deliverTurn, idle } = setup()
    await queue.sendQueuedNow(ID, 'q-1')
    processes.clear()
    idle()
    queue.flushQueue(ID)
    expect(deliverTurn).toHaveBeenCalledWith(ID, 'also this', [])
  })

  it('steers the running Codex turn', async () => {
    const { queue, deliver, get } = setup('codex')
    await queue.sendQueuedNow(ID, 'q-1')
    expect(deliver).toHaveBeenCalledWith(expect.anything(), 'also this', [], {
      steerTurnId: 'turn-1',
    })
    expect(get().queued[ID]).toEqual([])
  })

  it('keeps the message queued when Codex refuses it', async () => {
    const { queue, deliver, get } = setup('codex')
    deliver.mockRejectedValueOnce(new Error('no active turn'))
    await queue.sendQueuedNow(ID, 'q-1')
    expect(get().queued[ID]).toHaveLength(1)
    expect(get().steering).toEqual({})
  })

  it('leaves slash commands waiting for the turn to end', async () => {
    const { queue, deliver } = setup('claude', '/compact')
    await queue.sendQueuedNow(ID, 'q-1')
    expect(deliver).not.toHaveBeenCalled()
  })

  it('starts a turn with the chosen message when the agent is idle', async () => {
    const { queue, deliverTurn, idle, get } = setup()
    idle()
    await queue.sendQueuedNow(ID, 'q-1')
    expect(deliverTurn).toHaveBeenCalledWith(ID, 'also this', [])
    expect(get().queued[ID]).toEqual([])
  })
})
