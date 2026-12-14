import { DndContext, type DragEndEvent, PointerSensor, useSensor, useSensors } from '@dnd-kit/core'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useShallow } from 'zustand/react/shallow'

import { useT } from '../../lib/i18n'
import { moveCellTo } from '../../lib/layout/gridLayout'
import { hasFileDragPayload, readFileDragPayload } from '../../lib/platform/fileDrag'
import type { WorkspaceContainer } from '../../lib/types'
import { MAX_WORKSPACE_TABS } from '../../lib/workspace/workspaceNavigation'
import { selectActiveProject, useProjectsStore } from '../../stores/projectsStore'
import { useUiStore } from '../../stores/uiStore'
import { NoWorkspace } from './NoWorkspace'
import { useKeptAlivePaneIds } from './streamingBackgroundTabs'
import { SurfaceLayout } from './SurfaceLayout'
import { inMountOrder, WorkspaceSurfaceProvider } from './workspaceSurface'
import { collectGroupProjectIds } from './workspaceView.helpers'
import styles from './WorkspaceView.module.css'

/*
 * Two tiers, because the two costs are different.
 *
 * MOUNTED: the tab keeps its React tree, so its xterm instances are never disposed and never
 * re-attach or replay their scrollback. This matches the number of tabs the tab bar holds — every
 * tab reachable with Ctrl+Tab stays mounted, or cycling through projects evicts them in a loop.
 * The cost is memory for the hidden terminals.
 *
 * STREAMING: on top of that, the two most recent hidden tabs keep receiving output from their PTYs
 * for five minutes (streamingBackgroundTabs.ts). Beyond that, hidden panes stop streaming and resync
 * when they come back, a redraw and not a restart. This bounds IPC traffic and terminal memory.
 */
const MAX_LIVE_WORKSPACE_TABS = MAX_WORKSPACE_TABS

type WorkspaceSurface = {
  key: string
  tabId: string | null
  active: boolean
  containers: WorkspaceContainer[]
  activeGroupId: string | null
  flat: boolean
}

export function WorkspaceView() {
  const {
    allContainers,
    projects,
    groups,
    flat,
    fullscreenId,
    setFullscreenContainer,
    reorderPane,
    reorderContainers,
    setWorkspaceGridLayout,
    setGroupGridLayout,
    setProjectGridLayout,
    activeProject,
    recentProjectIds,
    openProjectWorkspace,
    activeGroupTabId,
    workspaceTabs,
    activeTabId,
    focusedTerminalId,
    createFilePane,
    openPane,
  } = useProjectsStore(
    useShallow((s) => ({
      allContainers: s.workspace.containers,
      projects: s.projects,
      groups: s.groups,
      flat: s.preferences.workspaceFlat,
      fullscreenId: s.preferences.fullscreenContainerId,
      setFullscreenContainer: s.setFullscreenContainer,
      reorderPane: s.reorderPaneInContainer,
      reorderContainers: s.reorderContainers,
      setWorkspaceGridLayout: s.setWorkspaceGridLayout,
      setGroupGridLayout: s.setGroupGridLayout,
      setProjectGridLayout: s.setProjectGridLayout,
      activeProject: selectActiveProject(s) ?? s.projects[0] ?? null,
      recentProjectIds: s.workspace.recentProjectIds,
      openProjectWorkspace: s.openProjectWorkspace,
      activeGroupTabId: s.workspace.activeGroupId,
      workspaceTabs: s.workspace.tabs,
      activeTabId: s.workspace.activeTabId,
      focusedTerminalId: s.workspace.focusedTerminalId,
      createFilePane: s.createFilePane,
      openPane: s.openPane,
    })),
  )

  const { openModal, requestPaneFocus, setKeptAlivePanes, setMountedPanes } = useUiStore(
    useShallow((s) => ({
      openModal: s.openModal_,
      requestPaneFocus: s.requestPaneFocus,
      setKeptAlivePanes: s.setKeptAlivePanes,
      setMountedPanes: s.setMountedPanes,
    })),
  )
  const initialWorkspaceEnsured = useRef(false)
  const fileDragDepth = useRef(0)
  const [fileDropActive, setFileDropActive] = useState(false)
  const t = useT()

  const projectsById = useMemo(() => new Map(projects.map((p) => [p.id, p])), [projects])
  const groupsById = useMemo(() => new Map(groups.map((g) => [g.id, g])), [groups])

  const [liveTabIds, setLiveTabIds] = useState<string[]>([])

  useEffect(() => {
    if (!activeTabId) return
    setLiveTabIds((prev) => {
      const known = new Set(workspaceTabs.map((tab) => tab.id))
      const next = [activeTabId, ...prev]
        .filter((id, index, list) => known.has(id) && list.indexOf(id) === index)
        .slice(0, MAX_LIVE_WORKSPACE_TABS)
      const unchanged = next.length === prev.length && next.every((id, i) => id === prev[i])
      return unchanged ? prev : next
    })
  }, [activeTabId, workspaceTabs])

  const surfaces = useMemo<WorkspaceSurface[]>(() => {
    const withinGroup = (list: WorkspaceContainer[], groupId: string | null) => {
      if (!groupId) return list
      const projectIds = collectGroupProjectIds(groupId, groups)
      return list.filter((container) => projectIds.has(container.projectId))
    }

    const entries: WorkspaceSurface[] = []
    if (!activeTabId) {
      entries.push({
        key: 'workspace',
        tabId: null,
        active: true,
        containers: withinGroup(allContainers, activeGroupTabId),
        activeGroupId: activeGroupTabId,
        flat,
      })
    } else {
      const orderedIds = [activeTabId, ...liveTabIds.filter((id) => id !== activeTabId)]
      for (const tabId of orderedIds) {
        const active = tabId === activeTabId
        const snapshot = workspaceTabs.find((tab) => tab.id === tabId)?.snapshot
        if (!snapshot && !active) continue
        const groupId = active ? activeGroupTabId : (snapshot?.activeGroupId ?? null)
        entries.push({
          key: tabId,
          tabId,
          active,
          containers: withinGroup(active ? allContainers : (snapshot?.containers ?? []), groupId),
          activeGroupId: groupId,
          flat: active ? flat : (snapshot?.workspaceFlat ?? flat),
        })
      }
    }

    // A pane may belong to several tabs; only the highest-priority surface renders it, so two
    // XTermView instances never attach to the same PTY at once.
    const claimed = new Set<string>()
    return entries.map((entry) => {
      const containers = entry.containers
        .map((container) => ({
          ...container,
          paneIds: container.paneIds.filter((id) => !claimed.has(id)),
        }))
        .filter((container) => container.paneIds.length > 0)
      for (const container of containers) for (const id of container.paneIds) claimed.add(id)
      return { ...entry, containers }
    })
  }, [activeGroupTabId, activeTabId, allContainers, flat, groups, liveTabIds, workspaceTabs])

  const containers = useMemo(
    () => surfaces.find((surface) => surface.active)?.containers ?? [],
    [surfaces],
  )

  const keptAlivePaneIds = useKeptAlivePaneIds(surfaces)

  const mountedPaneIds = useMemo(
    () =>
      surfaces
        .filter((surface) => !surface.active)
        .flatMap((surface) =>
          surface.containers.filter((c) => !c.collapsed).flatMap((c) => c.paneIds),
        ),
    [surfaces],
  )

  useEffect(() => {
    setKeptAlivePanes(keptAlivePaneIds)
    return () => setKeptAlivePanes([])
  }, [keptAlivePaneIds, setKeptAlivePanes])

  useEffect(() => {
    setMountedPanes(mountedPaneIds)
    return () => setMountedPanes([])
  }, [mountedPaneIds, setMountedPanes])

  useEffect(() => {
    if (!focusedTerminalId) return
    requestPaneFocus(focusedTerminalId)
  }, [focusedTerminalId, requestPaneFocus])

  useEffect(() => {
    if (
      initialWorkspaceEnsured.current ||
      allContainers.length > 0 ||
      activeGroupTabId !== null ||
      projects.length === 0
    )
      return

    const recent = recentProjectIds
      .map((id) => projectsById.get(id))
      .find((project) => project && project.terminals.length > 0)
    const candidate = activeProject?.terminals.length
      ? activeProject
      : (recent ?? projects.find((project) => project.terminals.length > 0))
    if (!candidate) return

    initialWorkspaceEnsured.current = true
    openProjectWorkspace(candidate.id)
  }, [
    activeGroupTabId,
    activeProject,
    allContainers.length,
    openProjectWorkspace,
    projects,
    projectsById,
    recentProjectIds,
  ])

  useEffect(() => {
    if (!fullscreenId) return
    const c = containers.find((x) => x.projectId === fullscreenId)
    if (c && projectsById.has(c.projectId)) return
    setFullscreenContainer(null)
  }, [fullscreenId, containers, projectsById, setFullscreenContainer])

  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 8 } }))

  const onDragEnd = (e: DragEndEvent) => {
    const from = String(e.active.id)
    const to = e.over ? String(e.over.id) : ''
    if (!from || !to || from === to) return

    // cell:*: an empty slot of a custom grid — the dragged child just moves there.
    if (to.startsWith('cell:')) {
      const [, kind, ...rest] = to.split(':')
      const row = Number(rest.pop())
      const col = Number(rest.pop())
      if (!Number.isFinite(col) || !Number.isFinite(row)) return
      const state = useProjectsStore.getState()

      if (kind === 'pane' && from.startsWith('pane:')) {
        const projectId = rest.join(':')
        const paneId = from.slice('pane:'.length)
        const project = state.projects.find((p) => p.id === projectId)
        if (!project?.gridLayout) return
        const cont = allContainers.find((c) => c.projectId === projectId)
        if (!cont?.paneIds.includes(paneId)) return
        setProjectGridLayout(
          projectId,
          moveCellTo(project.gridLayout, cont.paneIds, paneId, col, row),
        )
        return
      }

      if (kind === 'cont' && from.startsWith('cont:')) {
        const projectId = from.slice('cont:'.length)
        const ids = containers.map((c) => c.projectId)
        const wsGrid = state.preferences.workspaceGridLayout
        if (wsGrid) {
          setWorkspaceGridLayout(moveCellTo(wsGrid, ids, projectId, col, row))
          return
        }
        const groupId =
          activeGroupTabId ?? state.projects.find((p) => p.id === projectId)?.groupId ?? null
        const grp = groupId ? state.groups.find((g) => g.id === groupId) : null
        if (grp?.gridLayout) {
          setGroupGridLayout(grp.id, moveCellTo(grp.gridLayout, ids, projectId, col, row))
        }
      }
      return
    }

    if (from.startsWith('pane:') && to.startsWith('pane:')) {
      const fromId = from.slice('pane:'.length)
      const toId = to.slice('pane:'.length)
      const cont = allContainers.find((c) => c.paneIds.includes(fromId) && c.paneIds.includes(toId))
      if (!cont) return
      const project = projectsById.get(cont.projectId)
      if (project?.layoutMode === 'grid' && project.gridLayout) {
        const cells = { ...project.gridLayout.cells }
        const a = cells[fromId]
        const b = cells[toId]
        if (a && b) {
          cells[fromId] = b
          cells[toId] = a
          setProjectGridLayout(project.id, { ...project.gridLayout, cells })
          return
        }
      }
      const fromIdx = cont.paneIds.indexOf(fromId)
      const toIdx = cont.paneIds.indexOf(toId)
      if (fromIdx !== -1 && toIdx !== -1) reorderPane(cont.projectId, fromIdx, toIdx)
      return
    }

    // cont: drag de container sobre outro.

    if (from.startsWith('cont:') && to.startsWith('cont:')) {
      const fromPid = from.slice('cont:'.length)
      const toPid = to.slice('cont:'.length)
      const state = useProjectsStore.getState()

      // workspace grid custom?
      const wsGrid = state.preferences.workspaceGridLayout
      if (wsGrid) {
        const cells = { ...wsGrid.cells }
        const a = cells[fromPid]
        const b = cells[toPid]
        if (a && b) {
          cells[fromPid] = b
          cells[toPid] = a
          setWorkspaceGridLayout({ ...wsGrid, cells })
          return
        }
      }

      if (activeGroupTabId) {
        const grp = state.groups.find((g) => g.id === activeGroupTabId)
        if (grp?.layoutMode === 'grid' && grp.gridLayout) {
          const cells = { ...grp.gridLayout.cells }
          const a = cells[fromPid]
          const b = cells[toPid]
          if (a && b) {
            cells[fromPid] = b
            cells[toPid] = a
            setGroupGridLayout(grp.id, { ...grp.gridLayout, cells })
            return
          }
        }
      }

      const groupIds = new Set(
        containers.map((c) => projectsById.get(c.projectId)?.groupId ?? null),
      )
      if (groupIds.size === 1) {
        const onlyGroupId = [...groupIds][0]
        if (onlyGroupId) {
          const grp = state.groups.find((g) => g.id === onlyGroupId)
          if (grp?.layoutMode === 'grid' && grp.gridLayout) {
            const cells = { ...grp.gridLayout.cells }
            const a = cells[fromPid]
            const b = cells[toPid]
            if (a && b) {
              cells[fromPid] = b
              cells[toPid] = a
              setGroupGridLayout(grp.id, { ...grp.gridLayout, cells })
              return
            }
          }
        }
      }

      // fallback: reorder linear
      const fromIdx = allContainers.findIndex((c) => c.projectId === fromPid)
      const toIdx = allContainers.findIndex((c) => c.projectId === toPid)
      if (fromIdx !== -1 && toIdx !== -1) reorderContainers(fromIdx, toIdx)
      return
    }
  }

  /** Wrapper compartilhado: workspace shell + DndContext. */
  const shell = (children: React.ReactNode, withDnd = true) => (
    <div
      className={`${styles.workspace} ${fileDropActive ? styles.fileDropActive : ''}`}
      onDragEnter={(event) => {
        if (!hasFileDragPayload(event.dataTransfer)) return
        event.preventDefault()
        fileDragDepth.current += 1
        setFileDropActive(true)
      }}
      onDragOver={(event) => {
        if (!hasFileDragPayload(event.dataTransfer)) return
        event.preventDefault()
        event.dataTransfer.dropEffect = 'copy'
      }}
      onDragLeave={(event) => {
        if (!hasFileDragPayload(event.dataTransfer)) return
        fileDragDepth.current = Math.max(0, fileDragDepth.current - 1)
        if (fileDragDepth.current === 0) setFileDropActive(false)
      }}
      onDrop={(event) => {
        const payload = readFileDragPayload(event.dataTransfer)
        if (!payload) return
        event.preventDefault()
        fileDragDepth.current = 0
        setFileDropActive(false)
        const pane = createFilePane(payload.projectId, { filePath: payload.path })
        openPane(payload.projectId, pane.id)
        requestPaneFocus(pane.id)
      }}
    >
      <div className={styles.area}>
        {withDnd ? (
          <DndContext sensors={sensors} onDragEnd={onDragEnd}>
            {children}
          </DndContext>
        ) : (
          children
        )}
      </div>
      {fileDropActive ? (
        <div className={styles.fileDropOverlay}>{t('files.dropToGrid')}</div>
      ) : null}
    </div>
  )

  const hasAnyContainer = surfaces.some((surface) => surface.containers.length > 0)

  return shell(
    <div className={styles.surfaceStack}>
      {inMountOrder(surfaces).map((surface) => (
        <WorkspaceSurfaceProvider
          key={surface.key}
          value={{ tabId: surface.tabId, active: surface.active }}
        >
          <div
            className={`${styles.surface} ${surface.active ? '' : styles.surfaceHidden}`}
            aria-hidden={surface.active ? undefined : true}
          >
            {surface.containers.length === 0 ? (
              surface.active ? (
                <NoWorkspace
                  project={activeProject}
                  group={
                    surface.activeGroupId ? (groupsById.get(surface.activeGroupId) ?? null) : null
                  }
                  onAddTerminal={(defaultCwd) =>
                    activeProject
                      ? openModal('newTerminal', { projectId: activeProject.id })
                      : openModal('newProject', defaultCwd ? { defaultCwd } : undefined)
                  }
                />
              ) : null
            ) : (
              <SurfaceLayout
                containers={surface.containers}
                activeGroupTabId={surface.activeGroupId}
                flat={surface.flat}
                fullscreenId={surface.active ? fullscreenId : null}
                projectsById={projectsById}
                groupsById={groupsById}
              />
            )}
          </div>
        </WorkspaceSurfaceProvider>
      ))}
    </div>,
    hasAnyContainer,
  )
}
