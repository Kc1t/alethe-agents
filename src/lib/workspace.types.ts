import type {
  AgentType,
  GridLayout,
  GridLayoutHistoryEntry,
  LayoutMode,
  ToolingManifest,
} from './types'

export type SubTab = {
  id: string
  type: AgentType
  name: string
  cwd: string

  lastUsedAt?: number

  ptyId: string | null

  completionUnread?: boolean

  sessionId?: string
  /** Conversations this tab held before `sessionId`, newest first. */
  previousSessionIds?: string[]
  /** Extra args passed to the launcher (e.g. --dangerously-skip-permissions). */
  extraArgs?: string[]
  /** Start a plain Windows shell with administrator privileges. */
  runAsAdmin?: boolean

  initialInput?: string
  /** One-shot context packet used to bootstrap a cross-provider session. */
  handoff?: AgentHandoffBootstrap

  runtimeProfile?: AgentRuntimeProfile
  /** Route this agent's API traffic through the local 9router proxy. */
  useRouter9?: boolean
}

export type AgentHandoffBootstrap = {
  id: string
  contextDir: string
  contextPath: string
  sourceProvider: 'claude' | 'codex'
  sourceSessionId: string
}

export type AgentRuntimeProfile = 'full' | 'lean' | 'diagnostic'

/**
 * How the experimental Agent Canvas and Agent Sandbox workers handle permissions: `ask` keeps the
 * agent's own checks, `bypass` lets it run commands and edit files without asking. The arguments
 * each mode maps to live in `experimentalAgentPolicy.ts`.
 */
export type ExperimentalAgentPermissionMode = 'ask' | 'bypass'

export type PaneKind =
  | 'terminal'
  | 'markdown'
  | 'file'
  | 'image'
  | 'video'
  | 'web'
  | 'graphify'
  | 'diff'
  | 'orchestrator'
  | 'plugin'
  | 'worker'
  | 'chat'

export type BrowserResourceMode = 'app-first' | 'balanced' | 'keep-alive'

/**
 * `native` is a child webview positioned over the pane; `cdp` paints screencast frames from the
 * automation browser onto a canvas, which is ordinary DOM and is the same browser an agent drives.
 */
export type BrowserEngine = 'native' | 'cdp'

export type BrowserPaneConfig = {
  /** Whether scripts may run in the private webview. Defaults to true. */
  javascriptEnabled?: boolean
  /** Page zoom applied to the private webview. Defaults to 1. */
  zoom?: number
  /** How aggressively a hidden native webview is released. Defaults to app-first. */
  resourceMode?: BrowserResourceMode
  /** Which surface renders the page. Defaults to native. */
  engine?: BrowserEngine
  /**
   * Attach to this tab in the shared browser instead of opening a new one. Set when a pane is
   * created to watch a page an agent opened, so the pane shows that page rather than a copy.
   */
  watchTargetId?: string
}

export type BrowserPaneOptions = BrowserPaneConfig & {
  url: string
  name?: string
}

export type Terminal = {
  gridId?: string
  id: string
  name: string
  cwd: string
  tabs: SubTab[]
  activeTabId: string
  disabled: boolean
  laneVisible: boolean | null
  /** Keeps terminal controls in a fixed topbar instead of revealing them on hover. */
  topbarPinned?: boolean
  /**
   * Set once the user renames this pane through the sidebar's Rename action. Sidebar rows
   * otherwise prefer a live auto-derived title (the Claude session title, or the active
   * sub-tab's agent-type name) over `name` — this flag lets an explicit rename win instead of
   * being silently shadowed by that.
   */
  customName?: boolean

  lastUsedAt?: number

  kind?: PaneKind

  filePath?: string

  url?: string
  /** Runtime settings for a private native browser pane. */
  browserConfig?: BrowserPaneConfig

  /** The plugin this pane shows the profile of, on a `plugin` pane. */
  pluginId?: string

  /** The person chose to orchestrate when creating this session, so its agent does not ask. */
  orchestrate?: boolean

  workerJobId?: string
  // The chat conversation a `chat` pane shows.
  chatConversationId?: string
  // The planner terminal (not its pty) that delegated the job a `worker` pane follows.
  workerPlannerId?: string

  worktreeAgentId?: string

  staged?: boolean

  gsdSyncViewer?: boolean
  /**
   * Marks this terminal as the EPHEMERAL conflict-resolution agent
   * (`mergeStore.ts` — "born, resolves, dies"). Must never be treated as a
   * trackable agent worktree: excluded from the GSD Sync watcher/plugin
   * (`useGsdSyncSessionsWatcher`/`gsdOpenCodePluginWrite`) — without this
   * exclusion the GSD plugin got installed on this disposable terminal like
   * any normal worktree, creating a real child session that went orphaned
   * (pointing at an already-deleted folder) the moment the ephemeral agent
   * was torn down at the end of the merge.
   */
  ephemeralConflictAgent?: boolean
  /**
   * Marks a disposable utility terminal (a "Review"/"Test" session from the
   * Merge Center — born, serves manual review, dies) that must NEVER be
   * treated as a candidate "pure repository root" in `getProjectRepoRoot`.
   * These terminals have `cwd` = the worktree of the agent under review, but
   * no `worktreeAgentId`/`gsdSyncViewer`, so the root heuristic picked them
   * as a reference by mistake, contaminating `repo` with the worktree path
   * instead of the real root, and the agent's card vanished from the Merge
   * Center while the review/test session was open (same bug class already
   * fixed for `gsdSyncViewer`).
   */
  ephemeralUtility?: boolean
  /** @deprecated Migration-only. Superseded by `remoteShared` (opt-in). */
  remoteExcluded?: boolean
  /** Exposes this terminal and its output to paired remote devices. Off by default. */
  remoteShared?: boolean
}

export type PaneGroup = {
  id: string
  paneIds: string[]
  /** Dedicated groups keep related panes together without changing the project's outer layout. */
  kind?: 'orchestration'
  /**
   * The terminal an orchestration board was opened for. A terminal that was already grouped brings
   * its group along, so it is not always the first pane.
   */
  plannerId?: string
}

export type OrphanWorktree = {
  path: string
  mode: 'gitWorktree' | 'localCopy'

  requiresRawDeletion?: boolean

  pruneOnly?: boolean

  cleanAttempts?: number
  /** Reason of the administrative `git worktree lock`, when that is the current block. */
  adminLockReason?: string
}

export type ProjectGrid = {
  id: string
  name: string
  collapsed: boolean
  layoutMode: LayoutMode
  gridLayout?: GridLayout
  gridLayoutHistory?: GridLayoutHistoryEntry[]
  archived?: boolean
  tabHidden?: boolean
}

export type Project = {
  grids?: ProjectGrid[]
  activeGridId?: string
  gridTabs?: boolean
  id: string
  name: string
  /** Determines which workspace opens when the project is selected. */
  mode?: 'standard' | 'agentSandbox'
  color?: string

  iconUrl?: string

  groupId: string | null

  defaultCwd?: string
  terminals: Terminal[]
  /** Blocos visuais criados selecionando panes com Shift. */
  paneGroups?: PaneGroup[]

  markdownComments?: MarkdownComment[]
  layoutMode: LayoutMode

  gridLayout?: GridLayout
  /** Most recently saved custom layouts for this project. */
  gridLayoutHistory?: GridLayoutHistoryEntry[]
  collapsed: boolean
  /** Hidden from the sidebar until restored from Preferences. */
  archived?: boolean
  /** Kept out of the sidebar until hidden projects are revealed for the session. */
  hidden?: boolean
  createdAt: number
  // --- RFC-009 / RFC-003 — Multi-Agent settings ---
  worktreeMode?: 'gitWorktree' | 'localCopy'
  validationCommands?: string[]
  /** Command that boots the app for the live health probe (Test/Integrate). Must
   *  respect the PORT env var (health_probe injects a free port into it).
   *  Empty/undefined = probe disabled. */
  healthCheckCommand?: string
  /** HTTP path checked by the probe (e.g. "/", "/health"). Defaults to '/' when empty. */
  healthCheckPath?: string
  gsdWatcherEnabled?: boolean

  conflictAgentProvider?: AgentType

  conflictAgentModel?: string

  reviewAgentProvider?: AgentType

  reviewAgentModel?: string

  graphifyEnabled?: boolean

  autoWorktree?: boolean

  githubUrl?: string

  firstBootPending?: boolean

  /** Terminal behavior after a merge is accepted (relocate to a new branch or close). */
  mergePostAction?: 'relocateToNewBranch' | 'relocateKeepSession' | 'closeTerminal'

  orphanWorktrees?: OrphanWorktree[]

  toolingManifest?: ToolingManifest
  pendingRelocation?: { originalPath: string }
  localOverrides?: ProjectOverrideGroup[]
}

export type ProjectOverrideGroup = 'agents' | 'tooling'

export type MarkdownComment = {
  id: string
  path: string
  quote: string
  note: string
  start: number
  end: number
  createdAt: number
}

export type Group = {
  id: string
  name: string
  color: string

  iconUrl?: string
  collapsed: boolean

  projectIds: string[]

  parentGroupId: string | null

  layoutMode?: LayoutMode

  gridLayout?: GridLayout
  /** Most recently saved custom layouts for this group. */
  gridLayoutHistory?: GridLayoutHistoryEntry[]

  suspended?: boolean

  archived?: boolean
  createdAt: number
}

export type WorkspaceContainer = {
  /** Present for a project grid; absent for explicitly composed pane selections. */
  gridId?: string
  projectId: string

  paneIds: string[]

  lastUsedAt?: number

  size: number
  internalLayout: LayoutMode
  collapsed: boolean
}

/** A pane named by its project, as picked in the sidebar. */
export type WorkspacePaneRef = {
  projectId: string
  terminalId: string
}

export type WorkspaceRecentTab = {
  kind: 'project' | 'group'
  id: string
}

export type WorkspaceTabKind = 'project' | 'group' | 'terminal' | 'composition'

export type WorkspaceViewSnapshot = {
  containers: WorkspaceContainer[]
  activeProjectId: string | null
  activeGroupId: string | null
  focusedTerminalId: string | null
  workspaceFlat: boolean
  fullscreenContainerId: string | null
  workspaceGridLayout?: GridLayout
}

export type WorkspaceTab = {
  id: string
  kind: WorkspaceTabKind
  sourceId?: string
  sourceProjectId?: string
  label: string
  /** A name the user gave the tab; shown instead of `label`, which follows the tab's contents. */
  customLabel?: string
  color?: string
  iconUrl?: string

  pinned?: boolean
  snapshot: WorkspaceViewSnapshot
  createdAt: number
  updatedAt: number
}

export type WorkspaceHistoryEntry = {
  id: string
  tabId: string
  label: string
  snapshot: WorkspaceViewSnapshot
  visitedAt: number
}

export type TerminalCreationPreset = {
  name: string
  cwd: string
  firstTab: {
    type: AgentType
    cwd: string
    extraArgs?: string[]
    runAsAdmin?: boolean
    runtimeProfile?: AgentRuntimeProfile
    useRouter9?: boolean
  }
}
