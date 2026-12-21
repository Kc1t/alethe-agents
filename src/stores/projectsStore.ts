import { nanoid } from 'nanoid'
import { create } from 'zustand'

import { customAgentIconComponent } from '../components/icons/customAgentIcons'
import { syncCustomAgentProviders } from '../lib/agents/agentProviders'
import { getLocale, translate, withLocaleLoaded } from '../lib/i18n'
import {
  DEFAULT_GRID_ID,
  normalizeProjectGrids,
  selectProjectGrid,
} from '../lib/layout/projectGrids'
import { setStorageNamespace } from '../lib/storageNamespace'
import {
  backupCorruptProjectsFile,
  listProfiles,
  loadProjectsFile,
  type ProfilesState,
  pruneAgentHandoffs,
  recordAppEvent,
  recordFrontendError,
  saveProjectsFile,
} from '../lib/tauri'
import { getProjectDefaultCwd, getProjectRepoRoot } from '../lib/terminals/terminalFactory'
import { clearAllTtlCaches } from '../lib/ttlCache'
import {
  EMPTY_PROJECTS_FILE,
  type Preferences,
  type Project,
  type ProjectsFile,
  type SubTab,
  type Terminal,
  type WorkspaceContainer,
  type WorkspaceTab,
  type WorkspaceViewSnapshot,
} from '../lib/types'
import { setUsageAccess } from '../lib/usage/usageAccess'
import {
  captureWorkspaceSnapshot,
  cloneWorkspaceSnapshot,
  compositionLabel,
  MAX_WORKSPACE_TABS,
  pushWorkspaceHistory,
  replaceCurrentHistorySnapshot,
  sanitizeWorkspaceSnapshot,
} from '../lib/workspace/workspaceNavigation'
import { createChatPanesSlice } from './projectsStore.chatPanes'
import { migrate } from './projectsStore.migrations'
import { createGroupsSlice, createProjectsSlice } from './projectsStore.projectSlices'
import { noteProjectsSaved, noteProjectsSaveFailed } from './projectsStore.saveNotice'
import { createPreferencesSlice, createSubTabsSlice } from './projectsStore.slices'
import { createContainersSlice, createTerminalsSlice } from './projectsStore.terminalSlices'
import type { ProjectsState } from './projectsStore.types'
import { createWorkspaceSlice } from './projectsStore.workspaceSlices'
import { createPaneTabsSlice } from './projectsStore.workspaceSlices.paneTabs'
import { useUiStore } from './uiStore'

export { getProjectDefaultCwd, getProjectRepoRoot }
export {
  MAX_RECENT_PROJECT_TABS,
  SPAWN_CONCURRENCY_LIMITS,
  UI_ZOOM_LIMITS,
} from './projectsStore.constants'
export {
  type RecentTerminalEntry,
  selectActiveContainer,
  selectActiveProject,
  selectFirstWorkspaceTerminal,
  selectGroupsById,
  selectProjectsById,
  selectRecentTerminals,
} from './projectsStore.selectors'
export type { ProjectsState } from './projectsStore.types'

const SAVE_DEBOUNCE_MS = 500
const SAVE_RETRY_MS = 2_000

let saveTimer: ReturnType<typeof setTimeout> | null = null
let pendingSave = false
let readOnly = false
let savesPausedAfterLoadFailure = false

/**
 * Stops this window from ever writing projects.json. A detached orchestration board reads the
 * state the main window owns; a second writer would overwrite the main window's saves.
 */
export function setProjectsReadOnly(value: boolean): void {
  readOnly = value
}

function liveHandoffIds(projects: Project[]): string[] {
  return projects.flatMap((project) =>
    project.terminals.flatMap((terminal) =>
      terminal.tabs.flatMap((tab) => (tab.handoff ? [tab.handoff.id] : [])),
    ),
  )
}

let lastWriteSequence = Date.now()

function nextWriteSequence(): number {
  lastWriteSequence = Math.max(Date.now(), lastWriteSequence + 1)
  return lastWriteSequence
}

function projectsPayload(state: ProjectsState): ProjectsFile {
  const { spotifyClientSecret: _spotifyClientSecret, ...persistedPreferences } = state.preferences
  return {
    version: 9,
    groups: state.groups,
    ungroupedOrder: state.ungroupedOrder,
    rootOrder: state.rootOrder,
    projects: state.projects,
    todos: state.todos,
    activeProjectId: state.activeProjectId,
    workspace: state.workspace,
    preferences: persistedPreferences as Preferences,
    cliPaths: state.cliPaths,
  }
}

function scheduleSave(getState: () => ProjectsState) {
  if (readOnly || savesPausedAfterLoadFailure || !getState().hydrated) return
  pendingSave = true
  if (saveTimer) clearTimeout(saveTimer)
  saveTimer = setTimeout(() => {
    saveTimer = null
    if (!pendingSave) return
    pendingSave = false
    const state = getState()
    const payload = projectsPayload(state)
    void saveProjectsFile(JSON.stringify(payload, null, 2), nextWriteSequence()).then(
      noteProjectsSaved,
      (error: unknown) => {
        pendingSave = true
        noteProjectsSaveFailed(error, () => scheduleSave(getState))
        saveTimer = setTimeout(() => {
          saveTimer = null
          scheduleSave(getState)
        }, SAVE_RETRY_MS)
      },
    )
  }, SAVE_DEBOUNCE_MS)
}

export const useProjectsStore = create<ProjectsState>((set, get) => {
  let suppressNavigationSync = false

  const update = (mutator: (state: ProjectsState) => Partial<ProjectsState> | void) => {
    let changed = false
    set((state) => {
      let result = mutator(state)
      if (!result || Object.keys(result).length === 0) return state
      if (result.projects) {
        result.projects = result.projects.map((project) => {
          const previous = state.projects.find((item) => item.id === project.id)
          return project === previous ? project : normalizeProjectGrids(project, previous)
        })
      }
      // Navigation restores the grid carried by each scoped container.
      if (result.workspace) {
        const projects = result.projects ?? state.projects
        result.workspace = {
          ...result.workspace,
          containers: result.workspace.containers.map((container) => {
            if (!container.gridId) return container
            const project = projects.find((item) => item.id === container.projectId)
            if (!project) return container
            if (container.gridId === DEFAULT_GRID_ID && !project.grids?.length) {
              return {
                ...container,
                gridId: undefined,
                paneIds: project.terminals.map((terminal) => terminal.id),
              }
            }
            const members = new Set(
              project.terminals
                .filter((terminal) => (terminal.gridId ?? DEFAULT_GRID_ID) === container.gridId)
                .map((terminal) => terminal.id),
            )
            return { ...container, paneIds: container.paneIds.filter((id) => members.has(id)) }
          }),
        }
        result.projects = projects.map((project) => {
          const container = result!.workspace!.containers.find(
            (item) => item.projectId === project.id,
          )
          return container?.gridId && container.gridId !== project.activeGridId
            ? selectProjectGrid(project, container.gridId)
            : project
        })
      }
      const workspaceChanged = Boolean(result.workspace)
      const visualPreferencesChanged = Boolean(
        result.preferences &&
        (result.preferences.workspaceFlat !== state.preferences.workspaceFlat ||
          result.preferences.fullscreenContainerId !== state.preferences.fullscreenContainerId ||
          result.preferences.workspaceGridLayout !== state.preferences.workspaceGridLayout),
      )
      if (!suppressNavigationSync && (workspaceChanged || visualPreferencesChanged)) {
        const nextState = { ...state, ...result } as ProjectsState
        const activeTabId = nextState.workspace.activeTabId
        const activeTab = nextState.workspace.tabs.find((tab) => tab.id === activeTabId)
        if (activeTab) {
          const snapshot = captureWorkspaceSnapshot({
            containers: nextState.workspace.containers,
            activeProjectId: nextState.activeProjectId,
            activeGroupId: nextState.workspace.activeGroupId,
            focusedTerminalId: nextState.workspace.focusedTerminalId,
            preferences: nextState.preferences,
          })
          const now = Date.now()

          const liveGroupId = snapshot.activeGroupId
          const keepsGroupIdentity =
            !!liveGroupId && (activeTab.kind !== 'group' || activeTab.sourceId === liveGroupId)
          const groupForTab = keepsGroupIdentity
            ? nextState.groups.find((g) => g.id === liveGroupId)
            : undefined
          const scopedProject =
            activeTab.kind === 'project' &&
            snapshot.containers.length === 1 &&
            snapshot.containers[0].projectId === activeTab.sourceId &&
            snapshot.containers[0].gridId
          const updatedTab: WorkspaceTab = scopedProject
            ? { ...activeTab, snapshot, updatedAt: now }
            : groupForTab
              ? {
                  ...activeTab,
                  kind: 'group',
                  sourceId: groupForTab.id,
                  sourceProjectId: undefined,
                  label: groupForTab.name,
                  color: groupForTab.color,
                  iconUrl: groupForTab.iconUrl,
                  snapshot,
                  updatedAt: now,
                }
              : {
                  ...activeTab,
                  kind: 'composition',
                  sourceId: undefined,
                  sourceProjectId: undefined,
                  label: compositionLabel(snapshot, nextState.projects),
                  snapshot,
                  updatedAt: now,
                }
          const tabs = nextState.workspace.tabs.map((tab) =>
            tab.id === activeTab.id ? updatedTab : tab,
          )
          result = {
            ...result,
            workspace: {
              ...nextState.workspace,
              tabs,
              history: replaceCurrentHistorySnapshot(
                nextState.workspace.history,
                nextState.workspace.historyIndex,
                updatedTab,
              ),
            },
          }
        }
      }
      changed = true
      return result
    })
    if (changed) scheduleSave(get)
  }

  const navigationUpdate = (mutator: (state: ProjectsState) => Partial<ProjectsState> | void) => {
    suppressNavigationSync = true
    try {
      update(mutator)
    } finally {
      suppressNavigationSync = false
    }
  }

  const updateProject = (projectId: string, fn: (p: Project) => Project) =>
    update((state) => ({
      projects: state.projects.map((p) => (p.id === projectId ? fn(p) : p)),
    }))

  const updateTerminal = (projectId: string, terminalId: string, fn: (t: Terminal) => Terminal) =>
    updateProject(projectId, (p) => ({
      ...p,
      terminals: p.terminals.map((t) => (t.id === terminalId ? fn(t) : t)),
    }))

  const updateSubTab = (
    projectId: string,
    terminalId: string,
    tabId: string,
    fn: (s: SubTab) => SubTab,
  ) =>
    updateTerminal(projectId, terminalId, (t) => ({
      ...t,
      tabs: t.tabs.map((s) => (s.id === tabId ? fn(s) : s)),
    }))

  const updateContainer = (projectId: string, fn: (c: WorkspaceContainer) => WorkspaceContainer) =>
    update((state) => ({
      workspace: {
        ...state.workspace,
        containers: state.workspace.containers.map((c) => (c.projectId === projectId ? fn(c) : c)),
      },
    }))

  const makeSnapshot = (
    state: ProjectsState,
    containers: WorkspaceContainer[],
    activeProjectId: string | null,
    activeGroupId: string | null,
    focusedTerminalId: string | null = null,
    visual?: Partial<
      Pick<Preferences, 'workspaceFlat' | 'fullscreenContainerId' | 'workspaceGridLayout'>
    >,
  ): WorkspaceViewSnapshot =>
    captureWorkspaceSnapshot({
      containers,
      activeProjectId,
      activeGroupId,
      focusedTerminalId,
      preferences: { ...state.preferences, ...visual },
    })

  const applyTabNavigation = (
    state: ProjectsState,
    tab: WorkspaceTab,
    options?: { addTab?: boolean; pushHistory?: boolean },
  ): Partial<ProjectsState> => {
    const snapshot = sanitizeWorkspaceSnapshot(tab.snapshot, state.projects)
    let tabs = options?.addTab
      ? [...state.workspace.tabs.filter((item) => item.id !== tab.id), tab]
      : state.workspace.tabs
    let history = state.workspace.history
    let historyIndex = state.workspace.historyIndex
    if (tabs.length > MAX_WORKSPACE_TABS) {
      const removable =
        tabs.find((item) => item.id !== tab.id && !item.pinned) ??
        tabs.find((item) => item.id !== tab.id)
      if (removable) {
        const currentHistoryId = history[historyIndex]?.id
        tabs = tabs.filter((item) => item.id !== removable.id)
        history = history.filter((entry) => entry.tabId !== removable.id)
        historyIndex = currentHistoryId
          ? history.findIndex((entry) => entry.id === currentHistoryId)
          : history.length - 1
      } else {
        tabs = tabs.slice(-MAX_WORKSPACE_TABS)
      }
    }
    const navigation =
      options?.pushHistory === false
        ? { history, historyIndex }
        : pushWorkspaceHistory(history, historyIndex, {
            id: nanoid(),
            tabId: tab.id,
            label: tab.label,
            snapshot,
            visitedAt: Date.now(),
          })
    return {
      activeProjectId: snapshot.activeProjectId,
      preferences: {
        ...state.preferences,
        workspaceFlat: snapshot.workspaceFlat,
        fullscreenContainerId: snapshot.fullscreenContainerId,
        workspaceGridLayout: snapshot.workspaceGridLayout,
      },
      workspace: {
        ...state.workspace,
        containers: cloneWorkspaceSnapshot(snapshot).containers,
        tabs,
        activeTabId: tab.id,
        activeGroupId: snapshot.activeGroupId,
        focusedTerminalId: snapshot.focusedTerminalId,
        history: navigation.history,
        historyIndex: navigation.historyIndex,
      },
    }
  }

  const appendSnapshotToActive = (
    state: ProjectsState,
    incomingSnapshot: WorkspaceViewSnapshot,
  ): Partial<ProjectsState> | undefined => {
    const activeTab = state.workspace.tabs.find((tab) => tab.id === state.workspace.activeTabId)
    if (!activeTab) return
    const incoming = sanitizeWorkspaceSnapshot(incomingSnapshot, state.projects)
    const containers = state.workspace.containers.map((container) => ({
      ...container,
      paneIds: [...container.paneIds],
    }))
    for (const added of incoming.containers) {
      const existing = containers.find((container) => container.projectId === added.projectId)
      if (existing) {
        existing.gridId = undefined
        existing.paneIds = [...new Set([...existing.paneIds, ...added.paneIds])]
      } else {
        containers.push({ ...added, paneIds: [...added.paneIds] })
      }
    }
    const snapshot = makeSnapshot(
      state,
      containers,
      incoming.activeProjectId ?? state.activeProjectId,
      null,
      incoming.focusedTerminalId,
      { workspaceGridLayout: undefined, workspaceFlat: false, fullscreenContainerId: null },
    )
    const updatedTab: WorkspaceTab = {
      ...activeTab,
      kind: 'composition',
      sourceId: undefined,
      sourceProjectId: undefined,
      label: compositionLabel(snapshot, state.projects),
      snapshot,
      updatedAt: Date.now(),
    }
    return {
      activeProjectId: snapshot.activeProjectId,
      preferences: {
        ...state.preferences,
        workspaceGridLayout: undefined,
        workspaceFlat: false,
        fullscreenContainerId: null,
      },
      workspace: {
        ...state.workspace,
        containers,
        activeGroupId: null,
        focusedTerminalId: snapshot.focusedTerminalId,
        tabs: state.workspace.tabs.map((tab) => (tab.id === updatedTab.id ? updatedTab : tab)),
        history: replaceCurrentHistorySnapshot(
          state.workspace.history,
          state.workspace.historyIndex,
          updatedTab,
        ),
      },
    }
  }

  const sliceCtx = {
    set,
    get,
    update,
    updateProject,
    updateTerminal,
    updateSubTab,
    updateContainer,
    navigationUpdate,
    makeSnapshot,
    applyTabNavigation,
    appendSnapshotToActive,
  }

  return {
    ...EMPTY_PROJECTS_FILE,
    activeProfileId: 'default',
    profiles: [],
    hydrated: false,
    isCleaningOrphans: false,

    hydrate: async () => {
      // A profile switch replaces the in-memory document. Never let a delayed
      // save from the previous profile write into the newly selected namespace.
      if (saveTimer) {
        clearTimeout(saveTimer)
        saveTimer = null
      }
      pendingSave = false
      savesPausedAfterLoadFailure = false
      let profileState: ProfilesState = {
        active_profile_id: 'default',
        profiles: [],
      }
      try {
        profileState = await listProfiles()
        setStorageNamespace(profileState.active_profile_id)
      } catch (err) {
        console.error('Could not load profiles.json — using the default profile', err)
        void recordFrontendError(String(err), null, 'profiles.load')
        setStorageNamespace('default')
      }

      try {
        const raw = await loadProjectsFile()
        if (!raw) {
          set({
            hydrated: true,
            activeProfileId: profileState.active_profile_id,
            profiles: profileState.profiles,
          })
          void recordAppEvent('projects.hydrate', 'source=empty')
          return
        }
        const parsed = JSON.parse(raw)
        const migrated = await withLocaleLoaded(migrate(parsed))
        set({
          ...migrated,
          hydrated: true,
          activeProfileId: profileState.active_profile_id,
          profiles: profileState.profiles,
        })
        syncCustomAgentProviders(migrated.preferences.customAgents, (definition) =>
          customAgentIconComponent(definition.iconSpec ?? definition.icon ?? 'bot'),
        )
        if (!readOnly) void pruneAgentHandoffs(liveHandoffIds(migrated.projects)).catch(() => {})
        void recordAppEvent(
          'projects.hydrate',
          `source=disk projects=${migrated.projects.length} groups=${migrated.groups.length} tabs=${migrated.workspace.tabs.length} active_tab=${Boolean(migrated.workspace.activeTabId)} left_sidebar=${migrated.preferences.leftSidebarVisible} right_sidebar=${migrated.preferences.rightSidebarVisible}`,
        )
      } catch (err) {
        console.error('Could not load projects.json — saving is paused to keep it intact', err)
        void recordFrontendError(String(err), null, 'projects.load')
        savesPausedAfterLoadFailure = true
        set({
          hydrated: true,
          activeProfileId: profileState.active_profile_id,
          profiles: profileState.profiles,
        })
        const backupPath = readOnly ? null : await backupCorruptProjectsFile().catch(() => null)
        useUiStore.getState().pushToast({
          title: translate(getLocale(), 'projects.loadFailedTitle'),
          body: backupPath
            ? translate(getLocale(), 'projects.loadFailedBackupBody', { path: backupPath })
            : translate(getLocale(), 'projects.loadFailedBody'),
        })
      }
    },

    ...createGroupsSlice(sliceCtx),
    ...createProjectsSlice(sliceCtx),
    ...createWorkspaceSlice(sliceCtx),
    ...createPaneTabsSlice(sliceCtx),
    ...createTerminalsSlice(sliceCtx),
    ...createContainersSlice(sliceCtx),
    ...createChatPanesSlice(sliceCtx),
    ...createSubTabsSlice(sliceCtx),
    ...createPreferencesSlice(sliceCtx),
  }
})

// Mirrors the usage consent into the gate every usage read goes through. A provider that was just
// turned off loses its cached reading and whatever of it is on screen.
useProjectsStore.subscribe((state, previous) => {
  if (state.preferences.usageAccess === previous.preferences.usageAccess) return
  const revoked = setUsageAccess(state.preferences.usageAccess)
  if (revoked.length === 0) return
  clearAllTtlCaches()
  const ui = useUiStore.getState()
  if (revoked.includes('claude')) {
    ui.setClaudeUsage(null)
    ui.setClaudeUsageError(null)
  }
  if (revoked.includes('codex')) ui.setCodexUsage(null)
  if (revoked.includes('antigravity')) ui.setAntigravityUsage(null)
  if (revoked.includes('openrouter')) ui.setOpenRouterUsage(null)
})

/** Flushes the debounced document before the native window is destroyed. */
export async function flushProjectsState(): Promise<void> {
  if (saveTimer) {
    clearTimeout(saveTimer)
    saveTimer = null
  }
  pendingSave = false
  const state = useProjectsStore.getState()
  if (readOnly || savesPausedAfterLoadFailure || !state.hydrated) return
  await saveProjectsFile(JSON.stringify(projectsPayload(state), null, 2), nextWriteSequence())
}
