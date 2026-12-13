import type { ChatConversation } from '../../../lib/types'
import { useChatStore } from '../../../stores/chatStore'
import { useProjectsStore } from '../../../stores/projectsStore'
import { useUiStore } from '../../../stores/uiStore'

/** Shows a terminal or pane in the workspace and moves the focus to it. */
export function showTerminal(projectId: string, terminalId: string): void {
  useProjectsStore.getState().openTerminalWorkspace(projectId, terminalId)
  const ui = useUiStore.getState()
  ui.setActiveView('workspace')
  ui.requestPaneFocus(terminalId)
}

/**
 * Opens a chat from quick open where chats live: the workspace pane already showing it, else a
 * new chat pane in its project, and for a chat with no project the Chat view with it selected.
 */
export function openChatConversation(conversation: ChatConversation): void {
  const projects = useProjectsStore.getState()
  for (const project of projects.projects) {
    const pane = project.terminals.find((term) => term.chatConversationId === conversation.id)
    if (pane) {
      showTerminal(project.id, pane.id)
      return
    }
  }
  if (
    conversation.projectId &&
    projects.projects.some((project) => project.id === conversation.projectId)
  ) {
    const pane = projects.createChatPane(conversation.projectId, {
      conversationId: conversation.id,
      name: conversation.title,
      cwd: conversation.cwd,
    })
    showTerminal(conversation.projectId, pane.id)
    return
  }
  const chat = useChatStore.getState()
  // A workspace chat pane may hold the focus; the Chat view's own pane takes the chat.
  if (typeof chat.focusedPane === 'string') chat.focusPane(0)
  useChatStore.getState().select(conversation.id)
  useUiStore.getState().setActiveView('chat')
}
