/** A message that joins the turn an agent is already running. */
import type { ChatConversation, ChatUserMessage } from '../types'
import { isShellInput } from './chatShell'
import type { ChatLive } from './chatStream'
import { settleAcpDraft } from './chatStream.acp'
import { closeTurnAt } from './chatStream.turns'

/** Slash commands and `!` runs are not read inside a turn; they wait for it to end. */
export function joinsRunningTurn(text: string): boolean {
  return !text.trimStart().startsWith('/') && !isShellInput(text)
}

/** Splits the running reply at `message`: what came before stays above it, the rest goes below. */
export function interjectMessage(
  running: ChatConversation,
  runningLive: ChatLive,
  message: ChatUserMessage,
): { conv: ChatConversation; live: ChatLive } {
  const now = message.at
  // Claude and Codex repeat the whole text when they finish it; OpenCode never does
  const { conv, live } =
    running.agent === 'opencode'
      ? settleAcpDraft(running, runningLive, now)
      : { conv: running, live: runningLive }
  const last = conv.messages.at(-1)
  const unanswered =
    last?.role === 'assistant' && last.endedAt === undefined && last.blocks.length === 0
  const before = unanswered
    ? { ...conv, messages: conv.messages.slice(0, -1) }
    : closeTurnAt(conv, now)
  return {
    conv: {
      ...before,
      updatedAt: now,
      messages: [
        ...before.messages,
        message,
        {
          role: 'assistant',
          id: `a-${message.id}`,
          blocks: [],
          model: conv.resolvedModel,
          startedAt: now,
        },
      ],
    },
    live: { ...live, busy: true },
  }
}
