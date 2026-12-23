import { isTypingInChat } from '../../components/ChatView/chatDrafts'
import { chatPlannerId, useChatStore } from '../../stores/chatStore'
import { processes } from '../../stores/chatStore.runtime'
import { useProjectsStore } from '../../stores/projectsStore'
import type { ChatConversation } from '../types'
import type { ControlledChat } from './types'

function conversationOf(plannerId: string): ChatConversation | undefined {
  return useChatStore.getState().conversations.find((conv) => chatPlannerId(conv.id) === plannerId)
}

function isFree({ id, openedInTerminalAt }: ChatConversation): boolean {
  const { live, approvals, queued } = useChatStore.getState()
  return (
    processes.has(id) &&
    !openedInTerminalAt &&
    !live[id]?.busy &&
    !approvals[id]?.length &&
    !queued[id]?.length &&
    !isTypingInChat(id)
  )
}

/** The chat a planner runs in, or null when it is not in one, or in one the person deleted. */
export function chatOf(plannerId: string): ControlledChat | null {
  const conv = conversationOf(plannerId)
  if (conv) {
    const { projects } = useProjectsStore.getState()
    const project = projects.find((item) => item.id === conv.projectId)
    return { project: project?.name ?? null, isFree: isFree(conv) }
  }
  // Before the saved chats are read there is no telling whether this one still exists.
  const isUnread = plannerId.startsWith(chatPlannerId('')) && !useChatStore.getState().loaded
  return isUnread ? { project: null, isFree: false } : null
}

export function wakeChat(plannerId: string, notice: string): boolean {
  const conv = conversationOf(plannerId)
  if (!conv || !isFree(conv)) return false
  useChatStore.getState().deliverNotice(conv.id, notice)
  return true
}
