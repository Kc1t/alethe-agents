/**
 * Turns the updates of an agent that speaks the Agent Client Protocol (`opencode acp`) into the
 * blocks of the chat. Text and thoughts arrive in pieces that nothing closes, so each one stays
 * live until something else starts.
 */
import type {
  ChatBlock,
  ChatConversation,
  ChatFileDiff,
  ChatModelFailure,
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
  lastOpenAssistant,
  number,
  updateOpenAssistant,
  updateToolAnywhere,
  withOpenAssistant,
} from './chatStream.shared'
import { closeTurnAt } from './chatStream.turns'

type Step = { conv: ChatConversation; live: ChatLive }

const RETRY_META = 'opencode/retry'
const CHILD_META = 'opencode/child-session'
const ERROR_LIMIT = 300
/** A retry this close means that the agent already went on with another model. */
const AT_ONCE_MS = 1000
const FAILURE_BY_STATUS: Record<number, ChatModelFailure> = {
  401: 'refused',
  402: 'quota',
  403: 'refused',
  404: 'gone',
  410: 'gone',
  429: 'quota',
}

/** How providers say that a model cannot call tools. The plugin of Freeway goes by the same. */
const NO_TOOLS = [
  /\b(tools?|functions?)([ _-](use|calls?|calling|choice))?['"`]?( is| are)? not (supported|enabled)/i,
  /(not|n't) support ['"`]?(tools?|functions?)\b/i,
  /no endpoints found that support tool/i,
  /tool choice requires --enable/i,
]
/** A call that ended up in the text of the answer, which is how a model without tools tries. */
const CALL_AS_TEXT =
  /(^|\n)\s*(<\|tool_calls?_(section_)?begin\|>|<tool_call>|<function=|<function_calls>)/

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

/** OpenCode names a model "opencode/Big Pickle", or "OpenCode Zen / Big Pickle" since 2.4. */
export function acpModelName(name: string): string {
  return name.slice(name.indexOf('/') + 1).trim()
}

/** The name of the model the agent is on, out of the options it reports. */
export function acpModel(options: unknown): { id: string; name: string } | null {
  const model = records(options).find((option) => option.id === 'model')
  const id = asString(model?.currentValue)
  if (!id) return null
  const name = asString(records(model?.options).find((option) => option.value === id)?.name)
  return { id, name: name ? acpModelName(name) : id.slice(id.lastIndexOf('/') + 1) }
}

/**
 * Records the model that is answering. `switched` when the agent changed it by itself, in the
 * middle of a turn: the thread then keeps the one it left, and the combo that is behind it.
 */
export function applyAcpModel(
  conv: ChatConversation,
  live: ChatLive,
  { name, switched, combo }: { name: string; switched: boolean; combo?: string },
  now: number,
): Step {
  const from = conv.resolvedModel
  const named = { ...conv, resolvedModel: name }
  if (from === name) return { conv, live }
  if (!switched || !from) {
    return { conv: updateOpenAssistant(named, (open) => ({ ...open, model: name })), live }
  }
  const settled = settleAcpDraft(named, live, now)
  const said = lastOpenAssistant(settled.conv.messages)?.blocks.at(-1)
  const wroteCall = said?.kind === 'text' && CALL_AS_TEXT.test(said.text)
  const left: ChatModelSwitchBlock = {
    kind: 'notice',
    notice: 'modelSwitched',
    from,
    to: name,
    combo,
    // Such an answer is no error, so OpenCode does not tell why the model was left
    ...(wroteCall && { reason: 'noTools' }),
    waitedMs: live.waitingSince ? now - live.waitingSince : undefined,
  }
  return {
    conv: withOpenAssistant(settled.conv, now, (open) => ({
      ...open,
      model: name,
      blocks: [...open.blocks, left],
    })),
    live: { ...settled.live, waitingSince: now, retry: null },
  }
}

function failureOf(error: Json | null): { reason: ChatModelFailure; error?: string } {
  const message = (asString(error?.message) ?? '').trim()
  const lost = /timed? ?out/i.test(message) ? 'silent' : 'offline'
  const refused = FAILURE_BY_STATUS[number(error?.status)] ?? 'failing'
  const reason = error?.type === 'provider.transport' ? lost : refused
  return {
    reason: NO_TOOLS.some((pattern) => pattern.test(message)) ? 'noTools' : reason,
    error: message.slice(0, ERROR_LIMIT) || undefined,
  }
}

function retryChanged(conv: ChatConversation, live: ChatLive, meta: Json, now: number): Step {
  const retry = asRecord(meta[RETRY_META])
  const child = asRecord(meta[CHILD_META])
  const subagent = child ? (asString(child.title) ?? '') : undefined
  if (!retry) {
    const failed = live.retry
    if (!failed || (failed.subagent === undefined) !== (child === null)) return { conv, live }
    // The next try is running, and what failed still explains the wait
    return { conv, live: { ...live, retry: child ? null : { ...failed, at: undefined } } }
  }
  const failure = failureOf(asRecord(retry.error))
  const at = Date.parse(asString(retry.nextRetryAt) ?? '')
  const attempt = number(retry.attempt)
  const waiting = { conv, live: { ...live, retry: { attempt, at, subagent, ...failure } } }
  if (at > now + AT_ONCE_MS) return waiting
  if (child) return { conv, live }
  const last = lastOpenAssistant(conv.messages)?.blocks.at(-1)
  if (!isSwitch(last) || last.reason) return waiting
  // OpenCode tells why the last model failed only after it is already on the next one
  const explained = updateOpenAssistant(conv, (open) => ({
    ...open,
    blocks: [...open.blocks.slice(0, -1), { ...last, ...failure }],
  }))
  return { conv: explained, live }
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
          waitingSince: null,
          retry: null,
        },
      }
    }
    case 'agent_message_chunk': {
      const settled = live.thinkingSince !== null ? settleAcpDraft(conv, live, now) : { conv, live }
      return {
        conv: settled.conv,
        live: {
          ...settled.live,
          draft: settled.live.draft + text,
          waitingSince: null,
          retry: null,
        },
      }
    }
    case 'tool_call':
      return toolStarted(conv, { ...live, waitingSince: null, retry: null }, update, now)
    case 'tool_call_update': {
      const done = update.status === 'completed' || update.status === 'failed'
      // With the result in hand, the model owes the next step
      const next = done ? { ...live, waitingSince: now } : live
      return { conv: toolChanged(conv, update, now), live: next }
    }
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
        live: { ...settled.live, waitingSince: now },
      }
    }
    case 'session_info_update': {
      const meta = asRecord(update._meta)
      return meta && RETRY_META in meta ? retryChanged(conv, live, meta, now) : { conv, live }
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
