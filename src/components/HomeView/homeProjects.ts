import type { ChatLive } from '../../lib/chat/chatStream'
import type {
  AgentType,
  ChatApproval,
  ChatConversation,
  Project,
  WorkspaceContainer,
} from '../../lib/types'
import type { PtyRuntime } from '../../stores/terminalsStore'

export type HomeProject = {
  project: Project
  agent: AgentType
  status: 'waiting' | 'working' | 'finished' | 'idle'
  at: number
  chatId?: string
  detail?: string
  question?: boolean
}
const PRIORITY = { waiting: 0, working: 1, finished: 2, idle: 2 } as const
/** When the last answer ended. Only that message counts, since this runs while a chat is writing. */
function lastAnswer(chat: ChatConversation): { chat: ChatConversation; at: number } | null {
  for (let index = chat.messages.length - 1; index >= 0; index--) {
    const message = chat.messages[index]
    if (message.role !== 'assistant') continue
    const ended = !message.error && !message.interrupted && message.endedAt
    return ended ? { chat, at: ended } : null
  }
  return null
}

export function homeProjects(
  projects: Project[],
  runtime: Record<string, PtyRuntime>,
  conversations: ChatConversation[],
  approvals: Record<string, ChatApproval[]>,
  live: Record<string, ChatLive>,
  containers: WorkspaceContainer[] = [],
): HomeProject[] {
  const usedAt = (project: Project): number =>
    Math.max(
      0,
      ...project.terminals.map((terminal) => terminal.lastUsedAt ?? 0),
      ...containers
        .filter((container) => container.projectId === project.id)
        .map((container) => container.lastUsedAt ?? 0),
      ...conversations
        .filter((chat) => chat.projectId === project.id)
        .map((chat) => chat.updatedAt),
    )
  return projects
    .map((project): HomeProject => {
      const chats = conversations
        .filter((c) => c.projectId === project.id)
        .sort((a, b) => b.updatedAt - a.updatedAt)
      const waiting = chats.find((c) => approvals[c.id]?.length)
      if (waiting)
        return {
          project,
          agent: waiting.agent,
          status: 'waiting',
          at: approvals[waiting.id][0].at ?? 0,
          chatId: waiting.id,
          detail:
            approvals[waiting.id][0].questions?.[0]?.question ?? approvals[waiting.id][0].detail,
          question: Boolean(approvals[waiting.id][0].questions?.length),
        }
      const busy = chats.find((c) => live[c.id]?.busy)
      if (busy)
        return {
          project,
          agent: busy.agent,
          status: 'working',
          at: live[busy.id].thinkingSince ?? 0,
          chatId: busy.id,
        }
      const terminals = [...project.terminals].sort(
        (a, b) => (b.lastUsedAt ?? 0) - (a.lastUsedAt ?? 0),
      )
      for (const terminal of terminals)
        for (const tab of terminal.tabs) {
          const state = tab.ptyId ? runtime[tab.ptyId] : undefined
          if (state?.status === 'working')
            return { project, agent: tab.type, status: 'working', at: state.lastTransitionAt }
        }
      const finished = chats
        .flatMap((chat) => lastAnswer(chat) ?? [])
        .sort((a, b) => b.at - a.at)[0]
      if (finished && finished.at >= (terminals[0]?.lastUsedAt ?? 0))
        return {
          project,
          agent: finished.chat.agent,
          status: 'finished',
          at: finished.at,
          chatId: finished.chat.id,
        }
      const completedTab = terminals
        .flatMap((terminal) => terminal.tabs)
        .find((tab) => tab.completionUnread)
      const completion = completedTab?.ptyId ? runtime[completedTab.ptyId] : undefined
      if (completedTab && completion)
        return {
          project,
          agent: completedTab.type,
          status: 'finished',
          at: completion.lastTransitionAt,
        }
      const terminal = terminals[0]
      const tab = terminal?.tabs.find((tab) => tab.id === terminal.activeTabId)
      return {
        project,
        agent: tab?.type ?? chats[0]?.agent ?? 'shell',
        status: 'idle',
        at: usedAt(project),
      }
    })
    .sort(
      (a, b) => PRIORITY[a.status] - PRIORITY[b.status] || usedAt(b.project) - usedAt(a.project),
    )
}
