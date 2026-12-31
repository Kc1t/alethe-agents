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
  // One line telling the planner when this set fits the work
  when?: string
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

/** The CLIs that can run a worker, as the orchestrator names them. */
export type WorkerAgent = 'codex' | 'claude' | 'opencode' | 'antigravity'

/** What a planner does before it starts workers on its own: offer it, just do it, or wait. */
export type OrchestrationStart = 'ask' | 'auto' | 'manual'

/** A named preset for delegated workers. A delegate call that names it gets exactly these values. */
export type OrchestrationRole = {
  name: string
  agent: WorkerAgent
  /** null runs the CLI's default model. */
  model: string | null
  /** Reasoning effort, as the chosen CLI names it; null keeps the CLI's setting. */
  effort: string | null
  /** Codex read-only sandbox. Always false for the others, which have none. */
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
  // What the person tells every planner, after Alethe's own instructions
  plannerInstructions: string
  /** Read by a planner when its session starts. */
  start: OrchestrationStart
  /**
   * What planners may not call: a CLI (`claude`) or, after a colon, a model of it
   * (`codex:gpt-5.5`). Claude's go by family (`claude:opus`), and one that ends in a slash is a
   * whole provider of OpenCode (`opencode:nvidia/`). What is not here is on, new models included.
   */
  turnedOff: string[]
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
