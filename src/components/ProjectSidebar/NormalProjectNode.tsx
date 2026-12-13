import { useDraggable, useDroppable } from '@dnd-kit/core'
import { Folder, MoreHorizontal, Network, Pause, Plus } from 'lucide-react'

import { useT } from '../../lib/i18n'
import { type SidebarDropEdge } from '../../lib/sidebarDrag'
import { type Project, type Terminal } from '../../lib/types'
import { useTerminalsStore } from '../../stores/terminalsStore'
import { useUiStore } from '../../stores/uiStore'
import { Collapse } from '../ui/Collapse'
import { DotmCircular2 } from '../ui/dotm-circular-2'
import styles from './NormalProjectSidebar.module.css'
import { NormalTerminalNode } from './NormalTerminalNode'
import { ProjectGrids } from './ProjectGrids'
import { activateOnEnterOrSpace } from './sidebarRowKeys'
import { RowCount, RowLead } from './SidebarRowLead'

export type NormalProjectNodeProps = {
  project: Project
  isActive: boolean
  openPanes: Set<string> | undefined
  onActivate: () => void
  onToggleCollapsed: () => void
  onTerminalClick: (t: Terminal) => void
  onTerminalDoubleClick: (t: Terminal) => void
  onProjectMenu: (e: React.MouseEvent) => void
  onTerminalMenu: (t: Terminal, e: React.MouseEvent) => void
  onAddTerminal: () => void
  onQuickOpen: () => void
  onToggleDisabled: () => void
  dropEdge: SidebarDropEdge | null
}

export function NormalProjectNode({
  project,
  isActive,
  openPanes,
  onActivate,
  onToggleCollapsed,
  onTerminalClick,
  onTerminalDoubleClick,
  onProjectMenu,
  onTerminalMenu,
  onAddTerminal,
  dropEdge,
}: NormalProjectNodeProps) {
  const t = useT()
  const { setNodeRef: dropRef } = useDroppable({ id: `proj:${project.id}` })
  const draggable = useDraggable({ id: `proj:${project.id}` })
  const isDragging = draggable.isDragging
  const setRowRefs = (node: HTMLDivElement | null) => {
    dropRef(node)
    draggable.setNodeRef(node)
  }
  const dropClass =
    dropEdge === 'before'
      ? styles.dropBefore
      : dropEdge === 'after'
        ? styles.dropAfter
        : dropEdge === 'inside'
          ? styles.dropInside
          : ''

  const visibleTerminals = project.terminals.filter((term) => !term.gsdSyncViewer)
  const isEmpty = visibleTerminals.length === 0

  const allDisabled = visibleTerminals.length > 0 && visibleTerminals.every((term) => term.disabled)
  const runningCount = useTerminalsStore((state) =>
    visibleTerminals.reduce(
      (n, term) =>
        n +
        (term.tabs.some((tab) => tab.ptyId && state.byPtyId[tab.ptyId]?.status === 'working')
          ? 1
          : 0),
      0,
    ),
  )
  const focusedTerminalId = useUiStore((s) =>
    s.activeTerminal?.projectId === project.id ? s.activeTerminal?.terminalId : undefined,
  )

  return (
    <div className={`${styles.projectNode} ${allDisabled ? styles.projectDisabled : ''}`}>
      <div
        ref={setRowRefs}
        className={`${styles.projectRow} ${isActive ? styles.projectRowActive : ''} ${
          isEmpty ? styles.projectEmpty : ''
        } ${isDragging ? styles.dragSource : ''} ${dropClass}`}
        data-sidebar-row
        onClick={onActivate}
        onKeyDown={activateOnEnterOrSpace(onActivate)}
        onContextMenu={(e) => {
          e.preventDefault()
          e.stopPropagation()
          onProjectMenu(e)
        }}
        {...draggable.attributes}
        {...draggable.listeners}
      >
        <RowLead collapsed={project.collapsed} onToggle={isEmpty ? undefined : onToggleCollapsed}>
          {project.iconUrl ? (
            <img src={project.iconUrl} alt="" className={styles.projectIcon} />
          ) : (
            <Folder
              size={16}
              className={styles.projectFolderIcon}
              style={project.color ? { color: project.color } : undefined}
            />
          )}
        </RowLead>
        <span className={styles.projectName} title={project.name}>
          {project.name}
        </span>
        {project.mode === 'agentSandbox' ? (
          <Network size={12} className={styles.agentProjectIcon} />
        ) : null}
        {allDisabled ? <Pause size={11} className={styles.projectPauseIcon} /> : null}
        {project.collapsed && !isEmpty ? <RowCount count={visibleTerminals.length} /> : null}
        <button
          type="button"
          className={styles.rowHoverBtn}
          onClick={(e) => {
            e.stopPropagation()
            onAddTerminal()
          }}
          title={t('ui.sidebar.newTerminal')}
          aria-label={t('ui.sidebar.newTerminal')}
        >
          <Plus size={15} />
        </button>
        <span className={`${styles.rowEndSlot} ${runningCount > 0 ? styles.rowEndSlotActive : ''}`}>
          {runningCount > 0 ? (
            <DotmCircular2
              size={14}
              dotSize={2}
              cellPadding={1}
              speed={1.2}
              bloom
              ariaLabel={t('ui.terminal.working')}
              className={`${styles.rosterLoading} ${styles.rowStatusIndicator}`}
            />
          ) : null}
          <button
            type="button"
            className={`${styles.rowHoverBtn} ${styles.rowEndAction}`}
            onClick={(e) => {
              e.stopPropagation()
              onProjectMenu(e)
            }}
            title={t('ui.sidebar.moreActions')}
            aria-label={t('ui.sidebar.moreActions')}
          >
            <MoreHorizontal size={14} />
          </button>
        </span>
      </div>

      <Collapse open={!project.collapsed}>
        <ProjectGrids project={project} isActive={isActive}>
          {(term) => (
            <NormalTerminalNode
              key={term.id}
              project={project}
              terminal={term}
              selected={openPanes?.has(term.id) ?? false}
              focused={focusedTerminalId === term.id}
              onClick={() => onTerminalClick(term)}
              onDoubleClick={() => onTerminalDoubleClick(term)}
              onMenu={(e) => onTerminalMenu(term, e)}
            />
          )}
        </ProjectGrids>
      </Collapse>
    </div>
  )
}
