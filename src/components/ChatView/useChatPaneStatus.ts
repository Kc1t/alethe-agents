import { useShallow } from 'zustand/react/shallow'

import type { ChatAgent, Terminal } from '../../lib/types'
import { useChatStore } from '../../stores/chatStore'

export type ChatPaneStatus = {
  title: string | null
  agent: ChatAgent | null
  busy: boolean
  waiting: boolean
}

export function useChatPaneStatus(terminal: Terminal): ChatPaneStatus {
  const id = terminal.kind === 'chat' ? (terminal.chatConversationId ?? null) : null
  return useChatStore(
    useShallow((s) => {
      const conv = id ? s.conversations.find((item) => item.id === id) : undefined
      return {
        title: conv && !conv.untitled ? conv.title : null,
        agent: conv?.agent ?? null,
        busy: id ? Boolean(s.live[id]?.busy) : false,
        waiting: id ? (s.approvals[id]?.length ?? 0) > 0 : false,
      }
    }),
  )
}
