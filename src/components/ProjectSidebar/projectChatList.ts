import { useEffect, useMemo } from 'react'
import { useShallow } from 'zustand/react/shallow'

import type { ChatAgent, ChatConversation, Project } from '../../lib/types'
import { openSessionInChat, useChatStore } from '../../stores/chatStore'

export type ProjectChatEntry = { id: string; agent: ChatAgent; title: string }

/** How many chats a project lists before "show all". */
export const PROJECT_CHATS_PREVIEW = 5

const NONE: readonly string[] = []
const byProjectCache = new WeakMap<readonly ChatConversation[], Map<string, string[]>>()

/**
 * Resumable chats per project, newest first, flattened to `[id, agent, title, ...]`. Strings keep a
 * shallow-compared selector stable while a chat streams; the grouping is computed once per
 * conversations array, however many project rows read it.
 */
export function chatKeysByProject(
  conversations: readonly ChatConversation[],
): Map<string, string[]> {
  const cached = byProjectCache.get(conversations)
  if (cached) return cached
  const groups = new Map<string, ChatConversation[]>()
  for (const conv of conversations) {
    // Without a session there is nothing to resume, and the resume entry point matches by session.
    if (!conv.projectId || !conv.sessionId) continue
    const list = groups.get(conv.projectId)
    if (list) list.push(conv)
    else groups.set(conv.projectId, [conv])
  }
  const keys = new Map<string, string[]>()
  for (const [projectId, list] of groups) {
    list.sort((a, b) => b.updatedAt - a.updatedAt)
    keys.set(
      projectId,
      list.flatMap((conv) => [conv.id, conv.agent, conv.title]),
    )
  }
  byProjectCache.set(conversations, keys)
  return keys
}

/** Decodes `chatKeysByProject` and drops chats already shown as a pane row. */
export function projectChatEntries(
  keys: readonly string[],
  boundIds: ReadonlySet<string>,
): ProjectChatEntry[] {
  const entries: ProjectChatEntry[] = []
  for (let i = 0; i + 2 < keys.length; i += 3) {
    const id = keys[i]
    if (boundIds.has(id)) continue
    entries.push({ id, agent: keys[i + 1] as ChatAgent, title: keys[i + 2] })
  }
  return entries
}

/** The project's chats not bound to a chat pane, newest first. */
export function useProjectChats(project: Project): ProjectChatEntry[] {
  useEffect(() => {
    // The chat index loads lazily; the sidebar is the first place that needs it.
    void useChatStore.getState().load()
  }, [])
  const keys = useChatStore(
    useShallow((s) => chatKeysByProject(s.conversations).get(project.id) ?? NONE),
  )
  const terminals = project.terminals
  return useMemo(() => {
    const bound = new Set<string>()
    for (const terminal of terminals) {
      if (terminal.chatConversationId) bound.add(terminal.chatConversationId)
    }
    return projectChatEntries(keys, bound)
  }, [keys, terminals])
}

/** Opens the chat in its project's workspace, adding a chat pane when none shows it. */
export function openProjectChat(conversationId: string) {
  const conv = useChatStore.getState().conversations.find((item) => item.id === conversationId)
  if (!conv?.sessionId) return
  void openSessionInChat({
    agent: conv.agent,
    cwd: conv.cwd,
    projectId: conv.projectId,
    sessionId: conv.sessionId,
    title: conv.title,
  })
}
