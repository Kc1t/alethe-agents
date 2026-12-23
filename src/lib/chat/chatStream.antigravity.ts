/** Reduces the Agent Client Protocol updates of `agy acp` into a chat conversation. */
import type { ChatBlock, ChatConversation, ChatPlanStep, ChatToolBlock } from '../types'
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
  updateToolAnywhere,
  withOpenAssistant,
} from './chatStream.shared'

type ChatChange = { conv: ChatConversation; live: ChatLive }

const MCP_TOOL = 'call_mcp_tool'
const STEPS_TOOL = 'update_steps'
// Over this protocol the question also comes as text and the turn ends, so the call adds nothing
const HIDDEN_TOOLS = new Set([STEPS_TOOL, 'ask_question'])
// A plugin's server is listed as `<plugin>_<server>`, and both are called alethe
const ALETHE_SERVER = /^alethe(?:_alethe)?$/
const COMMAND_PREAMBLE = /^Command exited with code -?\d+\.\s*(?:Command output:\s*)?/
const DRIVE_PATH = /^\/(?=[A-Za-z]:[\\/])/
const CANCELLED_STOP = 'cancelled'
const FAILED_STOPS = new Set(['refusal', 'max_tokens', 'max_turn_requests'])

function filePath(value: unknown): string {
  return (asString(value) ?? '').replace(DRIVE_PATH, '')
}

/** The call under the names the chat already knows, so its cards and diffs work unchanged. */
export function antigravityTool(call: Json): { name: string; input: Json } {
  const raw = asRecord(call.rawInput) ?? asRecord(call.args) ?? {}
  const name = asString(call.name) ?? asString(call.title) ?? 'Tool'
  switch (name) {
    case 'run_command':
      return { name: 'Bash', input: { command: asString(raw.CommandLine) ?? '' } }
    case 'read_file':
      return { name: 'Read', input: { file_path: filePath(raw.Path) } }
    case 'edit_file':
      return {
        name: 'Edit',
        input: {
          file_path: filePath(raw.Path),
          old_string: asString(raw.Target) ?? '',
          new_string: asString(raw.Replacement) ?? '',
        },
      }
    case 'write_file':
      return {
        name: 'Write',
        input: { file_path: filePath(raw.Path), content: asString(raw.Content) ?? '' },
      }
    case MCP_TOOL: {
      const server = asString(raw.ServerName) ?? ''
      const tool = asString(raw.ToolName) ?? ''
      return {
        name: [ALETHE_SERVER.test(server) ? 'alethe' : server, tool].filter(Boolean).join('.'),
        input: asRecord(raw.Arguments) ?? {},
      }
    }
    default:
      return { name, input: raw }
  }
}

export function isAntigravityMcpTool(call: Json): boolean {
  return call.name === MCP_TOOL
}

function contentItems(call: Json): Json[] {
  return (Array.isArray(call.content) ? call.content : [])
    .map(asRecord)
    .filter((item): item is Json => item !== null)
}

function toolOutput(call: Json): Partial<ChatToolBlock> {
  const output = asRecord(call.rawOutput)
  const text =
    asString(call.rawOutput) ??
    asString(output?.output)?.replace(COMMAND_PREAMBLE, '') ??
    contentItems(call)
      .map((item) => asString(asRecord(item.content)?.text) ?? '')
      .filter(Boolean)
      .join('\n')
  const diffs = contentItems(call)
    .filter((item) => item.type === 'diff')
    .map((item) =>
      capDiff({
        path: filePath(item.path),
        hunks: lineDiff(asString(item.oldText) ?? '', asString(item.newText) ?? ''),
      }),
    )
  const exitCode = typeof output?.exit_code === 'number' ? output.exit_code : undefined
  return {
    ...(text ? { result: clip(text) } : {}),
    ...(diffs.length > 0 ? { diffs } : {}),
    ...(exitCode !== undefined ? { exitCode } : {}),
    isError: call.status === 'failed' || (exitCode !== undefined && exitCode !== 0),
  }
}

/** Moves the thinking and the reply being streamed into the message, in that order. */
function settle(conv: ChatConversation, live: ChatLive, now: number): ChatChange {
  const blocks: ChatBlock[] = []
  if (live.thinking?.trim()) {
    blocks.push({
      kind: 'thinking',
      text: live.thinking,
      durationMs: live.thinkingSince === null ? undefined : Math.max(0, now - live.thinkingSince),
    })
  }
  if (live.draft.trim()) blocks.push({ kind: 'text', text: live.draft })
  return {
    conv:
      blocks.length > 0
        ? withOpenAssistant(conv, now, (open) => ({ ...open, blocks: [...open.blocks, ...blocks] }))
        : conv,
    live: { ...live, draft: '', thinking: '', thinkingSince: null },
  }
}

function planSteps(raw: unknown): ChatPlanStep[] {
  return (Array.isArray(raw) ? raw : []).flatMap((entry): ChatPlanStep[] => {
    const step = asRecord(entry)
    const text = asString(step?.title) ?? asString(step?.content)
    if (!text) return []
    if (step?.status === 'completed') return [{ text, status: 'completed' }]
    return [{ text, status: step?.status === 'in_progress' ? 'inProgress' : 'pending' }]
  })
}

function withPlan(conv: ChatConversation, steps: ChatPlanStep[], now: number): ChatConversation {
  if (steps.length === 0) return conv
  return withOpenAssistant(conv, now, (open) => ({
    ...open,
    blocks: open.blocks.some((block) => block.kind === 'plan')
      ? open.blocks.map((block) => (block.kind === 'plan' ? { ...block, steps } : block))
      : [...open.blocks, { kind: 'plan', steps }],
  }))
}

function chunkText(update: Json): string {
  return asString(asRecord(update.content)?.text) ?? ''
}

/** Applies one `session/update` notification. */
export function applyAntigravityUpdate(
  conv: ChatConversation,
  live: ChatLive,
  update: Json,
  now: number,
): ChatChange {
  switch (update.sessionUpdate) {
    case 'agent_thought_chunk': {
      const before = live.draft ? settle(conv, live, now) : { conv, live }
      return {
        conv: before.conv,
        live: {
          ...before.live,
          thinking: (before.live.thinking ?? '') + chunkText(update),
          thinkingSince: before.live.thinkingSince ?? now,
        },
      }
    }
    case 'agent_message_chunk': {
      const before = live.thinking ? settle(conv, live, now) : { conv, live }
      return {
        conv: before.conv,
        live: { ...before.live, draft: before.live.draft + chunkText(update) },
      }
    }
    case 'plan':
      return { conv: withPlan(conv, planSteps(update.entries), now), live }
    case 'tool_call': {
      if (update.name === STEPS_TOOL)
        return { conv: withPlan(conv, planSteps(asRecord(update.rawInput)?.steps), now), live }
      const id = asString(update.toolCallId)
      if (!id || HIDDEN_TOOLS.has(asString(update.name) ?? '')) return { conv, live }
      const before = settle(conv, live, now)
      const tool: ChatToolBlock = {
        kind: 'tool',
        id,
        ...antigravityTool(update),
        startedAt: now,
      }
      return {
        conv: withOpenAssistant(before.conv, now, (open) => ({
          ...open,
          blocks: [...open.blocks, tool],
        })),
        live: before.live,
      }
    }
    case 'tool_call_update': {
      const id = asString(update.toolCallId)
      if (!id || (update.status !== 'completed' && update.status !== 'failed'))
        return { conv, live }
      return {
        conv: updateToolAnywhere(conv, id, (tool) => ({
          ...tool,
          ...toolOutput(update),
          endedAt: now,
        })),
        live,
      }
    }
    case 'usage_update': {
      const used = number(update.used)
      if (used === 0) return { conv, live }
      return {
        conv: { ...conv, context: { used, window: number(update.size) || undefined } },
        live: { ...live, turnTokens: used },
      }
    }
    default:
      return { conv, live }
  }
}

/** Closes the turn with the answer to its `session/prompt` request. */
export function finishAntigravityTurn(
  conv: ChatConversation,
  live: ChatLive,
  result: Json,
  now: number,
): ChatChange {
  const before = settle(conv, live, now)
  const stop = asString(result.stopReason) ?? ''
  const next = withOpenAssistant(before.conv, now, (open) => ({
    ...open,
    endedAt: now,
    durationMs: now - open.startedAt,
    tokens: live.turnTokens,
    interrupted: stop === CANCELLED_STOP || undefined,
    error: FAILED_STOPS.has(stop) ? stop : undefined,
    blocks: closeTools(open.blocks, now),
  }))
  return { conv: { ...next, updatedAt: now }, live: { ...IDLE_LIVE, stderr: live.stderr } }
}

/** True for the updates that only add a few characters to what is being streamed. */
export function isAntigravityDelta(message: Json): boolean {
  const kind = asRecord(asRecord(message.params)?.update)?.sessionUpdate
  return kind === 'agent_message_chunk' || kind === 'agent_thought_chunk'
}
