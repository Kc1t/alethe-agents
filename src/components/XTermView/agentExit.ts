import { type Locale, translate } from '../../lib/i18n'

/** An agent that exits sooner than this after a resume is taken as unable to reopen it. */
export const EARLY_EXIT_MS = 4000
/** The status a POSIX shell exits with when it cannot find the command it was asked to run. */
const COMMAND_NOT_FOUND_EXIT_CODE = 127

/**
 * What a terminal does when its process exits:
 * - `cliMissing`: the agent's CLI was not found. The saved conversation is kept and nothing is
 *   relaunched, so restarting the terminal once the CLI is installed resumes it.
 * - `retryFresh`: a resumed agent quit at once, so the conversation is taken as gone and the pane
 *   reopens it fresh, once.
 * - `exitedImmediately`: an agent quit at once with nothing left to retry.
 * - `exited`: an ordinary exit.
 */
export type AgentExitAction = 'cliMissing' | 'retryFresh' | 'exitedImmediately' | 'exited'

export type AgentExit = {
  /** The pane's command; empty or `shell` for a plain shell. */
  command: string | null | undefined
  /** Whether the command is an agent whose conversation the pane resumes. */
  resumable: boolean
  elapsedMs: number
  usedResume: boolean
  alreadyRetried: boolean
  /** From `spawn_pty`; `undefined` when the backend did not say. */
  launcherResolved: boolean | undefined
  code: number | null | undefined
}

export function agentExitAction(exit: AgentExit): AgentExitAction {
  const launchedCommand = Boolean(exit.command) && exit.command !== 'shell'
  // A missing CLI fails within milliseconds. Checked only on an early exit, so a CLI that the
  // backend could not resolve but a login shell still found is never called missing after a session.
  const early = exit.elapsedMs < EARLY_EXIT_MS
  if (
    launchedCommand &&
    early &&
    (exit.launcherResolved === false || exit.code === COMMAND_NOT_FOUND_EXIT_CODE)
  ) {
    return 'cliMissing'
  }
  if (!exit.resumable || !early) return 'exited'
  return exit.usedResume && !exit.alreadyRetried ? 'retryFresh' : 'exitedImmediately'
}

const YELLOW = '\x1b[33m'
const RED = '\x1b[31m'
const GREY = '\x1b[90m'
const RESET = '\x1b[0m'

/** The lines an exit writes into the terminal, or `null` when it writes none. */
export function agentExitNotice(
  action: AgentExitAction,
  agent: string,
  code: number | null | undefined,
  locale: Locale,
): string | null {
  switch (action) {
    case 'cliMissing':
      return `\r\n${RED}[alethe] ${translate(locale, 'xterm.cliNotFound', { agent })}${RESET}\r\n`
    case 'retryFresh':
      return `\r\n${YELLOW}[alethe] ${translate(locale, 'xterm.previousSessionUnavailable')}${RESET}\r\n`
    case 'exitedImmediately':
      return (
        `\r\n${RED}[alethe] ${translate(locale, 'xterm.exitedImmediately', { agent, code: String(code ?? '—') })}${RESET}\r\n` +
        `${GREY}${translate(locale, 'xterm.exitedImmediatelyHint')}${RESET}\r\n`
      )
    case 'exited':
      return null
  }
}
