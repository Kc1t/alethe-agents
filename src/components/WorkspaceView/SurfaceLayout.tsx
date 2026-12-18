import { useDroppable } from '@dnd-kit/core'
import { Panel, Separator } from 'react-resizable-panels'

import {
  cellStyle,
  freeCells,
  gridContainerStyle,
  reconcileGridLayout,
} from '../../lib/layout/gridLayout'
import type { GridLayout, Group, Project, Terminal, WorkspaceContainer } from '../../lib/types'
import { useProjectsStore } from '../../stores/projectsStore'
import { GridCellHandles } from '../GridCellHandles'
import { PaneArea } from './PaneArea'
import { PersistentPanelGroup as PanelGroup } from './PersistentPanelGroup'
import { ProjectContainer } from './ProjectContainer'
import styles from './WorkspaceView.module.css'

function resolveGroup(project: Project, groupsById: Map<string, Group>): Group | null {
  return project.groupId ? (groupsById.get(project.groupId) ?? null) : null
}

export function SurfaceLayout({
  containers,
  activeGroupTabId,
  flat,
  fullscreenId,
  projectsById,
  groupsById,
}: {
  containers: WorkspaceContainer[]
  activeGroupTabId: string | null
  flat: boolean
  fullscreenId: string | null
  projectsById: Map<string, Project>
  groupsById: Map<string, Group>
}) {
  // Fullscreen has its own path via `isolatedPaneId` — see ProjectContainer.tsx.
  if (fullscreenId) {
    const c = containers.find((x) => x.projectId === fullscreenId)
    const project = c ? projectsById.get(c.projectId) : null
    if (c && project) {
      return (
        <ProjectContainer
          container={c}
          project={project}
          group={resolveGroup(project, groupsById)}
          isFullscreen
        />
      )
    }
  }

  if (flat) {
    const flatPanes: { projectId: string; terminal: Terminal }[] = []
    for (const c of containers) {
      const project = projectsById.get(c.projectId)
      if (!project) continue
      const map = new Map(project.terminals.map((t) => [t.id, t]))
      for (const pid of c.paneIds) {
        const t = map.get(pid)
        if (t) flatPanes.push({ projectId: c.projectId, terminal: t })
      }
    }
    if (flatPanes.length === 0) return null
    return (
      <PaneArea
        projectId={flatPanes[0].projectId}
        idPrefix="flat"
        terminals={flatPanes.map((f) => f.terminal)}
        layoutMode="auto"
      />
    )
  }

  if (containers.length === 1) {
    const c = containers[0]
    const project = projectsById.get(c.projectId)
    if (!project) return null
    return (
      <ProjectContainer
        container={c}
        project={project}
        group={resolveGroup(project, groupsById)}
        showHeader={false}
      />
    )
  }

  // 2+ containers → auto-grid
  return (
    <ContainerAutoGrid
      containers={containers}
      projectsById={projectsById}
      groupsById={groupsById}
      activeGroupTabId={activeGroupTabId}
    />
  )
}

function ContainerAutoGrid({
  containers,
  projectsById,
  groupsById,
  activeGroupTabId,
}: {
  containers: WorkspaceContainer[]
  projectsById: Map<string, Project>
  groupsById: Map<string, Group>
  activeGroupTabId: string | null
}) {
  const workspaceGridLayout = useProjectsStore((s) => s.preferences.workspaceGridLayout)

  const activeGroup = activeGroupTabId ? groupsById.get(activeGroupTabId) : null
  if (workspaceGridLayout) {
    return (
      <GroupGridOuter
        containers={containers}
        projectsById={projectsById}
        groupsById={groupsById}
        layout={workspaceGridLayout}
        scope={{ kind: 'workspace' }}
      />
    )
  }

  if (activeGroup?.layoutMode === 'grid' && activeGroup.gridLayout) {
    return (
      <GroupGridOuter
        containers={containers}
        projectsById={projectsById}
        groupsById={groupsById}
        layout={activeGroup.gridLayout}
        scope={{ kind: 'group', id: activeGroup.id }}
      />
    )
  }

  const groupId = (() => {
    const ids = new Set(containers.map((c) => projectsById.get(c.projectId)?.groupId ?? null))
    if (ids.size === 1) {
      const only = [...ids][0]
      if (only) return only
    }
    return null
  })()
  const group = groupId ? groupsById.get(groupId) : null
  if (group?.layoutMode === 'grid' && group.gridLayout) {
    return (
      <GroupGridOuter
        containers={containers}
        projectsById={projectsById}
        groupsById={groupsById}
        layout={group.gridLayout}
        scope={{ kind: 'group', id: group.id }}
      />
    )
  }

  if (containers.length === 2) {
    return (
      <PanelGroup
        orientation="horizontal"
        className={styles.fullSize}
        persistenceId="workspace-container-columns"
        panelIds={containers.map((container) => `outer-${container.projectId}`)}
      >
        {containers.map((c, i) => {
          const project = projectsById.get(c.projectId)
          if (!project) return null
          const group = resolveGroup(project, groupsById)
          const isLast = i === containers.length - 1
          const minSize = c.collapsed ? '0%' : '15%'
          const defaultSize = c.collapsed ? '4%' : undefined
          return (
            <ContainerPanelFragment
              key={c.projectId}
              container={c}
              project={project}
              group={group}
              panelId={`outer-${c.projectId}`}
              minSize={minSize}
              defaultSize={defaultSize}
              isLast={isLast}
              sepClass={styles.sepH}
            />
          )
        })}
      </PanelGroup>
    )
  }

  const rows: WorkspaceContainer[][] = []
  for (let i = 0; i < containers.length; i += 2) {
    rows.push(containers.slice(i, i + 2))
  }
  const rowPanelIds = rows.map((_, rowIndex) => `outer-row-${rowIndex}`)
  return (
    <PanelGroup
      orientation="vertical"
      className={styles.fullSize}
      persistenceId="workspace-container-rows"
      panelIds={rowPanelIds}
    >
      {rows.map((row, ri) => {
        const isLastRow = ri === rows.length - 1
        const rowId = `outer-row-${ri}`
        return (
          <FragmentRowOuter
            key={ri}
            row={row}
            rowId={rowId}
            projectsById={projectsById}
            groupsById={groupsById}
            isLastRow={isLastRow}
          />
        )
      })}
    </PanelGroup>
  )
}

function FragmentRowOuter({
  row,
  rowId,
  projectsById,
  groupsById,
  isLastRow,
}: {
  row: WorkspaceContainer[]
  rowId: string
  projectsById: Map<string, Project>
  groupsById: Map<string, Group>
  isLastRow: boolean
}) {
  return (
    <>
      <Panel id={rowId} minSize="10%">
        {row.length === 1 ? (
          <SingleContainer container={row[0]} projectsById={projectsById} groupsById={groupsById} />
        ) : (
          <PanelGroup
            orientation="horizontal"
            className={styles.fullSize}
            persistenceId={`workspace-container-row-${rowId}`}
            panelIds={row.map((container) => `outer-${container.projectId}`)}
          >
            {row.map((c, i) => {
              const project = projectsById.get(c.projectId)
              if (!project) return null
              const group = resolveGroup(project, groupsById)
              const isLast = i === row.length - 1
              const minSize = c.collapsed ? '0%' : '15%'
              const defaultSize = c.collapsed ? '4%' : undefined
              return (
                <ContainerPanelFragment
                  key={c.projectId}
                  container={c}
                  project={project}
                  group={group}
                  panelId={`outer-${c.projectId}`}
                  minSize={minSize}
                  defaultSize={defaultSize}
                  isLast={isLast}
                  sepClass={styles.sepH}
                />
              )
            })}
          </PanelGroup>
        )}
      </Panel>
      {isLastRow ? null : <Separator className={styles.sepV} />}
    </>
  )
}

type OuterGridScope = { kind: 'workspace' } | { kind: 'group'; id: string }

function GroupGridOuter({
  containers,
  projectsById,
  groupsById,
  layout,
  scope,
}: {
  containers: WorkspaceContainer[]
  projectsById: Map<string, Project>
  groupsById: Map<string, Group>
  layout: GridLayout
  scope: OuterGridScope
}) {
  const setWorkspaceGridLayout = useProjectsStore((s) => s.setWorkspaceGridLayout)
  const setGroupGridLayout = useProjectsStore((s) => s.setGroupGridLayout)
  const ids = containers.map((c) => c.projectId)
  const reconciled = reconcileGridLayout(layout, ids)
  const onUpdate = (next: GridLayout) => {
    if (scope.kind === 'workspace') setWorkspaceGridLayout(next)
    else setGroupGridLayout(scope.id, next)
  }
  return (
    <div style={gridContainerStyle(reconciled)}>
      {freeCells(reconciled, ids).map((slot) => (
        <EmptyOuterSlot
          key={`slot-${slot.col}-${slot.row}`}
          dropId={`cell:cont:${slot.col}:${slot.row}`}
          col={slot.col}
          row={slot.row}
        />
      ))}
      {containers.map((c) => {
        const cell = reconciled.cells[c.projectId]
        if (!cell) return null
        const project = projectsById.get(c.projectId)
        if (!project) return null
        const group = resolveGroup(project, groupsById)
        return (
          <div key={c.projectId} className={styles.gridCell} style={cellStyle(cell)}>
            <ProjectContainer container={c} project={project} group={group} />
            <GridCellHandles
              cellId={c.projectId}
              childIds={ids}
              layout={reconciled}
              onUpdate={onUpdate}
            />
          </div>
        )
      })}
    </div>
  )
}

function EmptyOuterSlot({ dropId, col, row }: { dropId: string; col: number; row: number }) {
  const { setNodeRef, isOver } = useDroppable({ id: dropId })
  return (
    <div
      ref={setNodeRef}
      className={`${styles.emptySlot} ${isOver ? styles.emptySlotOver : ''}`}
      style={{ gridColumn: col, gridRow: row }}
    />
  )
}

function SingleContainer({
  container,
  projectsById,
  groupsById,
}: {
  container: WorkspaceContainer
  projectsById: Map<string, Project>
  groupsById: Map<string, Group>
}) {
  const project = projectsById.get(container.projectId)
  if (!project) return null
  const group = resolveGroup(project, groupsById)
  return <ProjectContainer container={container} project={project} group={group} />
}

function ContainerPanelFragment({
  container,
  project,
  group,
  panelId,
  minSize,
  defaultSize,
  isLast,
  sepClass,
}: {
  container: WorkspaceContainer
  project: Project
  group: Group | null
  panelId: string
  minSize: string
  defaultSize?: string
  isLast: boolean
  sepClass: string
}) {
  return (
    <>
      <Panel id={panelId} minSize={minSize} defaultSize={defaultSize}>
        <ProjectContainer container={container} project={project} group={group} />
      </Panel>
      {isLast ? null : <Separator className={sepClass} />}
    </>
  )
}
