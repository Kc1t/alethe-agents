import type { ComponentType } from 'react'

import type {
  AgentHookEvent,
  Disposable,
  PluginContext,
  TerminalExit,
  TerminalSession,
  WorkspaceSnapshot,
} from '../../lib/plugins/types'

/**
 * Everything the office reads or moves, narrowed to the plugin API. The app passes the real
 * plugin context through `contextSource`; nothing here invents data.
 */
export type OfficeSource = {
  sessions: () => TerminalSession[]
  onChange: (handler: () => void) => Disposable
  onOutput: (sessionId: string, handler: (chunk: string) => void) => Disposable
  onExit: (sessionId: string, handler: (exit: TerminalExit) => void) => Disposable
  readScreen: (sessionId: string, lines: number) => string | null
  onHook: (handler: (event: AgentHookEvent) => void) => Disposable
  snapshot: () => WorkspaceSnapshot
  focusSession: (sessionId: string) => Promise<void>
  focusTerminal: (terminalId: string) => void
  /** A CSS color expression that follows the active theme. */
  accent: (agent: string) => string
  AgentIcon: ComponentType<{ agent: string; size?: number }>
  reducedMotion: () => boolean
  /** Fires when theme, visual style or reduced motion change. */
  onAppearanceChange: (handler: () => void) => Disposable
}

export function contextSource(context: PluginContext): OfficeSource {
  return {
    sessions: () => context.terminals.sessions(),
    onChange: (handler) => context.terminals.onChange(handler),
    onOutput: (id, handler) => context.terminals.onOutput(id, handler),
    onExit: (id, handler) => context.terminals.onExit(id, handler),
    readScreen: (id, lines) => context.terminals.readScreen(id, lines),
    onHook: (handler) => context.agents.onHook(handler),
    snapshot: () => context.workspace.snapshot(),
    focusSession: (id) => context.terminals.focus(id),
    focusTerminal: (id) => context.workspace.focusTerminal(id),
    accent: (agent) => context.agents.accent(agent),
    AgentIcon: context.components.AgentIcon,
    reducedMotion: () => context.appearance().reducedMotion,
    onAppearanceChange: (handler) => context.onAppearanceChange(() => handler()),
  }
}
