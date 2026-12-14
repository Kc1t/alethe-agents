import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { en } from './lib/i18n/messages/en'
import { ptBR } from './lib/i18n/messages/pt-BR'
import { zhCN } from './lib/i18n/messages/zh-CN'
import {
  type RemoteHarness,
  response,
  settle,
  snapshot,
  startRemoteChat,
  stopRemoteChat,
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

  it('surfaces conversations that need attention in the mobile workspace list', async () => {
    fetchMock.mockResolvedValueOnce(
      response(
        snapshot([
          {
            role: 'question',
            text: 'Scope: Choose a scope',
            questionSetId: 'codex-question-attention',
            questions: [
              {
                id: 'scope',
                header: 'Scope',
                question: 'Choose a scope',
                multiSelect: false,
                options: [{ label: 'Focused', description: '' }],
              },
            ],
          },
        ]),
      ),
    )
    ui.openChat('codex')
    await settle()
    ui.renderHome()
    expect(document.querySelector('[data-chat="codex"] .terminal-status')).toHaveTextContent(
      'Needs answer',
    )
  })

  it('supports read-only devices, shell fallback, and a terminal hint after a long wait', async () => {
    ui.setReadOnly(true)
    ui.openChat('claude')
    await settle()
    expect(document.querySelector('#composer')).toBeNull()
    expect(document.querySelector('.read-only-notice')).not.toBeNull()
    ui.chatSession().waitingSince = Date.now() - 21_000
    ui.updateChatFeedback()
    expect(document.querySelector('[data-open-terminal]')).not.toHaveAttribute('hidden')
    ui.openChat('shell')
    expect(document.querySelector('#terminal-host')).not.toBeNull()
  })

  it('detects an active desktop turn and lets the phone stop Codex or Claude', async () => {
    fetchMock.mockResolvedValueOnce(
      response(snapshot([{ role: 'user', text: 'Run the full validation' }])),
    )
    ui.openChat('codex')
    await settle()
    const stop = document.querySelector<HTMLButtonElement>('[data-interrupt]')!
    expect(stop).not.toHaveAttribute('hidden')
    fetchMock.mockResolvedValueOnce(response({}, 204))
    stop.click()
    await settle()
    const call = fetchMock.mock.calls.find(([path]) => path.endsWith('/api/agent-control'))!
    expect(JSON.parse(call[1].body)).toEqual({ ptyId: 'codex', action: 'interrupt' })
    expect(document.querySelector('#chat-feedback')).toHaveTextContent('Stop requested')
    expect(stop).toHaveAttribute('hidden')
  })

  it('copies the original response text and reports clipboard failures', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    })
    fetchMock.mockResolvedValueOnce(
      response(snapshot([{ role: 'assistant', text: '## Result\nUse the exact source text.' }])),
    )
    ui.openChat('codex')
    await settle()
    const copy = document.querySelector<HTMLButtonElement>('[data-copy-message]')!
    copy.click()
    await settle()
    expect(writeText).toHaveBeenCalledWith('## Result\nUse the exact source text.')
    expect(copy).toHaveTextContent('Copied')
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: vi.fn().mockRejectedValue(new Error('denied')) },
    })
    copy.click()
    await settle()
    expect(copy).toHaveTextContent('Copy failed')
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: undefined })
  })

  it('starts an agent in a project from the phone and opens it once the desktop shares it', async () => {
    ui.setState({ groups: [], projects: [{ id: 'p1', name: 'Site', chats: [] }] })
    ui.renderHome()
    const button = document.querySelector<HTMLButtonElement>('[data-new-agent="claude"]')!
    expect(button).toHaveAttribute('data-project', 'p1')

    const shared = {
      id: 'p1',
      name: 'Site',
      chats: [{ ptyId: 'new', name: 'Claude', agent: 'claude' }],
    }
    fetchMock
      .mockResolvedValueOnce(response(null, 204))
      .mockResolvedValueOnce(response({ groups: [], projects: [shared] }))
      .mockResolvedValue(response(snapshot()))
    button.click()
    await settle()
    expect(document.querySelector('[data-new-agent="codex"]')).toBeDisabled()
    await vi.advanceTimersByTimeAsync(1000)
    await settle()

    const [path, init] = fetchMock.mock.calls[0] as [string, RequestInit]
    expect(path).toMatch(/\/api\/open-agent$/)
    expect(JSON.parse(String(init.body))).toEqual({ projectId: 'p1', agent: 'claude' })
    expect(document.querySelector('[data-new-agent]')).toBeNull()
  })

  it('hides agent creation on read-only devices', () => {
    ui.setReadOnly(true)
    ui.setState({ groups: [], projects: [{ id: 'p1', name: 'Site', chats: [] }] })
    ui.renderHome()
    expect(document.querySelector('[data-new-agent]')).toBeNull()
    expect(document.querySelector('.empty-state')).not.toBeNull()
  })

  it('lists orchestration workers and asks for approval on the desktop', () => {
    ui.setWorkers([
      {
        id: 'w1',
        agent: 'codex',
        status: 'running',
        task: 'Build the cart',
        summary: 'Halfway',
        seconds: 120,
        costUsd: 0.5,
      },
      { id: 'w2', agent: 'claude', status: 'blocked', task: 'Deploy', needsApproval: true },
    ])
    ui.renderHome()
    const rows = document.querySelectorAll('.worker-row')
    expect(rows).toHaveLength(2)
    expect(rows[0]).toHaveTextContent('Build the cart')
    expect(rows[0]).toHaveTextContent('2 min · US$ 0.50')
    expect(rows[0].querySelector('.terminal-status')).toHaveAttribute('data-status', 'working')
    expect(rows[1]).toHaveTextContent('Approve it on the desktop')
    expect(rows[1].querySelector('.terminal-status')).toHaveTextContent('Needs approval')
  })

  it('renders agent text as safe markup and registers all new remote strings in both locales', () => {
    const html = ui.renderMarkdown(
      '## Title\n<img src=x onerror=alert(1)>\n\n```js\n<script>alert(1)</script>\n```',
    )
    document.querySelector('#app')!.innerHTML = html
    expect(document.querySelector('img, script')).toBeNull()
    expect(document.querySelector('h3')).toHaveTextContent('Title')
    for (const key of [
      'chat.loading',
      'chat.loadFailed',
      'chat.loadTimeout',
      'chat.sent',
      'chat.synced',
      'chat.waiting',
      'chat.waitingLong',
      'chat.reconnecting',
      'chat.emptyTitle',
      'chat.emptyHint',
      'chat.agentPlaceholder',
      'chat.mobileHint',
      'chat.viewLabel',
      'chat.sendUncertain',
      'chat.interrupt',
      'chat.interruptSent',
      'chat.interruptError',
      'chat.copy',
      'chat.copied',
      'chat.copyFailed',
      'question.title',
      'question.multiple',
      'question.submit',
      'question.answered',
      'question.readOnly',
      'question.sendError',
      'question.sendUncertain',
      'question.other',
      'question.otherPlaceholder',
      'home.status.working',
      'home.status.question',
      'home.status.draft',
      'home.status.ended',
      'home.newAgent',
      'home.startingAgent',
      'home.startAgentError',
      'home.startAgentTimeout',
      'workers.title',
      'workers.needsApproval',
      'workers.approveOnDesktop',
      'workers.status.running',
      'workers.status.blocked',
      'workers.status.queued',
      'workers.status.done',
      'workers.status.failed',
      'workers.status.stopped',
    ] as const) {
      expect(ui.messages.en[key]).toBe(en[key])
      expect(ui.messages['pt-BR'][key]).toBe(ptBR[key])
      expect(ui.messages['zh-CN'][key]).toBe(zhCN[key])
    }
  })
})
