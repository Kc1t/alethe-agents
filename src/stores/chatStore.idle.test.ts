import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { OrchestratorJob, OrchestratorSnapshot } from '../lib/tauri'
import type { ChatConversation } from '../lib/types'
import {
  type ChatIdleSlice,
  chatOnScreen,
  type ChatScreen,
  chatWorking,
  createIdleStopper,
  IDLE_STOP_MS,
  plannerWorking,
  screenOf,
} from './chatStore.idle'

const HIDDEN: ChatScreen = { chatViewActive: false, onScreenPanes: new Set() }

function conv(id: string, messages: ChatConversation['messages'] = []): ChatConversation {
  return { id, messages } as unknown as ChatConversation
}

function slice(over: Partial<ChatIdleSlice> = {}): ChatIdleSlice {
  return {
    panes: [],
    gridPanes: {},
    live: {},
    approvals: {},
    queued: {},
    conversations: [conv('c1')],
    ...over,
  }
}

describe('screenOf / chatOnScreen', () => {
  const containers = [
    { paneIds: ['p-open'], collapsed: false },
    { paneIds: ['p-collapsed'], collapsed: true },
  ]

  it('counts standalone panes only while the chat view is active', () => {
    const state = slice({ panes: ['c1'] })
    const chat = screenOf({
      activeView: 'chat',
      containers,
      isolatedPaneId: null,
      workspaceFlat: false,
    })
    const work = screenOf({
      activeView: 'workspace',
      containers,
      isolatedPaneId: null,
      workspaceFlat: false,
    })
    expect(chatOnScreen(state, chat, 'c1')).toBe(true)
    expect(chatOnScreen(state, work, 'c1')).toBe(false)
  })

  it('counts a grid pane only on the active workspace surface', () => {
    const work = screenOf({
      activeView: 'workspace',
      containers,
      isolatedPaneId: null,
      workspaceFlat: false,
    })
    expect(chatOnScreen(slice({ gridPanes: { 'p-open': 'c1' } }), work, 'c1')).toBe(true)
    // Mounted in a background workspace tab: not in the active containers
    expect(chatOnScreen(slice({ gridPanes: { 'p-other-tab': 'c1' } }), work, 'c1')).toBe(false)
    expect(chatOnScreen(slice({ gridPanes: { 'p-collapsed': 'c1' } }), work, 'c1')).toBe(false)
    const home = screenOf({
      activeView: 'home',
      containers,
      isolatedPaneId: null,
      workspaceFlat: false,
    })
    expect(chatOnScreen(slice({ gridPanes: { 'p-open': 'c1' } }), home, 'c1')).toBe(false)
  })

  it('counts the isolated pane and collapsed containers in flat mode', () => {
    const isolated = screenOf({
      activeView: 'workspace',
      containers,
      isolatedPaneId: 'p-collapsed',
      workspaceFlat: false,
    })
    expect(isolated.onScreenPanes.has('p-collapsed')).toBe(true)
    const flat = screenOf({
      activeView: 'workspace',
      containers,
      isolatedPaneId: null,
      workspaceFlat: true,
    })
    expect(flat.onScreenPanes.has('p-collapsed')).toBe(true)
  })
})

describe('chatWorking', () => {
  it('is idle with nothing going on', () => {
    expect(chatWorking(slice(), 'c1', 0)).toBe(false)
  })

  it('treats busy, approvals and a queue as work', () => {
    expect(
      chatWorking(
        slice({ live: { c1: { busy: true, draft: '', thinkingSince: null, stderr: null } } }),
        'c1',
        0,
      ),
    ).toBe(true)
    expect(chatWorking(slice({ approvals: { c1: [{} as never] } }), 'c1', 0)).toBe(true)
    expect(
      chatWorking(slice({ queued: { c1: [{ id: 'q', text: 'x', attachments: [] }] } }), 'c1', 0),
    ).toBe(true)
  })

  it('treats a running ! command and a running background task as work', () => {
    const shell = conv('c1', [
      { role: 'user', id: 'sh', text: '!ls', at: 100, shell: { status: 'running' } },
    ])
    expect(chatWorking(slice({ conversations: [shell] }), 'c1', 0)).toBe(true)
    const task = conv('c1', [
      {
        role: 'assistant',
        id: 'a',
        startedAt: 100,
        blocks: [
          {
            kind: 'tool',
            id: 't',
            name: 'Agent',
            input: {},
            startedAt: 100,
            task: { status: 'running' },
          },
        ],
      },
    ])
    expect(chatWorking(slice({ conversations: [task] }), 'c1', 0)).toBe(true)
    // Left over from an earlier process, which took the task down with it
    expect(chatWorking(slice({ conversations: [task] }), 'c1', 500)).toBe(false)
  })
})

function job(over: Partial<OrchestratorJob>): OrchestratorJob {
  return {
    plannerId: 'chat-c1',
    status: 'done',
    pendingApproval: null,
    supersededBy: null,
    ...over,
  } as OrchestratorJob
}

function snapshot(over: Partial<OrchestratorSnapshot>): OrchestratorSnapshot {
  return { jobs: [], shells: [], ...over } as unknown as OrchestratorSnapshot
}

describe('plannerWorking', () => {
  it('sees live workers and shells of this chat only', () => {
    expect(plannerWorking(snapshot({ jobs: [job({ status: 'running' })] }), 'c1')).toBe(true)
    expect(plannerWorking(snapshot({ jobs: [job({ status: 'queued' })] }), 'c1')).toBe(true)
    expect(plannerWorking(snapshot({ jobs: [job({ status: 'done' })] }), 'c1')).toBe(false)
    expect(
      plannerWorking(snapshot({ jobs: [job({ status: 'running', plannerId: 'chat-c2' })] }), 'c1'),
    ).toBe(false)
    const shells = (status: string) =>
      snapshot({
        shells: [
          { status, owner: { kind: 'planner', id: 'chat-c1' } },
        ] as OrchestratorSnapshot['shells'],
      })
    expect(plannerWorking(shells('running'), 'c1')).toBe(true)
    expect(plannerWorking(shells('exited'), 'c1')).toBe(false)
  })
})

describe('createIdleStopper', () => {
  let state: ChatIdleSlice
  let screen: ChatScreen
  let running: string[]
  let plannerBusy: ReturnType<typeof vi.fn<(id: string) => Promise<boolean>>>
  let stop: ReturnType<typeof vi.fn<(id: string) => void>>
  let stopper: ReturnType<typeof createIdleStopper>

  beforeEach(() => {
    vi.useFakeTimers()
    state = slice()
    screen = HIDDEN
    running = ['c1']
    plannerBusy = vi.fn<(id: string) => Promise<boolean>>().mockResolvedValue(false)
    stop = vi.fn<(id: string) => void>()
    stopper = createIdleStopper({
      delayMs: IDLE_STOP_MS,
      running: () => running,
      read: () => ({ state, screen }),
      plannerBusy,
      stop,
    })
  })

  afterEach(() => {
    stopper.dispose()
    vi.useRealTimers()
  })

  it('waits three minutes', () => {
    expect(IDLE_STOP_MS).toBe(3 * 60_000)
  })

  it('stops a hidden idle chat after the delay', async () => {
    stopper.sync()
    await vi.advanceTimersByTimeAsync(IDLE_STOP_MS - 1)
    expect(stop).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    expect(stop).toHaveBeenCalledWith('c1')
  })

  it('never stops a busy chat, one with approvals, or one with a queue', async () => {
    for (const over of [
      { live: { c1: { busy: true, draft: '', thinkingSince: null, stderr: null } } },
      { approvals: { c1: [{} as never] } },
      { queued: { c1: [{ id: 'q', text: 'x', attachments: [] }] } },
    ]) {
      state = slice(over)
      stopper.sync()
      await vi.advanceTimersByTimeAsync(IDLE_STOP_MS * 2)
    }
    expect(stop).not.toHaveBeenCalled()
  })

  it('re-checks when the timer fires, even without a store update', async () => {
    stopper.sync()
    await vi.advanceTimersByTimeAsync(IDLE_STOP_MS / 2)
    // Changed with no sync, e.g. read straight from the store when the timer fires
    state = slice({ live: { c1: { busy: true, draft: '', thinkingSince: null, stderr: null } } })
    await vi.advanceTimersByTimeAsync(IDLE_STOP_MS)
    expect(stop).not.toHaveBeenCalled()
  })

  it('does not stop a chat that comes back on screen before the timer fires', async () => {
    stopper.sync()
    await vi.advanceTimersByTimeAsync(IDLE_STOP_MS - 1000)
    screen = { chatViewActive: true, onScreenPanes: new Set() }
    state = slice({ panes: ['c1'] })
    stopper.sync()
    expect(stopper.armed('c1')).toBe(false)
    await vi.advanceTimersByTimeAsync(IDLE_STOP_MS * 2)
    expect(stop).not.toHaveBeenCalled()
  })

  it('re-arms when visibility changes away again', async () => {
    state = slice({ gridPanes: { pane: 'c1' } })
    screen = { chatViewActive: false, onScreenPanes: new Set(['pane']) }
    stopper.sync()
    expect(stopper.armed('c1')).toBe(false)
    // The person switches to another workspace tab; the pane stays mounted there
    screen = HIDDEN
    stopper.sync()
    expect(stopper.armed('c1')).toBe(true)
    await vi.advanceTimersByTimeAsync(IDLE_STOP_MS)
    expect(stop).toHaveBeenCalledWith('c1')
  })

  it('keeps a planner with live workers, and re-arms instead', async () => {
    plannerBusy.mockResolvedValueOnce(true)
    stopper.sync()
    await vi.advanceTimersByTimeAsync(IDLE_STOP_MS)
    expect(stop).not.toHaveBeenCalled()
    expect(stopper.armed('c1')).toBe(true)
    await vi.advanceTimersByTimeAsync(IDLE_STOP_MS)
    expect(stop).toHaveBeenCalledWith('c1')
  })

  it('keeps the chat when the orchestrator cannot be asked', async () => {
    plannerBusy.mockRejectedValueOnce(new Error('ipc'))
    stopper.sync()
    await vi.advanceTimersByTimeAsync(IDLE_STOP_MS)
    expect(stop).not.toHaveBeenCalled()
  })

  it('drops the timer of a process that already ended', async () => {
    stopper.sync()
    running = []
    stopper.sync()
    expect(stopper.armed('c1')).toBe(false)
    await vi.advanceTimersByTimeAsync(IDLE_STOP_MS)
    expect(stop).not.toHaveBeenCalled()
  })
})
