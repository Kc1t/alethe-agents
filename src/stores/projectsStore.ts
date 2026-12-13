import { nanoid } from 'nanoid'
import { create } from 'zustand'

import { customAgentIconComponent } from '../components/icons/customAgentIcons'
import { syncCustomAgentProviders } from '../lib/agentProviders'
import { getLocale, translate, withLocaleLoaded } from '../lib/i18n'
import { DEFAULT_GRID_ID, normalizeProjectGrids, selectProjectGrid } from '../lib/projectGrids'
import type { ProjectMergePlan } from '../lib/projectSync'
import type { SidebarRootItem } from '../lib/sidebarOrder'
import { setStorageNamespace } from '../lib/storageNamespace'
import {
  backupCorruptProjectsFile,
  listProfiles,
  loadProjectsFile,
  type ProfileMeta,
  type ProfilesState,
  pruneAgentHandoffs,
  recordAppEvent,
  recordFrontendError,
  saveProjectsFile,
} from '../lib/tauri'
import { getProjectDefaultCwd, getProjectRepoRoot } from '../lib/terminalFactory'
import { clearAllTtlCaches } from '../lib/ttlCache'
import {
  type AgentHandoffBootstrap,
  type AgentRuntimeProfile,
  type AgentType,
  type BrowserEngine,
  type BrowserPaneOptions,
  type CustomAgentDefinition,
  EMPTY_PROJECTS_FILE,
  type GridLayout,
  type Group,
  type LayoutMode,
  type Locale,
  type OrphanWorktree,
  type Preferences,
  type Project,
  type ProjectOverrideGroup,
  type ProjectsFile,
  type SubTab,
  type Terminal,
  type Theme,
  type ToolingManifest,
  type WorkspaceContainer,
  type WorkspaceRecentTab,
  type WorkspaceTab,
  type WorkspaceViewSnapshot,
} from '../lib/types'
import { setUsageAccess } from '../lib/usageAccess'
import {
  captureWorkspaceSnapshot,
  cloneWorkspaceSnapshot,
  compositionLabel,
  MAX_WORKSPACE_TABS,
  pushWorkspaceHistory,
  replaceCurrentHistorySnapshot,
  sanitizeWorkspaceSnapshot,
} from '../lib/workspaceNavigation'
import { createChatPanesSlice } from './projectsStore.chatPanes'
import { migrate } from './projectsStore.migrations'
import { createGroupsSlice, createProjectsSlice } from './projectsStore.projectSlices'
import { createPreferencesSlice, createSubTabsSlice } from './projectsStore.slices'
import { createContainersSlice, createTerminalsSlice } from './projectsStore.terminalSlices'
import { createWorkspaceSlice } from './projectsStore.workspaceSlices'
import { useUiStore } from './uiStore'

export { getProjectDefaultCwd, getProjectRepoRoot }
export {
  MAX_RECENT_PROJECT_TABS,
  SPAWN_CONCURRENCY_LIMITS,
  UI_ZOOM_LIMITS,
} from './projectsStore.constants'

const SAVE_DEBOUNCE_MS = 500
const SAVE_RETRY_MS = 2_000

export type ProjectsState = ProjectsFile & {
  activeProfileId: string
  profiles: ProfileMeta[]
  hydrated: boolean
  hydrate: () => Promise<void>
  /** True while handleCleanupWorktrees is running, preventing duplicate clicks. */
  isCleaningOrphans: boolean

  // groups
  createGroup: (name: string, color?: string, parentGroupId?: string | null) => Group
  moveGroupToParent: (groupId: string, parentGroupId: string | null, atIndex?: number) => void
  renameGroup: (id: string, name: string) => void
  setGroupColor: (id: string, color: string) => void
  setGroupIconUrl: (id: string, iconUrl: string | undefined) => void
  toggleGroupCollapsed: (id: string) => void
  archiveGroup: (id: string) => void
  unarchiveGroup: (id: string) => void

  suspendGroup: (groupId: string) => void

  resumeGroup: (groupId: string) => void

  deleteGroup: (id: string, mode: 'unassign' | 'cascade') => void
  reorderGroups: (fromIndex: number, toIndex: number) => void
  moveProjectToGroup: (projectId: string, groupId: string | null, atIndex?: number) => void
  reorderProjectInGroup: (projectId: string, fromIndex: number, toIndex: number) => void
  reorderUngrouped: (projectId: string, fromIndex: number, toIndex: number) => void
  moveSidebarRootItem: (
    moved: SidebarRootItem,
    target: SidebarRootItem,
    edge: 'before' | 'after',
  ) => void

  // Named grids within a project.
  createProjectGrid: (projectId: string, name: string) => string | null
  renameProjectGrid: (projectId: string, gridId: string, name: string) => boolean
  toggleProjectGridCollapsed: (projectId: string, gridId: string) => void
  openProjectGrid: (projectId: string, gridId: string) => void
  showProjectGrid: (projectId: string, gridId: string) => void
  moveTerminalToGrid: (projectId: string, terminalId: string, gridId: string) => void
  deleteProjectGrid: (projectId: string, gridId: string, mode: 'move' | 'delete') => Promise<void>
  archiveProjectGrid: (projectId: string, gridId: string) => void
  moveProjectGrid: (projectId: string, gridId: string, beforeId: string | null) => void
  setProjectGridTabHidden: (projectId: string, gridId: string, hidden: boolean) => void
  showHiddenProjectGridTabs: (projectId: string) => void
  setProjectGridTabs: (projectId: string, enabled: boolean) => void

  // projects
  createProject: (args: {
    name: string
    mode?: Project['mode']
    color?: string
    iconUrl?: string
    groupId?: string | null
    defaultCwd?: string
    githubUrl?: string
    firstBootPending?: boolean
  }) => Project
  importProjectFromFile: (data: Project, groupId?: string | null) => Project
  applyProjectMergePlan: (plan: ProjectMergePlan) => void
  setProjectGithubUrl: (id: string, url: string) => void
  setProjectLocalOverrides: (id: string, groups: ProjectOverrideGroup[]) => void
  setProjectToolingManifest: (id: string, manifest: ToolingManifest | undefined) => void
  relocateProject: (id: string, path: string) => void
  renameProject: (id: string, name: string) => void
  archiveProject: (id: string) => void
  unarchiveProject: (id: string) => void
  setProjectHidden: (id: string, hidden: boolean) => void
  setProjectColor: (id: string, color: string | undefined) => void
  setProjectIconUrl: (id: string, iconUrl: string | undefined) => void
  addMarkdownComment: (
    projectId: string,
    comment: Omit<import('../lib/types').MarkdownComment, 'id' | 'createdAt'>,
  ) => void
  removeMarkdownComment: (projectId: string, commentId: string) => void
  setWorktreeMode: (id: string, mode: 'gitWorktree' | 'localCopy') => void
  setValidationCommands: (id: string, commands: string[]) => void
  setHealthCheckCommand: (id: string, command: string) => void
  setHealthCheckPath: (id: string, path: string) => void
  setGsdWatcherEnabled: (id: string, enabled: boolean) => void
  setConflictAgentProvider: (id: string, provider: AgentType) => void
  setConflictAgentModel: (id: string, model: string) => void
  setReviewAgentProvider: (id: string, provider: AgentType) => void
  setReviewAgentModel: (id: string, model: string) => void
  setGraphifyEnabled: (id: string, enabled: boolean) => void
  setAutoWorktree: (id: string, enabled: boolean) => void
  setMergePostAction: (
    id: string,
    action: 'relocateToNewBranch' | 'relocateKeepSession' | 'closeTerminal',
  ) => void
  relocateMergeAgentTerminal: (
    projectId: string,
    terminalId: string,
    opts: { keepSession: boolean },
  ) => Promise<{ ok: boolean; error?: string }>

  migrateProjectTerminalsToWorktrees: (
    projectId: string,
    gsdWatcherEnabledOverride?: boolean,
  ) => Promise<void>

  addOrphanWorktree: (projectId: string, entry: OrphanWorktree) => void
  removeOrphanWorktree: (projectId: string, path: string) => void
  setCleaningOrphans: (value: boolean) => void

  cleanupOrphanWorktrees: (projectId: string) => Promise<{
    cleaned: number
    partial: number
    awaitingUnlock: number
    failed: number
  }>

  deleteProject: (id: string) => void
  setActiveProject: (id: string | null) => void
  setActiveProjectOnly: (id: string | null) => void
  rememberWorkspaceGroupTab: (groupId: string) => void
  closeWorkspaceTab: (tab: WorkspaceRecentTab) => void
  openGroupScope: (groupId: string, mode?: 'append' | 'only') => void
  openProjectWorkspace: (projectId: string) => void
  addProjectToWorkspace: (projectId: string) => void
  openGroupWorkspace: (groupId: string, mode?: 'append' | 'only') => void
  openTerminalWorkspace: (projectId: string, terminalId: string) => void
  addTerminalToWorkspace: (projectId: string, terminalId: string) => void
  addWorkspaceTabToCurrent: (tabId: string) => void
  focusWorkspaceTerminal: (projectId: string, terminalId: string) => void
  activateWorkspaceTab: (tabId: string) => void
  toggleWorkspaceTabPinned: (tabId: string) => void
  closeSavedWorkspaceTab: (tabId: string) => void
  reopenClosedWorkspaceTab: () => void
  navigateWorkspaceHistory: (direction: -1 | 1) => void
  toggleProjectCollapsed: (id: string) => void
  setLayoutMode: (projectId: string, layout: LayoutMode) => void
  setProjectGridLayout: (projectId: string, layout: GridLayout, recordHistory?: boolean) => void
  setGroupLayoutMode: (groupId: string, mode: LayoutMode) => void
  setGroupGridLayout: (groupId: string, layout: GridLayout, recordHistory?: boolean) => void
  setWorkspaceGridLayout: (layout: GridLayout | null, recordHistory?: boolean) => void

  // terminals
  createTerminal: (
    projectId: string,
    args: {
      name: string
      gridId?: string
      cwd: string
      firstTab: {
        type: AgentType
        cwd: string
        extraArgs?: string[]
        runAsAdmin?: boolean
        initialInput?: string
        handoff?: AgentHandoffBootstrap
        runtimeProfile?: AgentRuntimeProfile
        useRouter9?: boolean
        ptyId?: string
      }
      worktreeAgentId?: string
      gsdSyncViewer?: boolean
      ephemeralConflictAgent?: boolean
      ephemeralUtility?: boolean
    },
  ) => Terminal

  createAgentTerminal: (
    projectId: string,
    args: {
      name: string
      gridId?: string
      cwd: string
      firstTab: {
        type: AgentType
        cwd: string
        extraArgs?: string[]
        runAsAdmin?: boolean
        initialInput?: string
        handoff?: AgentHandoffBootstrap
        runtimeProfile?: AgentRuntimeProfile
        useRouter9?: boolean
      }
    },
  ) => Promise<Terminal>

  createFilePane: (projectId: string, args: { filePath: string; name?: string }) => Terminal

  createDiffPane: (
    projectId: string,
    args: { filePath: string; repoRoot: string; staged: boolean; name?: string },
  ) => Terminal

  createWebPane: (projectId: string, args: BrowserPaneOptions) => Terminal
  createGraphifyPane: (projectId: string, cwd: string) => Terminal
  createOrchestratorPane: (projectId: string, cwd: string) => Terminal
  createWorkerPane: (
    projectId: string,
    jobId: string,
    cwd: string,
    options?: { plannerTerminalId?: string; gridId?: string },
  ) => Terminal
  createPluginPane: (projectId: string, pluginId: string, name: string) => Terminal
  createChatPane: (
    projectId: string,
    args: { conversationId: string; name: string; cwd: string; gridId?: string },
  ) => Terminal
  setChatPaneConversation: (projectId: string, terminalId: string, conversationId: string) => void
  turnTerminalIntoChat: (projectId: string, terminalId: string, conversationId: string) => void
  renameTerminal: (projectId: string, terminalId: string, name: string) => void
  setBrowserEngine: (projectId: string, terminalId: string, engine: BrowserEngine) => void

  markGsdSyncViewer: (projectId: string, terminalId: string) => void
  deleteTerminal: (projectId: string, terminalId: string) => void

  deleteTerminalWithWorktreeCleanup: (projectId: string, terminalId: string) => Promise<void>

  killTerminal: (projectId: string, terminalId: string) => void
  moveTerminal: (fromProjectId: string, terminalId: string, toProjectId: string) => void
  setTerminalDisabled: (projectId: string, terminalId: string, disabled: boolean) => void

  setProjectDisabled: (projectId: string, disabled: boolean) => void
  setLaneVisible: (projectId: string, terminalId: string, visible: boolean | null) => void
  setTerminalTopbarPinned: (projectId: string, terminalId: string, pinned: boolean) => void
  /** Opts a terminal in or out of being visible/controllable from paired remote devices. */
  setTerminalRemoteShared: (projectId: string, terminalId: string, shared: boolean) => void

  markTerminalUsed: (projectId: string, terminalId: string) => void

  // workspace containers (substituem activeTerminalIds)

  openPane: (projectId: string, terminalId: string) => void

  closePane: (projectId: string, terminalId: string) => void

  /** Like closePane, but keeps the PTY alive in the background; clicking the terminal in the
   * sidebar reopens its pane and reattaches to the still-running process. */
  minimizePane: (projectId: string, terminalId: string) => void

  togglePane: (projectId: string, terminalId: string) => void

  openContainerWithAllPanes: (projectId: string) => void
  /** Remove container inteiro da workspace. */
  closeContainer: (projectId: string) => void

  closeOtherContainers: (keepProjectId: string) => void
  reorderContainers: (fromIndex: number, toIndex: number) => void
  reorderPaneInContainer: (projectId: string, fromIndex: number, toIndex: number) => void
  groupPanes: (
    projectId: string,
    paneIds: string[],
    options?: { kind?: 'orchestration'; plannerId?: string },
  ) => void
  ungroupPanes: (projectId: string, groupId: string) => void
  setContainerCollapsed: (projectId: string, collapsed: boolean) => void
  setContainerInternalLayout: (projectId: string, layout: LayoutMode) => void
  setFullscreenContainer: (projectId: string | null) => void
  setFullscreenPane: (terminalId: string | null) => void
  setWorkspaceFlat: (flat: boolean) => void

  // sub-tabs
  createSubTab: (
    projectId: string,
    terminalId: string,
    args: {
      type: AgentType
      cwd: string
      name?: string
      extraArgs?: string[]
      runAsAdmin?: boolean
      handoff?: AgentHandoffBootstrap
      runtimeProfile?: AgentRuntimeProfile
    },
  ) => SubTab
  closeSubTab: (projectId: string, terminalId: string, tabId: string) => void
  setActiveTab: (projectId: string, terminalId: string, tabId: string) => void
  setSubTabPtyId: (
    projectId: string,
    terminalId: string,
    tabId: string,
    ptyId: string | null,
  ) => void
  setSubTabCwd: (projectId: string, terminalId: string, tabId: string, cwd: string) => void
  setSubTabCompletionUnread: (
    projectId: string,
    terminalId: string,
    tabId: string,
    unread: boolean,
  ) => void
  setSubTabSessionId: (
    projectId: string,
    terminalId: string,
    tabId: string,
    sessionId: string | undefined,
  ) => void
  setSubTabName: (projectId: string, terminalId: string, tabId: string, name: string) => void
  setSubTabInitialInput: (
    projectId: string,
    terminalId: string,
    tabId: string,
    initialInput: string | undefined,
  ) => void
  setSubTabHandoff: (
    projectId: string,
    terminalId: string,
    tabId: string,
    handoff: AgentHandoffBootstrap | undefined,
  ) => void

  // preferences / cli
  setLanguage: (language: Locale) => void
  setUiTheme: (theme: Theme) => void
  setUiZoom: (zoom: number) => void
  setTerminalTheme: (theme: Theme | null) => void
  setAgentEnabled: (agent: AgentType, enabled: boolean) => void
  setOnboardingDone: (done: boolean) => void
  setPreferences: (patch: Partial<Preferences>) => void
  setCliPath: (agent: AgentType, path: string | null) => void
  addCustomAgent: (definition: CustomAgentDefinition) => void
  updateCustomAgent: (id: string, patch: Partial<CustomAgentDefinition>) => void
  removeCustomAgent: (id: string) => void
}

let saveTimer: ReturnType<typeof setTimeout> | null = null
let pendingSave = false
let lastSaveErrorLoggedAt = 0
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
    void saveProjectsFile(JSON.stringify(payload, null, 2), nextWriteSequence()).catch((error) => {
      pendingSave = true
      console.error('Failed to persist projects.json; retrying.', error)
      const now = Date.now()
      if (now - lastSaveErrorLoggedAt >= 30_000) {
        lastSaveErrorLoggedAt = now
        void recordFrontendError(String(error), null, 'projects.save')
      }
      saveTimer = setTimeout(() => {
        saveTimer = null
        scheduleSave(getState)
      }, SAVE_RETRY_MS)
    })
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

/* ------------ selectors ------------ */

export function selectProjectsById(state: ProjectsState): Map<string, Project> {
  return new Map(state.projects.map((p) => [p.id, p]))
}

/** Map de group.id → Group. */
export function selectGroupsById(state: ProjectsState): Map<string, Group> {
  return new Map(state.groups.map((g) => [g.id, g]))
}

export function selectActiveProject(state: ProjectsState): Project | null {
  if (!state.activeProjectId) return null
  return state.projects.find((p) => p.id === state.activeProjectId) ?? null
}

export function selectActiveContainer(state: ProjectsState): WorkspaceContainer | null {
  if (!state.activeProjectId) return null
  return state.workspace.containers.find((c) => c.projectId === state.activeProjectId) ?? null
}

export function selectFirstWorkspaceTerminal(
  state: ProjectsState,
): { projectId: string; terminalId: string } | null {
  for (const container of state.workspace.containers) {
    if (container.collapsed) continue
    const project = state.projects.find((item) => item.id === container.projectId)
    if (!project) continue
    for (const paneId of container.paneIds) {
      const terminal = project.terminals.find((item) => item.id === paneId)
      if (!terminal || terminal.disabled) continue
      if (terminal.kind && terminal.kind !== 'terminal') continue
      return { projectId: project.id, terminalId: terminal.id }
    }
  }
  return null
}

export type RecentTerminalEntry = {
  projectId: string
  projectName: string
  projectColor: string | undefined
  terminal: Terminal
  lastUsedAt: number
}

export function selectRecentTerminals(n: number) {
  return (state: ProjectsState): RecentTerminalEntry[] => {
    const entries: RecentTerminalEntry[] = []
    for (const p of state.projects) {
      for (const t of p.terminals) {
        entries.push({
          projectId: p.id,
          projectName: p.name,
          projectColor: p.color,
          terminal: t,
          lastUsedAt: t.lastUsedAt ?? 0,
        })
      }
    }
    entries.sort((a, b) => b.lastUsedAt - a.lastUsedAt)
    return entries.slice(0, n)
  }
}
