import type { Terminal } from '../lib/types'
import { type ChatSessionImport, useChatStore } from './chatStore'
import { useProjectsStore } from './projectsStore'

export function terminalChatSession(
  projectId: string,
  terminal: Terminal,
): ChatSessionImport | null {
  if (terminal.kind && terminal.kind !== 'terminal') return null
  const tab = terminal.tabs.find((item) => item.id === terminal.activeTabId) ?? terminal.tabs[0]
  if (!tab?.sessionId || (tab.type !== 'claude' && tab.type !== 'codex')) return null
  return {
    agent: tab.type === 'codex' ? 'codex' : 'claude',
    cwd: tab.cwd || terminal.cwd,
    projectId,
    sessionId: tab.sessionId,
    title: terminal.name,
    gridId: terminal.gridId,
  }
}

export function canSwitchTerminalToChat(projectId: string, terminal: Terminal): boolean {
  return terminal.tabs.length === 1 && terminalChatSession(projectId, terminal) !== null
}

export async function switchTerminalToChat(projectId: string, terminalId: string): Promise<void> {
  const projectTerminals = () =>
    useProjectsStore.getState().projects.find((project) => project.id === projectId)?.terminals ??
    []
  const terminal = projectTerminals().find((item) => item.id === terminalId)
  if (!terminal || !canSwitchTerminalToChat(projectId, terminal)) return
  const session = terminalChatSession(projectId, terminal)
  if (!session) return
  const chats = useChatStore.getState()
  const conversationId = await chats.continueSession(session, false)
  chats.reclaim(conversationId)
  const projects = useProjectsStore.getState()
  if (projectTerminals().some((item) => item.chatConversationId === conversationId))
    projects.deleteTerminal(projectId, terminalId)
  else projects.turnTerminalIntoChat(projectId, terminalId, conversationId)
}
