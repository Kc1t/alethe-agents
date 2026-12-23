import type { ProjectMergePlan } from '../lib/projects/projectSync'
import type { SidebarRootItem } from '../lib/sidebar/sidebarOrder'
import type { ProfileMeta } from '../lib/tauri'
import type {
  AgentHandoffBootstrap,
  AgentRuntimeProfile,
  AgentType,
  BrowserEngine,
  BrowserPaneOptions,
  CustomAgentDefinition,
  GridLayout,
  Group,
  LayoutMode,
  Locale,
  OrphanWorktree,
  Preferences,
  Project,
  ProjectOverrideGroup,
  ProjectsFile,
  SubTab,
  Terminal,
  Theme,
  ToolingManifest,
  WorkspacePaneRef,
  WorkspaceRecentTab,
} from '../lib/types'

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
  openTerminalsTogether: (panes: WorkspacePaneRef[]) => void
  addWorkspaceTabToCurrent: (tabId: string) => void
  focusWorkspaceTerminal: (projectId: string, terminalId: string) => void
  /** Shows the pane in its project's tab (reused or created) and switches to that tab. */
  openPaneInProjectTab: (projectId: string, paneId: string) => void
  /** Moves the pane out of the open tab into `tabId`, then switches to that tab. */
  movePaneToTab: (projectId: string, paneId: string, tabId: string) => void
  /** Moves the pane out of the open tab into a tab of its own, then switches to it. */
  movePaneToNewTab: (projectId: string, paneId: string) => void
  /** Moves the focused (or given) on-screen pane to the next tab, wrapping. False when nothing moved. */
  moveFocusedPaneToNextTab: (paneId?: string) => boolean
  /** Moves the focused (or given) on-screen pane to the previous tab, wrapping. */
  moveFocusedPaneToPreviousTab: (paneId?: string) => boolean
  activateWorkspaceTab: (tabId: string) => void
  toggleWorkspaceTabPinned: (tabId: string) => void
  /** A blank name clears the custom one, so the tab follows its contents again. */
  renameWorkspaceTab: (tabId: string, name: string) => void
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
      /** Automatic spawns join the open tab instead of switching to the project's tab. */
      joinOpenTab?: boolean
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

  /**
   * A pane showing one file. `gridId` places it in that project grid; `inProjectTab` opens it in
   * the project's own workspace tab instead of the tab on screen.
   */
  createFilePane: (
    projectId: string,
    args: { filePath: string; name?: string; gridId?: string; inProjectTab?: boolean },
  ) => Terminal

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
