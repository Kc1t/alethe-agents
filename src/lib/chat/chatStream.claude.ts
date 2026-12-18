import type { ChatBlock, ChatConversation, ChatFileDiff, ChatToolBlock } from '../types'
import { claudeResultDiffs } from './chatDiff'
import {
  asRecord,
  asString,
  type ChatLive,
  clip,
  closeTools,
  contextUsed,
  contextWindow,
  IDLE_LIVE,
  type Json,
  mergeBlocks,
  number,
  permissionMode,
  STREAMED_HEAD,
  streamedInput,
  taskStatus,
  toolResultText,
  totalTokens,
  updateOpenAssistant,
  updateToolAnywhere,
  withOpenAssistant,
} from './chatStream.shared'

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
