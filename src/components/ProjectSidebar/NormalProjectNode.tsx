import { useDraggable, useDroppable } from '@dnd-kit/core'
import { Folder, MoreHorizontal, Network, Pause, Plus } from 'lucide-react'

import { useT } from '../../lib/i18n'
import { terminalsHiddenInSidebar } from '../../lib/layout/projectGrids'
import { type SidebarDropEdge } from '../../lib/sidebar/sidebarDrag'
import { type Project, type Terminal } from '../../lib/types'
import { useTerminalsStore } from '../../stores/terminalsStore'
import { useUiStore } from '../../stores/uiStore'
import { Collapse } from '../ui/Collapse'
import { DotmCircular2 } from '../ui/DotmCircular2'
import styles from './NormalProjectNode.module.css'
import normalProjectSidebarStyles from './NormalProjectSidebar.module.css'
import { NormalTerminalNode } from './NormalTerminalNode'
import { useProjectChats } from './projectChatList'
import { ProjectChats } from './ProjectChats'
import { ProjectGrids } from './ProjectGrids'
import { activateOnEnterOrSpace } from './sidebarRowKeys'
import { RowLead } from './SidebarRowLead'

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
      ? normalProjectSidebarStyles.dropBefore
      : dropEdge === 'after'
        ? normalProjectSidebarStyles.dropAfter
        : dropEdge === 'inside'
          ? normalProjectSidebarStyles.dropInside
          : ''

  const visibleTerminals = project.terminals.filter((term) => !term.gsdSyncViewer)
  const chats = useProjectChats(project)
  const isEmpty = visibleTerminals.length === 0 && chats.length === 0

  const allDisabled = visibleTerminals.length > 0 && visibleTerminals.every((term) => term.disabled)
  const hiddenTerminals = terminalsHiddenInSidebar(project).filter((term) => !term.gsdSyncViewer)
  const hiddenWork = useTerminalsStore((state) =>
    hiddenTerminals.some((term) =>
      term.tabs.some((tab) => tab.ptyId && state.byPtyId[tab.ptyId]?.status === 'working'),
    ),
  )
  const focusedTerminalId = useUiStore((s) =>
    s.activeTerminal?.projectId === project.id ? s.activeTerminal?.terminalId : undefined,
  )

  return (
    <div
      className={`${normalProjectSidebarStyles.projectNode} ${allDisabled ? normalProjectSidebarStyles.projectDisabled : ''}`}
    >
      <div
        ref={setRowRefs}
        className={`${normalProjectSidebarStyles.projectRow} ${isActive ? normalProjectSidebarStyles.projectRowActive : ''} ${
          isEmpty ? normalProjectSidebarStyles.projectEmpty : ''
        } ${isDragging ? normalProjectSidebarStyles.dragSource : ''} ${dropClass}`}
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
            <img src={project.iconUrl} alt="" className={normalProjectSidebarStyles.projectIcon} />
          ) : (
            <Folder
              size={16}
              className={normalProjectSidebarStyles.projectFolderIcon}
              style={project.color ? { color: project.color } : undefined}
            />
          )}
        </RowLead>
        <span className={normalProjectSidebarStyles.projectName} title={project.name}>
          {project.name}
        </span>
        {project.mode === 'agentSandbox' ? (
          <Network size={12} className={styles.agentProjectIcon} />
        ) : null}
        {allDisabled ? <Pause size={11} className={styles.projectPauseIcon} /> : null}
        <button
          type="button"
          className={normalProjectSidebarStyles.rowHoverBtn}
          onClick={(e) => {
            e.stopPropagation()
            onAddTerminal()
          }}
          title={t('ui.sidebar.newTerminal')}
          aria-label={t('ui.sidebar.newTerminal')}
        >
          <Plus size={15} />
        </button>
        <span
          className={`${normalProjectSidebarStyles.rowEndSlot} ${hiddenWork ? normalProjectSidebarStyles.rowEndSlotActive : ''}`}
        >
          {hiddenWork ? (
            <DotmCircular2
              size={14}
              dotSize={2}
              cellPadding={1}
              speed={1.2}
              bloom
              ariaLabel={t('ui.terminal.working')}
              className={`${normalProjectSidebarStyles.rosterLoading} ${normalProjectSidebarStyles.rowStatusIndicator}`}
            />
          ) : null}
          <button
            type="button"
            className={`${normalProjectSidebarStyles.rowHoverBtn} ${normalProjectSidebarStyles.rowEndAction}`}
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
        <ProjectChats chats={chats} />
      </Collapse>
    </div>
  )
}
