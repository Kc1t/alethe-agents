import { agentLabel } from '../../lib/agentProviders'
import { modelLabel } from '../../lib/chatStream'
import { useT } from '../../lib/i18n'
import { isShellAgentType, type Terminal } from '../../lib/types'
import { useChatStore } from '../../stores/chatStore'
import { useProjectsStore } from '../../stores/projectsStore'

export function useSessionsLayout(): boolean {
  return useProjectsStore((s) => (s.preferences.sidebarLayout ?? 'sessions') === 'sessions')
}

export function useSessionSubline(
  terminal: Terminal,
  live: { working: boolean; waiting: boolean; unread: boolean },
): string {
  const t = useT()
  const model = useChatStore((s) =>
    terminal.kind === 'chat'
      ? s.conversations.find((conv) => conv.id === terminal.chatConversationId)?.model
      : undefined,
  )
  const tab = terminal.tabs.find((item) => item.id === terminal.activeTabId) ?? terminal.tabs[0]
  const isChat = terminal.kind === 'chat'
  const isShell = Boolean(tab && isShellAgentType(tab.type))
  const kind = isChat
    ? t('sessions.kind.chat')
    : isShell
      ? t('sessions.kind.shell')
      : terminal.kind && terminal.kind !== 'terminal'
        ? terminal.kind
        : t('sessions.kind.terminal')
  const detail = isChat ? modelLabel(model) : !isShell && tab ? agentLabel(tab.type) : ''
  const state = live.waiting
    ? t('sessions.waitingYou')
    : live.unread
      ? t('ui.terminal.responseReady')
      : live.working
        ? t('sessions.running')
        : ''
  return [kind, detail, state].filter(Boolean).join(' · ')
}
