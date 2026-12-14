import type { ChatConversation, ChatFileDiff, ChatPlanStep, ChatToolBlock } from '../types'
import { codexChangeDiff } from './chatDiff'
import {
  asRecord,
  asString,
  type ChatLive,
  clip,
  closeTools,
  IDLE_LIVE,
  type Json,
  number,
  toolResultText,
  updateOpenAssistant,
  withOpenAssistant,
} from './chatStream.shared'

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
