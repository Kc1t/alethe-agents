import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { type ChatLive, IDLE_LIVE } from '../../lib/chat/chatStream'
import { commandContributions, type Disposable, runCommand } from '../../lib/plugins'
import type { FreewayStatus } from '../../lib/tauri'
import type { ChatAssistantMessage, ChatModelSwitchBlock } from '../../lib/types'
import { useChatStore } from '../../stores/chatStore'
import { AssistantMessage } from './AssistantMessage'

vi.mock('../../lib/plugins', async (original) => ({
  ...(await original<typeof import('../../lib/plugins')>()),
  runCommand: vi.fn(),
}))

const DEEPSEEK = 'DeepSeek V4.1'
const HY4 = 'Hy4.1 Flash'
const KIMI = 'Kimi K3.1 Pro'
const left = (changes: Partial<ChatModelSwitchBlock> = {}): ChatModelSwitchBlock => ({
  kind: 'notice',
  notice: 'modelSwitched',
  from: DEEPSEEK,
  to: HY4,
  ...changes,
})

const models = [
  { ref: 'opencode/deepseek', name: DEEPSEEK },
  { ref: 'opencode/hy4', name: HY4 },
  { ref: 'nvidia/moonshotai/kimi', name: KIMI },
  { ref: 'nvidia/qwen/qwen4', name: 'Qwen4' },
]
const freeway: FreewayStatus = {
  model: null,
  combos: [{ id: 'work', name: 'Work', order: models.map(({ ref }) => ref) }],
  active: null,
  state: { effective: null, models, silence: { opencode: 120_000, nvidia: 60_000 } },
}

function show(message: Partial<ChatAssistantMessage>, live: Partial<ChatLive> = {}) {
  const { container } = render(
    <AssistantMessage
      message={{ role: 'assistant', id: 'a', blocks: [], model: HY4, startedAt: 0, ...message }}
      conversationId="c"
      agent="opencode"
      model=""
      cwd="/repo"
      live={{ ...IDLE_LIVE, busy: message.endedAt === undefined, ...live }}
      isLast
    />,
  )
  return container
}

/** What a screen reader is told, without the clock that changes every second. */
const said = (container: HTMLElement) =>
  container.querySelector('[role=status]:not([aria-label])') as HTMLElement
const ago = (ms: number) => Date.now() - ms

/** The line of a wait as it reads, and what is under it. */
function wait(container: HTMLElement) {
  const line = said(container).parentElement
  const parts = [...(line?.children ?? [])].filter((part) => part !== said(container))
  return {
    line: parts.flatMap((part) => part.textContent || []).join(' '),
    why: line?.nextElementSibling?.textContent,
  }
}

/** Each model of the card, as it reads. */
function trail(container: HTMLElement) {
  const head = within(container).getByText('Alethe Freeway').parentElement
  const rows = [...(head?.nextElementSibling?.children ?? [])]
  return { head: head?.textContent, rows: rows.map((row) => row.textContent) }
}

beforeEach(() => {
  const id = 'c'
  const base = { id, title: 'Chat', cwd: '/repo', projectId: null, messages: [] }
  useChatStore.setState({
    conversations: [
      {
        ...base,
        agent: 'opencode',
        model: 'freeway/work',
        sessionId: null,
        permissionMode: 'default',
        createdAt: 0,
        updatedAt: 0,
      },
    ],
  })
})
afterEach(() => {
  cleanup()
  useChatStore.setState({ openCodeFreeway: null, conversations: [] })
})

describe('while a model owes an answer', () => {
  it('says that OpenCode is starting, then which model it waits for and for how long', () => {
    const opening = show({})
    expect(wait(opening)).toEqual({ line: 'Starting OpenCode', why: undefined })
    const waiting = show({}, { waitingSince: ago(5_000) })
    expect(wait(waiting)).toEqual({ line: 'Waiting Hy4.1 Flash 5s', why: undefined })
    expect(said(waiting)).toHaveTextContent('Waiting for Hy4.1 Flash')
  })

  it('gives the reason for a long silence only for a model of Freeway', () => {
    const slow = /Free models can have a queue/
    expect(show({}, { waitingSince: ago(12_000) })).not.toHaveTextContent(slow)
    useChatStore.setState({ openCodeFreeway: { ...freeway, combos: [] } })
    expect(show({}, { waitingSince: ago(12_000) })).toHaveTextContent(slow)
    expect(show({}, { waitingSince: ago(2_000) })).not.toHaveTextContent(slow)
  })

  it('shows the error of the provider and counts down to the next try', () => {
    const retry = { attempt: 2, reason: 'quota', error: 'Rate limit exceeded' } as const
    const waitingSince = ago(9_000)
    const why = 'Limit reached: Rate limit exceeded'
    const paused = show({}, { waitingSince, retry: { ...retry, at: Date.now() + 7_900 } })
    expect(wait(paused)).toEqual({ line: 'Waiting Hy4.1 Flash Next try in 8s', why })
    expect(said(paused)).toHaveTextContent(`Waiting for Hy4.1 Flash: ${why}`)
    const again = show({}, { waitingSince, retry })
    expect(wait(again)).toEqual({ line: 'Waiting Hy4.1 Flash Try 2 · 9s', why })
  })

  it('tells the failure of a subagent from one of the conversation', () => {
    const at = Date.now() + 7_900
    const retry = { attempt: 2, reason: 'quota', at, subagent: 'Read the docs' } as const
    const container = show({}, { retry })
    expect(wait(container)).toEqual({
      line: 'Subagent Read the docs Next try in 8s',
      why: 'Limit reached',
    })
    expect(said(container)).toHaveTextContent('Subagent Read the docs: Limit reached')
  })
})

describe('the models a combo goes through', () => {
  const quota = left({ combo: 'Work', reason: 'quota', error: 'Rate limit exceeded' })
  const answer = { kind: 'text', text: 'Done' } as const

  beforeEach(() => useChatStore.setState({ openCodeFreeway: freeway }))

  it('open once the first one is slow, with the next ones in line', () => {
    const quick = show({ model: DEEPSEEK }, { waitingSince: ago(3_000) })
    expect(wait(quick).line).toBe('Waiting DeepSeek V4.1 3s')
    expect(quick).not.toHaveTextContent('Alethe Freeway')

    const slow = show({ model: DEEPSEEK }, { waitingSince: ago(20_000) })
    expect(trail(slow)).toEqual({
      head: 'Alethe FreewayWorkTry 1 of 4Waiting for DeepSeek V4.1',
      rows: [
        'DeepSeek V4.1Switches in 1m 40sWaiting20s',
        'Hy4.1 FlashIn line',
        'Kimi K3.1 ProIn line',
        'Qwen4In line',
      ],
    })
  })

  it('stay in sight with the reason of each failure, and without the ones that are paused', () => {
    const spent = { 'nvidia/moonshotai/kimi': { until: Date.now() + 60_000 } }
    useChatStore.setState({
      openCodeFreeway: { ...freeway, state: { ...freeway.state!, spent } },
    })
    const blocks = [{ ...quota, waitedMs: 2_000 }]
    const card = trail(show({ blocks }, { waitingSince: ago(1_000) }))
    expect(card.head).toContain('Try 2 of 3')
    expect(card.rows).toEqual([
      'DeepSeek V4.1Rate limit exceededLimit reached2s',
      'Hy4.1 FlashSwitches in 1m 59sWaiting1s',
      'Qwen4In line',
    ])
  })

  it('say why the one in use is waiting to try again', () => {
    const retry = {
      attempt: 2,
      reason: 'quota',
      error: 'Slow down',
      at: Date.now() + 7_900,
    } as const
    const card = trail(show({ blocks: [quota] }, { waitingSince: ago(9_000), retry }))
    expect(card.rows[1]).toBe('Hy4.1 FlashSlow downNext try in 8s')
  })

  it('end with the one that answered, and keep the error a click away', () => {
    const silent = left({ from: HY4, to: KIMI, combo: 'Work', reason: 'silent', waitedMs: 60_000 })
    const container = show({ blocks: [quota, silent, answer], model: KIMI, endedAt: 9 })
    expect(trail(container)).toEqual({
      head: 'Alethe FreewayWork3 tries',
      rows: [
        'DeepSeek V4.1Rate limit exceededLimit reached',
        'Hy4.1 FlashDid not answer1m 0s',
        'Kimi K3.1 ProAnswered',
      ],
    })
    const row = screen.getByRole('button', { name: /DeepSeek/ })
    expect(row).toHaveAttribute('aria-expanded', 'false')
    fireEvent.click(row)
    expect(row).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getByText('Rate limit exceeded')).toBeVisible()
  })

  it('do not claim an answer that never came', () => {
    const ended = { blocks: [quota], endedAt: 9 }
    expect(trail(show({ ...ended, error: 'Rate limit exceeded' })).rows[1]).toBe(
      'Hy4.1 FlashFailed',
    )
    expect(trail(show({ ...ended, interrupted: true })).rows[1]).toBe('Hy4.1 FlashStopped')
  })

  it('keep the name of the combo they went through, also when the chat is on another', () => {
    useChatStore.setState({ openCodeFreeway: null })
    const container = show({ blocks: [quota, answer], endedAt: 9 })
    expect(trail(container).head).toBe('Alethe FreewayWork2 tries')
  })

  it('show only the next few of a long combo', () => {
    const many = Array.from({ length: 9 }, (_, index) => ({
      ref: `kilo/${index}`,
      name: `Model ${index}`,
    }))
    const order = ['opencode/hy4', ...many.map(({ ref }) => ref)]
    const state = { ...freeway.state!, models: [...models, ...many] }
    useChatStore.setState({
      openCodeFreeway: { ...freeway, combos: [{ id: 'work', name: 'Work', order }], state },
    })
    const card = trail(show({}, { waitingSince: ago(6_000) }))
    expect(card.head).toContain('Try 1 of 10')
    expect(card.rows.slice(1)).toEqual([
      'MModel 0In line',
      'MModel 1In line',
      'MModel 2In line',
      '+6 in line',
    ])
  })

  it('leave room for a subagent that failed meanwhile', () => {
    const retry = { attempt: 2, reason: 'quota', at: Date.now() + 7_900, subagent: 'Docs' } as const
    const container = show({ blocks: [quota] }, { waitingSince: ago(1_000), retry })
    expect(trail(container).rows[1]).toContain('Waiting')
    expect(container).toHaveTextContent('Subagent DocsNext try in 8s')
  })

  it('count down to the wait that the combo has of its own', () => {
    const combos = freeway.combos.map((combo) => ({ ...combo, wait: 30 }))
    useChatStore.setState({ openCodeFreeway: { ...freeway, combos } })
    const card = trail(show({ model: DEEPSEEK }, { waitingSince: ago(20_000) }))
    expect(card.rows[0]).toBe('DeepSeek V4.1Switches in 10sWaiting20s')
  })

  it('tell which ones were skipped on the way, because they cannot call tools', () => {
    const talker = { ref: 'kilo/talker', name: 'Talker' }
    const later = { ref: 'kilo/later', name: 'Later' }
    const order = [talker.ref, ...freeway.combos[0].order, later.ref]
    const spent = { 'opencode/deepseek': { until: Date.now() + 60_000, reason: 'noTools' } }
    useChatStore.setState({
      openCodeFreeway: {
        ...freeway,
        combos: [{ ...freeway.combos[0], order }],
        state: { ...freeway.state!, noTools: [talker, later], spent },
      },
    })
    const known = trail(show({}, { waitingSince: ago(6_000) }))
    expect(known.rows.slice(0, 3)).toEqual([
      'TTalkerCannot use tools',
      'DeepSeek V4.1Cannot use tools',
      'Hy4.1 FlashSwitches in 1m 54sWaiting6s',
    ])
    // One that failed in this reply is there once, with what it answered
    const blocks = [left({ combo: 'Work', reason: 'noTools', error: 'No tools here' })]
    const found = trail(show({ blocks }, { waitingSince: ago(6_000) }))
    expect(found.rows.slice(0, 2)).toEqual([
      'TTalkerCannot use tools',
      'DeepSeek V4.1No tools hereCannot use tools',
    ])
  })
})

describe('the button that edits the combo', () => {
  const answered = {
    blocks: [left({ combo: 'Work' }), { kind: 'text', text: 'Done' } as const],
    endedAt: 9,
  }
  const button = () => screen.queryByRole('button', { name: 'Edit the combo' })
  let command: Disposable

  beforeEach(() => {
    useChatStore.setState({ openCodeFreeway: freeway })
    command = commandContributions.add('alethe.freeway', {
      id: 'freeway.editCombo',
      label: 'Edit',
      run: () => {},
    })
  })
  afterEach(() => command.dispose())

  it('opens the one of the chat, from the line and from the card', () => {
    show({}, { waitingSince: ago(1_000) })
    fireEvent.click(button()!)
    expect(runCommand).toHaveBeenLastCalledWith('freeway.editCombo', 'work')
    cleanup()

    show({}, { waitingSince: ago(9_000) })
    fireEvent.click(button()!)
    expect(runCommand).toHaveBeenCalledTimes(2)
    cleanup()

    // A combo that was renamed or deleted since then
    useChatStore.setState({ openCodeFreeway: { ...freeway, combos: [] } })
    show(answered)
    fireEvent.click(button()!)
    expect(runCommand).toHaveBeenLastCalledWith('freeway.editCombo', undefined)
  })

  it('is not there without a combo or without the plugin', () => {
    show({}, { waitingSince: ago(1_000) })
    expect(button()).toBeVisible()
    act(() => command.dispose())
    expect(button()).toBeNull()
    cleanup()

    useChatStore.setState({ openCodeFreeway: null })
    show({}, { waitingSince: ago(1_000) })
    expect(button()).toBeNull()
  })
})
