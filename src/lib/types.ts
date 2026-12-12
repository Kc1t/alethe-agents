import { DEFAULT_THEME_SYNC, type ThemeSync } from './appearance.types'

export type { ThemeSync } from './appearance.types'

/** Agent providers that ship with the app; their data lives in this file. */
export type BuiltinAgentType =
  | 'shell'
  | 'wsl'
  | 'claude'
  | 'codex'
  | 'copilot'
  | 'cursor'
  | 'opencode'
  | 'freebuff'
  | 'mimo'
  | 'antigravity'
  | 'kiro'
  | 'kimi'
  | 'grok'
  | 'codewhale'

/**
 * An agent type id. Open on purpose: plugins contribute agent providers at
 * runtime, so an unknown string here is a contributed provider, not a bug. Use
 * `isBuiltinAgentType` or the resolvers in `agentProviders.ts` before assuming
 * an id resolves.
 */
export type AgentType = BuiltinAgentType | (string & {})

/** Providers whose subscription usage Alethe can read. */
export type UsageProviderId = 'claude' | 'codex' | 'antigravity' | 'kimi' | 'openrouter'

export const AGENT_TYPE_LABELS: Record<BuiltinAgentType, string> = {
  claude: 'Claude Code',
  codex: 'Codex',
  copilot: 'GitHub Copilot',
  cursor: 'Cursor',
  antigravity: 'Antigravity',
  opencode: 'OpenCode',
  mimo: 'Mimo',
  freebuff: 'Freebuff',
  kiro: 'Kiro CLI',
  kimi: 'Kimi Code',
  grok: 'Grok Build',
  codewhale: 'Codewhale',
  shell: 'Shell',
  wsl: 'WSL',
}

export const ALL_AGENT_TYPES: BuiltinAgentType[] = [
  'claude',
  'codex',
  'copilot',
  'cursor',
  'antigravity',
  'opencode',
  'mimo',
  'freebuff',
  'kiro',
  'kimi',
  'grok',
  'codewhale',
  'shell',
  'wsl',
]

/** Types that open a plain shell — no agent CLI session semantics. */
export function isShellAgentType(agent: AgentType): boolean {
  return agent === 'shell' || agent === 'wsl'
}

/** Built-in CLI binary, when it differs from the agent id. */
const BUILTIN_CLI_COMMANDS: Partial<Record<BuiltinAgentType, string | null>> = {
  shell: null,
  wsl: 'wsl.exe',
  antigravity: 'agy',
  cursor: 'cursor-agent',
  kiro: 'kiro-cli',
}

/** Built-ins only. Use `resolveAgentCliCommand` to also reach contributed providers. */
export function agentCliCommand(agent: AgentType): string | undefined {
  if (!(agent in AGENT_TYPE_LABELS)) return undefined
  const mapped = BUILTIN_CLI_COMMANDS[agent as BuiltinAgentType]
  if (mapped === null) return undefined
  return mapped ?? agent
}

/** Where a custom agent icon comes from: a built-in preset, a local .ico asset, or a PNG link. */
export type CustomAgentIconSpec =
  | { kind: 'preset'; key: string }
  | { kind: 'file'; assetId: string }
  | { kind: 'url'; href: string }

/** User-defined custom agent stored in preferences. Never a built-in. */
export type CustomAgentDefinition = {
  /** Slug: ^[a-z0-9-]{2,32}$, unique, never a BuiltinAgentType. */
  id: string
  /** Display label shown everywhere the built-ins appear. */
  label: string
  /** CLI invocation as typed by the user: binary plus optional default args. */
  cliCommand: string
  /** Optional flag that skips permission prompts (e.g. --allow-all). */
  unrestrictedFlag?: string | null
  /** An `--agent-*` CSS custom property, including the leading dashes. */
  accentToken?: string
  /** Legacy icon preset key. Prefer `iconSpec`; kept so older files still render. */
  icon?: string
  /** Discriminated icon spec. Absent means the legacy `icon` preset key. */
  iconSpec?: CustomAgentIconSpec
}

export type Locale = 'en' | 'pt-BR' | 'zh-CN'

export type LayoutMode = 'auto' | 'spotlight' | 'sidebar' | 'grid'

export type GridCell = {
  col: number
  row: number
  colSpan: number
  rowSpan: number
}

export type GridLayout = {
  cols: number
  rows: number

  cells: Record<string, GridCell>

  colSizes?: number[]

  rowSizes?: number[]
}

export type GridLayoutHistoryEntry = {
  id: string
  savedAt: number
  layout: GridLayout
}

/** Themes whose token blocks live in `src/styles/theme.css`. */
export type BuiltinTheme =
  | 'dark'
  | 'light'
  | 'dracula'
  | 'nord'
  | 'gruvbox'
  | 'solarized'
  | 'tokyo-night'
  | 'vscode'
  | 'min-dark'
  | 'min-light'
  | 'elite-original'
  | 'elite-pure-black'
  | 'elite-indigo'
  | 'elite-blush'
  | 'catppuccin-frappe'
  | 'gruvbox-material'

/**
 * A theme id. Open on purpose: plugins contribute themes at runtime, so an
 * unknown string here is a plugin theme, not a bug. Use `isBuiltinTheme` or the
 * theme registry before assuming an id resolves.
 */
export type Theme = BuiltinTheme | (string & {})

/** Native desktop icon variants. The UI theme and app icon theme are independent. */
export type AppIconTheme = 'elite-original' | 'elite-pure-black' | 'elite-indigo' | 'elite-blush'

export type VisualStyle = 'normal' | 'clean'

export type MotionPreference = 'animated' | 'reduced'

export type SetupWalkthroughStep = 'project' | 'appearance'

export const SETUP_WALKTHROUGH_STEPS: SetupWalkthroughStep[] = ['project', 'appearance']

export type FeatureId =
  | 'browser'
  | 'graphify'
  | 'aiMemory'
  | 'mcp'
  | 'playwright'
  | 'orchestrator'
  | 'prs'
  | 'gsdSync'
  | 'wsl'
  | 'agentsPanel'

export type TodoItem = {
  id: string
  title: string
  completed: boolean
  tags: string[]

  projectId?: string

  /** Set when this todo was created from a GitHub PR via the Open PRs tab. */
  prUrl?: string
  prNumber?: number
  /** "owner/name". */
  prRepo?: string
}

export type PomodoroPhase = 'idle' | 'work' | 'shortBreak' | 'longBreak'
export type PomodoroStatus = 'idle' | 'running' | 'paused' | 'finished'

/** Durable snapshot mirrored from `pomodoroStore` into `preferences` so a running
 *  session survives an app restart (see `src/stores/pomodoroStore.ts`). */
export type PomodoroSessionSnapshot = {
  phase: PomodoroPhase
  status: PomodoroStatus
  /** Epoch ms when the current phase ends. Null when idle or paused. */
  endsAt: number | null
  /** Frozen remaining time, set only while paused. */
  remainingMsAtPause: number | null
  cyclesCompleted: number
  focusTodoId: string | null
}

export type SubTab = {
  id: string
  type: AgentType
  name: string
  cwd: string

  lastUsedAt?: number

  ptyId: string | null

  completionUnread?: boolean

  sessionId?: string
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

/** Unrestricted-mode flag per agent (skip permissions / approvals). */
export const UNRESTRICTED_FLAG: Record<BuiltinAgentType, string | null> = {
  shell: null,
  wsl: null,
  claude: '--dangerously-skip-permissions',
  codex: '--dangerously-bypass-approvals-and-sandbox',
  copilot: '--allow-all',
  cursor: '--force',
  opencode: '--dangerously-skip-permissions',

  freebuff: null,
  mimo: null,
  antigravity: '--dangerously-skip-permissions',
  kiro: '--trust-all-tools',
  kimi: '--yolo',
  grok: '--yolo',
  // Codewhale Full Access is a TUI posture (Shift+Tab / /config), not a launch flag.
  codewhale: null,
}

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

export const ROUTER9_DEFAULT_PORT = 20128

/** When a message shortcut shows on a worker. */
export type ShortcutRule = 'any' | 'finished' | 'finishedIsolated'

/** A one-click instruction for the planner, written into its terminal for the person to edit. */
export type OrchestratorShortcut = {
  id: string
  name: string
  text: string
  rule: ShortcutRule
}

/** One named body of engineering rules handed to workers. `general` always applies. */
export type RuleSet = {
  id: string
  name: string
  text: string
}

/** Which 9router install Alethe runs: the one it manages, or one the user installed themselves. */
export type Router9Source = 'managed' | 'external'

/** Where routed agents connect: the local 9router process, or a hosted 9router-compatible gateway. */
export type Router9Mode = 'local' | 'remote'

/** Model ids the gateway expects. An empty id keeps the agent's own default. */
export type Router9Models = {
  opus: string
  sonnet: string
  haiku: string
  codex: string
}

/** 9router routing. Opt-in and off by default — nothing is installed or started implicitly. */
export type Router9Preferences = {
  enabled: boolean
  autoStart: boolean
  mode: Router9Mode
  source: Router9Source
  port: number
  /** Endpoint key issued by the 9router dashboard. Stored in plaintext, like the Spotify secret. */
  apiKey: string
  /** Remote mode: gateway base URL, without the `/v1` suffix. */
  remoteUrl: string
  models: Router9Models
  defaultForNewAgents: boolean
}

export const DEFAULT_ROUTER9_PREFERENCES: Router9Preferences = {
  enabled: false,
  autoStart: false,
  mode: 'local',
  source: 'managed',
  port: ROUTER9_DEFAULT_PORT,
  apiKey: '',
  remoteUrl: '',
  models: { opus: '', sonnet: '', haiku: '', codex: '' },
  defaultForNewAgents: false,
}

/** A named preset for delegated workers. A delegate call that names it gets exactly these values. */
export type OrchestrationRole = {
  name: string
  agent: 'codex' | 'claude'
  /** null runs the CLI's default model. */
  model: string | null
  /** Reasoning effort, as the chosen CLI names it; null keeps the CLI's setting. */
  effort: string | null
  /** Codex read-only sandbox. Always false for Claude. */
  readOnly: boolean
  /** null uses the default budget; 0 lets the worker run without a limit. */
  timeoutSeconds: number | null
  /**
   * Another role to run instead while this one's provider is past 80% of its quota. A read-only
   * role only falls back to a read-only one.
   */
  fallback?: string | null
  /**
   * The planner agent this row is for; absent serves any planner. A row for the planner's own agent
   * wins over the row for any with the same name.
   */
  orchestrator?: 'claude' | 'codex'
}

export type OrchestrationStrategy =
  'auto' | 'economy' | 'balanced' | 'quality' | 'research' | 'parallel' | 'rescue'

export type OrchestrationSkillProvider = 'codex' | 'claude' | 'agy' | 'kimi'

/** Preferences consumed by the bundled local skill even when its MCP backend is unavailable. */
export type OrchestrationSkillSettings = {
  backend: 'auto' | 'skill' | 'mcp'
  defaultStrategy: OrchestrationStrategy
  providerSwitch: 'ask' | 'automatic' | 'never'
  /** Provider whose allowance the user wants to preserve. */
  conserveProvider: OrchestrationSkillProvider | null
  /** First provider considered for provider: auto; null keeps the built-in order. */
  preferredProvider: OrchestrationSkillProvider | null
}

export type OrchestrationSettings = {
  roles: OrchestrationRole[]
  /** Workers running at the same time. */
  maxConcurrent: number
  /** Budget per worker when a call names none; 0 means no limit. */
  defaultTimeoutSeconds: number
  /** Codex plugin ids (`name@marketplace`) turned off in worker threads. */
  workerDisabledPlugins: string[]
  /** Kind/effort/quota rules that pick a role when the planner leaves the choice to Alethe. */
  routing: RoutingSettings
  /** Portable preferences exported for the bundled MCP-free orchestration skill. */
  skill: OrchestrationSkillSettings
}

/** Task category the planner reports on a delegate call; drives routing rules. */
export type DelegateKind = 'research' | 'code' | 'review' | 'command' | 'scrap' | 'docs'

/** Coarse effort the planner assigns to a delegated task; drives routing rules. */
export type EffortClass = 'light' | 'standard' | 'deep'

/** A quota condition: the named window must sit below `below` percent for the rule to fire. */
export type QuotaGate = {
  agent: 'claude' | 'codex'
  /** Claude: 5h / 7d / 7d-Opus. Codex reads 'opus' as its secondary (weekly) window. */
  window: 'short' | 'week' | 'opus'
  below: number
}

/** First matching enabled rule wins; the delegate call runs as the named role. */
export type RoutingRule = {
  id: string
  enabled: boolean
  /** Kinds the rule matches; empty matches any kind. */
  kinds: DelegateKind[]
  /** Effort classes the rule matches; empty matches any effort. */
  efforts: EffortClass[]
  /** Every gate must pass for the rule to fire. */
  gates: QuotaGate[]
  /** Name of the OrchestrationRole the matching call runs as. */
  role: string
}

export type RoutingPresetId = 'economy' | 'balanced' | 'performance' | 'custom'

export type RoutingSettings = {
  preset: RoutingPresetId
  /** Evaluated in order; the first matching enabled rule wins. */
  rules: RoutingRule[]
  /** Quota percent past which a provider counts as critical. Default 80. */
  criticalThreshold: number
  /** Lets deep-effort calls route to Opus-class roles. Default true. */
  allowOpusOnDeep: boolean
  /** What a delegate call does when every provider sits past criticalThreshold. Default 'ask'. */
  onBothCritical: 'ask' | 'run-cheapest' | 'block'
}

export const DEFAULT_ROUTING_SETTINGS: RoutingSettings = {
  preset: 'balanced',
  rules: [],
  criticalThreshold: 80,
  allowOpusOnDeep: true,
  onBothCritical: 'ask',
}

export type CloudVoiceProviderId = 'openai' | 'elevenlabs' | 'gemini' | 'openrouter'
export type VoiceServerKind = 'openai' | 'fish'
export interface VoiceServer {
  id: string
  name: string
  kind: VoiceServerKind
  baseUrl: string
  model: string | null
  hasKey: boolean
}
export type VoiceServerErrorKind =
  'policy' | 'network' | 'timeout' | 'auth' | 'badRequest' | 'badAudio' | 'missing' | 'other'
export type VoiceProviderFlags = Partial<
  Record<CloudVoiceProviderId, { configured: boolean; invalid: boolean }>
>

export type Preferences = {
  voiceProviders: VoiceProviderFlags
  language: Locale
  uiTheme: Theme
  themeSync: ThemeSync
  /** Application-wide visual language. Normal preserves the production UI. */
  visualStyle: VisualStyle
  /** Controls decorative motion while preserving static artwork. */
  motionPreference: MotionPreference
  /** Native desktop icon theme. Defaults to Dark independently from the UI theme. */
  appIconTheme: AppIconTheme
  /** Zoom global da WebView. 1 = 100%. */
  uiZoom: number

  windowOpacity: number
  terminalTheme: Theme | null
  enabledAgents: Record<AgentType, boolean>
  customAgents: CustomAgentDefinition[]
  onboardingDone: boolean

  workspaceFlat: boolean

  fullscreenContainerId: string | null

  isolatedPaneId: string | null

  firstLaunchAt: number | null
  /** Nome exibido no welcome modal. */
  displayName: string
  /** Profile picture URL chosen at local sign-up. */
  profileImageUrl: string

  accountCreated: boolean

  alwaysStartOnHome: boolean

  alwaysStartUnrestricted: boolean
  sidebarLayout: 'minimal' | 'sessions'
  defaultRuntimeProfile: AgentRuntimeProfile
  lastSessionMode: 'chat' | 'terminal'
  /**
   * Permission mode of the experimental Agent Canvas and Agent Sandbox workers. A per-machine
   * choice: it is deliberately left out of cloud sync.
   */
  experimentalAgentPermissionMode: ExperimentalAgentPermissionMode
  /** Last scope chosen in the handoff dialog. */
  handoffScope: HandoffScope
  /** Last terminal configuration submitted through the creation modal. */
  lastTerminalCreation: TerminalCreationPreset | null

  topbarStyle: 'classic' | 'three-areas'
  /** Git control placement: left or right sidebar. */
  /** @deprecated Migrated into `viewPlacements.git`. Read only by the migration. */
  gitControlPlacement?: 'left' | 'right'
  /** Sidebar a contributed view sits in, overriding the container its manifest declares. */
  viewPlacements: Record<string, 'left' | 'right'>

  /** Non-secret Spotify Developer Dashboard identifier for Now Playing. */
  spotifyClientId: string
  /** Runtime-only input. Persistence strips it after the backend migrates legacy values. */
  spotifyClientSecret: string
  /** Shows Alethe's current activity on the Discord profile. */
  discordRichPresenceEnabled: boolean
  /**
   * Consent to read each provider's usage: doing so uses the credentials of the installed CLI and
   * contacts the provider. Off for a new profile; nothing reads a provider that is off.
   */
  usageAccess: Record<UsageProviderId, boolean>
  /** Usage cards shown in the AI usage details modal and the home usage strip. */
  usageShowClaude: boolean
  usageShowCodex: boolean
  usageShowAntigravity: boolean
  usageShowKimi: boolean
  usageShowOpenRouter: boolean
  /** Optional items shown on the right side of the topbar. */
  topbarShowClaudeUsage: boolean
  topbarShowCodexUsage: boolean
  topbarShowAntigravityUsage: boolean
  topbarShowKimiUsage: boolean
  topbarShowOpenRouterUsage: boolean
  topbarShowSync: boolean
  topbarShowProfile: boolean
  topbarShowMemory: boolean
  /** Status pill for the local 9router proxy, with a one-click stop. */
  topbarShowRouter9: boolean
  /** Starts the LAN remote listener on launch. Off until the user opts in. */
  remoteEnabled: boolean
  /** Maximum number of authenticated LAN remote devices. Default 1. */
  remoteMaxDevices: number
  /** Remote session lifetime in seconds. Default 1 hour. */
  remoteSessionExpirySecs: number
  /** Paired devices can read terminals but never send input. Default true. */
  remoteReadOnly: boolean
  /** Allows remote input on plain shell tabs, not only agent tabs. Default false. */
  remoteAllowShellInput: boolean
  /** Binds the remote listener to the machine's Tailscale address instead of the LAN. Default false. */
  remoteUseTailscale: boolean

  enabledFeatures: Record<FeatureId, boolean>
  /** Roles and limits for delegated workers, sent to the orchestrator. */
  orchestration: OrchestrationSettings
  // UI-only, so it stays out of `orchestration`, which is sent to the Rust core as-is.
  workersOnScreen: boolean
  // Gives the focused pane more room in the grid when five or more panes are on screen.
  expandFocusedPane: boolean
  /** Playwright MCP: attach to the shared/pane browser, or launch its own. */
  playwrightBrowserMode: 'shared' | 'dedicated'
  /** Only used when playwrightBrowserMode is 'dedicated'. */
  playwrightDedicatedHeadless: boolean
  /** Legacy: the Todo List plugin owns this now. Read by its migration only. */
  todoStoragePath: string
  /** Scope the MCP panel opens on. */
  mcpDefaultScope: McpScope
  /** True once the MCP setup prompt has been shown or dismissed. */
  mcpOnboardingSeen: boolean

  /** Home checklist that continues the setup after onboarding hands over the app. */
  setupWalkthrough: Record<SetupWalkthroughStep, boolean>
  /** True once the user dismisses the Home checklist by hand. */
  setupWalkthroughHidden: boolean

  leftSidebarVisible: boolean
  rightSidebarVisible: boolean
  leftSidebarWidth: number
  rightSidebarWidth: number

  notifyOnLimitReset: boolean
  /** How many PTYs may spawn in parallel (global queue). Default 3. */
  spawnConcurrency: number

  resourcePolicy: ResourcePolicyPreferences

  workspaceGridLayout?: GridLayout
  /** Most recently saved custom layouts for the workspace. */
  workspaceGridLayoutHistory?: GridLayoutHistoryEntry[]
  /**
   * Absolute path to the binary plain shell tabs spawn. Null keeps the per-platform auto-detect
   * (`pwsh` → `powershell` on Windows, `$SHELL` elsewhere).
   */
  shellPath: string | null
  /** Font stack for the terminal. A Nerd Font is required for prompts such as oh-my-posh. */
  terminalFontFamily: string
  // Default false keeps scrolling and searching with the pane in the classic renderer.
  claudeFullscreen?: boolean
  /**
   * v3: Node.js heap profile for agents (Claude, Codex, OpenCode).
   * Injects --max-old-space-size and UV_THREADPOOL_SIZE into the PTY environment.
   */
  nodeHeapProfile?: 'conservative' | 'balanced' | 'performance'

  gsdSyncModelChain?: string[]

  /** `null` means "use Alethe's built-ins"; any array — including an empty one — is the person's own list. */
  orchestratorShortcuts: OrchestratorShortcut[] | null

  /** null means "use Alethe's"; any array — empty included — is the person's own list. */
  workerRuleSets: RuleSet[] | null

  router9?: Router9Preferences

  /** Pomodoro cycle durations, in minutes. */
  pomodoroWorkMinutes: number
  pomodoroShortBreakMinutes: number
  pomodoroLongBreakMinutes: number
  /** Mirrors `pomodoroStore`'s running session so it survives an app restart. */
  pomodoroSession: PomodoroSessionSnapshot | null

  toolingManifest?: ToolingManifest
}

export type ResourcePolicyMode = 'smart-lru' | 'manual'

export type ResourcePolicyPreferences = {
  mode: ResourcePolicyMode
  /** True only after the user explicitly enables automatic runtime parking. */
  automaticParkingOptIn: boolean
  memoryBudgetMb: number
  warningThresholdMb: number
  recoveryTargetMb: number
  hiddenAgentIdleMinutes: number
  hiddenShellIdleMinutes: number
  spawnGraceSeconds: number
}

export type ProjectsFile = {
  version: 9
  groups: Group[]

  ungroupedOrder: string[]
  // Root groups and ungrouped projects interleaved, as "group:<id>" and "project:<id>"
  rootOrder?: string[]
  projects: Project[]

  /**
   * Owned by the Todo List plugin now, and read only by its one-time
   * migration. Kept persisted so removing the plugin cannot lose the list.
   */
  todos: TodoItem[]
  activeProjectId: string | null

  workspace: {
    containers: WorkspaceContainer[]

    recentProjectIds: string[]

    recentTabs: WorkspaceRecentTab[]

    tabs: WorkspaceTab[]

    closedTabs?: WorkspaceTab[]
    activeTabId: string | null
    activeGroupId: string | null
    focusedTerminalId: string | null
    history: WorkspaceHistoryEntry[]
    historyIndex: number
  }
  preferences: Preferences
  cliPaths: Partial<Record<AgentType, string>>
}

/** Ships with Windows and macOS; none of these carry Powerline or Nerd Font glyphs. */
export const DEFAULT_TERMINAL_FONT_FAMILY = 'Cascadia Mono, Consolas, "Courier New", monospace'

export const DEFAULT_PREFERENCES: Preferences = {
  voiceProviders: {},
  language: 'en',
  uiTheme: 'elite-pure-black',
  themeSync: DEFAULT_THEME_SYNC,
  visualStyle: 'clean',
  motionPreference: 'reduced',
  appIconTheme: 'elite-indigo',
  uiZoom: 0.9,
  windowOpacity: 1,
  terminalTheme: 'dark-lemon',
  enabledAgents: {
    shell: true,
    wsl: true,
    claude: true,
    codex: true,
    copilot: true,
    cursor: true,
    antigravity: true,
    opencode: true,
    freebuff: true,
    mimo: true,
    kiro: true,
    kimi: true,
    grok: true,
    codewhale: true,
  },
  customAgents: [],
  onboardingDone: false,
  workspaceFlat: false,
  fullscreenContainerId: null,
  isolatedPaneId: null,
  firstLaunchAt: null,
  displayName: '',
  profileImageUrl: '',
  accountCreated: false,
  alwaysStartOnHome: false,
  alwaysStartUnrestricted: false,
  sidebarLayout: 'sessions',
  defaultRuntimeProfile: 'lean',
  lastSessionMode: 'terminal',
  experimentalAgentPermissionMode: 'ask',
  handoffScope: 'full',
  lastTerminalCreation: null,
  topbarStyle: 'classic',
  viewPlacements: {},
  spotifyClientId: '',
  spotifyClientSecret: '',
  discordRichPresenceEnabled: false,
  usageAccess: { claude: false, codex: false, antigravity: false, kimi: false, openrouter: false },
  usageShowClaude: true,
  usageShowCodex: true,
  usageShowAntigravity: true,
  usageShowKimi: true,
  usageShowOpenRouter: true,
  topbarShowClaudeUsage: true,
  topbarShowCodexUsage: true,
  topbarShowAntigravityUsage: true,
  topbarShowKimiUsage: false,
  topbarShowOpenRouterUsage: true,
  topbarShowSync: true,
  topbarShowProfile: true,
  topbarShowMemory: true,
  topbarShowRouter9: false,
  remoteEnabled: false,
  remoteMaxDevices: 1,
  remoteSessionExpirySecs: 3600,
  remoteReadOnly: true,
  remoteAllowShellInput: false,
  remoteUseTailscale: false,
  enabledFeatures: {
    browser: true,
    graphify: true,
    aiMemory: false,
    gsdSync: false,
    mcp: true,
    playwright: false,
    orchestrator: false,
    prs: true,
    wsl: true,
    agentsPanel: true,
  },
  orchestration: {
    roles: [],
    maxConcurrent: 4,
    defaultTimeoutSeconds: 900,
    workerDisabledPlugins: [],
    routing: DEFAULT_ROUTING_SETTINGS,
    skill: {
      backend: 'auto',
      defaultStrategy: 'auto',
      providerSwitch: 'ask',
      conserveProvider: null,
      preferredProvider: null,
    },
  },
  workersOnScreen: false,
  expandFocusedPane: false,
  playwrightBrowserMode: 'shared',
  playwrightDedicatedHeadless: false,
  todoStoragePath: '',
  mcpDefaultScope: 'global',
  mcpOnboardingSeen: false,
  setupWalkthrough: { project: false, appearance: false },
  setupWalkthroughHidden: false,
  leftSidebarVisible: true,
  rightSidebarVisible: true,
  leftSidebarWidth: 380,
  rightSidebarWidth: 420,
  notifyOnLimitReset: true,
  spawnConcurrency: 3,
  resourcePolicy: {
    mode: 'manual',
    automaticParkingOptIn: false,
    memoryBudgetMb: 1536,
    warningThresholdMb: 1229,
    recoveryTargetMb: 1152,
    hiddenAgentIdleMinutes: 15,
    hiddenShellIdleMinutes: 30,
    spawnGraceSeconds: 120,
  },
  nodeHeapProfile: 'balanced',
  orchestratorShortcuts: null,
  workerRuleSets: null,
  shellPath: null,
  terminalFontFamily: DEFAULT_TERMINAL_FONT_FAMILY,
  claudeFullscreen: false,
  pomodoroWorkMinutes: 25,
  pomodoroShortBreakMinutes: 5,
  pomodoroLongBreakMinutes: 15,
  pomodoroSession: null,
}

export const EMPTY_PROJECTS_FILE: ProjectsFile = {
  version: 9,
  groups: [],
  ungroupedOrder: [],
  projects: [],
  todos: [],
  activeProjectId: null,
  workspace: {
    containers: [],
    recentProjectIds: [],
    recentTabs: [],
    tabs: [],
    closedTabs: [],
    activeTabId: null,
    activeGroupId: null,
    focusedTerminalId: null,
    history: [],
    historyIndex: -1,
  },
  preferences: DEFAULT_PREFERENCES,
  cliPaths: {},
}

export type PtyStatus = 'working' | 'waiting' | 'stopped' | 'disabled' | 'offline'

export const GROUP_COLORS = [
  '#6ea8ff',
  '#22d3ee',
  '#a78bfa',
  '#34d399',
  '#f59e0b',
  '#ef4444',
  '#ec4899',
  '#10b981',
] as const

export const PROVIDER_MODELS: Record<BuiltinAgentType, { id: string; label: string }[]> = {
  claude: [
    { id: 'claude-3-7-sonnet', label: 'Claude 3.7 Sonnet (Default)' },
    { id: 'claude-3-5-sonnet', label: 'Claude 3.5 Sonnet' },
    { id: 'claude-3-5-haiku', label: 'Claude 3.5 Haiku' },
    { id: 'claude-3-opus', label: 'Claude 3 Opus' },
  ],
  codex: [
    { id: 'gpt-4o', label: 'GPT-4o (Default)' },
    { id: 'o3-mini', label: 'o3-mini (Reasoning)' },
    { id: 'o1', label: 'o1 (Advanced)' },
    { id: 'gpt-4o-mini', label: 'GPT-4o mini' },
  ],
  copilot: [],
  // Cursor rotates its model list per account and answers `cursor-agent models`, so nothing is
  // hardcoded here — discovery fills the picker.
  cursor: [],
  opencode: [
    { id: 'deepseek/deepseek-r1', label: 'DeepSeek R1 (Reasoning)' },
    { id: 'deepseek/deepseek-chat', label: 'DeepSeek V3' },
    { id: 'qwen/qwen-2.5-coder-32b', label: 'Qwen 2.5 Coder 32B' },
    { id: 'meta-llama/llama-3.3-70b', label: 'Llama 3.3 70B' },
  ],
  antigravity: [
    { id: 'gemini-2.5-pro', label: 'Gemini 2.5 Pro (Default)' },
    { id: 'gemini-2.5-flash', label: 'Gemini 2.5 Flash' },
    { id: 'claude-3.7-sonnet', label: 'Claude 3.7 Sonnet' },
  ],
  mimo: [
    { id: 'mimo-pro', label: 'Mimo Pro' },
    { id: 'mimo-flash', label: 'Mimo Flash' },
  ],
  freebuff: [{ id: 'freebuff-auto', label: 'Freebuff Auto' }],
  kiro: [
    { id: 'claude-sonnet-4.5', label: 'Claude Sonnet 4.5 (Default)' },
    { id: 'claude-haiku-4.5', label: 'Claude Haiku 4.5' },
  ],
  // Kimi Code uses the account default model established at login, so nothing is
  // hardcoded here — the same rationale as `cursor`.
  kimi: [],
  // Grok Build and Codewhale expose live model lists via their CLIs; discovery fills the picker.
  grok: [],
  codewhale: [],
  shell: [{ id: 'default', label: 'Default shell' }],
  wsl: [{ id: 'default', label: 'WSL' }],
}

export type McpScope = 'global' | 'project'

/**
 * How much of a conversation a handoff carries to the other agent: everything, or only the
 * messages the user wrote. The backend treats any other value as `user-only`.
 */
export type HandoffScope = 'full' | 'user-only'

export type McpAgent = Extract<
  BuiltinAgentType,
  'claude' | 'codex' | 'cursor' | 'opencode' | 'antigravity' | 'kimi'
>

export const MCP_AGENTS: McpAgent[] = [
  'claude',
  'codex',
  'cursor',
  'opencode',
  'antigravity',
  'kimi',
]

/**
 * Agents whose CLI can report how each configured server is actually doing. The others only have
 * their config file read back, so the panel has no live status to offer for them.
 */
export const MCP_HEALTH_AGENTS: McpAgent[] = ['claude', 'codex', 'opencode']

/** Literal values never leave Rust: `preview` is masked, use mcpRevealEnv for the real one. */
export type McpEnvEntry = {
  literal: { preview: string; empty: boolean } | null
  passthroughFrom: string | null
}

export type McpTransport =
  | { kind: 'stdio'; command: string; args: string[]; cwd: string | null }
  | { kind: 'http'; url: string; headers: Record<string, McpEnvEntry> }
  | { kind: 'sse'; url: string; headers: Record<string, McpEnvEntry> }

export type McpTimeouts = {
  startupSecs: number | null
  toolSecs: number | null
}

export type McpServer = {
  name: string
  transport: McpTransport
  env: Record<string, McpEnvEntry>
  enabled: boolean
  timeouts: McpTimeouts
  bearerTokenEnvVar: string | null
}

/**
 * `local` is Claude's default `claude mcp add` target: the servers it keeps inside
 * `~/.claude.json` under `projects.<cwd>` rather than in the repo's `.mcp.json`.
 */
export type McpSourceKind = 'user' | 'local' | 'project'

export type McpSourceState = {
  kind: McpSourceKind
  path: string
  exists: boolean
  writable: boolean
  parseError: string | null
  mtimeMs: number
}

export type McpServerRecord = {
  server: McpServer
  agent: McpAgent
  scope: McpScope
  sourceKind: McpSourceKind
  sourcePath: string
  managedByImport: string | null
  managedByAlethe: boolean
}

export type McpAgentSnapshot = {
  agent: McpAgent
  scope: McpScope
  sources: McpSourceState[]
  servers: McpServerRecord[]
  installed: boolean
}

export type ToolingEnvKey = {
  key: string
  passthroughFrom: string | null
}

export type ToolingMcpTransport =
  | { kind: 'stdio'; command: string; args: string[]; cwd: string | null }
  | { kind: 'http'; url: string; headers: ToolingEnvKey[] }
  | { kind: 'sse'; url: string; headers: ToolingEnvKey[] }

export type ToolingMcpServer = {
  agent: McpAgent
  sourceKind: McpSourceKind
  name: string
  transport: ToolingMcpTransport
  env: ToolingEnvKey[]
  enabled: boolean
  timeouts: McpTimeouts
  bearerTokenEnvVar: string | null
}

export type ToolingSkill = {
  agent: string
  name: string
  bundled: boolean
}

export type ToolingManifest = {
  capturedAt: number
  mcpServers: ToolingMcpServer[]
  skills: ToolingSkill[]
}

export type McpCapability = {
  agent: McpAgent
  projectScope: boolean
  enabledFlag: boolean
  envPassthrough: boolean
  timeouts: boolean
  headers: boolean
  remote: boolean
}

export type ChatPermissionMode = 'default' | 'acceptEdits' | 'plan' | 'bypassPermissions'

export type ChatApproval = {
  requestId: string | number
  agent: ChatAgent
  tool: string
  detail: string
  input: Record<string, unknown>
  suggestions?: unknown[]
  questions?: ChatQuestion[]
  at?: number
}
export type ChatQuestion = {
  id: string
  header: string
  question: string
  options: { label: string; description: string }[]
  multiSelect: boolean
  allowOther: boolean
}
export type ChatAgent = 'claude' | 'codex'

export type ChatTextBlock = { kind: 'text'; text: string }
export type ChatThinkingBlock = { kind: 'thinking'; text: string; durationMs?: number }
export type ChatDiffHunk = { oldStart: number; newStart: number; lines: string[] }
export type ChatFileDiff = { path: string; hunks: ChatDiffHunk[] }
export type ChatTaskStatus = 'running' | 'completed' | 'failed' | 'stopped'
export type ChatToolBlock = {
  kind: 'tool'
  id: string
  name: string
  input: Record<string, unknown>
  result?: string
  isError?: boolean
  exitCode?: number
  diffs?: ChatFileDiff[]
  children?: ChatBlock[]
  task?: { status: ChatTaskStatus; progress?: string }
  startedAt: number
  endedAt?: number
}
export type ChatPlanStep = { text: string; status: 'pending' | 'inProgress' | 'completed' }
export type ChatPlanBlock = { kind: 'plan'; steps: ChatPlanStep[]; explanation?: string }
export type ChatNoticeBlock = { kind: 'notice'; notice: 'compacted'; tokens?: number }
export type ChatBlock =
  ChatTextBlock | ChatThinkingBlock | ChatToolBlock | ChatPlanBlock | ChatNoticeBlock

export type ChatAttachment = { path: string; name: string; size: number; image: boolean }
export type ChatUserMessage = {
  role: 'user'
  id: string
  text: string
  at: number
  attachments?: ChatAttachment[]
  turnId?: string
}
export type ChatHandoff = {
  fromId: string
  fromAgent: ChatAgent
  fromTitle: string
  context: string
  delivered?: boolean
}
export type ChatAssistantMessage = {
  role: 'assistant'
  id: string
  blocks: ChatBlock[]
  model?: string
  startedAt: number
  endedAt?: number
  durationMs?: number
  tokens?: number
  costUsd?: number
  error?: string
  interrupted?: boolean
  lastUuid?: string
}
export type ChatMessage = ChatUserMessage | ChatAssistantMessage

export type ChatConversation = {
  id: string
  agent: ChatAgent
  title: string
  cwd: string
  projectId: string | null
  model: string
  resolvedModel?: string
  effort?: string
  context?: { used: number; window?: number }
  permissionMode: ChatPermissionMode
  sessionId: string | null
  createdAt: number
  updatedAt: number
  untitled?: boolean
  openedInTerminalAt?: number
  resumeAt?: string
  handoff?: ChatHandoff
  // alethe_offer_chat tool id -> the chat it opened, or null once dismissed
  offers?: Record<string, string | null>
  messages: ChatMessage[]
}
