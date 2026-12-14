import type {
  ChatAssistantMessage,
  ChatAttachment,
  ChatBlock,
  ChatConversation,
  ChatFileDiff,
  ChatMessage,
  ChatPermissionMode,
  ChatPlanStep,
  ChatTaskStatus,
  ChatTextBlock,
  ChatToolBlock,
  ChatUserMessage,
} from '../types'
import { claudeResultDiffs, codexChangeDiff } from './chatDiff'

export type ChatLive = {
  busy: boolean
  draft: string
  thinkingSince: number | null
  stderr: string | null
  turnId?: string | null
  turnTokens?: number
  thinking?: string
  retry?: { attempt: number; max?: number } | null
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
const STREAMED_HEAD = 8192

type Json = Record<string, unknown>

function asRecord(value: unknown): Json | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Json) : null
}

function asString(value: unknown): string | null {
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

function clip(text: string): string {
  return text.length > STORED_RESULT_LIMIT ? `${text.slice(0, STORED_RESULT_LIMIT)}\n…` : text
}

function lastOpenAssistant(messages: ChatMessage[]): ChatAssistantMessage | null {
  const last = messages[messages.length - 1]
  return last?.role === 'assistant' && last.endedAt === undefined ? last : null
}

function withOpenAssistant(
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

function updateOpenAssistant(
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

function updateToolAnywhere(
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

function mergeBlocks(existing: ChatBlock[], incoming: ChatBlock[]): ChatBlock[] {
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

function closeTools(blocks: ChatBlock[], at: number): ChatBlock[] {
  return blocks.map((block) =>
    block.kind === 'tool' && block.endedAt === undefined ? { ...block, endedAt: at } : block,
  )
}

function number(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : 0
}

function contextUsed(usage: Json | null): number | null {
  if (!usage) return null
  const used =
    number(usage.input_tokens) +
    number(usage.cache_read_input_tokens) +
    number(usage.cache_creation_input_tokens) +
    number(usage.output_tokens)
  return used > 0 ? used : null
}

function contextWindow(modelUsage: Json | null): number | undefined {
  const windows = Object.values(modelUsage ?? {})
    .map((entry) => number(asRecord(entry)?.contextWindow))
    .filter((value) => value > 0)
  return windows.length > 0 ? Math.max(...windows) : undefined
}

function totalTokens(usage: Json | null): number | undefined {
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

function permissionMode(value: unknown): ChatPermissionMode | null {
  return PERMISSION_MODES.find((mode) => mode === value) ?? null
}

function streamedInput(json: string): Json {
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

function taskStatus(value: unknown): ChatTaskStatus | null {
  if (value === 'running' || value === 'pending') return 'running'
  if (value === 'completed') return 'completed'
  if (value === 'failed') return 'failed'
  if (value === 'stopped' || value === 'killed' || value === 'cancelled') return 'stopped'
  return null
}

function claudeBlocks(content: unknown[], live: ChatLive, now: number) {
  let nextLive = live
  const blocks: ChatBlock[] = []
  for (const raw of content) {
    const block = asRecord(raw)
    if (!block) continue
    if (block.type === 'text') {
      const text = asString(block.text) ?? ''
      if (text.trim()) blocks.push({ kind: 'text', text })
      nextLive = { ...nextLive, draft: '' }
    } else if (block.type === 'thinking') {
      const since = nextLive.thinkingSince
      blocks.push({
        kind: 'thinking',
        text: asString(block.thinking) || nextLive.thinking || '',
        durationMs: since === null ? undefined : Math.max(0, now - since),
      })
      nextLive = { ...nextLive, thinkingSince: null, thinking: '' }
    } else if (block.type === 'tool_use') {
      blocks.push({
        kind: 'tool',
        id: asString(block.id) ?? `tool-${now}-${blocks.length}`,
        name: asString(block.name) ?? 'Tool',
        input: asRecord(block.input) ?? {},
        startedAt: now,
      })
      nextLive = { ...nextLive, toolJson: null }
    }
  }
  return { blocks, live: nextLive }
}

function resolveResults(
  blocks: ChatBlock[],
  results: Json[],
  extra: unknown,
  now: number,
): ChatBlock[] {
  return blocks.map((block): ChatBlock => {
    if (block.kind !== 'tool') return block
    const match = results.find((result) => result.tool_use_id === block.id)
    if (!match) return block
    const diffs: ChatFileDiff[] | undefined =
      results.length === 1 && match.is_error !== true
        ? claudeResultDiffs(block.name, extra)
        : undefined
    return {
      ...block,
      result: clip(toolResultText(match.content)),
      isError: match.is_error === true,
      endedAt: now,
      ...(diffs ? { diffs } : {}),
    }
  })
}

function applyClaudeSystem(
  conv: ChatConversation,
  live: ChatLive,
  event: Json,
  now: number,
): { conv: ChatConversation; live: ChatLive } {
  const mode = permissionMode(event.permissionMode)
  const synced = mode && mode !== conv.permissionMode ? { ...conv, permissionMode: mode } : conv
  switch (event.subtype) {
    case 'init': {
      const sessionId = asString(event.session_id) ?? conv.sessionId
      const resolvedModel = asString(event.model) ?? conv.resolvedModel
      const { resumeAt: _used, ...rest } = synced
      return { conv: { ...rest, sessionId, resolvedModel }, live }
    }
    case 'status': {
      const resumed = event.status === 'requesting' && !live.busy
      return { conv: synced, live: resumed ? { ...live, busy: true } : live }
    }
    case 'compact_boundary': {
      const meta = asRecord(event.compact_metadata)
      const tokens = number(meta?.pre_tokens) || undefined
      const next = withOpenAssistant(synced, now, (open) => ({
        ...open,
        blocks: [...open.blocks, { kind: 'notice', notice: 'compacted', tokens }],
      }))
      return { conv: { ...next, context: undefined }, live }
    }
    case 'api_retry': {
      const attempt = number(event.attempt) || 1
      const max = number(event.max_retries) || undefined
      return { conv: synced, live: { ...live, retry: { attempt, max } } }
    }
    case 'task_started':
    case 'task_progress':
    case 'task_updated':
    case 'task_notification': {
      const toolId = asString(event.tool_use_id)
      if (!toolId) return { conv: synced, live }
      const patch = asRecord(event.patch)
      const status =
        event.subtype === 'task_started' || event.subtype === 'task_progress'
          ? 'running'
          : (taskStatus(event.status) ?? taskStatus(patch?.status))
      const progress =
        event.subtype === 'task_progress' ? (asString(event.description) ?? undefined) : undefined
      const next = updateToolAnywhere(synced, toolId, (tool) => ({
        ...tool,
        task: {
          status: status ?? tool.task?.status ?? 'running',
          progress: status === 'running' ? (progress ?? tool.task?.progress) : undefined,
        },
      }))
      return { conv: next, live }
    }
    default:
      return { conv: synced, live }
  }
}

function resultError(event: Json, interrupted: boolean): string | undefined {
  const failed =
    event.is_error === true || (event.subtype !== undefined && event.subtype !== 'success')
  if (!failed || interrupted) return undefined
  if (event.subtype === 'error_max_turns') return 'error_max_turns'
  const errors = Array.isArray(event.errors)
    ? event.errors.filter((item): item is string => typeof item === 'string')
    : []
  return asString(event.result) || errors.join('\n') || asString(event.subtype) || 'error'
}

export function applyClaudeEvent(
  conv: ChatConversation,
  live: ChatLive,
  event: Json,
  now: number,
): { conv: ChatConversation; live: ChatLive } {
  const parent = asString(event.parent_tool_use_id)
  switch (event.type) {
    case 'system':
      return applyClaudeSystem(conv, live, event, now)
    case 'stream_event': {
      const inner = asRecord(event.event)
      if (!inner || parent) return { conv, live }
      const cleared = live.retry ? { ...live, retry: null } : live
      if (inner.type === 'content_block_start') {
        const block = asRecord(inner.content_block)
        if (block?.type === 'thinking') {
          return { conv, live: { ...cleared, thinkingSince: now, thinking: '' } }
        }
        if (block?.type === 'text') return { conv, live: { ...cleared, draft: '' } }
        const id = asString(block?.id)
        if (block?.type === 'tool_use' && id) {
          const tool: ChatToolBlock = {
            kind: 'tool',
            id,
            name: asString(block.name) ?? 'Tool',
            input: {},
            startedAt: now,
          }
          const next = withOpenAssistant(conv, now, (open) => ({
            ...open,
            blocks: mergeBlocks(open.blocks, [tool]),
          }))
          return { conv: next, live: { ...cleared, toolJson: { id, json: '' } } }
        }
        return { conv, live: cleared }
      }
      if (inner.type === 'content_block_delta') {
        const delta = asRecord(inner.delta)
        if (delta?.type === 'text_delta') {
          return {
            conv,
            live: { ...cleared, draft: cleared.draft + (asString(delta.text) ?? '') },
          }
        }
        if (delta?.type === 'thinking_delta') {
          return {
            conv,
            live: {
              ...cleared,
              thinking: (cleared.thinking ?? '') + (asString(delta.thinking) ?? ''),
            },
          }
        }
        if (delta?.type === 'input_json_delta' && cleared.toolJson) {
          const id = cleared.toolJson.id
          // Only the head feeds the live preview; a large Write would otherwise be re-scanned per chunk
          if (cleared.toolJson.json.length >= STREAMED_HEAD) return { conv, live: cleared }
          const json = (cleared.toolJson.json + (asString(delta.partial_json) ?? '')).slice(
            0,
            STREAMED_HEAD,
          )
          const input = streamedInput(json)
          const next =
            Object.keys(input).length > 0
              ? updateOpenAssistant(conv, (open) => ({
                  ...open,
                  blocks: open.blocks.map((block) =>
                    block.kind === 'tool' && block.id === id ? { ...block, input } : block,
                  ),
                }))
              : conv
          return { conv: next, live: { ...cleared, toolJson: { id, json } } }
        }
      }
      return { conv, live: cleared }
    }
    case 'assistant': {
      const message = asRecord(event.message)
      const content = Array.isArray(message?.content) ? (message.content as unknown[]) : []
      const model = asString(message?.model) ?? undefined
      if (parent) {
        const { blocks } = claudeBlocks(content, IDLE_LIVE, now)
        const visible = blocks.filter((block) => block.kind !== 'thinking')
        if (visible.length === 0) return { conv, live }
        const next = updateToolAnywhere(conv, parent, (tool) => ({
          ...tool,
          children: mergeBlocks(tool.children ?? [], visible),
        }))
        return { conv: next, live }
      }
      const used = model?.startsWith('<') ? null : contextUsed(asRecord(message?.usage))
      if (used !== null) conv = { ...conv, context: { ...conv.context, used } }
      const { blocks, live: nextLive } = claudeBlocks(content, live, now)
      const uuid = asString(event.uuid) ?? undefined
      if (blocks.length === 0) return { conv, live: nextLive }
      const next = withOpenAssistant(conv, now, (open) => ({
        ...open,
        model: model ?? open.model,
        lastUuid: uuid ?? open.lastUuid,
        blocks: mergeBlocks(open.blocks, blocks),
      }))
      return { conv: next, live: nextLive }
    }
    case 'user': {
      const message = asRecord(event.message)
      const content = Array.isArray(message?.content) ? (message.content as unknown[]) : []
      const results = content
        .map(asRecord)
        .filter((block): block is Json => block?.type === 'tool_result')
      if (results.length === 0) return { conv, live }
      if (parent) {
        const next = updateToolAnywhere(conv, parent, (tool) => ({
          ...tool,
          children: resolveResults(tool.children ?? [], results, event.tool_use_result, now),
        }))
        return { conv: next, live }
      }
      const uuid = asString(event.uuid) ?? undefined
      const next = updateOpenAssistant(conv, (open) => ({
        ...open,
        lastUuid: uuid ?? open.lastUuid,
        blocks: resolveResults(open.blocks, results, event.tool_use_result, now),
      }))
      return { conv: next, live }
    }
    case 'result': {
      const sessionId = asString(event.session_id) ?? conv.sessionId
      const interrupted = event.subtype === 'error_during_execution' && live.interrupting === true
      const durationMs = typeof event.duration_ms === 'number' ? event.duration_ms : undefined
      const tokens = totalTokens(asRecord(event.usage))
      const costUsd =
        typeof event.total_cost_usd === 'number' && event.total_cost_usd > 0
          ? event.total_cost_usd
          : undefined
      const window = contextWindow(asRecord(event.modelUsage))
      const withSession = {
        ...conv,
        sessionId,
        context: conv.context && window ? { ...conv.context, window } : conv.context,
      }
      const next = withOpenAssistant(withSession, now, (open) => ({
        ...open,
        endedAt: now,
        durationMs: durationMs ?? now - open.startedAt,
        tokens,
        costUsd,
        error: resultError(event, interrupted),
        interrupted: interrupted || undefined,
        blocks: closeTools(open.blocks, now),
      }))
      return { conv: { ...next, updatedAt: now }, live: { ...IDLE_LIVE, stderr: live.stderr } }
    }
    case 'stderr': {
      const message = asString(event.message)
      return message ? { conv, live: { ...live, stderr: message } } : { conv, live }
    }
    default:
      return { conv, live }
  }
}

const SHELL_WRAPPER =
  /^(?:"[^"]*?(?:pwsh|powershell|cmd|bash|sh)(?:\.exe)?"|\S*?(?:pwsh|powershell|cmd|bash|sh)(?:\.exe)?)\s+(?:-NoProfile\s+)?(?:-Command|-c|\/c)\s+/i

export function codexCommandText(command: unknown): string {
  const text = asString(command) ?? ''
  const inner = text.replace(SHELL_WRAPPER, '')
  return inner.length >= 2 && inner.startsWith('"') && inner.endsWith('"')
    ? inner.slice(1, -1)
    : inner
}

function codexTool(item: Json, now: number): ChatToolBlock | null {
  const id = asString(item.id) ?? `tool-${now}`
  switch (item.type) {
    case 'commandExecution':
      return {
        kind: 'tool',
        id,
        name: 'Bash',
        input: { command: codexCommandText(item.command) },
        startedAt: now,
      }
    case 'fileChange': {
      const changes = Array.isArray(item.changes) ? item.changes.map(asRecord) : []
      const diffs = changes
        .map((change) => (change ? codexChangeDiff(change) : null))
        .filter((diff): diff is ChatFileDiff => diff !== null)
      const paths = diffs.map((diff) => diff.path)
      return {
        kind: 'tool',
        id,
        name: 'Patch',
        input: paths.length === 1 ? { file_path: paths[0] } : { description: paths.join(', ') },
        diffs,
        startedAt: now,
      }
    }
    case 'collabAgentToolCall':
      return {
        kind: 'tool',
        id,
        name: 'Agent',
        input: { description: asString(item.prompt) ?? asString(item.tool) ?? '' },
        startedAt: now,
      }
    case 'dynamicToolCall':
      return {
        kind: 'tool',
        id,
        name: asString(item.tool) ?? 'Tool',
        input: asRecord(item.arguments) ?? {},
        startedAt: now,
      }
    case 'imageView':
      return {
        kind: 'tool',
        id,
        name: 'Read',
        input: { file_path: asString(item.path) ?? '' },
        startedAt: now,
      }
    case 'mcpToolCall':
      return {
        kind: 'tool',
        id,
        name: [asString(item.server), asString(item.tool)].filter(Boolean).join('.') || 'MCP',
        input: asRecord(item.arguments) ?? {},
        startedAt: now,
      }
    case 'webSearch':
      return {
        kind: 'tool',
        id,
        name: 'WebSearch',
        input: { query: asString(item.query) ?? '' },
        startedAt: now,
      }
    default:
      return null
  }
}

function codexToolResult(item: Json): { result?: string; isError: boolean; exitCode?: number } {
  if (item.type === 'commandExecution') {
    const exit = typeof item.exitCode === 'number' ? item.exitCode : null
    return {
      result: asString(item.aggregatedOutput) ?? undefined,
      exitCode: exit ?? undefined,
      isError:
        (exit !== null && exit !== 0) || item.status === 'failed' || item.status === 'declined',
    }
  }
  if (item.type === 'mcpToolCall') {
    const error = asRecord(item.error)
    if (error) return { result: asString(error.message) ?? JSON.stringify(error), isError: true }
    const result = asRecord(item.result)
    return {
      result: result ? toolResultText(result.content) || JSON.stringify(result) : undefined,
      isError: false,
    }
  }
  return { isError: item.status === 'failed' || item.status === 'declined' }
}

function reasoningText(item: Json): string {
  const parts = [item.summary, item.content].flatMap((value) => (Array.isArray(value) ? value : []))
  return parts
    .map((part) => (typeof part === 'string' ? part : (asString(asRecord(part)?.text) ?? '')))
    .filter(Boolean)
    .join('\n\n')
}

function updateTool(
  conv: ChatConversation,
  id: string,
  change: (tool: ChatToolBlock) => ChatToolBlock,
): ChatConversation {
  return updateOpenAssistant(conv, (open) => ({
    ...open,
    blocks: open.blocks.map((block) =>
      block.kind === 'tool' && block.id === id ? change(block) : block,
    ),
  }))
}

function planStep(raw: unknown): ChatPlanStep | null {
  const step = asRecord(raw)
  const text = asString(step?.step)
  if (!text) return null
  const status =
    step?.status === 'completed'
      ? 'completed'
      : step?.status === 'inProgress' || step?.status === 'in_progress'
        ? 'inProgress'
        : 'pending'
  return { text, status }
}

function tagTurn(conv: ChatConversation, turnId: string | null): ChatConversation {
  if (!turnId) return conv
  for (let index = conv.messages.length - 1; index >= 0; index--) {
    const message = conv.messages[index]
    if (message.role !== 'user') continue
    if (message.turnId) return conv
    const messages = [...conv.messages]
    messages[index] = { ...message, turnId }
    return { ...conv, messages }
  }
  return conv
}

export function applyCodexEvent(
  conv: ChatConversation,
  live: ChatLive,
  message: Json,
  now: number,
): { conv: ChatConversation; live: ChatLive } {
  const params = asRecord(message.params) ?? {}
  const item = asRecord(params.item)
  switch (message.method) {
    case 'turn/started': {
      const turnId = asString(asRecord(params.turn)?.id) ?? null
      return { conv: tagTurn(conv, turnId), live: { ...live, busy: true, turnId } }
    }
    case 'turn/plan/updated': {
      const steps = (Array.isArray(params.plan) ? params.plan : [])
        .map(planStep)
        .filter((step): step is ChatPlanStep => step !== null)
      if (steps.length === 0) return { conv, live }
      const explanation = asString(params.explanation) ?? undefined
      const next = withOpenAssistant(conv, now, (open) => {
        const at = open.blocks.findIndex((block) => block.kind === 'plan')
        const block = { kind: 'plan' as const, steps, explanation }
        if (at < 0) return { ...open, blocks: [...open.blocks, block] }
        const blocks = [...open.blocks]
        blocks[at] = block
        return { ...open, blocks }
      })
      return { conv: next, live }
    }
    case 'item/reasoning/summaryTextDelta':
    case 'item/reasoning/textDelta':
      return {
        conv,
        live: { ...live, thinking: (live.thinking ?? '') + (asString(params.delta) ?? '') },
      }
    case 'thread/compacted':
      return {
        conv: withOpenAssistant(conv, now, (open) => ({
          ...open,
          blocks: [...open.blocks, { kind: 'notice', notice: 'compacted' }],
        })),
        live,
      }
    case 'item/started': {
      if (!item) return { conv, live }
      if (item.type === 'agentMessage') return { conv, live: { ...live, draft: '' } }
      if (item.type === 'reasoning') {
        return { conv, live: { ...live, thinkingSince: now, thinking: '' } }
      }
      const tool = codexTool(item, now)
      if (!tool) return { conv, live }
      return {
        conv: withOpenAssistant(conv, now, (open) => ({ ...open, blocks: [...open.blocks, tool] })),
        live,
      }
    }
    case 'item/agentMessage/delta':
      return { conv, live: { ...live, draft: live.draft + (asString(params.delta) ?? '') } }
    case 'item/commandExecution/outputDelta': {
      const id = asString(params.itemId)
      const delta = asString(params.delta) ?? ''
      if (!id || !delta) return { conv, live }
      return {
        conv: updateTool(conv, id, (tool) => ({
          ...tool,
          result: clip((tool.result ?? '') + delta),
        })),
        live,
      }
    }
    case 'item/completed': {
      if (!item) return { conv, live }
      if (item.type === 'agentMessage') {
        const text = asString(item.text) ?? ''
        const next = text.trim()
          ? withOpenAssistant(conv, now, (open) => ({
              ...open,
              blocks: [...open.blocks, { kind: 'text', text }],
            }))
          : conv
        return { conv: next, live: { ...live, draft: '' } }
      }
      if (item.type === 'plan') {
        const text = asString(item.text) ?? ''
        const next = text.trim()
          ? withOpenAssistant(conv, now, (open) => ({
              ...open,
              blocks: [...open.blocks, { kind: 'text', text }],
            }))
          : conv
        return { conv: next, live }
      }
      if (item.type === 'contextCompaction') {
        const next = withOpenAssistant(conv, now, (open) => ({
          ...open,
          blocks: [...open.blocks, { kind: 'notice', notice: 'compacted' }],
        }))
        return { conv: next, live }
      }
      if (item.type === 'reasoning') {
        const text = reasoningText(item) || live.thinking || ''
        const since = live.thinkingSince
        const next = withOpenAssistant(conv, now, (open) => ({
          ...open,
          blocks: [
            ...open.blocks,
            {
              kind: 'thinking',
              text,
              durationMs: since === null ? undefined : Math.max(0, now - since),
            },
          ],
        }))
        return { conv: next, live: { ...live, thinkingSince: null, thinking: '' } }
      }
      const id = asString(item.id)
      const finished = codexTool(item, now)
      if (!id || !finished) return { conv, live }
      const { result, isError, exitCode } = codexToolResult(item)
      return {
        conv: updateTool(conv, id, (tool) => ({
          ...tool,
          input: Object.values(finished.input).some(Boolean) ? finished.input : tool.input,
          diffs: finished.diffs ?? tool.diffs,
          result: result !== undefined ? clip(result) : tool.result,
          isError,
          exitCode,
          endedAt: now,
        })),
        live,
      }
    }
    case 'thread/tokenUsage/updated': {
      const usage = asRecord(params.tokenUsage)
      const last = asRecord(usage?.last)
      const total = typeof last?.totalTokens === 'number' ? last.totalTokens : undefined
      const window = number(usage?.modelContextWindow) || undefined
      const next = total ? { ...conv, context: { used: total, window } } : conv
      return { conv: next, live: { ...live, turnTokens: total } }
    }
    case 'turn/completed': {
      const turn = asRecord(params.turn)
      const status = asString(turn?.status)
      const error = asString(asRecord(turn?.error)?.message)
      const durationMs = typeof turn?.durationMs === 'number' ? turn.durationMs : undefined
      const next = withOpenAssistant(conv, now, (open) => ({
        ...open,
        endedAt: now,
        durationMs: durationMs ?? now - open.startedAt,
        tokens: live.turnTokens,
        interrupted: status === 'interrupted' || undefined,
        error: status === 'failed' ? (error ?? 'failed') : undefined,
        blocks: closeTools(open.blocks, now),
      }))
      return { conv: { ...next, updatedAt: now }, live: { ...IDLE_LIVE, stderr: live.stderr } }
    }
    case 'error': {
      const text = asString(asRecord(params.error)?.message) ?? asString(params.message)
      return text ? { conv, live: { ...live, stderr: text } } : { conv, live }
    }
    default:
      if (message.type === 'stderr') {
        const text = asString(message.message)
        return text ? { conv, live: { ...live, stderr: text } } : { conv, live }
      }
      return { conv, live }
  }
}

export function applyProcessExit(
  conv: ChatConversation,
  live: ChatLive,
  code: number | null,
  now: number,
): { conv: ChatConversation; live: ChatLive } {
  if (!live.busy) return { conv, live: { ...IDLE_LIVE, stderr: live.stderr } }
  const reason = live.stderr ?? (code === null ? 'process ended' : `exit code ${code}`)
  const next = withOpenAssistant(conv, now, (open) => ({
    ...open,
    endedAt: now,
    durationMs: now - open.startedAt,
    error: reason,
  }))
  return { conv: next, live: { ...IDLE_LIVE, stderr: live.stderr } }
}

export function closeOpenTurns(conv: ChatConversation): ChatConversation {
  if (
    !conv.messages.some((message) => message.role === 'assistant' && message.endedAt === undefined)
  ) {
    return conv
  }
  return {
    ...conv,
    messages: conv.messages.map((message) =>
      message.role === 'assistant' && message.endedAt === undefined
        ? { ...message, endedAt: message.startedAt, interrupted: true }
        : message,
    ),
  }
}

const COMMAND_NOISE = /^\s*(<command-|<local-command|<system-reminder|Caveat:)/

function promptText(entry: Json): string | null {
  if (entry.isMeta === true) return null
  const message = asRecord(entry.message)
  const content = message?.content
  let text: string | null = null
  if (typeof content === 'string') text = content
  else if (Array.isArray(content)) {
    const parts = content
      .map(asRecord)
      .filter((part): part is Json => part?.type === 'text')
      .map((part) => asString(part.text) ?? '')
    text = parts.length > 0 ? parts.join('\n') : null
  }
  if (!text?.trim() || COMMAND_NOISE.test(text)) return null
  return text
}

function closeTurnAt(conv: ChatConversation, at: number): ChatConversation {
  const open = lastOpenAssistant(conv.messages)
  if (!open) return conv
  const endedAt = Math.max(at, open.startedAt)
  const closed: ChatAssistantMessage = {
    ...open,
    endedAt,
    durationMs: endedAt - open.startedAt,
    blocks: open.blocks.map((block) =>
      block.kind === 'tool' && block.endedAt === undefined ? { ...block, endedAt } : block,
    ),
  }
  return { ...conv, messages: [...conv.messages.slice(0, -1), closed] }
}

export function transcriptToMessages(
  conv: ChatConversation,
  entries: Json[],
): Pick<ChatConversation, 'messages' | 'resolvedModel' | 'updatedAt'> {
  let state: { conv: ChatConversation; live: ChatLive } = {
    conv: { ...conv, messages: [] },
    live: IDLE_LIVE,
  }
  let last = conv.updatedAt
  entries.forEach((entry, index) => {
    const parsed = typeof entry.timestamp === 'string' ? Date.parse(entry.timestamp) : NaN
    const at = Number.isFinite(parsed) ? parsed : last
    last = at
    const prompt = entry.type === 'user' ? promptText(entry) : null
    if (prompt !== null) {
      const closed = closeTurnAt(state.conv, at)
      state = {
        conv: {
          ...closed,
          messages: [...closed.messages, { role: 'user', id: `u-h${index}`, text: prompt, at }],
        },
        live: state.live,
      }
      return
    }
    state = applyClaudeEvent(state.conv, state.live, entry, at)
    if (entry.type === 'assistant') {
      const model = asString(asRecord(entry.message)?.model)
      if (model && !model.startsWith('<')) state.conv = { ...state.conv, resolvedModel: model }
    }
  })
  const done = closeTurnAt(state.conv, last)
  return { messages: done.messages, resolvedModel: done.resolvedModel, updatedAt: last }
}

function codexUserMessage(item: Json, id: string, at: number): ChatUserMessage | null {
  const parts = Array.isArray(item.content) ? item.content.map(asRecord) : []
  const text = parts
    .filter((part): part is Json => part?.type === 'text')
    .map((part) => asString(part.text) ?? '')
    .join('\n')
  const attachments: ChatAttachment[] = parts.flatMap((part) => {
    const path = part?.type === 'localImage' ? asString(part.path) : null
    return path ? [{ path, name: path.split(/[\\/]/).pop() ?? path, size: 0, image: true }] : []
  })
  if (!text.trim() && attachments.length === 0) return null
  return { role: 'user', id, text, at, ...(attachments.length > 0 ? { attachments } : {}) }
}

export function codexTurnsToMessages(
  conv: ChatConversation,
  turns: unknown[],
): Pick<ChatConversation, 'messages' | 'updatedAt'> {
  let state: { conv: ChatConversation; live: ChatLive } = {
    conv: { ...conv, messages: [] },
    live: IDLE_LIVE,
  }
  let last = conv.updatedAt
  turns.map(asRecord).forEach((turn, turnIndex) => {
    if (!turn) return
    const items = Array.isArray(turn.items) ? turn.items.map(asRecord) : []
    items.forEach((item, itemIndex) => {
      if (!item) return
      const startedAt = typeof item.startedAtMs === 'number' ? item.startedAtMs : last
      const endedAt = typeof item.completedAtMs === 'number' ? item.completedAtMs : startedAt
      last = Math.max(last, endedAt)
      if (item.type === 'userMessage') {
        const message = codexUserMessage(item, `u-c${turnIndex}-${itemIndex}`, startedAt)
        if (!message) return
        const turnId = asString(turn.id)
        if (turnId) message.turnId = turnId
        const closed = closeTurnAt(state.conv, startedAt)
        state = { conv: { ...closed, messages: [...closed.messages, message] }, live: state.live }
        return
      }
      state = applyCodexEvent(
        state.conv,
        state.live,
        { method: 'item/started', params: { item } },
        startedAt,
      )
      state = applyCodexEvent(
        state.conv,
        state.live,
        { method: 'item/completed', params: { item } },
        endedAt,
      )
    })
    if (lastOpenAssistant(state.conv.messages)) {
      state = applyCodexEvent(
        state.conv,
        state.live,
        { method: 'turn/completed', params: { turn } },
        last,
      )
    }
  })
  return { messages: closeTurnAt(state.conv, last).messages, updatedAt: last }
}

const HANDOFF_LIMIT = 12_000
const HANDOFF_REPLY_LIMIT = 1_500

function toolLine(block: ChatToolBlock): string {
  const input = block.input
  const target =
    asString(input.command) ??
    asString(input.file_path) ??
    asString(input.pattern) ??
    asString(input.query) ??
    asString(input.description) ??
    ''
  const firstLine = target.split('\n')[0].slice(0, 120)
  const status = block.isError ? ' (failed)' : ''
  return `${block.name}${firstLine ? ` ${firstLine}` : ''}${status}`
}

export function conversationMarkdown(
  conv: ChatConversation,
  labels: { user: string; agent: string },
): string {
  const lines = [`# ${conv.title}`, '', `\`${conv.cwd}\``]
  for (const message of conv.messages) {
    lines.push('')
    if (message.role === 'user') {
      lines.push(`## ${labels.user}`, '', message.text)
      for (const attachment of message.attachments ?? []) lines.push(`- ${attachment.path}`)
      continue
    }
    lines.push(`## ${labels.agent}`)
    for (const block of message.blocks) {
      if (block.kind === 'text') lines.push('', block.text)
      else if (block.kind === 'tool') lines.push('', `> ${toolLine(block)}`)
    }
    if (message.error) lines.push('', `> ${message.error}`)
  }
  return `${lines.join('\n').trimEnd()}\n`
}

export function handoffContext(conv: ChatConversation, agentLabel: string): string {
  const entries: string[] = []
  for (const message of conv.messages) {
    if (message.role === 'user') {
      entries.push(`User: ${message.text.trim()}`)
      continue
    }
    const text = message.blocks
      .filter((block): block is ChatTextBlock => block.kind === 'text')
      .map((block) => block.text.trim())
      .join('\n\n')
    const tools = message.blocks
      .filter((block): block is ChatToolBlock => block.kind === 'tool')
      .map(toolLine)
    const reply =
      text.length > HANDOFF_REPLY_LIMIT ? `${text.slice(0, HANDOFF_REPLY_LIMIT)}…` : text
    const parts = [
      tools.length > 0 ? `[tools: ${tools.join('; ')}]` : '',
      reply,
      message.error ? `[error: ${message.error}]` : '',
    ].filter(Boolean)
    if (parts.length > 0) entries.push(`Assistant: ${parts.join('\n')}`)
  }
  const kept: string[] = []
  let size = 0
  for (const entry of [...entries].reverse()) {
    if (size + entry.length > HANDOFF_LIMIT && kept.length > 0) break
    kept.unshift(entry)
    size += entry.length
  }
  const header = [
    `This conversation continues one started with ${agentLabel} in ${conv.cwd}.`,
    kept.length < entries.length
      ? 'Earlier messages were left out; the most recent ones follow.'
      : '',
    'Use it as context and pick up where it left off.',
  ]
    .filter(Boolean)
    .join(' ')
  return `${header}\n\n<previous_conversation>\n${kept.join('\n\n')}\n</previous_conversation>`
}

export function titleFromPrompt(text: string): string {
  const line = text.trim().split(/\r?\n/)[0]?.trim() ?? ''
  return line.length > 60 ? `${line.slice(0, 59).trimEnd()}…` : line
}

const MODEL_FAMILY = /claude-(opus|sonnet|haiku|fable)-(\d+)(?:-(\d+))?/i

export function modelLabel(model: string | undefined | null): string {
  if (!model) return ''
  const match = MODEL_FAMILY.exec(model)
  if (!match) return model.charAt(0).toUpperCase() + model.slice(1)
  const family = match[1].charAt(0).toUpperCase() + match[1].slice(1).toLowerCase()
  const minor = match[3] && match[3].length <= 2 ? `.${match[3]}` : ''
  return `${family} ${match[2]}${minor}`
}

export type ChatTodo = { id?: string; text: string; status: ChatPlanStep['status'] }

function todoStatus(value: unknown): ChatPlanStep['status'] {
  if (value === 'completed') return 'completed'
  if (value === 'in_progress' || value === 'inProgress') return 'inProgress'
  return 'pending'
}

function applyTodoTool(todos: ChatTodo[], tool: ChatToolBlock): ChatTodo[] {
  const input = tool.input
  if (tool.name === 'TodoWrite' && Array.isArray(input.todos)) {
    return input.todos.flatMap((raw) => {
      const todo = asRecord(raw)
      const status = todoStatus(todo?.status)
      const text =
        (status === 'inProgress' ? asString(todo?.activeForm) : null) ?? asString(todo?.content)
      return text ? [{ text, status }] : []
    })
  }
  if (tool.name === 'TaskCreate' && !tool.isError) {
    const subject = asString(input.subject)
    if (!subject) return todos
    const id = /#(\w+)/.exec(tool.result ?? '')?.[1]
    return [...todos, { id, text: subject, status: 'pending' }]
  }
  if (tool.name === 'TaskUpdate' && !tool.isError) {
    const id = asString(input.taskId) ?? asString(input.id) ?? String(input.taskId ?? '')
    if (!id) return todos
    if (input.status === 'deleted') return todos.filter((todo) => todo.id !== id)
    return todos.map((todo) =>
      todo.id === id
        ? {
            ...todo,
            text: asString(input.subject) ?? todo.text,
            status: input.status === undefined ? todo.status : todoStatus(input.status),
          }
        : todo,
    )
  }
  return todos
}

export function currentTodos(conv: ChatConversation): ChatTodo[] {
  let todos: ChatTodo[] = []
  for (const message of conv.messages) {
    if (message.role !== 'assistant') continue
    for (const block of message.blocks) {
      if (block.kind === 'plan') {
        todos = block.steps.map((step) => ({ text: step.text, status: step.status }))
      } else if (block.kind === 'tool') {
        todos = applyTodoTool(todos, block)
      }
    }
  }
  return todos
}
