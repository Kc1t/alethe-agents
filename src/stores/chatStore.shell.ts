/** `!command` runs of the chat store: one at a time per chat, tracked so Stop can end them. */
import { shellCommandOf, shellRunOf } from '../lib/chat/chatShell'
import { IDLE_LIVE } from '../lib/chat/chatStream'
import { chatShellCancel, chatShellRun } from '../lib/tauri'
import type { ChatShellRun } from '../lib/types'
import type { ChatEngineCtx } from './chatStore.engine'

/** Conversation id -> run id of the `!` command it is running. */
const shellRuns = new Map<string, string>()

/** Stops the chat's running `!` command; false when it runs none. */
export function cancelShellRun(conversationId: string): boolean {
  const runId = shellRuns.get(conversationId)
  if (!runId) return false
  void chatShellCancel(runId).catch((error: unknown) =>
    console.warn('[chat] shell command not stopped', error),
  )
  return true
}

/**
 * Runs `!command` in the chat's folder. The chat reads as busy meanwhile, so prompts sent during
 * the run wait in its queue and Stop ends the command, as they do for an agent turn.
 */
export function createShellRunner({ get, update }: Pick<ChatEngineCtx, 'get' | 'update'>) {
  const settle = (conversationId: string, messageId: string, shell: ChatShellRun) =>
    update(conversationId, (conv, live) => ({
      conv: {
        ...conv,
        updatedAt: Date.now(),
        messages: conv.messages.map((message) =>
          message.id === messageId && message.role === 'user' ? { ...message, shell } : message,
        ),
      },
      live: { ...live, busy: false },
    }))

  return async (conversationId: string, input: string) => {
    const conv = get().conversations.find((item) => item.id === conversationId)
    if (!conv) return
    const now = Date.now()
    const messageId = `sh-${now}`
    const runId = `sh-${now.toString(36)}-${Math.random().toString(36).slice(2, 8)}`
    update(conversationId, (current) => ({
      conv: {
        ...current,
        updatedAt: now,
        messages: [
          ...current.messages,
          {
            role: 'user',
            id: messageId,
            text: input.trim(),
            at: now,
            shell: { status: 'running' },
          },
        ],
      },
      live: { ...IDLE_LIVE, busy: true },
    }))
    shellRuns.set(conversationId, runId)
    let shell: ChatShellRun
    try {
      shell = shellRunOf(await chatShellRun(runId, conv.cwd, shellCommandOf(input)))
    } catch (error) {
      shell = { status: 'failed', error: error instanceof Error ? error.message : String(error) }
    }
    shellRuns.delete(conversationId)
    settle(conversationId, messageId, shell)
  }
}
