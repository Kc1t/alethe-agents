import { resolveAgentCliCommand } from '../../lib/agents/agentProviders'
import { messageOf } from '../../lib/errors'
import { getLocale, translate } from '../../lib/i18n'
import { forgetCliLauncher } from '../../lib/tauri'
import type { AgentType } from '../../lib/types'
import { useUiStore } from '../../stores/uiStore'

/** Prefix the backend puts on a spawn error when the requested project folder can't host the PTY. */
export const CWD_UNAVAILABLE_PREFIX = 'cwd_unavailable:'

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

/** The folder a failed start could not use, or null when the start failed for another reason. */
export function unavailableCwdOf(error: unknown): string | null {
  const message = messageOf(error)
  if (!message.startsWith(CWD_UNAVAILABLE_PREFIX)) return null
  return message.slice(CWD_UNAVAILABLE_PREFIX.length).trim()
}

/**
 * Handles a terminal that was not started because its project folder is unusable: logs it, shows
 * a toast that names the folder and returns the line to print in the pane. The launcher is kept,
 * since it is not what failed.
 */
export function noteUnavailableCwd(command: AgentType | null | undefined, path: string): string {
  console.error(`[pty-launch] ${command ?? 'shell'} not started, folder unavailable:`, path)
  const locale = getLocale()
  const body = translate(locale, 'xterm.cwdUnavailableBody', { path })
  useUiStore.getState().pushToast({ title: translate(locale, 'xterm.cwdUnavailableTitle'), body })
  return `\r\n\x1b[33m[alethe] ${body}\x1b[0m\r\n`
}
