import type {
  ChatAssistantMessage,
  ChatAttachment,
  ChatConversation,
  ChatUserMessage,
} from '../types'
import { applyClaudeEvent } from './chatStream.claude'
import { applyCodexEvent } from './chatStream.codex'
import {
  asRecord,
  asString,
  type ChatLive,
  IDLE_LIVE,
  type Json,
  lastOpenAssistant,
  withOpenAssistant,
} from './chatStream.shared'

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

export function closeTurnAt(conv: ChatConversation, at: number): ChatConversation {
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
