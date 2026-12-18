import type { useDraggable } from '@dnd-kit/core'
import {
  ArrowRightLeft,
  GripVertical,
  Maximize2,
  Minimize2,
  Minus,
  MoreHorizontal,
  Trash2,
} from 'lucide-react'

import type { PlannerActivity } from '../../hooks/usePlannerJobs'
import { useT } from '../../lib/i18n'
import { useProjectsStore } from '../../stores/projectsStore'
import { useUiStore } from '../../stores/uiStore'
import { OrchestrationBadge } from '../OrchestrationBadge'
import { ExpandFocusButton } from '../WorkspaceView/ExpandFocusButton'
import styles from './TerminalPane.module.css'

/** The pane header's right-hand buttons: focus, more actions, minimize and delete. */
export function TerminalPaneActions({
  projectId,
  terminal,
  canDragPane,
  isShell,
  topbarPinned,
  effectiveLaneVisible,
  draggable,
  plannerActivity,
  plannerIds,
  handoffSuggested,
  openHandoff,
  isFocusMode,
  moreMenu,
  setMoreMenu,
  onDelete,
}: {
  projectId: string
  terminal: { id: string }
  canDragPane: boolean
  isShell: boolean
  topbarPinned: boolean
  effectiveLaneVisible: boolean
  draggable: ReturnType<typeof useDraggable>
  plannerActivity: PlannerActivity
  plannerIds: string[]
  handoffSuggested: boolean
  openHandoff: () => void
  isFocusMode: boolean
  moreMenu: { x: number; y: number } | null
  setMoreMenu: (menu: { x: number; y: number } | null) => void
  onDelete: () => void
}) {
  const t = useT()
  const setFocusedTerminal = useUiStore((s) => s.setFocusedTerminal)
  const minimizePane = useProjectsStore((s) => s.minimizePane)
  return (
    <div className={styles.headRight}>
      <div className={styles.actions}>
        {canDragPane && isShell && !topbarPinned && !effectiveLaneVisible ? (
          <button
            type="button"
            className={`${styles.action} ${styles.gripBtn}`}
            {...draggable.attributes}
            {...draggable.listeners}
            title={t('ui.terminal.dragToReorder')}
            aria-label={t('ui.terminal.dragToReorder')}
          >
            <GripVertical size={12} />
          </button>
        ) : null}
        <OrchestrationBadge
          activity={plannerActivity}
          plannerIds={plannerIds}
          terminalId={terminal.id}
        />
        {handoffSuggested ? (
          <button
            type="button"
            className={`${styles.action} ${styles.handoffSuggested}`}
            onClick={openHandoff}
            title={t('ui.terminal.handoffSuggested')}
            aria-label={t('ui.terminal.handoff')}
          >
            <ArrowRightLeft size={12} />
          </button>
        ) : null}
        <ExpandFocusButton terminalId={terminal.id} className={styles.action} />
        <button
          type="button"
          className={styles.action}
          onClick={() => setFocusedTerminal(isFocusMode ? null : terminal.id)}
          title={
            isFocusMode ? t('ui.terminal.exitFocusModeEsc') : t('ui.terminal.focusModeFullscreen')
          }
          aria-label={isFocusMode ? t('ui.terminal.exitFocusMode') : t('ui.terminal.focusMode')}
        >
          {isFocusMode ? <Minimize2 size={12} /> : <Maximize2 size={12} />}
        </button>
        <button
          type="button"
          className={`${styles.action} ${moreMenu ? styles.actionActive : ''}`}
          onClick={(event) => {
            const rect = event.currentTarget.getBoundingClientRect()
            setMoreMenu({ x: rect.right - 200, y: rect.bottom + 4 })
          }}
          title={t('ui.sidebar.moreActions')}
          aria-label={t('ui.sidebar.moreActions')}
          aria-expanded={moreMenu !== null}
        >
          <MoreHorizontal size={12} />
        </button>
        <button
          type="button"
          className={styles.action}
          onClick={() => minimizePane(projectId, terminal.id)}
          title={t('ui.terminal.minimize')}
          aria-label={t('ui.terminal.minimize')}
        >
          <Minus size={12} />
        </button>
        <button
          type="button"
          className={`${styles.action} ${styles.danger}`}
          onClick={onDelete}
          title={t('ui.sidebar.deleteTerminal')}
          aria-label={t('ui.sidebar.deleteTerminal')}
        >
          <Trash2 size={12} />
        </button>
      </div>
    </div>
  )
}
