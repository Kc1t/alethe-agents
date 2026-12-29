/**
 * Turns the updates of an agent that speaks the Agent Client Protocol (`opencode acp`) into the
 * blocks of the chat. Text and thoughts arrive in pieces that nothing closes, so each one stays
 * live until something else starts.
 */
import type {
  ChatBlock,
  ChatConversation,
  ChatFileDiff,
  ChatModelSwitchBlock,
  ChatToolBlock,
} from '../types'
import { capDiff, lineDiff } from './chatDiff'
import {
  asRecord,
  asString,
  type ChatLive,
  clip,
  closeTools,
  IDLE_LIVE,
  type Json,
  number,
  updateOpenAssistant,
  updateToolAnywhere,
  withOpenAssistant,
} from './chatStream.shared'
import { closeTurnAt } from './chatStream.turns'

type Step = { conv: ChatConversation; live: ChatLive }

const QUOTA_STATUS = 429
const RETRY_META = 'opencode/retry'

/** The names the chat already has icons and summaries for. */
const TOOL_NAMES: Record<string, string> = {
  shell: 'Bash',
  read: 'Read',
  write: 'Write',
  edit: 'Edit',
  patch: 'Patch',
  glob: 'Glob',
  grep: 'Grep',
  webfetch: 'WebFetch',
  websearch: 'WebSearch',
  subagent: 'Agent',
  skill: 'Skill',
  question: 'AskUserQuestion',
}
const FILE_TOOLS = new Set(['Read', 'Write', 'Edit', 'Patch'])

export type AcpTool = {
  id: string
  name: string
  input: Json
  /** Files the call touches, as absolute paths. */
  paths: string[]
  diffs?: ChatFileDiff[]
}

function records(value: unknown): Json[] {
  return Array.isArray(value) ? value.map(asRecord).filter((item): item is Json => !!item) : []
}

function toolInput(name: string, raw: Json, paths: string[]): Json {
  if (name === 'Bash') return { command: asString(raw.command) ?? '' }
  // OpenCode calls its MCP servers from code it writes
  if (name === 'execute') return { command: asString(raw.code) ?? '' }
  if (name === 'Skill') return { skill: asString(raw.name) ?? asString(raw.id) ?? '' }
  if (!FILE_TOOLS.has(name)) return raw
  if (paths.length > 1) return { description: paths.join(', ') }
  const path = paths[0] ?? asString(raw.path) ?? asString(raw.filePath)
  return {
    ...(path ? { file_path: path } : {}),
    ...(name === 'Edit' ? { old_string: raw.oldString, new_string: raw.newString } : {}),
    ...(name === 'Write' ? { content: raw.content } : {}),
  }
}

function toolDiffs(content: unknown): ChatFileDiff[] | undefined {
  const diffs = records(content)
    .filter((part) => part.type === 'diff')
    .map((part) =>
      capDiff({
        path: asString(part.path) ?? '',
        hunks: lineDiff(asString(part.oldText) ?? '', asString(part.newText) ?? ''),
      }),
    )
  return diffs.length > 0 ? diffs : undefined
}

/** Reads a tool call; an update leaves out what did not change, so `known` is its name so far. */
export function acpTool(call: Json, known?: string): AcpTool {
  const raw = asString(call.name)
  const name = raw ? (TOOL_NAMES[raw.toLowerCase()] ?? raw) : (known ?? 'Tool')
  const diffs = toolDiffs(call.content)
  const located = records(call.locations).flatMap((place) => asString(place.path) ?? [])
  const paths = located.length > 0 ? located : (diffs ?? []).map((diff) => diff.path)
  return {
    id: asString(call.toolCallId) ?? '',
    name,
    input: toolInput(name, asRecord(call.rawInput) ?? {}, paths),
    paths,
    diffs,
  }
}

function resultText(update: Json): string | undefined {
  const text = records(update.content)
    .map((part) => asString(asRecord(part.content)?.text) ?? '')
    .filter(Boolean)
    .join('\n')
  return text || (asString(asRecord(update.rawOutput)?.error) ?? undefined)
}

/** What was still being written becomes part of the reply. */
export function settleAcpDraft(conv: ChatConversation, live: ChatLive, now: number): Step {
  const blocks: ChatBlock[] = []
  if (live.thinking?.trim()) {
    const since = live.thinkingSince ?? now
    blocks.push({ kind: 'thinking', text: live.thinking, durationMs: Math.max(0, now - since) })
  }
  if (live.draft.trim()) blocks.push({ kind: 'text', text: live.draft })
  const next = { ...live, draft: '', thinking: '', thinkingSince: null }
  if (blocks.length === 0) return { conv, live: next }
  return {
    conv: withOpenAssistant(conv, now, (open) => ({
      ...open,
      blocks: [...open.blocks, ...blocks],
    })),
    live: next,
  }
}

function toolStarted(conv: ChatConversation, live: ChatLive, update: Json, now: number): Step {
  const settled = settleAcpDraft(conv, live, now)
  const { id, name, input, diffs } = acpTool(update)
  const tool: ChatToolBlock = { kind: 'tool', id, name, input, diffs, startedAt: now }
  return {
    conv: withOpenAssistant(settled.conv, now, (open) => ({
      ...open,
      blocks: [...open.blocks, tool],
    })),
    live: settled.live,
  }
}

function toolChanged(conv: ChatConversation, update: Json, now: number): ChatConversation {
  const done = update.status === 'completed' || update.status === 'failed'
  const exit = asRecord(asRecord(update.rawOutput)?.metadata)?.exit
  const exitCode = typeof exit === 'number' ? exit : undefined
  const result = resultText(update)
  return updateToolAnywhere(conv, asString(update.toolCallId) ?? '', (tool) => {
    const { input, diffs } = acpTool(update, tool.name)
    return {
      ...tool,
      input: update.rawInput ? input : tool.input,
      diffs: diffs ?? tool.diffs,
      result: result === undefined ? tool.result : clip(result),
      ...(done
        ? {
            endedAt: now,
            exitCode,
            isError: update.status === 'failed' || (exitCode !== undefined && exitCode !== 0),
          }
        : {}),
    }
  })
}

function isSwitch(block: ChatBlock | undefined): block is ChatModelSwitchBlock {
  return block?.kind === 'notice' && block.notice === 'modelSwitched'
}

/** The name of the model the agent is on, out of the options it reports. */
export function acpModel(options: unknown): { id: string; name: string } | null {
  const model = records(options).find((option) => option.id === 'model')
  const id = asString(model?.currentValue)
  if (!id) return null
  const name = asString(records(model?.options).find((option) => option.value === id)?.name)
  // "opencode/Big Pickle": the provider is already in the id.
  return { id, name: name ? name.slice(name.indexOf('/') + 1) : id.slice(id.lastIndexOf('/') + 1) }
}

/**
 * Records the model that is answering. `switched` when the agent changed it by itself, in the
 * middle of a turn: the thread then says so.
 */
export function applyAcpModel(
  conv: ChatConversation,
  live: ChatLive,
  name: string,
  now: number,
  switched: boolean,
): Step {
  const from = conv.resolvedModel
  const named = { ...conv, resolvedModel: name }
  if (from === name) return { conv, live }
  if (!switched || !from) {
    return { conv: updateOpenAssistant(named, (open) => ({ ...open, model: name })), live }
  }
  const settled = settleAcpDraft(named, live, now)
  return {
    conv: withOpenAssistant(settled.conv, now, (open) => {
      const last = open.blocks.at(-1)
      // Models that failed on the way to one that answers are not worth a line each.
      const passing = isSwitch(last)
      const notice: ChatModelSwitchBlock = {
        kind: 'notice',
        notice: 'modelSwitched',
        from: passing ? last.from : from,
        to: name,
        reason: passing ? last.reason : undefined,
      }
      const before = passing ? open.blocks.slice(0, -1) : open.blocks
      return {
        ...open,
        model: name,
        blocks: notice.from === name ? before : [...before, notice],
      }
    }),
    live: settled.live,
  }
}

function retryChanged(conv: ChatConversation, live: ChatLive, retry: Json | null): Step {
  if (!retry) return { conv, live: { ...live, retry: null } }
  const crowded = asRecord(retry.error)?.status === QUOTA_STATUS
  const at = Date.parse(asString(retry.nextRetryAt) ?? '')
  const next: ChatLive = {
    ...live,
    retry: { attempt: number(retry.attempt), crowded, at: Number.isNaN(at) ? undefined : at },
  }
  // OpenCode tells why the last model failed only after it is already on the next one.
  const explained = updateOpenAssistant(conv, (open) => {
    const last = open.blocks.at(-1)
    if (!isSwitch(last) || last.reason) return open
    const reason = crowded ? 'quota' : 'failing'
    return { ...open, blocks: [...open.blocks.slice(0, -1), { ...last, reason }] }
  })
  return { conv: explained, live: next }
}

/** Applies the `update` of a `session/update` that belongs to the thread. */
export function applyAcpUpdate(
  conv: ChatConversation,
  live: ChatLive,
  update: Json,
  now: number,
): Step {
  const text = asString(asRecord(update.content)?.text) ?? ''
  switch (update.sessionUpdate) {
    case 'agent_thought_chunk': {
      const settled = live.draft ? settleAcpDraft(conv, live, now) : { conv, live }
      return {
        conv: settled.conv,
        live: {
          ...settled.live,
          thinking: (settled.live.thinking ?? '') + text,
          thinkingSince: settled.live.thinkingSince ?? now,
          retry: null,
        },
      }
    }
    case 'agent_message_chunk': {
      const settled = live.thinkingSince !== null ? settleAcpDraft(conv, live, now) : { conv, live }
      return {
        conv: settled.conv,
        live: { ...settled.live, draft: settled.live.draft + text, retry: null },
      }
    }
    case 'tool_call':
      return toolStarted(conv, { ...live, retry: null }, update, now)
    case 'tool_call_update':
      return { conv: toolChanged(conv, update, now), live }
    case 'usage_update': {
      const used = number(update.used)
      const window = number(update.size) || undefined
      return { conv: used ? { ...conv, context: { used, window } } : conv, live }
    }
    case 'compaction_update': {
      if (update.status !== 'completed') return { conv, live }
      const settled = settleAcpDraft(conv, live, now)
      return {
        conv: withOpenAssistant(settled.conv, now, (open) => ({
          ...open,
          blocks: [...open.blocks, { kind: 'notice', notice: 'compacted' }],
        })),
        live: settled.live,
      }
    }
    case 'session_info_update': {
      const meta = asRecord(update._meta)
      return meta && RETRY_META in meta
        ? retryChanged(conv, live, asRecord(meta[RETRY_META]))
        : { conv, live }
    }
    default:
      return { conv, live }
  }
}

/** Closes the turn with the answer to `session/prompt`. */
export function finishAcpTurn(
  conv: ChatConversation,
  live: ChatLive,
  result: Json,
  now: number,
): Step {
  const settled = settleAcpDraft(conv, live, now)
  const tokens = number(asRecord(result.usage)?.totalTokens) || undefined
  const next = withOpenAssistant(settled.conv, now, (open) => ({
    ...open,
    endedAt: now,
    durationMs: now - open.startedAt,
    tokens,
    interrupted: result.stopReason === 'cancelled' || undefined,
    blocks: closeTools(open.blocks, now),
  }))
  return { conv: { ...next, updatedAt: now }, live: { ...IDLE_LIVE, stderr: live.stderr } }
}

/** Applies an update of a session being replayed, where the person's messages come back too. */
export function replayAcpUpdate(
  conv: ChatConversation,
  live: ChatLive,
  update: Json,
  now: number,
): Step {
  if (update.sessionUpdate !== 'user_message_chunk') return applyAcpUpdate(conv, live, update, now)
  const settled = settleAcpDraft(conv, live, now)
  const text = asString(asRecord(update.content)?.text) ?? ''
  const id = `u-${asString(update.messageId) ?? now}`
  const last = settled.conv.messages.at(-1)
  if (last?.role === 'user' && last.id === id) {
    const messages = [...settled.conv.messages.slice(0, -1), { ...last, text: last.text + text }]
    return { conv: { ...settled.conv, messages }, live: settled.live }
  }
  const closed = closeTurnAt(settled.conv, now)
  return {
    conv: { ...closed, messages: [...closed.messages, { role: 'user', id, text, at: now }] },
    live: settled.live,
  }
}
