import { invoke } from '@tauri-apps/api/core'
import { listen, type UnlistenFn } from '@tauri-apps/api/event'

import type { AgentFitness } from '../agents/agentFitness'
import type { OrchestrationRole, OrchestrationSettings, RuleSet } from '../types'

export type OrchestratorJobStatus =
  | 'queued'
  | 'running'
  | 'done'
  | 'failed'
  | 'cancelled'
  | 'released'
  // The process died with the app, but the thread survived on disk, so the work can be picked up
  // again. Neither a failure nor a result.
  | 'interrupted'
  // Stopped on a question only a person can answer, still holding its slot. Neither settled nor a
  // failure.
  | 'blocked'

export type OrchestratorApprovalKind = 'command' | 'fileChange'

/** What a blocked worker is asking, with the rpc id its answer has to be sent on. */
export type OrchestratorPendingApproval = {
  rpcId: string | number
  kind: OrchestratorApprovalKind
  command: string | null
  cwd: string | null
  reason: string | null
  askedAtMs: number
}

export type OrchestratorDecision = 'accept' | 'acceptForSession' | 'decline' | 'abort'

export type OrchestratorAnswer = {
  answered: string
  decision: OrchestratorDecision
}

export type OrchestratorTokenCount = {
  totalTokens?: number
  inputTokens?: number
  outputTokens?: number
  cachedInputTokens?: number
  cacheCreationInputTokens?: number
  reasoningOutputTokens?: number
}

export type OrchestratorTokens = {
  total?: OrchestratorTokenCount
  last?: OrchestratorTokenCount
  modelContextWindow?: number
}

export type OrchestratorClaudeQuota = {
  status: 'allowed' | 'rejected' | string
  resetsAt: number | null
  rateLimitType: string
  overageStatus?: string
  isUsingOverage?: boolean
}

type UsageRouting = {
  /**
   * `ignored` means the planner delegated into the strained side with the reading in hand;
   * `fallback` that the role asked for ran as its fallback role because `agent` was running out.
   */
  verdict: 'chosen' | 'ignored' | 'fallback'
  agent: string
  window: string
  used: number
}

export type OrchestratorRouting =
  | (UsageRouting &
      (
        | { verdict: 'chosen' | 'ignored' }
        /** Set on a `fallback`: the role asked for and the role it ran as. */
        | { verdict: 'fallback'; from?: string; to?: string }
      ))
  | {
      verdict: 'rule'
      rule?: string
      role: string
    }

export type OrchestratorJob = {
  id: string
  /** The terminal whose agent asked for this work; null for calls made outside a terminal. */
  plannerId: string | null
  /** Which CLI runs the worker itself. */
  agent: string
  /** One delegation call is one run; workers from different rounds group by this. */
  runId: string
  runLabel: string | null
  /** Which rule set this worker was briefed with, by name; null when none applied. */
  rules: string | null
  spec: string
  cwd: string
  status: OrchestratorJobStatus
  threadId: string | null
  outcome: string | null
  seconds: number | null
  plan: string[]
  tokens: OrchestratorTokens | null
  /** Reported session cost. Null when the provider does not expose a monetary price. */
  costUsd: number | null
  /** Claude's per-turn usage report; null for Codex workers. */
  quota: OrchestratorClaudeQuota | null
  /** Why this worker ran on this agent; null when neither side was running out at the time. */
  routing: OrchestratorRouting | null
  worktree: string | null
  /** The Orchestration settings role it was delegated under; null when the call spelled it out. */
  role: string | null
  /** The model the planner delegated this worker on; null when it runs on the CLI's default. */
  model: string | null
  /**
   * The model answering right now, by name. Only OpenCode workers report it: a free model that runs
   * out of quota is replaced in the middle of the task.
   */
  runningModel?: string | null
  /** Codex reasoning effort the planner asked for; null keeps the CLI's own setting. */
  effort: string | null
  /** Started in a read-only sandbox: it can read and run commands but not write. */
  readOnly: boolean
  pendingApproval: OrchestratorPendingApproval | null
  /** The worker that took this one's task over after it ended without finishing it. */
  supersededBy?: string | null
  hasDiff: boolean
  summary: string
  playbook?: OrchestratorJobPlaybook | null
  /** Set only on the frontend, for a Claude/Codex native subagent reshaped into this type — it never
   * had a real backend job, so steering/resuming/messaging it has nothing to reach. */
  native?: boolean
}

export type OrchestratorJobPlaybook = {
  id: string
  name: string | null
  phase: string
  role: string | null
  tier: string | null
  profile: string | null
}

export type OrchestratorActivityKind =
  'message' | 'reasoning' | 'command' | 'file' | 'tool' | 'plan' | 'status' | 'error'

export type OrchestratorActivityState = 'running' | 'done' | 'failed'

// An update with the same id replaces the earlier item.
export type OrchestratorActivityItem = {
  id: string
  seq: number
  at: number
  kind: OrchestratorActivityKind
  text: string
  detail?: string | null
  state?: OrchestratorActivityState | null
  exitCode?: number | null
}

export type OrchestratorJobActivity = {
  jobId: string
  items: OrchestratorActivityItem[]
}

export type OrchestratorPlanner = {
  id: string
  label: string
  agent: string
}

export type OrchestratorShellStatus = 'running' | 'exited' | 'stopped'

/** Who opened a shell. Only planners do today; a worker-owned shell needs no type change. */
export type OrchestratorShellOwner = { kind: 'planner' | 'worker'; id: string }

/** A long-running command a planner started, owned by Alethe rather than by the planner. */
export type OrchestratorShell = {
  id: string
  name: string
  command: string
  cwd: string
  owner: OrchestratorShellOwner | null
  status: OrchestratorShellStatus
  exitCode: number | null
  startedAtMs: number
  /** The PTY a terminal view attaches to. */
  ptyId: string
}

export type OrchestratorShellOutput = {
  shellId: string
  status: OrchestratorShellStatus
  exitCode: number | null
  output: string
}

export type OrchestratorSnapshot = {
  jobs: OrchestratorJob[]
  planners: OrchestratorPlanner[]
  running: number
  queued: number
  concurrencyLimit: number
  shells: OrchestratorShell[]
  /** The roles from the Orchestration settings, as the orchestrator will apply them. */
  roles: OrchestrationRole[]
}

/** What a push carries: only the jobs that changed since the last one, and the ids of them all. */
export type OrchestratorJobsUpdate = OrchestratorSnapshot & { order: string[] }

const JOBS_EVENT = 'orchestrator://jobs'

/** Registers the calling terminal as a planner, so its runs can be told apart from another's. */
export async function orchestratorMcpConfigPath(
  plannerId: string,
  plannerLabel: string,
  plannerAgent: string,
  plannerCwd: string | null = null,
  /** The person already chose to orchestrate in this session. */
  orchestrate = false,
): Promise<string> {
  return invoke<string>('orchestrator_mcp_config_path', {
    plannerId,
    plannerLabel,
    plannerAgent,
    plannerCwd,
    orchestrate,
  })
}

/** The folder that gives a Claude session the `/orchestrate` command through `--add-dir`. */
export async function orchestrateCommandDir(): Promise<string> {
  return invoke<string>('orchestrate_command_dir')
}

export async function orchestratorJobs(): Promise<OrchestratorSnapshot> {
  return invoke<OrchestratorSnapshot>('orchestrator_jobs')
}

export async function orchestratorSetConcurrency(limit: number): Promise<void> {
  return invoke<void>('orchestrator_set_concurrency', { limit })
}

/** The stamp of the last settings sent; it rises across reloads because it starts at the clock. */
let lastApplySequence = 0

/**
 * Hands the roles and limits from Preferences to the orchestrator. The backend applies them off
 * the main thread, so each call carries a rising stamp and a late older one is dropped.
 */
export async function orchestratorApplySettings(settings: OrchestrationSettings): Promise<void> {
  lastApplySequence = Math.max(Date.now(), lastApplySequence + 1)
  return invoke<void>('orchestrator_apply_settings', { settings, sequence: lastApplySequence })
}

/** A model the installed Codex offers, with the efforts it accepts. */
export type CodexModelOption = {
  model: string
  name: string
  defaultEffort: string | null
  efforts: string[]
}

export async function orchestratorCodexModels(): Promise<CodexModelOption[]> {
  return invoke<CodexModelOption[]>('orchestrator_codex_models')
}

export type SkillPlaybooks = {
  text: string
  path: string
  /** False while the skill still plans with its bundled playbooks. */
  custom: boolean
}

export async function orchestratorPlaybooks(): Promise<SkillPlaybooks> {
  return invoke<SkillPlaybooks>('orchestrator_playbooks')
}

export type SkillProviderCatalog = {
  text: string
  path: string
  version: number
}

/** The provider catalog of the installed skill, or null when no installed copy is usable. */
export async function orchestratorProviderCatalog(): Promise<SkillProviderCatalog | null> {
  return invoke<SkillProviderCatalog | null>('orchestrator_provider_catalog')
}

export type SkillUsageWindow = {
  usedPercent: number
  resetsAt: string
}

export type SkillUsageReading = {
  observedAt: string
  windows: Partial<Record<string, SkillUsageWindow>>
}

export type SkillUsage = {
  providers: Partial<Record<string, SkillUsageReading>>
}

/** The quota readings the skill saved. Empty when there is no usable file. */
export async function orchestratorSkillUsage(): Promise<SkillUsage> {
  return invoke<SkillUsage>('orchestrator_skill_usage')
}

export async function orchestratorSavePlaybooks(text: string): Promise<SkillPlaybooks> {
  return invoke<SkillPlaybooks>('orchestrator_save_playbooks', { text })
}

export async function orchestratorResetPlaybooks(): Promise<SkillPlaybooks> {
  return invoke<SkillPlaybooks>('orchestrator_reset_playbooks')
}

/**
 * Pushes an agent's remaining-limit snapshot into the orchestrator core, which cannot poll for it.
 * `null` makes the core forget the agent, for when its usage is no longer read.
 */
export async function setAgentFitness(agent: string, snapshot: AgentFitness | null): Promise<void> {
  return invoke<void>('orchestrator_set_agent_fitness', { agent, snapshot })
}

/** Pushed whenever the person's sets change; an empty list means they removed them all. */
export async function orchestratorSetRuleSets(sets: RuleSet[]): Promise<void> {
  return invoke<void>('orchestrator_set_rule_sets', { sets })
}

export async function orchestratorDefaultRuleSets(): Promise<RuleSet[]> {
  return invoke<RuleSet[]>('orchestrator_default_rule_sets')
}

/** The unified diff a worker has produced so far — the same text `alethe_diff` hands the planner. */
export async function orchestratorJobDiff(jobId: string): Promise<string> {
  return invoke<string>('orchestrator_job_diff', { jobId })
}

/** Answers the request a blocked worker is stopped on. Rejects when it is not waiting on one. */
export async function orchestratorAnswer(
  jobId: string,
  decision: OrchestratorDecision,
): Promise<OrchestratorAnswer> {
  return invoke<OrchestratorAnswer>('orchestrator_answer', { jobId, decision })
}

/** `steer` bends the turn already running; without it the message becomes the worker's next turn. */
export async function orchestratorMessage(
  jobId: string,
  message: string,
  steer: boolean,
): Promise<unknown> {
  return invoke<unknown>('orchestrator_message', { jobId, message, steer })
}

/** Interrupts a running worker and settles it as cancelled — the same path `alethe_cancel` takes. */
export async function orchestratorCancelJob(jobId: string): Promise<unknown> {
  return invoke<unknown>('orchestrator_cancel_job', { jobId })
}

export async function orchestratorClearFinished(
  plannerId: string | null,
): Promise<{ removed: string[] }> {
  return invoke<{ removed: string[] }>('orchestrator_clear_finished', { plannerId })
}

export async function orchestratorShellOutput(
  shellId: string,
  lines: number,
): Promise<OrchestratorShellOutput> {
  return invoke<OrchestratorShellOutput>('orchestrator_shell_output', { shellId, lines })
}

/** Ctrl+C first, the whole process tree after five seconds. */
export async function orchestratorShellStop(shellId: string): Promise<unknown> {
  return invoke<unknown>('orchestrator_shell_stop', { shellId })
}

/** Restarts a running shell, or runs one that exited or was stopped again. */
export async function orchestratorShellRestart(shellId: string): Promise<unknown> {
  return invoke<unknown>('orchestrator_shell_restart', { shellId })
}

export async function orchestratorShellRemove(shellId: string): Promise<unknown> {
  return invoke<unknown>('orchestrator_shell_remove', { shellId })
}

/** Runs a worker's request again as a new worker under the same planner. */
export async function orchestratorRestart(jobId: string): Promise<unknown> {
  return invoke<unknown>('orchestrator_restart', { jobId })
}

/** Opens an orchestration pane's board in its own window, or brings back the one already open. */
export async function openOrchestrationWindow(terminalId: string): Promise<void> {
  await invoke('open_orchestration_window', { terminalId })
}

export async function listenOrchestratorJobs(
  handler: (update: OrchestratorJobsUpdate) => void,
): Promise<UnlistenFn> {
  return listen<OrchestratorJobsUpdate>(JOBS_EVENT, (event) => handler(event.payload))
}

const JOB_ACTIVITY_EVENT = 'orchestrator://job-activity'

export async function orchestratorJobActivity(jobId: string): Promise<OrchestratorJobActivity> {
  return invoke<OrchestratorJobActivity>('orchestrator_job_activity', { jobId })
}

export async function listenOrchestratorJobActivity(
  handler: (update: OrchestratorJobActivity) => void,
): Promise<UnlistenFn> {
  return listen<OrchestratorJobActivity>(JOB_ACTIVITY_EVENT, (event) => handler(event.payload))
}

export async function orchestratorSetPlaybooks(document: unknown): Promise<void> {
  await invoke('orchestrator_set_playbooks', { document })
}
