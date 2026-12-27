import { useDroppable } from '@dnd-kit/core'
import { Ungroup } from 'lucide-react'
import { memo, type RefObject, Suspense, useLayoutEffect, useRef, useState } from 'react'
import { Panel, Separator } from 'react-resizable-panels'

import { useEmphasisMotion, useEmphasizedPaneId } from '../../hooks/useFocusEmphasis'
import { useT } from '../../lib/i18n'
import { emphasizedTracks } from '../../lib/layout/focusEmphasis'
import {
  autoGridLayout,
  cellStyle,
  freeCells,
  gridContainerStyle,
  reconcileGridLayout,
} from '../../lib/layout/gridLayout'
import {
  type FrameSize,
  paneCellId,
  workerColumns,
  workersOnScreenLayout,
} from '../../lib/orchestrator/workersOnScreen'
import { paneContributions, useContributions } from '../../lib/plugins'
import type { GridLayout, LayoutMode, PaneGroup, Terminal } from '../../lib/types'
import { useProjectsStore } from '../../stores/projectsStore'
import { useUiStore } from '../../stores/uiStore'
import { GridCellHandles } from '../GridCellHandles'
import { PluginBoundary } from '../PluginBoundary'
import { CORE_PANE_OWNER, registerCorePanes, TERMINAL_PANE_ID } from './corePanes'
import styles from './PaneArea.module.css'
import { PersistentPanelGroup as Group } from './PersistentPanelGroup'
import { useWorkspaceSurface } from './workspaceSurface'
import workspaceViewStyles from './WorkspaceView.module.css'

registerCorePanes()

const EMPTY_PANE_GROUPS: { id: string; paneIds: string[] }[] = []

// Every pane kind becomes the focused pane on click, not only the ones that track it themselves
function focusPane(projectId: string, terminalId: string) {
  const ui = useUiStore.getState()
  if (ui.activeTerminal?.terminalId !== terminalId) ui.setActiveTerminal(projectId, terminalId)
}

// Hidden tabs stay mounted, so a switch must not render the panes it does not change
const Pane = memo(function Pane(props: {
  projectId: string
  terminal: Terminal
  paneDragEnabled?: boolean
  grouped?: boolean
}) {
  return (
    <div
      className={styles.paneScope}
      onPointerDownCapture={() => focusPane(props.projectId, props.terminal.id)}
    >
      <PaneContent {...props} />
    </div>
  )
})

function PaneContent({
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
  const owner = paneContributions.ownerOf(kind)
  const content = (
    <Component projectId={projectId} terminal={terminal} paneDragEnabled={paneDragEnabled} />
  )
  const pane =
    owner === CORE_PANE_OWNER ? (
      content
    ) : (
      <PluginBoundary pluginId={owner} surface={`pane:${kind}`}>
        {content}
      </PluginBoundary>
    )
  return contribution.fallback ? <Suspense fallback={contribution.fallback}>{pane}</Suspense> : pane
}

function UnavailablePane({ kind }: { kind: string }) {
  const t = useT()
  return <div className={workspaceViewStyles.paneLoading}>{t('ws.paneUnavailable', { kind })}</div>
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
  const surface = useWorkspaceSurface()
  const emphasizedPane = useEmphasizedPaneId()
  if (gridId && gridId !== 'default') idPrefix = `${idPrefix}-grid-${gridId}`
  if (terminals.length === 0) return null
  const groupedIds = new Set(groups.flatMap((group) => group.paneIds.slice(1)))
  const visibleTerminals = terminals.filter((terminal) => !groupedIds.has(terminal.id))
  if (visibleTerminals.length === 1) {
    return (
      <div className={workspaceViewStyles.singlePane}>
        <Pane projectId={projectId} terminal={visibleTerminals[0]} paneDragEnabled={false} />
      </div>
    )
  }
  if (visibleTerminals.some((terminal) => terminal.kind === 'worker'))
    return <WorkersLayout projectId={projectId} groups={groups} terminals={visibleTerminals} />
  const focusedCell =
    emphasizedPane && surface?.active !== false ? paneCellId(groups, emphasizedPane) : null
  const emphasis = visibleTerminals.findIndex((terminal) => terminal.id === focusedCell)
  const props = { projectId, idPrefix, terminals: visibleTerminals, emphasis }
  if (layoutMode === 'grid') return <GridLayoutComponent {...props} gridId={gridId} />
  if (layoutMode === 'spotlight') return <SpotlightLayout {...props} />
  if (layoutMode === 'sidebar') return <SidebarLayout {...props} />
  return <AutoLayout {...props} />
}

function GridLayoutComponent({
  projectId,
  gridId,
  terminals,
  emphasis,
}: LayoutProps & { gridId?: string }) {
  const project = useProjectsStore((s) => s.projects.find((p) => p.id === projectId))
  const setProjectGridLayout = useProjectsStore((s) => s.setProjectGridLayout)
  const motion = useEmphasisMotion(emphasis >= 0)
  const layout: GridLayout | undefined = gridId
    ? project?.grids?.find((grid) => grid.id === gridId)?.gridLayout
    : project?.gridLayout
  const ids = terminals.map((t) => t.id)
  const reconciled = layout ? reconcileGridLayout(layout, ids) : autoGridLayout(ids, 2)
  const focused = emphasis >= 0 ? reconciled.cells[ids[emphasis]] : undefined
  const columns = focused
    ? emphasizedTracks(reconciled.colSizes, reconciled.cols, focused.col - 1, focused.colSpan)
    : null
  const rows = focused
    ? emphasizedTracks(reconciled.rowSizes, reconciled.rows, focused.row - 1, focused.rowSpan)
    : null
  const shown: GridLayout = {
    ...reconciled,
    colSizes: columns?.map((share) => share * reconciled.cols) ?? reconciled.colSizes,
    rowSizes: rows?.map((share) => share * reconciled.rows) ?? reconciled.rowSizes,
  }
  return (
    <div
      className={motion ? workspaceViewStyles.emphasisMotion : undefined}
      style={gridContainerStyle(shown)}
    >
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
          <div key={t.id} className={workspaceViewStyles.gridCell} style={cellStyle(cell)}>
            <Pane projectId={projectId} terminal={t} />
            {focused ? null : (
              <GridCellHandles
                cellId={t.id}
                childIds={ids}
                layout={reconciled}
                onUpdate={(next) => setProjectGridLayout(projectId, next)}
              />
            )}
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
          <div key={terminal.id} className={workspaceViewStyles.gridCell} style={cellStyle(cell)}>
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
      className={`${workspaceViewStyles.emptySlot} ${isOver ? workspaceViewStyles.emptySlotOver : ''}`}
      style={{ gridColumn: col, gridRow: row }}
    />
  )
}

type LayoutProps = {
  projectId: string
  idPrefix: string
  terminals: Terminal[]
  // Index of the pane the grid expands, -1 when none
  emphasis: number
}

// null leaves a group alone; an empty list only freezes its sizes
function emphasisFor(emphasis: number, focusedPanelIds: string[]): string[] | null {
  return emphasis < 0 ? null : focusedPanelIds
}

function AutoLayout({ projectId, idPrefix, terminals, emphasis }: LayoutProps) {
  if (terminals.length === 2) {
    const panelIds = terminals.map((terminal) => `${idPrefix}-p-${terminal.id}`)
    return (
      <Group
        orientation="horizontal"
        className={workspaceViewStyles.fullSize}
        persistenceId={`pane-${idPrefix}-auto-columns`}
        panelIds={panelIds}
        emphasis={emphasisFor(emphasis, panelIds.slice(emphasis, emphasis + 1))}
      >
        <Panel id={`${idPrefix}-p-${terminals[0].id}`} minSize="15%">
          <Pane projectId={projectId} terminal={terminals[0]} />
        </Panel>
        <Separator className={workspaceViewStyles.sepH} />
        <Panel id={`${idPrefix}-p-${terminals[1].id}`} minSize="15%">
          <Pane projectId={projectId} terminal={terminals[1]} />
        </Panel>
      </Group>
    )
  }
  const rows = chunkInto(terminals, 2)
  const rowPanelIds = rows.map((_, rowIndex) => `${idPrefix}-row-${rowIndex}`)
  const focusedRow = Math.floor(emphasis / 2)
  // Paired rows share the focused column so the columns stay aligned
  const focusedColumn = emphasis >= 0 && rows[focusedRow].length === 2 ? emphasis % 2 : -1
  return (
    <Group
      orientation="vertical"
      className={workspaceViewStyles.fullSize}
      persistenceId={`pane-${idPrefix}-auto-rows`}
      panelIds={rowPanelIds}
      emphasis={emphasisFor(emphasis, rowPanelIds.slice(focusedRow, focusedRow + 1))}
    >
      {rows.map((row, ri) => (
        <RowFragment
          key={ri}
          projectId={projectId}
          idPrefix={`${idPrefix}-r${ri}`}
          rowId={`${idPrefix}-row-${ri}`}
          terminals={row}
          isLast={ri === rows.length - 1}
          focusedColumn={emphasis < 0 ? null : focusedColumn}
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
  focusedColumn,
}: {
  projectId: string
  idPrefix: string
  rowId: string
  terminals: Terminal[]
  isLast: boolean
  focusedColumn: number | null
}) {
  const panelIds = terminals.map((terminal) => `${idPrefix}-p-${terminal.id}`)
  return (
    <>
      <Panel id={rowId} minSize="10%">
        {terminals.length === 1 ? (
          <Pane projectId={projectId} terminal={terminals[0]} />
        ) : (
          <Group
            orientation="horizontal"
            className={workspaceViewStyles.fullSize}
            persistenceId={`pane-${idPrefix}-columns`}
            panelIds={panelIds}
            emphasis={
              focusedColumn === null
                ? null
                : panelIds.slice(Math.max(0, focusedColumn), focusedColumn + 1)
            }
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
      {isLast ? null : <Separator className={workspaceViewStyles.sepV} />}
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
      {isLast ? null : <Separator className={workspaceViewStyles.sepH} />}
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
      {isLast ? null : <Separator className={workspaceViewStyles.sepV} />}
    </>
  )
}

function SpotlightLayout({ projectId, idPrefix, terminals, emphasis }: LayoutProps) {
  const [main, ...rest] = terminals
  const mainPanelId = `${idPrefix}-spot-main-${main.id}`
  const stackPanelId = `${idPrefix}-spot-stack`
  const stackIds = rest.map((terminal) => `${idPrefix}-p-${terminal.id}`)
  return (
    <Group
      orientation="horizontal"
      className={workspaceViewStyles.fullSize}
      persistenceId={`pane-${idPrefix}-spotlight`}
      panelIds={[mainPanelId, stackPanelId]}
      emphasis={emphasisFor(emphasis, [emphasis === 0 ? mainPanelId : stackPanelId])}
    >
      <Panel id={mainPanelId} defaultSize="65%" minSize="25%">
        <Pane projectId={projectId} terminal={main} />
      </Panel>
      <Separator className={workspaceViewStyles.sepH} />
      <Panel id={stackPanelId} defaultSize="35%" minSize="15%">
        <Group
          orientation="vertical"
          className={workspaceViewStyles.fullSize}
          persistenceId={`pane-${idPrefix}-spotlight-stack`}
          panelIds={stackIds}
          emphasis={emphasisFor(emphasis, stackIds.slice(emphasis - 1, emphasis))}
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

function SidebarLayout({ projectId, idPrefix, terminals, emphasis }: LayoutProps) {
  const [main, ...rest] = terminals
  const listPanelId = `${idPrefix}-side-list`
  const mainPanelId = `${idPrefix}-side-main-${main.id}`
  const listIds = rest.map((terminal) => `${idPrefix}-p-${terminal.id}`)
  return (
    <Group
      orientation="horizontal"
      className={workspaceViewStyles.fullSize}
      persistenceId={`pane-${idPrefix}-sidebar`}
      panelIds={[listPanelId, mainPanelId]}
      emphasis={emphasisFor(emphasis, [emphasis === 0 ? mainPanelId : listPanelId])}
    >
      <Panel id={listPanelId} defaultSize="22%" minSize="15%">
        <Group
          orientation="vertical"
          className={workspaceViewStyles.fullSize}
          persistenceId={`pane-${idPrefix}-sidebar-list`}
          panelIds={listIds}
          emphasis={emphasisFor(emphasis, listIds.slice(emphasis - 1, emphasis))}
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
      <Separator className={workspaceViewStyles.sepH} />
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
