import type { AgentType, CustomAgentDefinition, UsageProviderId } from './agents.types'
import { DEFAULT_THEME_SYNC, type ThemeSync } from './appearance.types'
import type { HandoffScope } from './chat.types'
import type { McpScope, ToolingManifest } from './mcp.types'
import {
  DEFAULT_ROUTING_SETTINGS,
  type OrchestrationSettings,
  type OrchestratorShortcut,
  type Router9Preferences,
  type RuleSet,
} from './orchestration.types'
import type {
  AgentRuntimeProfile,
  ExperimentalAgentPermissionMode,
  Group,
  Project,
  TerminalCreationPreset,
  WorkspaceContainer,
  WorkspaceHistoryEntry,
  WorkspaceRecentTab,
  WorkspaceTab,
} from './workspace.types'

export * from './agents.types'
export type { ThemeSync } from './appearance.types'
export * from './chat.types'
export * from './mcp.types'
export * from './orchestration.types'
export * from './workspace.types'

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

/** Themes whose token blocks live in `src/styles/themes/`. */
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

export type OrchestrationChoice = 'off' | 'minimal' | 'board'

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
  /** Opens the What's new page the first time each version runs. */
  whatsNewAfterUpdate: boolean

  alwaysStartUnrestricted: boolean
  sidebarLayout: 'minimal' | 'sessions'
  defaultRuntimeProfile: AgentRuntimeProfile
  lastSessionMode: 'chat' | 'terminal'
  /** Last orchestration choice in the new-session dialog: none, inline in the session, or a board. */
  lastOrchestration: OrchestrationChoice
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
  usageShowOpenCode: boolean
  usageShowOpenRouter: boolean
  /** Optional items shown on the right side of the topbar. */
  topbarShowClaudeUsage: boolean
  topbarShowCodexUsage: boolean
  topbarShowAntigravityUsage: boolean
  topbarShowKimiUsage: boolean
  topbarShowOpenCodeUsage: boolean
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
  /** Suspends Claude Code and Codex tabs quiet this long and not on screen; 0 is off. */
  idleAgentSuspendMinutes: number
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
  uiZoom: 1,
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
  whatsNewAfterUpdate: true,
  alwaysStartUnrestricted: false,
  sidebarLayout: 'sessions',
  defaultRuntimeProfile: 'lean',
  lastSessionMode: 'terminal',
  lastOrchestration: 'off',
  experimentalAgentPermissionMode: 'ask',
  handoffScope: 'full',
  lastTerminalCreation: null,
  topbarStyle: 'three-areas',
  viewPlacements: { git: 'left' },
  spotifyClientId: '',
  spotifyClientSecret: '',
  discordRichPresenceEnabled: false,
  usageAccess: {
    claude: false,
    codex: false,
    antigravity: false,
    kimi: false,
    opencode: false,
    openrouter: false,
  },
  usageShowClaude: true,
  usageShowCodex: true,
  usageShowAntigravity: true,
  usageShowKimi: true,
  usageShowOpenCode: true,
  usageShowOpenRouter: true,
  topbarShowClaudeUsage: true,
  topbarShowCodexUsage: true,
  topbarShowAntigravityUsage: true,
  topbarShowKimiUsage: false,
  topbarShowOpenCodeUsage: false,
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
    plannerInstructions: '',
    start: 'ask',
    turnedOff: [],
  },
  workersOnScreen: false,
  expandFocusedPane: false,
  idleAgentSuspendMinutes: 0,
  playwrightBrowserMode: 'shared',
  playwrightDedicatedHeadless: false,
  todoStoragePath: '',
  mcpDefaultScope: 'global',
  mcpOnboardingSeen: false,
  setupWalkthrough: { project: false, appearance: false },
  setupWalkthroughHidden: false,
  leftSidebarVisible: true,
  rightSidebarVisible: false,
  leftSidebarWidth: 354,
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
