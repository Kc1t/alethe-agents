import { useDraggable, useDroppable } from '@dnd-kit/core'
import { Folder, MoreHorizontal, Pause, Plus } from 'lucide-react'

import { useT } from '../../lib/i18n'
import { terminalsHiddenInSidebar } from '../../lib/layout/projectGrids'
import { type SidebarDropEdge } from '../../lib/sidebar/sidebarDrag'
import { type Project, type Terminal } from '../../lib/types'
import { useProjectsStore } from '../../stores/projectsStore'
import { useTerminalsStore } from '../../stores/terminalsStore'
import { useUiStore } from '../../stores/uiStore'
import { Collapse } from '../ui/Collapse'
import { DotmCircular2 } from '../ui/DotmCircular2'
import { useProjectChats } from './projectChatList'
import { ProjectChats } from './ProjectChats'
import { ProjectGrids } from './ProjectGrids'
import styles from './ProjectNode.module.css'
import projectRowsStyles from './ProjectRows.module.css'
import projectSidebarStyles from './ProjectSidebar.module.css'
import { activateOnEnterOrSpace } from './sidebarRowKeys'
import { RowLead } from './SidebarRowLead'
import { TerminalNode } from './TerminalNode'

export type ProjectNodeProps = {
  project: Project
  isActive: boolean
  openPanes: Set<string> | undefined
  onActivate: () => void
  onTerminalClick: (terminal: Terminal) => void
  onTerminalDoubleClick: (terminal: Terminal) => void
  onAddTerminal: () => void
  onProjectMenu: (event: React.MouseEvent) => void
  onTerminalMenu: (terminal: Terminal, event: React.MouseEvent) => void
  dropEdge: SidebarDropEdge | null
}

function ProjectVisual({ project }: { project: Project }) {
  return project.iconUrl ? (
    <img className={projectRowsStyles.projectLogo} src={project.iconUrl} alt="" />
  ) : (
    <Folder size={13} className={projectRowsStyles.projectFolderIcon} aria-hidden />
  )
}

export function ProjectNode({
  project,
  isActive,
  openPanes,
  onActivate,
  onTerminalClick,
  onTerminalDoubleClick,
  onAddTerminal,
  onProjectMenu,
  onTerminalMenu,
  dropEdge,
}: ProjectNodeProps) {
  const t = useT()
  const { setNodeRef: dropRef } = useDroppable({ id: `proj:${project.id}` })
  const draggable = useDraggable({ id: `proj:${project.id}` })
  const toggleCollapsed = useProjectsStore((state) => state.toggleProjectCollapsed)
  const visibleTerminals = project.terminals.filter((terminal) => !terminal.gsdSyncViewer)
  const chats = useProjectChats(project)
  const isEmpty = visibleTerminals.length === 0 && chats.length === 0
  const allDisabled = visibleTerminals.length > 0 && visibleTerminals.every((term) => term.disabled)
  const hiddenTerminals = terminalsHiddenInSidebar(project).filter(
    (terminal) => !terminal.gsdSyncViewer,
  )
  const hiddenWork = useTerminalsStore((state) =>
    hiddenTerminals.some((terminal) =>
      terminal.tabs.some((tab) => tab.ptyId && state.byPtyId[tab.ptyId]?.status === 'working'),
    ),
  )
  const expanded = !project.collapsed
  const focusedTerminalId = useUiStore((state) =>
    state.activeTerminal?.projectId === project.id ? state.activeTerminal.terminalId : undefined,
  )
  const dropClass =
    dropEdge === 'before'
      ? projectSidebarStyles.dropBefore
      : dropEdge === 'after'
        ? projectSidebarStyles.dropAfter
        : dropEdge === 'inside'
          ? projectSidebarStyles.dropInside
          : ''
  const activateRow = () => {
    if (!expanded) toggleCollapsed(project.id)
    onActivate()
  }

  return (
    <div
      ref={draggable.setNodeRef}
      className={`${projectRowsStyles.projectNode} ${draggable.isDragging ? projectSidebarStyles.dragSource : ''} ${
        allDisabled ? projectRowsStyles.projectDisabled : ''
      }`}
      style={{ ['--project-color' as string]: project.color || 'var(--border-strong)' }}
    >
      <div
        ref={dropRef}
        className={`${projectRowsStyles.projectRow} ${isActive ? projectRowsStyles.projectActive : ''} ${
          isEmpty ? projectRowsStyles.projectEmpty : ''
        } ${dropClass}`}
        data-sidebar-row
        onClick={activateRow}
        onKeyDown={activateOnEnterOrSpace(activateRow)}
        onContextMenu={(event) => {
          event.preventDefault()
          event.stopPropagation()
          onProjectMenu(event)
        }}
        {...draggable.attributes}
        {...draggable.listeners}
      >
        <RowLead
          collapsed={!expanded}
          onToggle={isEmpty ? undefined : () => toggleCollapsed(project.id)}
        >
          <ProjectVisual project={project} />
        </RowLead>
        <span className={projectRowsStyles.projectName} title={project.name}>
          <span className={projectRowsStyles.projectNameText}>{project.name}</span>
        </span>
        {allDisabled ? <Pause size={10} className={styles.projectPauseIcon} /> : null}
        <button
          type="button"
          className={projectRowsStyles.projectAddTerminalButton}
          onPointerDown={(event) => event.stopPropagation()}
          onClick={(event) => {
            event.preventDefault()
            event.stopPropagation()
            onAddTerminal()
          }}
          title={t('ui.sidebar.newTerminalHere')}
          aria-label={t('ui.sidebar.newTerminalHere')}
        >
          <Plus size={12} />
        </button>
        <span
          className={`${projectRowsStyles.rowEndSlot} ${hiddenWork ? projectRowsStyles.rowEndSlotActive : ''}`}
        >
          {hiddenWork ? (
            <DotmCircular2
              size={13}
              dotSize={2}
              cellPadding={1}
              speed={1.2}
              bloom
              ariaLabel={t('ui.terminal.working')}
              className={`${projectRowsStyles.terminalLoading} ${projectRowsStyles.rowStatusIndicator}`}
            />
          ) : null}
          <button
            type="button"
            className={`${projectRowsStyles.rowMenuBtn} ${projectRowsStyles.rowEndAction}`}
            onPointerDown={(event) => event.stopPropagation()}
            onClick={(event) => {
              event.stopPropagation()
              onProjectMenu(event)
            }}
            title={t('ui.sidebar.moreActions')}
            aria-label={t('ui.sidebar.moreActions')}
          >
            <MoreHorizontal size={13} />
          </button>
        </span>
      </div>

      <Collapse open={expanded}>
        <div className={projectRowsStyles.terminals}>
          <ProjectGrids project={project} isActive={isActive}>
            {(terminal) => (
              <TerminalNode
                key={terminal.id}
                project={project}
                terminal={terminal}
                selected={openPanes?.has(terminal.id) ?? false}
                focused={focusedTerminalId === terminal.id}
                onClick={() => onTerminalClick(terminal)}
                onDoubleClick={() => onTerminalDoubleClick(terminal)}
                onMenu={(event) => onTerminalMenu(terminal, event)}
              />
            )}
          </ProjectGrids>
          <ProjectChats chats={chats} />
        </div>
      </Collapse>
    </div>
  )
}
