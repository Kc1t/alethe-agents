import {
  ArrowRightLeft,
  Clock,
  Network,
  PanelLeftClose,
  PanelLeftOpen,
  Pin,
  PinOff,
  RefreshCw,
} from 'lucide-react'

import type { TFunction } from '../../lib/i18n'
import { isShellAgentType, type SubTab, type Terminal as TerminalEntry } from '../../lib/types'
import type { useUiStore } from '../../stores/uiStore'
import { sessionChatMenuItems } from '../ChatView/sessionChatMenu'
import { VSCodeIcon } from '../icons/AgentIcons'
import type { MenuItem } from '../ProjectSidebar/ContextMenu'
import { moveToTabMenuItems } from '../ProjectSidebar/moveToTabMenu'

export type TerminalPaneMenuContext = {
  t: TFunction
  projectId: string
  terminal: TerminalEntry
  activeTab: SubTab | undefined
  openModal: ReturnType<typeof useUiStore.getState>['openModal_']
  canHandoff: boolean
  handoffSuggested: boolean
  openHandoff: () => void
  orchestrated: boolean
  orchestrationPending: boolean
  onOpenOrchestration: () => Promise<void>
  openVscode: () => Promise<void>
  ptyParked: boolean
  onRestart: () => Promise<boolean>
  topbarPinned: boolean
  onToggleTopbarPinned: () => void
  effectiveLaneVisible: boolean
  onToggleLane: () => void
}

/** The items of a terminal pane's "more actions" menu. */
export function buildTerminalPaneMoreItems({
  t,
  projectId,
  terminal,
  activeTab,
  openModal,
  canHandoff,
  handoffSuggested,
  openHandoff,
  orchestrated,
  orchestrationPending,
  onOpenOrchestration,
  openVscode,
  ptyParked,
  onRestart,
  topbarPinned,
  onToggleTopbarPinned,
  effectiveLaneVisible,
  onToggleLane,
}: TerminalPaneMenuContext): MenuItem[] {
  const items: MenuItem[] = []
  if (activeTab && !isShellAgentType(activeTab.type))
    items.push({
      kind: 'item',
      label: t('ui.terminal.recentChats'),
      icon: <Clock size={13} />,
      onClick: () =>
        openModal('recentChats', {
          projectId,
          terminalId: terminal.id,
          agent: activeTab.type,
        }),
    })
  items.push(...sessionChatMenuItems(t, projectId, terminal, 13))
  if (canHandoff && !handoffSuggested)
    items.push({
      kind: 'item',
      label: t('ui.terminal.handoff'),
      icon: <ArrowRightLeft size={13} />,
      onClick: openHandoff,
    })
  if (
    activeTab?.type === 'claude' &&
    activeTab.ptyId &&
    !orchestrated &&
    !terminal.gsdSyncViewer &&
    !activeTab.handoff &&
    !terminal.disabled &&
    !orchestrationPending
  )
    items.push({
      kind: 'item',
      label: t('ui.terminal.openOrchestration'),
      icon: <Network size={13} />,
      onClick: () => void onOpenOrchestration(),
    })
  if (activeTab)
    items.push({
      kind: 'item',
      label: t('ui.terminal.openInVscode'),
      icon: <VSCodeIcon size={13} />,
      onClick: () => void openVscode(),
    })
  if (activeTab?.ptyId && !terminal.disabled)
    items.push({
      kind: 'item',
      label: ptyParked ? t('ui.terminal.resume') : t('ui.terminal.restart'),
      icon: <RefreshCw size={13} />,
      onClick: () => void onRestart(),
    })
  items.push(
    { kind: 'separator' },
    {
      kind: 'item',
      label: topbarPinned ? t('ui.terminal.unpinTopbar') : t('ui.terminal.pinTopbar'),
      icon: topbarPinned ? <PinOff size={13} /> : <Pin size={13} />,
      onClick: onToggleTopbarPinned,
    },
  )
  if (terminal.tabs.length <= 1)
    items.push({
      kind: 'item',
      label: effectiveLaneVisible ? t('ui.terminal.hideTabsLane') : t('ui.terminal.showTabsLane'),
      icon: effectiveLaneVisible ? <PanelLeftClose size={13} /> : <PanelLeftOpen size={13} />,
      onClick: onToggleLane,
    })
  items.push({ kind: 'separator' }, ...moveToTabMenuItems(t, projectId, terminal.id, 13))
  return items
}
