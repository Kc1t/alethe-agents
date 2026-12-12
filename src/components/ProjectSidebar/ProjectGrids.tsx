import { useDroppable } from '@dnd-kit/core'
import { Archive, ChevronDown, Folder, FolderOpen, MoreHorizontal, Plus } from 'lucide-react'
import { type ReactNode, useState } from 'react'

import { useT } from '../../lib/i18n'
import {
  activeProjectGrid,
  archivedProjectGrids,
  DEFAULT_GRID_ID,
  gridTerminals,
  hasCustomProjectGrids,
  openProjectGrids,
  projectGrids,
} from '../../lib/projectGrids'
import type { Project, ProjectGrid, Terminal } from '../../lib/types'
import { useProjectsStore } from '../../stores/projectsStore'
import { useUiStore } from '../../stores/uiStore'
import { Collapse } from '../ui/Collapse'
import { ContextMenu, type MenuItem } from './ContextMenu'
import styles from './ProjectGrids.module.css'

export function ProjectGrids({
  project,
  isActive,
  children,
}: {
  project: Project
  isActive: boolean
  children: (terminal: Terminal) => ReactNode
}) {
  const t = useT()
  const openGrid = useProjectsStore((state) => state.openProjectGrid)
  const toggleCollapsed = useProjectsStore((state) => state.toggleProjectGridCollapsed)
  const archiveGrid = useProjectsStore((state) => state.archiveProjectGrid)
  const openModal = useUiStore((state) => state.openModal_)
  const setActiveView = useUiStore((state) => state.setActiveView)
  const [menu, setMenu] = useState<{ x: number; y: number; items: MenuItem[] } | null>(null)
  const visible = (terminals: Terminal[]) => terminals.filter((term) => !term.gsdSyncViewer)
  if (project.mode === 'agentSandbox' || !hasCustomProjectGrids(project))
    return <>{visible(project.terminals).map(children)}</>
  const activate = (gridId: string) => {
    openGrid(project.id, gridId)
    setActiveView('workspace')
  }
  const addTerminal = (gridId: string) => {
    activate(gridId)
    openModal('newTerminal', { projectId: project.id, gridId })
  }
  const gridName = (grid: ProjectGrid) =>
    grid.id === DEFAULT_GRID_ID ? t('projectGrid.default') : grid.name
  const activeId = activeProjectGrid(project).id
  const sections = project.gridTabs
    ? projectGrids(project).filter((grid) => !grid.archived)
    : openProjectGrids(project)
  const archived = archivedProjectGrids(project)

  const showMenu = (event: React.MouseEvent, grid: ProjectGrid) => {
    event.preventDefault()
    event.stopPropagation()
    const items: MenuItem[] = [
      {
        kind: 'item',
        label: t('projectGrid.create'),
        onClick: () => openModal('projectGrid', { projectId: project.id, action: 'create' }),
      },
      {
        kind: 'item',
        label: t('ui.sidebar.newTerminalHere'),
        onClick: () => addTerminal(grid.id),
      },
      {
        kind: 'item',
        label: t('ui.sidebar.designLayout'),
        onClick: () => {
          activate(grid.id)
          openModal('layoutDesigner', { kind: 'project', id: project.id })
        },
      },
    ]
    if (grid.id !== DEFAULT_GRID_ID)
      items.push(
        {
          kind: 'item',
          label: t('projectGrid.rename'),
          onClick: () =>
            openModal('projectGrid', { projectId: project.id, gridId: grid.id, action: 'rename' }),
        },
        {
          kind: 'item',
          label: t('projectGrid.archive'),
          onClick: () => archiveGrid(project.id, grid.id),
        },
        {
          kind: 'item',
          label: t('projectGrid.delete'),
          danger: true,
          onClick: () =>
            openModal('projectGrid', { projectId: project.id, gridId: grid.id, action: 'delete' }),
        },
      )
    setMenu({ x: event.clientX, y: event.clientY, items })
  }

  return (
    <div className={styles.grids}>
      {project.gridTabs ? null : visible(gridTerminals(project, DEFAULT_GRID_ID)).map(children)}
      {sections.map((grid) => {
        const name = gridName(grid)
        const terminals = visible(gridTerminals(project, grid.id))
        return (
          <GridDropZone key={grid.id} id={`pgrid:${project.id}:${grid.id}`}>
            <div
              className={`${styles.row} ${isActive && activeId === grid.id ? styles.active : ''}`}
              onContextMenu={(event) => showMenu(event, grid)}
            >
              <button
                type="button"
                className={styles.iconButton}
                onClick={() => toggleCollapsed(project.id, grid.id)}
                aria-label={grid.collapsed ? t('ui.sidebar.expand') : t('ui.sidebar.collapse')}
                aria-expanded={!grid.collapsed}
              >
                <ChevronDown size={12} className={grid.collapsed ? styles.closed : ''} />
              </button>
              <button
                type="button"
                className={styles.name}
                onClick={() => activate(grid.id)}
                title={name}
              >
                {grid.collapsed ? <Folder size={12} /> : <FolderOpen size={12} />}
                <span>{name}</span>
                <span className={styles.count}>{terminals.length}</span>
              </button>
              <button
                type="button"
                className={styles.iconButton}
                onClick={() => addTerminal(grid.id)}
                aria-label={t('ui.sidebar.newTerminalHere')}
              >
                <Plus size={12} />
              </button>
              <button
                type="button"
                className={styles.iconButton}
                onClick={(event) => showMenu(event, grid)}
                aria-label={t('ui.sidebar.moreActions')}
              >
                <MoreHorizontal size={12} />
              </button>
            </div>
            <Collapse open={!grid.collapsed}>
              <div className={styles.terminals}>{terminals.map(children)}</div>
            </Collapse>
          </GridDropZone>
        )
      })}
      {archived.length ? (
        <div className={styles.archived}>
          <span className={styles.archivedLabel}>
            <Archive size={11} />
            {t('projectGrid.archived')}
          </span>
          {archived.map((grid) => (
            <button
              key={grid.id}
              type="button"
              className={`${styles.row} ${styles.archivedRow}`}
              onClick={() => activate(grid.id)}
              title={t('projectGrid.restore')}
            >
              <Folder size={12} />
              <span className={styles.archivedName}>{grid.name}</span>
              <span className={styles.count}>
                {visible(gridTerminals(project, grid.id)).length}
              </span>
            </button>
          ))}
        </div>
      ) : null}
      {menu && <ContextMenu {...menu} onClose={() => setMenu(null)} />}
    </div>
  )
}

function GridDropZone({ id, children }: { id: string; children: ReactNode }) {
  const { setNodeRef, isOver } = useDroppable({ id })
  return (
    <div ref={setNodeRef} className={isOver ? styles.dropTarget : undefined}>
      {children}
    </div>
  )
}
