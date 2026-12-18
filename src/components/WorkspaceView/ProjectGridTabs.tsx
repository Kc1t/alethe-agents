import {
  Archive,
  Eye,
  EyeOff,
  Grid2X2,
  LayoutGrid,
  MoreHorizontal,
  Pencil,
  Plus,
  SquareTerminal,
  Trash2,
} from 'lucide-react'
import { type KeyboardEvent, type PointerEvent, useRef, useState } from 'react'

import { useT } from '../../lib/i18n'
import {
  activeProjectGrid,
  DEFAULT_GRID_ID,
  gridTerminals,
  openProjectGrids,
} from '../../lib/layout/projectGrids'
import type { Project } from '../../lib/types'
import { useProjectsStore } from '../../stores/projectsStore'
import { useUiStore } from '../../stores/uiStore'
import { ContextMenu, type MenuItem } from '../ProjectSidebar/ContextMenu'
import { gridTabDropTarget } from './gridTabOrder'
import styles from './ProjectGridTabs.module.css'

type Drag = {
  id: string
  pointerId: number
  startX: number
  moved: boolean
  target?: string | null
}

const DRAG_THRESHOLD = 5

export function ProjectGridTabs({
  project,
  inline = false,
}: {
  project: Project
  inline?: boolean
}) {
  const t = useT()
  const actions = useProjectsStore.getState
  const openModal = useUiStore((state) => state.openModal_)
  const pushToast = useUiStore((state) => state.pushToast)
  const [menu, setMenu] = useState<{ x: number; y: number; items: MenuItem[] } | null>(null)
  const [renaming, setRenaming] = useState<string | null>(null)
  const [drag, setDrag] = useState<Drag | null>(null)
  const tabRefs = useRef(new Map<string, HTMLButtonElement>())
  const suppressClick = useRef(false)
  const activeId = activeProjectGrid(project).id
  const open = openProjectGrids(project)
  const grids = open.filter((grid) => !grid.tabHidden || grid.id === activeId)
  const hasHidden = open.some((grid) => grid.tabHidden)
  const count = (gridId: string) =>
    gridTerminals(project, gridId).filter((terminal) => !terminal.gsdSyncViewer).length

  const show = (gridId: string) => actions().showProjectGrid(project.id, gridId)
  const createGrid = () => openModal('projectGrid', { projectId: project.id, action: 'create' })
  const newTerminal = (gridId: string) => {
    show(gridId)
    openModal('newTerminal', { projectId: project.id, gridId })
  }
  const commitRename = (gridId: string, name: string) => {
    setRenaming(null)
    const current = open.find((grid) => grid.id === gridId)?.name
    if (name.trim() === current) return
    if (!actions().renameProjectGrid(project.id, gridId, name))
      pushToast({ title: t('projectGrid.rename'), body: t('projectGrid.invalidName') })
  }

  const gridItems = (gridId: string): MenuItem[] =>
    gridId === DEFAULT_GRID_ID
      ? []
      : [
          {
            kind: 'item',
            label: t('projectGrid.rename'),
            icon: <Pencil size={13} />,
            onClick: () => setRenaming(gridId),
          },
          {
            kind: 'item',
            label: t('projectGrid.hideTab'),
            icon: <EyeOff size={13} />,
            onClick: () => actions().setProjectGridTabHidden(project.id, gridId, true),
          },
          {
            kind: 'item',
            label: t('projectGrid.archive'),
            icon: <Archive size={13} />,
            onClick: () => actions().archiveProjectGrid(project.id, gridId),
          },
        ]
  const tabMenu = (gridId: string): MenuItem[] => {
    const items: MenuItem[] = [
      {
        kind: 'item',
        label: t('projectGrid.newTerminalHere'),
        icon: <Plus size={13} />,
        onClick: () => newTerminal(gridId),
      },
    ]
    if (gridId === DEFAULT_GRID_ID) return items
    return [
      ...items,
      { kind: 'separator' },
      ...gridItems(gridId),
      { kind: 'separator' },
      {
        kind: 'item',
        label: t('projectGrid.delete'),
        icon: <Trash2 size={13} />,
        danger: true,
        onClick: () =>
          openModal('projectGrid', { projectId: project.id, gridId, action: 'delete' }),
      },
    ]
  }
  const barMenu = (): MenuItem[] => {
    const items: MenuItem[] = []
    if (activeId !== DEFAULT_GRID_ID) items.push(...gridItems(activeId), { kind: 'separator' })
    items.push(
      {
        kind: 'item',
        label: t('projectGrid.create'),
        icon: <Grid2X2 size={13} />,
        onClick: createGrid,
      },
      {
        kind: 'item',
        label: t('projectGrid.newTerminalHere'),
        icon: <Plus size={13} />,
        onClick: () => newTerminal(activeId),
      },
    )
    if (project.grids?.length)
      items.push(
        { kind: 'separator' },
        {
          kind: 'item',
          label: t('projectGrid.manage'),
          icon: <Archive size={13} />,
          onClick: () => openModal('projectGridManager', { projectId: project.id }),
        },
      )
    if (hasHidden)
      items.push({
        kind: 'item',
        label: t('projectGrid.showHiddenTabs'),
        icon: <Eye size={13} />,
        onClick: () => actions().showHiddenProjectGridTabs(project.id),
      })
    items.push(
      { kind: 'separator' },
      {
        kind: 'item',
        label: t('projectGrid.tabsOff'),
        icon: <LayoutGrid size={13} />,
        onClick: () => actions().setProjectGridTabs(project.id, false),
      },
    )
    return items
  }
  const openMenu = (x: number, y: number, items: MenuItem[]) => setMenu({ x, y, items })

  const onPointerDown = (event: PointerEvent<HTMLButtonElement>, gridId: string) => {
    if (event.button !== 0 || gridId === DEFAULT_GRID_ID || renaming) return
    setDrag({ id: gridId, pointerId: event.pointerId, startX: event.clientX, moved: false })
  }
  const onPointerMove = (event: PointerEvent<HTMLButtonElement>) => {
    if (!drag || event.pointerId !== drag.pointerId) return
    if (!drag.moved && Math.abs(event.clientX - drag.startX) < DRAG_THRESHOLD) return
    if (!drag.moved) event.currentTarget.setPointerCapture(event.pointerId)
    const bounds = grids
      .filter((grid) => grid.id !== DEFAULT_GRID_ID)
      .flatMap((grid) => {
        const rect = tabRefs.current.get(grid.id)?.getBoundingClientRect()
        return rect ? [{ id: grid.id, left: rect.left, right: rect.right }] : []
      })
    setDrag({ ...drag, moved: true, target: gridTabDropTarget(bounds, drag.id, event.clientX) })
  }
  const onPointerUp = () => {
    suppressClick.current = Boolean(drag?.moved)
    if (drag?.moved && drag.target !== undefined)
      actions().moveProjectGrid(project.id, drag.id, drag.target)
    setDrag(null)
  }
  const onTabsKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
    const ids = [DEFAULT_GRID_ID, ...grids.map((grid) => grid.id)]
    const index = ids.indexOf(activeId)
    const next = ids[(index + (event.key === 'ArrowRight' ? 1 : ids.length - 1)) % ids.length]
    event.preventDefault()
    show(next)
    tabRefs.current.get(next)?.focus()
  }

  const tab = (gridId: string, name: string) => {
    const active = gridId === activeId
    const named = gridId !== DEFAULT_GRID_ID
    const dropBefore = drag?.moved && drag.target === gridId
    return (
      <button
        key={gridId}
        ref={(node) => {
          if (node) tabRefs.current.set(gridId, node)
          else tabRefs.current.delete(gridId)
        }}
        type="button"
        role="tab"
        aria-selected={active}
        tabIndex={active ? 0 : -1}
        className={`${styles.tab} ${active ? styles.tabActive : ''} ${
          drag?.moved && drag.id === gridId ? styles.tabDragging : ''
        } ${dropBefore ? styles.dropBefore : ''}`}
        title={named ? t('projectGrid.tabHint') : undefined}
        onClick={() => {
          if (!suppressClick.current) show(gridId)
          suppressClick.current = false
        }}
        onDoubleClick={() => {
          if (named) setRenaming(gridId)
        }}
        onContextMenu={(event) => {
          event.preventDefault()
          event.stopPropagation()
          openMenu(event.clientX, event.clientY, tabMenu(gridId))
        }}
        onPointerDown={(event) => onPointerDown(event, gridId)}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={() => setDrag(null)}
      >
        {named ? <Grid2X2 size={12} /> : <SquareTerminal size={12} />}
        {renaming === gridId ? (
          <input
            className={styles.rename}
            defaultValue={name}
            size={Math.max(4, name.length)}
            autoFocus
            onFocus={(event) => event.currentTarget.select()}
            onClick={(event) => event.stopPropagation()}
            onDoubleClick={(event) => event.stopPropagation()}
            onPointerDown={(event) => event.stopPropagation()}
            onKeyDown={(event) => {
              event.stopPropagation()
              if (event.key === 'Enter') commitRename(gridId, event.currentTarget.value)
              if (event.key === 'Escape') setRenaming(null)
            }}
            onBlur={(event) => commitRename(gridId, event.currentTarget.value)}
          />
        ) : (
          <span className={styles.name}>{name}</span>
        )}
        <span className={styles.count}>{count(gridId)}</span>
      </button>
    )
  }

  return (
    <div
      className={`${styles.bar} ${inline ? styles.inline : ''}`}
      onContextMenu={(event) => {
        event.preventDefault()
        openMenu(event.clientX, event.clientY, barMenu())
      }}
    >
      <div
        className={styles.tabs}
        role="tablist"
        aria-label={t('projectGrid.tabs')}
        onKeyDown={onTabsKeyDown}
      >
        {tab(DEFAULT_GRID_ID, t('projectGrid.default'))}
        {grids.map((grid) => tab(grid.id, grid.name))}
        <button
          type="button"
          className={`${styles.iconBtn} ${open.length ? '' : styles.labeled}`}
          onClick={createGrid}
          title={t('projectGrid.create')}
          aria-label={t('projectGrid.create')}
        >
          <Plus size={12} />
          {open.length ? null : <span>{t('projectGrid.newGrid')}</span>}
        </button>
      </div>
      <div className={styles.end}>
        <button
          type="button"
          className={`${styles.iconBtn} ${styles.options} ${menu ? styles.optionsOpen : ''}`}
          onClick={(event) => {
            const rect = event.currentTarget.getBoundingClientRect()
            openMenu(rect.right - 200, rect.bottom + 4, barMenu())
          }}
          title={t('projectGrid.options')}
          aria-label={t('projectGrid.options')}
        >
          <MoreHorizontal size={13} />
        </button>
        <button
          type="button"
          className={`${styles.iconBtn} ${styles.toggleOn}`}
          onClick={() => actions().setProjectGridTabs(project.id, false)}
          title={t('projectGrid.tabsOff')}
          aria-label={t('projectGrid.tabsOff')}
          aria-pressed
        >
          <LayoutGrid size={13} />
        </button>
      </div>
      {menu && <ContextMenu {...menu} onClose={() => setMenu(null)} />}
    </div>
  )
}
