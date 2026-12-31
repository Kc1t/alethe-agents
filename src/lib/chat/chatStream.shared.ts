import type {
  ChatAssistantMessage,
  ChatBlock,
  ChatConversation,
  ChatMessage,
  ChatModelFailure,
  ChatPermissionMode,
  ChatTaskStatus,
  ChatToolBlock,
} from '../types'

export type ChatLive = {
  busy: boolean
  draft: string
  thinkingSince: number | null
  stderr: string | null
  turnId?: string | null
  turnTokens?: number
  thinking?: string
  /** Since when the model in use owes an answer. */
  waitingSince?: number | null
  /** The last try failed. `at` is when the next one starts, and is gone once that one runs. */
  retry?: {
    attempt: number
    max?: number
    at?: number
    reason?: ChatModelFailure
    error?: string
    /** The title of the subagent that failed, when it was not the conversation itself. */
    subagent?: string
  } | null
  interrupting?: boolean
  toolJson?: { id: string; json: string } | null
}

export const IDLE_LIVE: ChatLive = { busy: false, draft: '', thinkingSince: null, stderr: null }

const STORED_RESULT_LIMIT = 4000
const PERMISSION_MODES: ChatPermissionMode[] = [
  'default',
  'acceptEdits',
  'plan',
  'bypassPermissions',
]
const STREAMED_INPUT_FIELDS = ['file_path', 'command', 'pattern', 'description', 'url', 'query']
export const STREAMED_HEAD = 8192

export type Json = Record<string, unknown>

export function asRecord(value: unknown): Json | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Json) : null
}

export function asString(value: unknown): string | null {
  return typeof value === 'string' ? value : null
}

export function toolResultText(content: unknown): string {
  if (typeof content === 'string') return content
  if (Array.isArray(content)) {
    return content
      .map((part) => {
        const record = asRecord(part)
        if (!record) return ''
        if (record.type === 'text') return asString(record.text) ?? ''
        if (record.type === 'image') return '[image]'
        return ''
      })
      .filter(Boolean)
      .join('\n')
  }
  return ''
}

export function clip(text: string): string {
  return text.length > STORED_RESULT_LIMIT ? `${text.slice(0, STORED_RESULT_LIMIT)}\n…` : text
}

export function lastOpenAssistant(messages: ChatMessage[]): ChatAssistantMessage | null {
  const last = messages[messages.length - 1]
  return last?.role === 'assistant' && last.endedAt === undefined ? last : null
}

export function withOpenAssistant(
  conv: ChatConversation,
  now: number,
  update: (message: ChatAssistantMessage) => ChatAssistantMessage,
): ChatConversation {
  const open = lastOpenAssistant(conv.messages)
  if (open) {
    return { ...conv, messages: [...conv.messages.slice(0, -1), update(open)] }
  }
  const fresh: ChatAssistantMessage = {
    role: 'assistant',
    id: `a-${now}-${conv.messages.length}`,
    blocks: [],
    model: conv.resolvedModel,
    startedAt: now,
  }
  return { ...conv, messages: [...conv.messages, update(fresh)] }
}

export function updateOpenAssistant(
  conv: ChatConversation,
  update: (message: ChatAssistantMessage) => ChatAssistantMessage,
): ChatConversation {
  const open = lastOpenAssistant(conv.messages)
  return open ? { ...conv, messages: [...conv.messages.slice(0, -1), update(open)] } : conv
}

function mapToolDeep(
  blocks: ChatBlock[],
  id: string,
  change: (tool: ChatToolBlock) => ChatToolBlock,
): ChatBlock[] | null {
  let found = false
  const next = blocks.map((block) => {
    if (found || block.kind !== 'tool') return block
    if (block.id === id) {
      found = true
      return change(block)
    }
    if (!block.children) return block
    const children = mapToolDeep(block.children, id, change)
    if (!children) return block
    found = true
    return { ...block, children }
  })
  return found ? next : null
}

export function updateToolAnywhere(
  conv: ChatConversation,
  id: string,
  change: (tool: ChatToolBlock) => ChatToolBlock,
): ChatConversation {
  for (let index = conv.messages.length - 1; index >= 0; index--) {
    const message = conv.messages[index]
    if (message.role !== 'assistant') continue
    const blocks = mapToolDeep(message.blocks, id, change)
    if (!blocks) continue
    const messages = [...conv.messages]
    messages[index] = { ...message, blocks }
    return { ...conv, messages }
  }
  return conv
}

export function mergeBlocks(existing: ChatBlock[], incoming: ChatBlock[]): ChatBlock[] {
  const next = [...existing]
  for (const block of incoming) {
    if (block.kind === 'tool') {
      const at = next.findIndex((item) => item.kind === 'tool' && item.id === block.id)
      if (at >= 0) {
        const previous = next[at] as ChatToolBlock
        next[at] = { ...previous, name: block.name, input: block.input }
        continue
      }
    }
    next.push(block)
  }
  return next
}

export function closeTools(blocks: ChatBlock[], at: number): ChatBlock[] {
  return blocks.map((block) =>
    block.kind === 'tool' && block.endedAt === undefined ? { ...block, endedAt: at } : block,
  )
}

export function number(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : 0
}

export function contextUsed(usage: Json | null): number | null {
  if (!usage) return null
  const used =
    number(usage.input_tokens) +
    number(usage.cache_read_input_tokens) +
    number(usage.cache_creation_input_tokens) +
    number(usage.output_tokens)
  return used > 0 ? used : null
}

export function contextWindow(modelUsage: Json | null): number | undefined {
  const windows = Object.values(modelUsage ?? {})
    .map((entry) => number(asRecord(entry)?.contextWindow))
    .filter((value) => value > 0)
  return windows.length > 0 ? Math.max(...windows) : undefined
}

export function totalTokens(usage: Json | null): number | undefined {
  if (!usage) return undefined
  const keys = [
    'input_tokens',
    'cache_creation_input_tokens',
    'cache_read_input_tokens',
    'output_tokens',
  ]
  const total = keys.reduce(
    (sum, key) => sum + (typeof usage[key] === 'number' ? (usage[key] as number) : 0),
    0,
  )
  return total > 0 ? total : undefined
}

export function permissionMode(value: unknown): ChatPermissionMode | null {
  return PERMISSION_MODES.find((mode) => mode === value) ?? null
}

export function streamedInput(json: string): Json {
  const input: Json = {}
  for (const field of STREAMED_INPUT_FIELDS) {
    const match = new RegExp(`"${field}"\\s*:\\s*"((?:[^"\\\\]|\\\\.)*)"`).exec(json)
    if (!match) continue
    try {
      input[field] = JSON.parse(`"${match[1]}"`)
    } catch {
      input[field] = match[1]
    }
  }
  return input
}

export function taskStatus(value: unknown): ChatTaskStatus | null {
  if (value === 'running' || value === 'pending') return 'running'
  if (value === 'completed') return 'completed'
  if (value === 'failed') return 'failed'
  if (value === 'stopped' || value === 'killed' || value === 'cancelled') return 'stopped'
  return null
}
