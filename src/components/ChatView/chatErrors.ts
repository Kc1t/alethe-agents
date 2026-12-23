import type { MessageKey, TFunction } from '../../lib/i18n'
import type { ChatAgent } from '../../lib/types'
import { agentName } from './chatOptions'

const KNOWN: [RegExp, MessageKey][] = [
  [/^error_max_turns$/, 'chatMode.error.maxTurns'],
  [/^process ended$/, 'chatMode.error.processEnded'],
  [
    /^(chat_not_running|(?:codex|antigravity) is not running|process stopped)$/,
    'chatMode.error.notRunning',
  ],
  [/^failed$/, 'chatMode.error.failed'],
  [/^folder_not_found$/, 'chatMode.error.folderMissing'],
  [/^mcp config not found/, 'chatMode.error.mcpConfig'],
  [/^invalid session id$/, 'chatMode.error.session'],
  [/^antigravity did not return a session$/, 'chatMode.error.antigravitySession'],
  [/^codex did not (return|open) (a|the) thread$/, 'chatMode.error.codexThread'],
]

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
