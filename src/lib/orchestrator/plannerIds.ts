import type { Project, Terminal } from '../types'

/** A chat has no pty: its planner id is derived from its conversation. */
export function chatPlannerId(conversationId: string): string {
  return `chat-${conversationId}`
}

/** Planner ids a pane's agent can delegate under: its conversation for a chat, else its ptys. */
export function terminalPlannerIds(
  terminal: Pick<Terminal, 'kind' | 'chatConversationId' | 'tabs'>,
): string[] {
  if (terminal.kind === 'chat') {
    return terminal.chatConversationId ? [chatPlannerId(terminal.chatConversationId)] : []
  }
  return terminal.tabs.flatMap((tab) => (tab.ptyId ? [tab.ptyId] : []))
}

/**
 * Whether the person already chose to orchestrate in this planner's session, when they created it
 * or by opening a board for it, so its agent does not ask again. A tab that never spawned launches
 * under its own id, and is matched by that.
 */
export function orchestrationWasChosen(projects: readonly Project[], plannerId: string): boolean {
  for (const project of projects) {
    const terminal = project.terminals.find(
      (entry) =>
        terminalPlannerIds(entry).includes(plannerId) ||
        entry.tabs.some((tab) => !tab.ptyId && tab.id === plannerId),
    )
    if (!terminal) continue
    return (
      terminal.orchestrate === true ||
      (project.paneGroups ?? []).some(
        (group) => group.kind === 'orchestration' && group.paneIds.includes(terminal.id),
      )
    )
  }
  return false
}
