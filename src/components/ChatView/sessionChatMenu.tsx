import { MessagesSquare, Replace } from 'lucide-react'

import type { TFunction } from '../../lib/i18n'
import type { Terminal } from '../../lib/types'
import { openSessionInChat } from '../../stores/chatStore'
import {
  canSwitchTerminalToChat,
  switchTerminalToChat,
  terminalChatSession,
} from '../../stores/chatStore.terminalSwitch'
import type { MenuItem } from '../ProjectSidebar/ContextMenu'

export function sessionChatMenuItems(
  t: TFunction,
  projectId: string,
  terminal: Terminal,
  iconSize: number,
): MenuItem[] {
  const session = terminalChatSession(projectId, terminal)
  if (!session) return []
  const items: MenuItem[] = [
    {
      kind: 'item',
      label: t('chatMode.continueInChat'),
      icon: <MessagesSquare size={iconSize} />,
      onClick: () => void openSessionInChat(session),
    },
  ]
  if (canSwitchTerminalToChat(projectId, terminal))
    items.push({
      kind: 'item',
      label: t('chatMode.switchToChat'),
      icon: <Replace size={iconSize} />,
      onClick: () => void switchTerminalToChat(projectId, terminal.id),
    })
  return items
}
