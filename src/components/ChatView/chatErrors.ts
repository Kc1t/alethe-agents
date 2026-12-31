import type { MessageKey, TFunction } from '../../lib/i18n'
import type { ChatAgent } from '../../lib/types'
import { ACP_GUARD_MISSING } from '../../stores/chatStore.constants'
import { agentName } from './chatOptions'

const KNOWN: [RegExp, MessageKey][] = [
  [/^error_max_turns$/, 'chatMode.error.maxTurns'],
  [/^process ended$/, 'chatMode.error.processEnded'],
  [/^(chat_not_running|codex is not running|process stopped)$/, 'chatMode.error.notRunning'],
  [/^failed$/, 'chatMode.error.failed'],
  [/^folder_not_found$/, 'chatMode.error.folderMissing'],
  [/^mcp config not found/, 'chatMode.error.mcpConfig'],
  [/^invalid session id$/, 'chatMode.error.session'],
  [/^opencode_guard_missing$/, 'chatMode.error.opencodeGuard'],
  [/^codex did not (return|open) (a|the) thread$/, 'chatMode.error.codexThread'],
]

/** What the agent itself needs before the chat can go on, or null when that would not help. */
export function agentNeeds(raw: string, agent: ChatAgent): 'install' | 'update' | null {
  const trimmed = raw.trim()
  if (trimmed === `${agent}_not_found`) return 'install'
  // OpenCode 1 starts a chat, but takes no plugin of version 2
  return trimmed === ACP_GUARD_MISSING ? 'update' : null
}

export function chatErrorText(t: TFunction, raw: string, agent: ChatAgent): string {
  const trimmed = raw.trim()
  const exit = /^exit code (-?\d+)$/.exec(trimmed)
  if (exit) return t('chatMode.error.exitCode', { code: exit[1] })
  if (/_not_found$/.test(trimmed) && !trimmed.startsWith('folder')) {
    return t('chatMode.error.notInstalled', { agent: agentName(t, agent) })
  }
  const known = KNOWN.find(([pattern]) => pattern.test(trimmed))
  return known ? t(known[1]) : raw
}
