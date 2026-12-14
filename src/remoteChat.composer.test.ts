import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import {
  harness,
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

  it('leaves mobile Enter and IME composition alone, and blocks sending while disconnected', async () => {
    ui.openChat('codex')
    await settle()
    const input = type('Multiline message')
    const enter = new KeyboardEvent('keydown', { key: 'Enter', cancelable: true })
    input.dispatchEvent(enter)
    expect(enter.defaultPrevented).toBe(false)
    vi.stubGlobal('matchMedia', () => ({ matches: false }))
    const composing = new KeyboardEvent('keydown', {
      key: 'Enter',
      isComposing: true,
      cancelable: true,
    })
    input.dispatchEvent(composing)
    expect(composing.defaultPrevented).toBe(false)
    ui.setConnectionState('reconnecting')
    send()
    expect(document.querySelector('.send-button')).toBeDisabled()
    expect(document.querySelector('#message')).toHaveValue('Multiline message')
    expect(fetchMock.mock.calls.filter(([path]) => path.endsWith('/api/message'))).toHaveLength(0)
  })

  it.each([
    ['codex', false],
    ['claude', true],
  ])('renders and answers structured %s questions from the phone', async (agent, multiSelect) => {
    fetchMock.mockResolvedValueOnce(
      response(
        snapshot([
          {
            role: 'question',
            text: 'Scope: Which areas should change?',
            questionSetId: `${agent}-question-1`,
            questions: [
              {
                id: 'scope',
                header: 'Scope',
                question: 'Which areas should change?',
                multiSelect,
                options: [
                  { label: 'Remote UI', description: 'Improve the mobile experience' },
                  { label: 'Backend', description: 'Handle interactive input' },
                ],
              },
            ],
          },
        ]),
      ),
    )
    ui.openChat(agent)
    await settle()
    expect(document.querySelector('.question-card')).toHaveTextContent('Which areas should change?')
    const options = document.querySelectorAll<HTMLInputElement>('.question-option input')
    options[1].click()
    if (multiSelect) options[0].click()
    fetchMock.mockResolvedValueOnce(response({}, 204))
    fetchMock.mockResolvedValueOnce(response({ unchanged: true }))
    document
      .querySelector('[data-question-form]')!
      .dispatchEvent(new Event('submit', { cancelable: true }))
    await settle()
    const call = fetchMock.mock.calls.find(([path]) => path.endsWith('/api/question-answer'))!
    expect(JSON.parse(call[1].body)).toEqual({
      ptyId: agent,
      questionSetId: `${agent}-question-1`,
      selections: [multiSelect ? [0, 1] : [1]],
      customAnswers: [null],
    })
    expect(document.querySelector('.question-resolved')).toHaveTextContent('already been answered')
    expect(document.querySelector('#chat-feedback')).toHaveTextContent(`Waiting for`)
  })

  it('supports a free-form answer for questions without losing structured validation', async () => {
    fetchMock.mockResolvedValueOnce(
      response(
        snapshot([
          {
            role: 'question',
            text: 'Approach: How should this work?',
            questionSetId: 'codex-question-custom',
            questions: [
              {
                id: 'approach',
                header: 'Approach',
                question: 'How should this work?',
                multiSelect: false,
                options: [{ label: 'Default', description: 'Use the suggested approach' }],
              },
            ],
          },
        ]),
      ),
    )
    ui.openChat('codex')
    await settle()
    document.querySelector<HTMLInputElement>('[data-custom-toggle]')!.click()
    const custom = document.querySelector<HTMLInputElement>('[data-custom-input]')!
    custom.value = 'Keep the existing API and change the UI'
    custom.dispatchEvent(new Event('input'))
    fetchMock.mockResolvedValueOnce(response({}, 204))
    fetchMock.mockResolvedValueOnce(response({ unchanged: true }))
    document
      .querySelector('[data-question-form]')!
      .dispatchEvent(new Event('submit', { cancelable: true }))
    await settle()
    const call = fetchMock.mock.calls.find(([path]) => path.endsWith('/api/question-answer'))!
    expect(JSON.parse(call[1].body)).toEqual({
      ptyId: 'codex',
      questionSetId: 'codex-question-custom',
      selections: [[]],
      customAnswers: ['Keep the existing API and change the UI'],
    })
  })

  it('restores unsent drafts after the mobile page reloads and clears them after delivery', async () => {
    ui.openChat('claude')
    await settle()
    type('Draft that must survive a reload')
    ui.stopTranscriptPolling()
    document.body.innerHTML = '<main id="app"></main>'
    ui = harness()
    ui.openChat('claude')
    await settle()
    expect(document.querySelector('#message')).toHaveValue('Draft that must survive a reload')
    fetchMock.mockResolvedValueOnce(response({}, 204))
    send()
    await settle()
    ui.stopTranscriptPolling()
    document.body.innerHTML = '<main id="app"></main>'
    ui = harness()
    ui.openChat('claude')
    expect(document.querySelector('#message')).toHaveValue('')
  })
})
