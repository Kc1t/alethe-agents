/**
 * `!command` in the chat composer: the command runs in the chat's folder instead of going to the
 * agent, shows in the thread with its output, and that output reaches the agent with the next
 * prompt so it can see what the user saw.
 */
import type { ChatShellResult } from '../tauri/chat'
import type { ChatMessage, ChatShellRun, ChatUserMessage } from '../types'

export const SHELL_PREFIX = '!'
/** Runs carried with one prompt; older ones before them are left out. */
const CONTEXT_RUN_LIMIT = 5
/** Characters of one run's output carried with a prompt, kept from the end. */
const CONTEXT_OUTPUT_LIMIT = 8_000
/** Errors the backend reports by code, each with its own message in the chat. */
export const SHELL_ERROR_CODES = ['directory_not_found', 'command_too_long', 'empty_command']

export type ChatShellMessage = ChatUserMessage & { shell: ChatShellRun }

/** The composer is in shell mode: what is typed starts with `!`. */
export function inShellMode(text: string): boolean {
  return text.trimStart().startsWith(SHELL_PREFIX)
}

/** Text that runs as a shell command when sent: `!` and then a command. */
export function isShellInput(text: string): boolean {
  return inShellMode(text) && shellCommandOf(text).length > 0
}

/** The command of a `!command` line, without the `!`. */
export function shellCommandOf(text: string): string {
  return text.trimStart().slice(SHELL_PREFIX.length).trim()
}

export function isShellMessage(message: ChatMessage | undefined): message is ChatShellMessage {
  return message?.role === 'user' && message.shell !== undefined
}

/** How a finished run reads in the chat. */
export function shellRunOf(result: ChatShellResult): ChatShellRun {
  const status = result.cancelled
    ? 'cancelled'
    : result.timedOut
      ? 'timedOut'
      : result.exitCode === 0
        ? 'done'
        : 'failed'
  return {
    status,
    exitCode: result.exitCode ?? undefined,
    output: result.output || undefined,
    truncated: result.truncated || undefined,
    durationMs: result.durationMs,
  }
}

/** A run saved as running that is no longer running reads as stopped. */
export function settledStatus(run: ChatShellRun, running: boolean) {
  return run.status === 'running' && !running ? 'cancelled' : run.status
}

/** The nearest message before `index` that is not a shell run, which is what an agent saw. */
export function agentMessageBefore(
  messages: ChatMessage[],
  index: number,
): ChatMessage | undefined {
  for (let i = index - 1; i >= 0; i -= 1) {
    if (!isShellMessage(messages[i])) return messages[i]
  }
  return undefined
}

/** Shell runs right before the message `beforeId` (or the end), back to the last agent turn. */
export function shellRunsBefore(messages: ChatMessage[], beforeId?: string): ChatShellMessage[] {
  const end = messages.findIndex((message) => message.id === beforeId)
  const runs: ChatShellMessage[] = []
  for (let i = (end < 0 ? messages.length : end) - 1; i >= 0; i -= 1) {
    const message = messages[i]
    if (!isShellMessage(message)) break
    runs.unshift(message)
  }
  return runs
}

function fenceFor(text: string): string {
  const longest = Math.max(0, ...(text.match(/`+/g) ?? []).map((run) => run.length))
  return '`'.repeat(Math.max(3, longest + 1))
}

function outcome(run: ChatShellRun): string {
  switch (settledStatus(run, false)) {
    case 'done':
      return 'exit code 0'
    case 'timedOut':
      return 'stopped: it ran too long'
    case 'cancelled':
      return 'stopped by the user'
    default:
      return run.error ? `could not run: ${run.error}` : `exit code ${run.exitCode ?? 'unknown'}`
  }
}

/** One run as plain text: the command and its output in a code block, then how it ended. */
export function shellRunText(message: ChatShellMessage, outputLimit = Infinity): string {
  const output = message.shell.output ?? ''
  const clipped =
    output.length > outputLimit ? `…\n${output.slice(output.length - outputLimit)}` : output
  const body = [`$ ${shellCommandOf(message.text)}`, clipped].filter(Boolean).join('\n')
  const fence = fenceFor(body)
  const cut = message.shell.truncated || clipped !== output ? ', earlier output cut' : ''
  return `${fence}\n${body}\n${fence}\n(${outcome(message.shell)}${cut})`
}

/** A user message as text for an export or a handoff: a shell run includes its output. */
export function userMessageText(message: ChatUserMessage): string {
  return isShellMessage(message) ? shellRunText(message, CONTEXT_OUTPUT_LIMIT) : message.text
}

/** The prompt with the shell runs typed since the last agent turn in front of it. */
export function withShellContext(prompt: string, runs: ChatShellMessage[]): string {
  if (runs.length === 0) return prompt
  const carried = runs.slice(-CONTEXT_RUN_LIMIT)
  const intro =
    runs.length > carried.length
      ? `Before this message I ran ${runs.length} commands in this folder; the last ${carried.length}:`
      : 'Before this message I ran these commands in this folder:'
  const blocks = carried.map((run) => shellRunText(run, CONTEXT_OUTPUT_LIMIT))
  return [intro, ...blocks, '---', prompt].join('\n\n')
}
