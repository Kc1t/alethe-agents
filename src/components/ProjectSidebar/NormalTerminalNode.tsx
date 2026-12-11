import { useDraggable } from '@dnd-kit/core'
import { FileText, MessageSquare, MoreHorizontal } from 'lucide-react'
import { useMemo } from 'react'

import { plannerIdsOf, usePlannerJobs } from '../../hooks/usePlannerJobs'
import { useSidebarChatTitle } from '../../hooks/useSidebarChatTitle'
import { useT } from '../../lib/i18n'
import { sidebarTerminalDisplayName } from '../../lib/terminalFactory'
import { type AgentType, type Project, type Terminal } from '../../lib/types'
import { useProjectsStore } from '../../stores/projectsStore'
import { useTerminalsStore } from '../../stores/terminalsStore'
import { useChatPaneStatus } from '../ChatView/useChatPaneStatus'
import { Favicon } from '../Favicon'
import { AgentIcon } from '../icons/AgentIcons'
import { OrchestrationBadge } from '../OrchestrationBadge'
import { DotmCircular2 } from '../ui/dotm-circular-2'
import styles from './NormalProjectSidebar.module.css'
import { useSessionsLayout, useSessionSubline } from './sessionLine'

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
  const plannerIds = useMemo(() => plannerIdsOf(terminal), [terminal])
  const plannerActivity = usePlannerJobs(plannerIds)
  const subline = useSessionSubline(terminal, {
    working: isWorking,
    waiting: chatPane.waiting,
    unread: hasUnreadCompletion,
  })

  return (
    <div
      ref={setNodeRef}
      {...attributes}
      {...listeners}
      className={`${styles.terminalRow} ${focused ? styles.terminalFocused : ''} ${
        !selected ? styles.terminalHidden : ''
      } ${terminal.disabled ? styles.terminalDisabled : ''} ${rich ? styles.terminalRowRich : ''} ${isWorking ? styles.terminalWorking : ''} ${isDragging ? styles.dragging : ''}`}
      onClick={() => onClick()}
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
      <span className={styles.agentStack}>
        {terminal.kind === 'web' ? (
          <span className={styles.agentIcon}>
            <Favicon url={terminal.url ?? ''} size={14} />
          </span>
        ) : terminal.kind === 'chat' ? (
          <span
            className={styles.agentIcon}
            style={{ color: `var(--agent-${chatPane.agent ?? 'claude'})` }}
          >
            <MessageSquare size={14} />
          </span>
        ) : terminal.kind && terminal.kind !== 'terminal' ? (
          <span className={styles.agentIcon}>
            <FileText size={14} />
          </span>
        ) : (
          orderedTypes.map((type, i) => (
            <span
              key={type}
              className={styles.agentIcon}
              style={{ marginLeft: i === 0 ? 0 : 2, zIndex: orderedTypes.length - i }}
            >
              <AgentIcon type={type} size={14} theme={terminalTheme} />
            </span>
          ))
        )}
      </span>
      {rich ? (
        <span className={styles.terminalText}>
          <span className={styles.terminalName}>{displayName}</span>
          <span className={styles.terminalSub}>{subline}</span>
        </span>
      ) : (
        <span className={styles.terminalName}>{displayName}</span>
      )}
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
        className={`${styles.rowEndSlot} ${isWorking || hasUnreadCompletion || chatPane.waiting ? styles.rowEndSlotActive : ''}`}
      >
        {isWorking ? (
          <DotmCircular2
            size={14}
            dotSize={2}
            cellPadding={1}
            speed={1.2}
            bloom
            ariaLabel={t('ui.terminal.working')}
            className={`${styles.terminalLoading} ${styles.rowStatusIndicator}`}
          />
        ) : chatPane.waiting ? (
          <span
            className={`${styles.chatWaiting} ${styles.rowStatusIndicator}`}
            title={t('chatMode.waitingApproval')}
            aria-label={t('chatMode.waitingApproval')}
          />
        ) : hasUnreadCompletion ? (
          <span
            className={`${styles.doneGlyph} ${styles.rowStatusIndicator}`}
            title={t('ui.terminal.responseReady')}
            aria-label={t('ui.terminal.responseReady')}
          >
            ✓
          </span>
        ) : null}
        <button
          type="button"
          className={`${styles.rowHoverBtn} ${styles.rowEndAction}`}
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
