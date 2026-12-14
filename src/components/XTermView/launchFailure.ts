import { resolveAgentCliCommand } from '../../lib/agents/agentProviders'
import { messageOf } from '../../lib/errors'
import { getLocale, translate } from '../../lib/i18n'
import { forgetCliLauncher } from '../../lib/tauri'
import type { AgentType } from '../../lib/types'

/**
 * Handles a terminal that failed to start: logs it, drops the cached launcher (it may be what
 * moved or was uninstalled, so the next boot asks again) and returns the lines to print in the
 * pane, which say why and how to try again.
 */
export function noteLaunchFailure(command: AgentType | null | undefined, error: unknown): string {
  console.error(`[pty-launch] ${command ?? 'shell'} FAILED to start:`, error)
  if (command) forgetCliLauncher(resolveAgentCliCommand(command) ?? command)
  const locale = getLocale()
  return [
    translate(locale, 'term.launchFailed', { error: messageOf(error) }),
    translate(locale, 'term.launchFailedHint'),
  ].join('\r\n')
}
