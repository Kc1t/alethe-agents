import { useDraggable, useDroppable } from '@dnd-kit/core'
import { Layers, MoreHorizontal, Pause, Plus } from 'lucide-react'

import { useT } from '../../lib/i18n'
import { type SidebarDragKind, type SidebarDropEdge } from '../../lib/sidebar/sidebarDrag'
import { type Group, type Project } from '../../lib/types'
import { Collapse } from '../ui/Collapse'
import styles from './GroupNode.module.css'
import projectSidebarStyles from './ProjectSidebar.module.css'
import { activateOnEnterOrSpace } from './sidebarRowKeys'
import { RowLead } from './SidebarRowLead'

export type GroupNodeProps = {
  group: Group
  projects: Project[]
  childGroups: Group[]
  renderProject: (p: Project) => React.ReactNode
  renderChildGroup: (g: Group) => React.ReactNode
  onMenu: (e: React.MouseEvent) => void
  onAddProject: () => void
  onToggle: () => void
  dragKind: SidebarDragKind | null
  reorderEdge: SidebarDropEdge | null
  dropInside: boolean
}

export function GroupNode({
  group,
  projects,
  childGroups,
  renderProject,
  renderChildGroup,
  onMenu,
  onAddProject,
  onToggle,
  dragKind,
  reorderEdge,
  dropInside,
}: GroupNodeProps) {
  const t = useT()
  const headerDropZone = useDroppable({
    id: `grp:${group.id}`,
    disabled: dragKind !== 'group' && dragKind !== 'project',
    data: { collapsed: group.collapsed },
  })
  const bodyDropZone = useDroppable({
    id: dragKind === 'group' ? `group:${group.id}` : `group-body:${group.id}`,
    // Projects drop into the body too, so an empty group takes one anywhere in its area.
    disabled: (dragKind !== 'group' && dragKind !== 'project') || group.collapsed,
  })
  const draggable = useDraggable({ id: `grp:${group.id}` })
  const isDragging = draggable.isDragging
  const setCollapsedRefs = (node: HTMLDivElement | null) => {
    headerDropZone.setNodeRef(node)
    draggable.setNodeRef(node)
  }
  const reorderClass =
    reorderEdge === 'before'
      ? projectSidebarStyles.dropBefore
      : reorderEdge === 'after'
        ? projectSidebarStyles.dropAfter
        : ''

  // The group row only controls disclosure; workspace actions remain explicit.
  const onTagClick = (e: React.MouseEvent) => {
    const tgt = e.target as HTMLElement
    if (tgt.closest('button')) return
    onToggle()
  }

  return (
    <div
      ref={draggable.setNodeRef}
      className={`${projectSidebarStyles.groupBox} ${isDragging ? projectSidebarStyles.dragSource : ''} ${group.suspended ? projectSidebarStyles.groupSuspended : ''}`}
      onContextMenu={(e) => {
        e.preventDefault()
        onMenu(e)
      }}
    >
      <div
        ref={group.collapsed ? setCollapsedRefs : headerDropZone.setNodeRef}
        className={`${projectSidebarStyles.groupTag} ${reorderClass} ${
          dropInside && (group.collapsed || dragKind === 'project')
            ? projectSidebarStyles.dropInside
            : ''
        }`}
        data-sidebar-row
        onClick={onTagClick}
        onKeyDown={activateOnEnterOrSpace(onToggle)}
        title={
          group.suspended
            ? t('ui.sidebar.groupSuspendedHint')
            : t('ui.sidebar.openAllGroupProjects')
        }
        {...draggable.attributes}
        {...draggable.listeners}
      >
        <RowLead collapsed={group.collapsed} onToggle={onToggle}>
          <Layers size={14} />
        </RowLead>
        <span className={projectSidebarStyles.groupTagName}>{group.name}</span>
        {group.suspended && <Pause size={10} className={styles.groupSuspendedIcon} />}
        <button
          type="button"
          className={projectSidebarStyles.groupActionButton}
          onClick={(e) => {
            e.stopPropagation()
            onAddProject()
          }}
          title={t('ui.sidebar.newProjectInGroup')}
          aria-label={t('ui.sidebar.newProjectInGroup')}
        >
          <Plus size={14} />
        </button>
        <button
          type="button"
          className={projectSidebarStyles.groupActionButton}
          onClick={(e) => {
            e.stopPropagation()
            onMenu(e)
          }}
          title={t('ui.sidebar.moreActions')}
          aria-label={t('ui.sidebar.moreActions')}
        >
          <MoreHorizontal size={14} />
        </button>
      </div>
      <Collapse open={!group.collapsed}>
        <div
          ref={bodyDropZone.setNodeRef}
          className={`${projectSidebarStyles.groupBody} ${dropInside && (dragKind === 'group' || dragKind === 'project') ? projectSidebarStyles.dropInside : ''}`}
        >
          {childGroups.map((cg) => renderChildGroup(cg))}
          {projects.length === 0 && childGroups.length === 0 ? (
            <div className={styles.groupEmpty}>{t('ui.sidebar.groupEmpty')}</div>
          ) : (
            projects.map((p) => renderProject(p))
          )}
        </div>
      </Collapse>
    </div>
  )
}
