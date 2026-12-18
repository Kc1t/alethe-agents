import { type ChatStreamEvent, chatWrite, listenChatEvents } from '../tauri'

const RELOAD_TIMEOUT_MS = 30_000
const CHAT_NOT_RUNNING = 'chat_not_running'
const CLAUDE_BUSY = 'reload_plugins_busy'

export type PluginReload =
  | { status: 'reloaded'; plugins: number; errors: number }
  /** The conversation has no live process; it loads its plugins when the next message starts one. */
  | { status: 'notRunning' }
  | { status: 'busy' }
  | { status: 'failed'; reason: string }

type ControlResponse = {
  subtype?: string
  request_id?: string
  error?: string
  error_code?: string
  response?: { plugins?: unknown[]; error_count?: number }
}

function readReply(event: ChatStreamEvent, requestId: string): PluginReload | null {
  if (event.type !== 'control_response') return null
  const reply = (event.response ?? {}) as ControlResponse
  if (reply.request_id !== requestId) return null
  if (reply.subtype === 'success') {
    return {
      status: 'reloaded',
      plugins: reply.response?.plugins?.length ?? 0,
      errors: reply.response?.error_count ?? 0,
    }
  }
  if (reply.error_code === CLAUDE_BUSY) return { status: 'busy' }
  return { status: 'failed', reason: reply.error ?? '' }
}

/**
 * Reloads the plugins of a running Claude chat. Claude refuses `/reload-plugins` as a message when
 * it runs headless, but answers the same thing as a control request.
 */
export async function reloadChatPlugins(conversationId: string): Promise<PluginReload> {
  const requestId = `reload-plugins-${crypto.randomUUID()}`
  let settle: (result: PluginReload) => void = () => undefined
  const reply = new Promise<PluginReload>((resolve) => {
    settle = resolve
  })
  const unlisten = await listenChatEvents(conversationId, (event) => {
    const result = readReply(event, requestId)
    if (result) settle(result)
  })
  const timer = setTimeout(() => settle({ status: 'failed', reason: '' }), RELOAD_TIMEOUT_MS)
  try {
    await chatWrite(conversationId, {
      type: 'control_request',
      request_id: requestId,
      request: { subtype: 'reload_plugins', refuse_if_busy: true },
    })
    return await reply
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error)
    return reason.includes(CHAT_NOT_RUNNING)
      ? { status: 'notRunning' }
      : { status: 'failed', reason }
  } finally {
    clearTimeout(timer)
    unlisten()
  }
}
