import { autoGridLayout } from '../layout/gridLayout'
import type { AgentType, ChatAgent, GridLayout } from '../types'

export type StarterAgent = { id: AgentType; label: string }

/** Plain ASCII and narrow, so it survives any code page and a small pane. */
export const WELCOME_LOGO = [
  '    _   _    ___ _____ _  _ ___',
  '   /_\\ | |  | __|_   _| || | __|',
  '  / _ \\| |__| _|  | | | __ | _|',
  ' /_/ \\_\\____|___| |_| |_||_|___|',
]

const BOLD = '\u001b[1m'
const RESET = '\u001b[0m'

/**
 * What the first terminal prints: the name of the app and what to do next. The blank rows around
 * the name are where `XTermView/welcomeScene.ts` plays the living one.
 */
export function welcomeText(message: string): string {
  const lines = message.split('\n').map((line) => (line ? ` ${line}` : ''))
  const logo = WELCOME_LOGO.map((line) => `${BOLD}${line}${RESET}`)
  return ['', '', ...logo, '', '', '', ...lines, '', ''].join('\n')
}

/** The agents a new user can start in the chat with. */
export function isChatAgent(id: AgentType): id is Exclude<ChatAgent, 'opencode'> {
  return id === 'claude' || id === 'codex'
}

/** The agent of the first conversation: one the app can chat with, or the first one there is. */
export function starterAgent(
  chosen: readonly StarterAgent[],
  preferred?: AgentType,
): StarterAgent | null {
  return (
    chosen.find((agent) => agent.id === preferred) ??
    chosen.find((agent) => agent.id === 'claude') ??
    chosen.find((agent) => agent.id === 'codex') ??
    chosen[0] ??
    null
  )
}

export type StarterPanes = { terminal: string; agent: string | null; page: string | null }

/** The welcome and the page on the left, and the conversation with the tall and wide half. */
export function starterLayout({ terminal, agent, page }: StarterPanes): GridLayout {
  if (!agent || !page) {
    const ids = [terminal, agent, page].filter((id): id is string => id !== null)
    return autoGridLayout(ids, ids.length)
  }
  return {
    cols: 2,
    rows: 2,
    colSizes: [2, 3],
    rowSizes: [2, 3],
    cells: {
      [terminal]: { col: 1, row: 1, colSpan: 1, rowSpan: 1 },
      [page]: { col: 1, row: 2, colSpan: 1, rowSpan: 1 },
      [agent]: { col: 2, row: 1, colSpan: 1, rowSpan: 2 },
    },
  }
}
