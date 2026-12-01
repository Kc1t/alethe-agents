import { useDroppable } from '@dnd-kit/core'
import { Ungroup } from 'lucide-react'
import { type RefObject, Suspense, useLayoutEffect, useRef, useState } from 'react'
import { Panel, Separator } from 'react-resizable-panels'

import {
  autoGridLayout,
  cellStyle,
  freeCells,
  gridContainerStyle,
  reconcileGridLayout,
} from '../../lib/gridLayout'
import { useT } from '../../lib/i18n'
import { paneContributions, useContributions } from '../../lib/plugins'
import type { GridLayout, LayoutMode, PaneGroup, Terminal } from '../../lib/types'
import {
  type FrameSize,
  paneCellId,
  workerColumns,
  workersOnScreenLayout,
} from '../../lib/workersOnScreen'
import { useProjectsStore } from '../../stores/projectsStore'
import { GridCellHandles } from '../GridCellHandles'
import { registerCorePanes, TERMINAL_PANE_ID } from './corePanes'
import { PersistentPanelGroup as Group } from './PersistentPanelGroup'
import styles from './WorkspaceView.module.css'

registerCorePanes()

const EMPTY_PANE_GROUPS: { id: string; paneIds: string[] }[] = []

function Pane({
  projectId,
  terminal,
  paneDragEnabled = true,
  grouped = false,
}: {
  projectId: string
  terminal: Terminal
  paneDragEnabled?: boolean
  grouped?: boolean
}) {
  const project = useProjectsStore((s) => s.projects.find((p) => p.id === projectId))
  useContributions(paneContributions)
  const group = !grouped
    ? project?.paneGroups?.find((candidate) => candidate.paneIds[0] === terminal.id)
    : undefined
  if (group) return <PaneGroupView projectId={projectId} group={group} />

  const kind = terminal.kind ?? TERMINAL_PANE_ID
  const contribution = paneContributions.get(kind)
  // A pane whose provider is gone must not silently become a terminal — that
  // would be a different thing entirely, wired to the same cwd.
  if (!contribution) {
    return <UnavailablePane kind={kind} />
  }

  const Component = contribution.component
  const pane = (
    <Component projectId={projectId} terminal={terminal} paneDragEnabled={paneDragEnabled} />
  )
  return contribution.fallback ? <Suspense fallback={contribution.fallback}>{pane}</Suspense> : pane
}

function UnavailablePane({ kind }: { kind: string }) {
  const t = useT()
  return <div className={styles.paneLoading}>{t('ws.paneUnavailable', { kind })}</div>
}

function PaneGroupView({ projectId, group }: { projectId: string; group: PaneGroup }) {
  const t = useT()
  const ungroupPanes = useProjectsStore((s) => s.ungroupPanes)
  const project = useProjectsStore((s) => s.projects.find((p) => p.id === projectId))
  const terminals = group.paneIds
    .map((id) => project?.terminals.find((terminal) => terminal.id === id))
    .filter((terminal): terminal is Terminal => Boolean(terminal))
  if (group.kind === 'orchestration') {
    return (
      <div className={`${styles.paneGroupBodyVertical} ${styles.paneGroupFlat}`}>
        {terminals.map((terminal) => (
          <div key={terminal.id} className={styles.paneGroupItem}>
            <Pane projectId={projectId} terminal={terminal} grouped />
          </div>
        ))}
      </div>
    )
  }
  return (
    <section className={styles.paneGroup}>
      <header className={styles.paneGroupHeader}>
        <span>{t('ws.paneGroup.title')}</span>
        <button
          type="button"
          className={styles.paneGroupAction}
          title={t('ws.paneGroup.ungroup')}
          aria-label={t('ws.paneGroup.ungroup')}
          onPointerDown={(event) => event.stopPropagation()}
          onClick={() => ungroupPanes(projectId, group.id)}
        >
          <Ungroup size={14} />
        </button>
      </header>
      <div className={styles.paneGroupBody}>
        {terminals.map((terminal) => (
          <div key={terminal.id} className={styles.paneGroupItem}>
            <Pane projectId={projectId} terminal={terminal} grouped />
          </div>
        ))}
      </div>
    </section>
  )
}

export type PaneAreaProps = {
  projectId: string
  gridId?: string

  idPrefix: string
  terminals: Terminal[]
  layoutMode: LayoutMode
}

export function PaneArea({ projectId, gridId, idPrefix, terminals, layoutMode }: PaneAreaProps) {
  const groups = useProjectsStore(
    (s) => s.projects.find((p) => p.id === projectId)?.paneGroups ?? EMPTY_PANE_GROUPS,
  )
  if (gridId && gridId !== 'default') idPrefix = `${idPrefix}-grid-${gridId}`
  if (terminals.length === 0) return null
  const groupedIds = new Set(groups.flatMap((group) => group.paneIds.slice(1)))
  const visibleTerminals = terminals.filter((terminal) => !groupedIds.has(terminal.id))
  if (visibleTerminals.length === 1) {
    return (
      <div className={styles.singlePane}>
        <Pane projectId={projectId} terminal={visibleTerminals[0]} paneDragEnabled={false} />
      </div>
    )
  }
  if (visibleTerminals.some((terminal) => terminal.kind === 'worker'))
    return <WorkersLayout projectId={projectId} groups={groups} terminals={visibleTerminals} />
  if (layoutMode === 'grid')
    return (
      <GridLayoutComponent projectId={projectId} gridId={gridId} terminals={visibleTerminals} />
    )
  if (layoutMode === 'spotlight')
    return (
      <SpotlightLayout projectId={projectId} idPrefix={idPrefix} terminals={visibleTerminals} />
    )
  if (layoutMode === 'sidebar')
    return <SidebarLayout projectId={projectId} idPrefix={idPrefix} terminals={visibleTerminals} />
  return <AutoLayout projectId={projectId} idPrefix={idPrefix} terminals={visibleTerminals} />
}

function GridLayoutComponent({
  projectId,
  gridId,
  terminals,
}: {
  projectId: string
  gridId?: string
  terminals: Terminal[]
}) {
  const project = useProjectsStore((s) => s.projects.find((p) => p.id === projectId))
  const setProjectGridLayout = useProjectsStore((s) => s.setProjectGridLayout)
  const layout: GridLayout | undefined = gridId
    ? project?.grids?.find((grid) => grid.id === gridId)?.gridLayout
    : project?.gridLayout
  const ids = terminals.map((t) => t.id)
  const reconciled = layout ? reconcileGridLayout(layout, ids) : autoGridLayout(ids, 2)
  return (
    <div style={gridContainerStyle(reconciled)}>
      {freeCells(reconciled, ids).map((slot) => (
        <EmptyGridSlot
          key={`slot-${slot.col}-${slot.row}`}
          dropId={`cell:pane:${projectId}:${slot.col}:${slot.row}`}
          col={slot.col}
          row={slot.row}
        />
      ))}
      {terminals.map((t) => {
        const cell = reconciled.cells[t.id]
        if (!cell) return null
        return (
          <div key={t.id} className={styles.gridCell} style={cellStyle(cell)}>
            <Pane projectId={projectId} terminal={t} />
            <GridCellHandles
              cellId={t.id}
              childIds={ids}
              layout={reconciled}
              onUpdate={(next) => setProjectGridLayout(projectId, next)}
            />
          </div>
        )
      })}
    </div>
  )
}

function useFrameSize(frame: RefObject<HTMLDivElement | null>): FrameSize | null {
  const [size, setSize] = useState<FrameSize | null>(null)
  useLayoutEffect(() => {
    const element = frame.current
    if (!element || typeof ResizeObserver === 'undefined') return
    const measure = () =>
      setSize((previous) =>
        previous?.width === element.clientWidth && previous.height === element.clientHeight
          ? previous
          : { width: element.clientWidth, height: element.clientHeight },
      )
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    return () => observer.disconnect()
  }, [frame])
  return size
}

function WorkersLayout({
  projectId,
  groups,
  terminals,
}: {
  projectId: string
  groups: readonly { paneIds: string[] }[]
  terminals: Terminal[]
}) {
  const frame = useRef<HTMLDivElement | null>(null)
  const size = useFrameSize(frame)
  const visible = new Set(terminals.map((terminal) => terminal.id))
  const anchorIds = [
    ...new Set(
      terminals.flatMap((terminal) =>
        terminal.kind === 'worker' && terminal.workerPlannerId
          ? [paneCellId(groups, terminal.workerPlannerId)]
          : [],
      ),
    ),
  ].filter((id) => visible.has(id))
  const cellIds = terminals.map((terminal) => terminal.id).filter((id) => !anchorIds.includes(id))
  const layout = workersOnScreenLayout(
    anchorIds,
    cellIds,
    workerColumns(cellIds.length, anchorIds.length > 0, size),
  )
  return (
    <div ref={frame} style={gridContainerStyle(layout)}>
      {terminals.map((terminal) => {
        const cell = layout.cells[terminal.id]
        if (!cell) return null
        return (
          <div key={terminal.id} className={styles.gridCell} style={cellStyle(cell)}>
            <Pane projectId={projectId} terminal={terminal} />
          </div>
        )
      })}
    </div>
  )
}

function EmptyGridSlot({ dropId, col, row }: { dropId: string; col: number; row: number }) {
  const { setNodeRef, isOver } = useDroppable({ id: dropId })
  return (
    <div
      ref={setNodeRef}
      className={`${styles.emptySlot} ${isOver ? styles.emptySlotOver : ''}`}
      style={{ gridColumn: col, gridRow: row }}
    />
  )
}

type LayoutProps = {
  projectId: string
  idPrefix: string
  terminals: Terminal[]
}

function AutoLayout({ projectId, idPrefix, terminals }: LayoutProps) {
  if (terminals.length === 2) {
    const panelIds = terminals.map((terminal) => `${idPrefix}-p-${terminal.id}`)
    return (
      <Group
        orientation="horizontal"
        className={styles.fullSize}
        persistenceId={`pane-${idPrefix}-auto-columns`}
        panelIds={panelIds}
      >
        <Panel id={`${idPrefix}-p-${terminals[0].id}`} minSize="15%">
          <Pane projectId={projectId} terminal={terminals[0]} />
        </Panel>
        <Separator className={styles.sepH} />
        <Panel id={`${idPrefix}-p-${terminals[1].id}`} minSize="15%">
          <Pane projectId={projectId} terminal={terminals[1]} />
        </Panel>
      </Group>
    )
  }
  const rows = chunkInto(terminals, 2)
  const rowPanelIds = rows.map((_, rowIndex) => `${idPrefix}-row-${rowIndex}`)
  return (
    <Group
      orientation="vertical"
      className={styles.fullSize}
      persistenceId={`pane-${idPrefix}-auto-rows`}
      panelIds={rowPanelIds}
    >
      {rows.map((row, ri) => (
        <RowFragment
          key={ri}
          projectId={projectId}
          idPrefix={`${idPrefix}-r${ri}`}
          rowId={`${idPrefix}-row-${ri}`}
          terminals={row}
          isLast={ri === rows.length - 1}
        />
      ))}
    </Group>
  )
}

function RowFragment({
  projectId,
  idPrefix,
  rowId,
  terminals,
  isLast,
}: {
  projectId: string
  idPrefix: string
  rowId: string
  terminals: Terminal[]
  isLast: boolean
}) {
  return (
    <>
      <Panel id={rowId} minSize="10%">
        {terminals.length === 1 ? (
          <Pane projectId={projectId} terminal={terminals[0]} />
        ) : (
          <Group
            orientation="horizontal"
            className={styles.fullSize}
            persistenceId={`pane-${idPrefix}-columns`}
            panelIds={terminals.map((terminal) => `${idPrefix}-p-${terminal.id}`)}
          >
            {terminals.map((t, i) => (
              <FragmentCol
                key={t.id}
                projectId={projectId}
                idPrefix={idPrefix}
                terminal={t}
                isLast={i === terminals.length - 1}
              />
            ))}
          </Group>
        )}
      </Panel>
      {isLast ? null : <Separator className={styles.sepV} />}
    </>
  )
}

function FragmentCol({
  projectId,
  idPrefix,
  terminal,
  isLast,
}: {
  projectId: string
  idPrefix: string
  terminal: Terminal
  isLast: boolean
}) {
  return (
    <>
      <Panel id={`${idPrefix}-p-${terminal.id}`} minSize="10%">
        <Pane projectId={projectId} terminal={terminal} />
      </Panel>
      {isLast ? null : <Separator className={styles.sepH} />}
    </>
  )
}

function FragmentRow({
  projectId,
  idPrefix,
  terminal,
  isLast,
}: {
  projectId: string
  idPrefix: string
  terminal: Terminal
  isLast: boolean
}) {
  return (
    <>
      <Panel id={`${idPrefix}-p-${terminal.id}`} minSize="10%">
        <Pane projectId={projectId} terminal={terminal} />
      </Panel>
      {isLast ? null : <Separator className={styles.sepV} />}
    </>
  )
}

function SpotlightLayout({ projectId, idPrefix, terminals }: LayoutProps) {
  const [main, ...rest] = terminals
  const mainPanelId = `${idPrefix}-spot-main-${main.id}`
  const stackPanelId = `${idPrefix}-spot-stack`
  return (
    <Group
      orientation="horizontal"
      className={styles.fullSize}
      persistenceId={`pane-${idPrefix}-spotlight`}
      panelIds={[mainPanelId, stackPanelId]}
    >
      <Panel id={mainPanelId} defaultSize="65%" minSize="25%">
        <Pane projectId={projectId} terminal={main} />
      </Panel>
      <Separator className={styles.sepH} />
      <Panel id={stackPanelId} defaultSize="35%" minSize="15%">
        <Group
          orientation="vertical"
          className={styles.fullSize}
          persistenceId={`pane-${idPrefix}-spotlight-stack`}
          panelIds={rest.map((terminal) => `${idPrefix}-p-${terminal.id}`)}
        >
          {rest.map((t, i) => (
            <FragmentRow
              key={t.id}
              projectId={projectId}
              idPrefix={idPrefix}
              terminal={t}
              isLast={i === rest.length - 1}
            />
          ))}
        </Group>
      </Panel>
    </Group>
  )
}

function SidebarLayout({ projectId, idPrefix, terminals }: LayoutProps) {
  const [main, ...rest] = terminals
  const listPanelId = `${idPrefix}-side-list`
  const mainPanelId = `${idPrefix}-side-main-${main.id}`
  return (
    <Group
      orientation="horizontal"
      className={styles.fullSize}
      persistenceId={`pane-${idPrefix}-sidebar`}
      panelIds={[listPanelId, mainPanelId]}
    >
      <Panel id={listPanelId} defaultSize="22%" minSize="15%">
        <Group
          orientation="vertical"
          className={styles.fullSize}
          persistenceId={`pane-${idPrefix}-sidebar-list`}
          panelIds={rest.map((terminal) => `${idPrefix}-p-${terminal.id}`)}
        >
          {rest.map((t, i) => (
            <FragmentRow
              key={t.id}
              projectId={projectId}
              idPrefix={idPrefix}
              terminal={t}
              isLast={i === rest.length - 1}
            />
          ))}
        </Group>
      </Panel>
      <Separator className={styles.sepH} />
      <Panel id={mainPanelId} defaultSize="78%" minSize="40%">
        <Pane projectId={projectId} terminal={main} />
      </Panel>
    </Group>
  )
}

function chunkInto<T>(arr: T[], size: number): T[][] {
  const result: T[][] = []
  for (let i = 0; i < arr.length; i += size) {
    result.push(arr.slice(i, i + size))
  }
  return result
}
