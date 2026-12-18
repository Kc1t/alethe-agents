import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import {
  type RemoteHarness,
  response,
  send,
  settle,
  snapshot,
  startRemoteChat,
  stopRemoteChat,
  type,
} from './remoteChat.testUtils'

describe('remote mobile conversations', () => {
  let ui: RemoteHarness
  let fetchMock: ReturnType<typeof vi.fn>

  beforeEach(() => {
    ;({ ui, fetchMock } = startRemoteChat())
  })

  afterEach(() => {
    stopRemoteChat(ui)
  })

  it.each(['codex', 'claude'])(
    'opens %s in chat with loading, then a helpful empty state',
    async (agent) => {
      ui.openChat(agent)
      expect(document.querySelector('#messages')).toHaveAttribute('aria-busy', 'true')
      expect(document.querySelector('.chat-skeleton')).not.toBeNull()
      await settle()
      expect(document.querySelector('.messages-empty')).toHaveTextContent('Start a conversation')
      // An empty box still sends Claude Code's queued message now; Codex has no queue.
      if (agent === 'claude') expect(document.querySelector('.send-button')).toBeEnabled()
      else expect(document.querySelector('.send-button')).toBeDisabled()
      expect(document.querySelector('#messages')).toHaveAttribute('aria-busy', 'false')
    },
  )

  it('shows the outgoing message immediately, prevents duplicate sends, and reconciles a reply', async () => {
    ui.openChat('codex')
    await settle()
    let accept!: (value: unknown) => void
    fetchMock.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          accept = resolve
        }),
    )
    type('Review the changes')
    send()
    send()
    expect(fetchMock.mock.calls.filter(([path]) => path.endsWith('/api/message'))).toHaveLength(1)
    expect(document.querySelector('.msg-pending')).toHaveTextContent('Review the changes')
    expect(document.querySelector('.send-button')).toBeDisabled()
    accept(response({ ok: true }))
    await settle()
    expect(document.querySelector('#chat-feedback')).toHaveTextContent('Waiting for Codex')
    expect(document.querySelector('#message')).toHaveValue('')
    fetchMock.mockResolvedValueOnce(
      response(
        snapshot(
          [
            { role: 'user', text: 'Review the changes' },
            { role: 'assistant', text: '## Review\n- First finding\n- Second finding' },
          ],
          2,
        ),
      ),
    )
    await ui.loadTranscript('codex')
    expect(document.querySelector('.msg-pending')).toBeNull()
    expect(document.querySelectorAll('.msg[data-role="user"]')).toHaveLength(1)
    expect(document.querySelectorAll('.msg-body li')).toHaveLength(2)
    expect(document.querySelector('#chat-feedback')).toHaveTextContent('Conversation up to date')
  })

  it('preserves the draft after rate limiting and allows a deliberate retry', async () => {
    ui.openChat('claude')
    await settle()
    type('Explain this code')
    fetchMock.mockResolvedValueOnce(response({ error: 'Too many messages' }, 429))
    send()
    await settle()
    expect(document.querySelector('#message')).toHaveValue('Explain this code')
    expect(document.querySelector('#composer-error')).toHaveTextContent('Too many messages')
    expect(document.querySelector('.send-button')).not.toBeDisabled()
    expect(document.querySelector('.msg-pending')).toBeNull()
    send()
    await settle()
    expect(document.querySelector('#message')).toHaveValue('')
  })

  it('keeps existing responses and expanded tools when refresh fails or adds messages', async () => {
    const initial = [
      { role: 'assistant', text: 'Saved response' },
      { role: 'tool', text: 'Read: file.ts' },
    ]
    fetchMock.mockResolvedValueOnce(response(snapshot(initial)))
    ui.openChat('codex')
    await settle()
    document.querySelector<HTMLDetailsElement>('.msg-step')!.open = true
    fetchMock.mockRejectedValueOnce(new Error('Connection interrupted'))
    await ui.loadTranscript('codex')
    expect(document.querySelector('#messages')).toHaveTextContent('Saved response')
    expect(document.querySelector('[data-retry]')).not.toHaveAttribute('hidden')
    fetchMock.mockResolvedValueOnce(
      response(snapshot([...initial, { role: 'assistant', text: 'Next response' }], 2)),
    )
    await ui.loadTranscript('codex')
    expect(document.querySelector('.msg-step')).toHaveAttribute('open')
    expect(document.querySelector('#messages')).toHaveTextContent('Next response')
    expect(document.querySelector('[data-retry]')).toHaveAttribute('hidden')
  })

  it('keeps drafts per agent across view changes, navigation, and an in-flight send', async () => {
    ui.openChat('codex')
    await settle()
    type('Codex draft')
    ui.setChatView('terminal')
    expect(document.querySelector('#message')).toHaveValue('Codex draft')
    ui.setChatView('messages')
    await settle()
    let accept!: (value: unknown) => void
    fetchMock.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          accept = resolve
        }),
    )
    send()
    ui.openChat('claude')
    await settle()
    type('Claude draft')
    accept(response({ ok: true }))
    await settle()
    expect(document.querySelector('#message')).toHaveValue('Claude draft')
    ui.openChat('codex')
    expect(document.querySelector('#message')).toHaveValue('')
  })

  it('ignores old transcript requests and does not overlap refreshes', async () => {
    let resolveOld!: (value: unknown) => void
    fetchMock.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveOld = resolve
        }),
    )
    ui.openChat('codex')
    await ui.loadTranscript('codex')
    expect(fetchMock).toHaveBeenCalledTimes(1)
    ui.openChat('claude')
    await settle()
    resolveOld(response(snapshot([{ role: 'assistant', text: 'Wrong conversation' }])))
    await settle()
    expect(document.querySelector('#messages')).not.toHaveTextContent('Wrong conversation')
  })

  it('times out a stalled history request and recovers through the retry button', async () => {
    fetchMock.mockResolvedValue(response({ supported: true, error: 'Connection unavailable' }))
    fetchMock.mockImplementationOnce(
      (_path, options) =>
        new Promise((_resolve, reject) => {
          options.signal.addEventListener('abort', () =>
            reject(new DOMException('Aborted', 'AbortError')),
          )
        }),
    )
    ui.openChat('codex')
    type('Keep my draft while loading')
    expect(document.querySelector('.send-button')).toBeDisabled()
    await vi.advanceTimersByTimeAsync(12_000)
    expect(document.querySelector('[data-retry]')).not.toHaveAttribute('hidden')
    expect(document.querySelector('#messages')).toHaveAttribute('aria-busy', 'false')
    fetchMock.mockResolvedValue(response(snapshot()))
    document.querySelector<HTMLButtonElement>('[data-retry]')!.click()
    await settle()
    expect(document.querySelector('.messages-empty')).not.toBeNull()
    expect(document.querySelector('#message')).toHaveValue('Keep my draft while loading')
    expect(document.querySelector('.send-button')).not.toBeDisabled()
  })

  it('keeps the draft and reports uncertain delivery when sending times out', async () => {
    ui.openChat('claude')
    await settle()
    fetchMock.mockImplementationOnce(
      (_path, options) =>
        new Promise((_resolve, reject) => {
          options.signal.addEventListener('abort', () =>
            reject(new DOMException('Aborted', 'AbortError')),
          )
        }),
    )
    type('Check the project')
    send()
    await vi.advanceTimersByTimeAsync(20_000)
    expect(document.querySelector('#composer-error')).toHaveTextContent(
      'Delivery could not be confirmed',
    )
    expect(document.querySelector('#message')).toHaveValue('Check the project')
    expect(document.querySelector('.send-button')).not.toBeDisabled()
    expect(document.querySelector('.msg-pending')).toBeNull()
  })

  it('does not confuse a repeated prompt with an older completed exchange', async () => {
    const old = [
      { role: 'user', text: 'Continue' },
      { role: 'assistant', text: 'Earlier answer' },
    ]
    fetchMock.mockResolvedValueOnce(response(snapshot(old)))
    ui.openChat('codex')
    await settle()
    type('Continue')
    fetchMock.mockResolvedValueOnce(response({ ok: true }))
    fetchMock.mockResolvedValueOnce(response(snapshot(old, 2)))
    send()
    await settle()
    expect(document.querySelector('.msg-pending')).toHaveTextContent('Continue')
    fetchMock.mockResolvedValueOnce(
      response(
        snapshot(
          [...old, { role: 'user', text: 'Continue' }, { role: 'assistant', text: 'New answer' }],
          3,
        ),
      ),
    )
    await ui.loadTranscript('codex')
    expect(document.querySelector('.msg-pending')).toBeNull()
    expect(document.querySelector('#messages')).toHaveTextContent('New answer')
  })
})
