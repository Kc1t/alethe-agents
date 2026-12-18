import { type ChatStreamEvent, chatWrite, type ClaudeCatalogMcp, listenChatEvents } from '../tauri'

const CONTROL_TIMEOUT_MS = 30_000
const CHAT_NOT_RUNNING = 'chat_not_running'

export type McpControlResult =
  | { status: 'ok'; response: unknown }
  | { status: 'notRunning' }
  | { status: 'failed'; reason: string }

type ControlReply = {
  subtype?: string
  request_id?: string
  error?: string
  response?: unknown
}

function readReply(event: ChatStreamEvent, requestId: string): McpControlResult | null {
  if (event.type !== 'control_response') return null
  const reply = (event.response ?? {}) as ControlReply
  if (reply.request_id !== requestId) return null
  return reply.subtype === 'success'
    ? { status: 'ok', response: reply.response }
    : { status: 'failed', reason: reply.error ?? '' }
}

async function sendControl(
  conversationId: string,
  request: Record<string, unknown>,
): Promise<McpControlResult> {
  const requestId = `mcp-${crypto.randomUUID()}`
  let settle: (result: McpControlResult) => void = () => undefined
  const reply = new Promise<McpControlResult>((resolve) => {
    settle = resolve
  })
  const unlisten = await listenChatEvents(conversationId, (event) => {
    const result = readReply(event, requestId)
    if (result) settle(result)
  })
  const timer = setTimeout(() => settle({ status: 'failed', reason: '' }), CONTROL_TIMEOUT_MS)
  try {
    await chatWrite(conversationId, { type: 'control_request', request_id: requestId, request })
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

function text(value: unknown): string | null {
  return typeof value === 'string' && value ? value : null
}

export function parseMcpStatus(response: unknown): ClaudeCatalogMcp[] {
  const list =
    response && typeof response === 'object' && 'mcpServers' in response
      ? (response as { mcpServers: unknown }).mcpServers
      : null
  if (!Array.isArray(list)) return []
  return list.flatMap((entry: unknown) => {
    if (!entry || typeof entry !== 'object') return []
    const server = entry as Record<string, unknown>
    const name = text(server.name)
    if (!name) return []
    const config = (server.config ?? {}) as Record<string, unknown>
    return [
      {
        name,
        status: text(server.status) ?? 'pending',
        error: text(server.error),
        source: text(server.source),
        scope: text(server.scope),
        transport: text(config.type),
      },
    ]
  })
}

export async function liveMcpStatus(conversationId: string): Promise<ClaudeCatalogMcp[] | null> {
  const result = await sendControl(conversationId, { subtype: 'mcp_status' })
  return result.status === 'ok' ? parseMcpStatus(result.response) : null
}

export function reconnectMcp(
  conversationId: string,
  serverName: string,
): Promise<McpControlResult> {
  return sendControl(conversationId, { subtype: 'mcp_reconnect', serverName })
}

export function toggleMcp(
  conversationId: string,
  serverName: string,
  enabled: boolean,
): Promise<McpControlResult> {
  return sendControl(conversationId, { subtype: 'mcp_toggle', serverName, enabled })
}
