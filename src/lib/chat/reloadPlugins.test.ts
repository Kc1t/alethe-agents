import { beforeEach, describe, expect, it, vi } from 'vitest'

import { type ChatStreamEvent, chatWrite, listenChatEvents } from '../tauri'
import { reloadChatPlugins } from './reloadPlugins'

vi.mock('../tauri', () => ({ chatWrite: vi.fn(), listenChatEvents: vi.fn() }))

const unlisten = vi.fn()

function answerWith(reply: Record<string, unknown>): void {
  let emit: (event: ChatStreamEvent) => void = () => undefined
  vi.mocked(listenChatEvents).mockImplementation(async (_id, handler) => {
    emit = handler
    return unlisten
  })
  vi.mocked(chatWrite).mockImplementation(async (_id, message) => {
    emit({ type: 'control_response', response: { subtype: 'success', request_id: 'other' } })
    emit({ type: 'control_response', response: { request_id: message.request_id, ...reply } })
  })
}

beforeEach(() => {
  vi.clearAllMocks()
})

describe('reloadChatPlugins', () => {
  it('asks the running chat to reload and counts what it loaded', async () => {
    answerWith({ subtype: 'success', response: { plugins: [{}, {}], error_count: 1 } })
    expect(await reloadChatPlugins('chat-1')).toEqual({ status: 'reloaded', plugins: 2, errors: 1 })
    expect(vi.mocked(chatWrite).mock.calls[0][1]).toMatchObject({
      type: 'control_request',
      request: { subtype: 'reload_plugins', refuse_if_busy: true },
    })
    expect(unlisten).toHaveBeenCalledOnce()
  })

  it('tells a busy chat and a refusal apart', async () => {
    answerWith({ subtype: 'error', error: 'busy', error_code: 'reload_plugins_busy' })
    expect(await reloadChatPlugins('chat-1')).toEqual({ status: 'busy' })
    answerWith({ subtype: 'error', error: 'unsupported' })
    expect(await reloadChatPlugins('chat-1')).toEqual({ status: 'failed', reason: 'unsupported' })
  })

  it('reports a chat with no live process', async () => {
    answerWith({})
    vi.mocked(chatWrite).mockRejectedValueOnce('chat_not_running')
    expect(await reloadChatPlugins('chat-1')).toEqual({ status: 'notRunning' })
    expect(unlisten).toHaveBeenCalledOnce()
  })
})
