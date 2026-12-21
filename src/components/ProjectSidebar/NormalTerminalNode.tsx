import { useDraggable } from '@dnd-kit/core'
import { FileText, MoreHorizontal } from 'lucide-react'
import { useMemo } from 'react'

import { plannerIdsOf, usePlannerJobs } from '../../hooks/usePlannerJobs'
import { useSidebarChatTitle } from '../../hooks/useSidebarChatTitle'
import { useT } from '../../lib/i18n'
import { sidebarTerminalDisplayName } from '../../lib/terminals/terminalFactory'
import { type AgentType, type Project, type Terminal } from '../../lib/types'
import { useProjectsStore } from '../../stores/projectsStore'
import { useTerminalsStore } from '../../stores/terminalsStore'
import { useChatPaneStatus } from '../ChatView/useChatPaneStatus'
import { Favicon } from '../Favicon'
import { AgentIcon } from '../icons/AgentIcons'
import { OrchestrationBadge } from '../OrchestrationBadge'
import { DotmCircular2 } from '../ui/DotmCircular2'
import { ChatSessionIcon } from './ChatSessionIcon'
import normalProjectSidebarStyles from './NormalProjectSidebar.module.css'
import styles from './NormalTerminalNode.module.css'
import { useSessionsLayout } from './sessionLine'
import { activateOnEnterOrSpace } from './sidebarRowKeys'
import { usePickableRow } from './usePickableRow'

export type NormalTerminalNodeProps = {
  project: Project
  terminal: Terminal
  selected: boolean
  focused?: boolean
  onClick: () => void
  onDoubleClick: () => void
  onMenu: (e: React.MouseEvent) => void
}

export function NormalTerminalNode({
  project,
  terminal,
  selected,
  focused,
  onClick,
  onDoubleClick,
  onMenu,
}: NormalTerminalNodeProps) {
  const t = useT()
  const terminalTheme = useProjectsStore(
    (s) => s.preferences.terminalTheme ?? s.preferences.uiTheme,
  )
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({
    id: `term:${project.id}:${terminal.id}`,
  })

  const activeTab = terminal.tabs.find((tab) => tab.id === terminal.activeTabId) ?? terminal.tabs[0]
  const chatTitle = useSidebarChatTitle(activeTab)
  const chatPane = useChatPaneStatus(terminal)
  const displayName = chatPane.title ?? sidebarTerminalDisplayName(terminal, chatTitle)
  const uniqueTypes = Array.from(new Set(terminal.tabs.map((tab) => tab.type))) as AgentType[]
  const orderedTypes =
    activeTab && uniqueTypes.length > 1
      ? [activeTab.type, ...uniqueTypes.filter((type) => type !== activeTab.type)]
      : uniqueTypes
  const hasUnreadCompletion = terminal.tabs.some((tab) => tab.completionUnread)
  const ptyWorking = useTerminalsStore((state) =>
    terminal.tabs.some((tab) => tab.ptyId && state.byPtyId[tab.ptyId]?.status === 'working'),
  )
  const isWorking = ptyWorking || (chatPane.busy && !chatPane.waiting)
  const rich = useSessionsLayout()
  const iconSize = rich ? 16 : 14
  const plannerIds = useMemo(() => plannerIdsOf(terminal), [terminal])
  const plannerActivity = usePlannerJobs(plannerIds)
  const showsLoader = isWorking || (plannerActivity.running > 0 && !chatPane.waiting)
  const { picked, handleClick } = usePickableRow(project.id, terminal.id, onClick)

  return (
    <div
      ref={setNodeRef}
      {...attributes}
      {...listeners}
      className={`${normalProjectSidebarStyles.terminalRow} ${focused ? normalProjectSidebarStyles.terminalFocused : ''} ${
        !selected ? normalProjectSidebarStyles.terminalHidden : ''
      } ${terminal.disabled ? normalProjectSidebarStyles.terminalDisabled : ''} ${isWorking ? normalProjectSidebarStyles.terminalWorking : ''} ${isDragging ? normalProjectSidebarStyles.dragging : ''} ${picked ? styles.picked : ''}`}
      data-picked={picked || undefined}
      onClick={handleClick}
      onKeyDown={activateOnEnterOrSpace(onClick)}
      onDoubleClick={(event) => {
        event.stopPropagation()
        onDoubleClick()
      }}
      onContextMenu={(e) => {
        e.preventDefault()
        e.stopPropagation()
        onMenu(e)
      }}
      title={terminal.url || terminal.filePath || displayName}
    >
      <span
        className={`${normalProjectSidebarStyles.agentStack} ${rich ? normalProjectSidebarStyles.agentStackLarge : ''}`}
      >
        {terminal.kind === 'web' ? (
          <span className={normalProjectSidebarStyles.agentIcon}>
            <Favicon url={terminal.url ?? ''} size={iconSize} />
          </span>
        ) : terminal.kind === 'chat' ? (
          <span className={normalProjectSidebarStyles.agentIcon}>
            <ChatSessionIcon agent={chatPane.agent ?? 'claude'} size={iconSize - 2} />
          </span>
        ) : terminal.kind && terminal.kind !== 'terminal' ? (
          <span className={normalProjectSidebarStyles.agentIcon}>
            <FileText size={iconSize} />
          </span>
        ) : (
          orderedTypes.map((type, i) => (
            <span
              key={type}
              className={normalProjectSidebarStyles.agentIcon}
              style={{ marginLeft: i === 0 ? 0 : 2, zIndex: orderedTypes.length - i }}
            >
              <AgentIcon type={type} size={iconSize} theme={terminalTheme} />
            </span>
          ))
        )}
      </span>
      <span className={normalProjectSidebarStyles.terminalName}>{displayName}</span>
      <OrchestrationBadge
        activity={plannerActivity}
        plannerIds={plannerIds}
        terminalId={terminal.id}
        variant="mini"
      />
      {terminal.tabs.length > 1 ? (
        <span className={styles.tabCount}>{terminal.tabs.length}</span>
      ) : null}
      <span
        className={`${normalProjectSidebarStyles.rowEndSlot} ${showsLoader || hasUnreadCompletion || chatPane.waiting ? normalProjectSidebarStyles.rowEndSlotActive : ''}`}
      >
        {showsLoader ? (
          <DotmCircular2
            size={14}
            dotSize={2}
            cellPadding={1}
            speed={1.2}
            bloom
            ariaLabel={t('ui.terminal.working')}
            className={`${normalProjectSidebarStyles.terminalLoading} ${normalProjectSidebarStyles.rowStatusIndicator}`}
          />
        ) : chatPane.waiting ? (
          <span
            className={`${normalProjectSidebarStyles.chatWaiting} ${normalProjectSidebarStyles.rowStatusIndicator}`}
            title={t('chatMode.waitingApproval')}
            aria-label={t('chatMode.waitingApproval')}
          />
        ) : hasUnreadCompletion ? (
          <span
            className={`${normalProjectSidebarStyles.doneGlyph} ${normalProjectSidebarStyles.rowStatusIndicator}`}
            title={t('ui.terminal.responseReady')}
            aria-label={t('ui.terminal.responseReady')}
          >
            ✓
          </span>
        ) : null}
        <button
          type="button"
          className={`${normalProjectSidebarStyles.rowHoverBtn} ${normalProjectSidebarStyles.rowEndAction}`}
          onPointerDown={(event) => event.stopPropagation()}
          onClick={(event) => {
            event.preventDefault()
            event.stopPropagation()
            onMenu(event)
          }}
          title={t('ui.terminal.moreActions')}
          aria-label={t('ui.terminal.moreActions')}
        >
          <MoreHorizontal size={13} />
        </button>
      </span>
    </div>
  )
}
