import {
  ArrowRightLeft,
  Download,
  FolderOpen,
  LayoutGrid,
  MoreHorizontal,
  Pencil,
  Search,
  SquareTerminal,
  Trash2,
} from 'lucide-react'
import { useState } from 'react'

import { type TFunction, useT } from '../../lib/i18n'
import { openInFileExplorer, openInVscode } from '../../lib/tauri'
import type { ChatAgent, ChatConversation } from '../../lib/types'
import type { ChatPaneKey } from '../../stores/chatStore'
import { useProjectsStore } from '../../stores/projectsStore'
import { useUiStore } from '../../stores/uiStore'
import { VSCodeIcon } from '../icons/AgentIcons'
import { ContextMenu, type MenuItem } from '../ProjectSidebar/ContextMenu'
import { moveToTabMenuItems } from '../ProjectSidebar/moveToTabMenu'
import { agentName } from './chatOptions'
import chatViewStyles from './ChatView.module.css'

const MENU_WIDTH = 220
const MENU_GAP = 4
const ICON_SIZE = 13

export type ChatPaneMoreMenuProps = {
  pane: ChatPaneKey
  conv: ChatConversation | null
  busy: boolean
  otherAgent: ChatAgent
  continueIn: (target: ChatAgent) => void
  exportMarkdown: () => Promise<void>
  workCwd: string
  openFolder: (opener: (path: string) => Promise<void>) => void
  openInTerminal: () => Promise<void>
  openFind: () => void
  rename: (conversationId: string, name: string) => void
}

function gridPaneOwner(paneId: string) {
  const { projects } = useProjectsStore.getState()
  for (const project of projects) {
    const terminal = project.terminals.find((entry) => entry.id === paneId)
    if (terminal) return { project, terminal }
  }
  return null
}

function joinGroups(groups: MenuItem[][]): MenuItem[] {
  return groups
    .filter((group) => group.length > 0)
    .flatMap((group, index) => (index === 0 ? group : [{ kind: 'separator' as const }, ...group]))
}

function gridPaneItems(t: TFunction, paneId: string): MenuItem[] {
  const owner = gridPaneOwner(paneId)
  if (!owner) return []
  const { project, terminal } = owner
  const items: MenuItem[] = []
  if (project.mode !== 'agentSandbox' && (project.grids?.length ?? 0) > 0)
    items.push({
      kind: 'item',
      label: t('projectGrid.move'),
      icon: <LayoutGrid size={ICON_SIZE} />,
      onClick: () =>
        useUiStore
          .getState()
          .openModal_('projectGrid', { projectId: project.id, terminalId: paneId, action: 'move' }),
    })
  items.push(...moveToTabMenuItems(t, project.id, paneId, ICON_SIZE))
  items.push({
    kind: 'item',
    label: t('chatMode.pane.close'),
    icon: <Trash2 size={ICON_SIZE} />,
    danger: true,
    onClick: () => {
      if (!window.confirm(t('chatMode.pane.confirmClose', { name: terminal.name }))) return
      void useProjectsStore.getState().deleteTerminalWithWorktreeCleanup(project.id, paneId)
    },
  })
  return items
}

export function ChatPaneMoreMenu({
  pane,
  conv,
  busy,
  otherAgent,
  continueIn,
  exportMarkdown,
  workCwd,
  openFolder,
  openInTerminal,
  openFind,
  rename,
}: ChatPaneMoreMenuProps) {
  const t = useT()
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null)
  const hasMessages = (conv?.messages.length ?? 0) > 0

  const renameConversation = (current: ChatConversation) => {
    const name = window.prompt(t('chatMode.renameTitle'), current.title)?.trim()
    if (!name) return
    rename(current.id, name)
    if (typeof pane !== 'string') return
    const owner = gridPaneOwner(pane)
    if (owner) useProjectsStore.getState().renameTerminal(owner.project.id, pane, name)
  }

  const items = (): MenuItem[] => {
    const session: MenuItem[] = []
    if (hasMessages && !busy)
      session.push({
        kind: 'item',
        label: t('chatMode.continueIn', { agent: agentName(t, otherAgent) }),
        icon: <ArrowRightLeft size={ICON_SIZE} />,
        onClick: () => continueIn(otherAgent),
      })
    if (conv?.sessionId && conv.projectId && !busy)
      session.push({
        kind: 'item',
        label: t('chatMode.openInTerminal'),
        icon: <SquareTerminal size={ICON_SIZE} />,
        onClick: () => void openInTerminal(),
      })
    const conversation: MenuItem[] = []
    if (hasMessages)
      conversation.push(
        {
          kind: 'item',
          label: t('chatMode.find.open'),
          icon: <Search size={ICON_SIZE} />,
          onClick: openFind,
        },
        {
          kind: 'item',
          label: t('chatMode.export'),
          icon: <Download size={ICON_SIZE} />,
          onClick: () => void exportMarkdown(),
        },
      )
    if (conv)
      conversation.push({
        kind: 'item',
        label: t('chatMode.renameTitle'),
        icon: <Pencil size={ICON_SIZE} />,
        onClick: () => renameConversation(conv),
      })
    const folder: MenuItem[] = workCwd
      ? [
          {
            kind: 'item',
            label: t('ui.terminal.openInVscode'),
            icon: <VSCodeIcon size={ICON_SIZE} />,
            onClick: () => openFolder(openInVscode),
          },
          {
            kind: 'item',
            label: t('ui.terminal.openInExplorer'),
            icon: <FolderOpen size={ICON_SIZE} />,
            onClick: () => openFolder(openInFileExplorer),
          },
        ]
      : []
    const paneItems = typeof pane === 'string' ? gridPaneItems(t, pane) : []
    return joinGroups([session, conversation, folder, paneItems])
  }

  const shown = items()
  if (shown.length === 0) return null

  return (
    <>
      <button
        type="button"
        className={`${chatViewStyles.iconBtn} ${menu ? chatViewStyles.iconBtnOn : ''}`}
        onClick={(event) => {
          const rect = event.currentTarget.getBoundingClientRect()
          setMenu({ x: rect.right - MENU_WIDTH, y: rect.bottom + MENU_GAP })
        }}
        title={t('ui.sidebar.moreActions')}
        aria-label={t('ui.sidebar.moreActions')}
        aria-expanded={menu !== null}
      >
        <MoreHorizontal size={14} />
      </button>
      {menu ? (
        <ContextMenu x={menu.x} y={menu.y} items={shown} onClose={() => setMenu(null)} />
      ) : null}
    </>
  )
}
