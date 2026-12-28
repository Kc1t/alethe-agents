import { useProjectsStore } from '../../stores/projectsStore'
import { agentLabel } from '../agents/agentProviders'
import { orchestrationWasChosen } from '../orchestrator/plannerIds'
import { toWslGuestPath, wslTargetFor } from '../platform/wsl'
import { onPtyForgotten } from '../pty/ptyForgetters'
import {
  agentHooksSettingsPath,
  aiMemoryDetect,
  aiMemoryMcpConfigPath,
  graphifyEnsureGraph,
  graphifyMcpConfigPath,
  orchestrateCommandDir,
  orchestratorMcpConfigPath,
  playwrightMcpConfigPath,
} from '../tauri'
import type { AgentType, Project } from '../types'
import { voiceConversationHooksEnabled } from '../voice/conversationHooks'

/**
 * The terminal a pty belongs to, which is how the orchestration board names its planner. The label
 * is taken before the first spawn, when the tab has no ptyId yet and the pane spawns under its tab
 * id, so a tab is matched by the same `ptyId ?? id` the pane uses. When none matches, the agent's
 * name is still more readable than the raw id.
 */
export function plannerLabelFor(ptyId: string, agent?: AgentType): string {
  for (const project of useProjectsStore.getState().projects) {
    for (const terminal of project.terminals) {
      if (terminal.tabs.some((tab) => (tab.ptyId ?? tab.id) === ptyId)) return terminal.name
    }
  }
  return agent ? agentLabel(agent) : ptyId
}

/** The repository Graphify serves a terminal from, or null when the project has it off. */
export function graphifyRepoOf(project: Project | undefined, terminalCwd?: string): string | null {
  if (!project?.graphifyEnabled) return null
  return terminalCwd || project.terminals[0]?.cwd || null
}

export type ClaudeLaunchExtras = {
  mcpConfigPaths: string[]
  hooksSettingsPath: string | undefined
  /** The plugin folder with the `/alethe:orchestrate` command, while the orchestrator is on. */
  commandDir: string | undefined
  /** Whether the MCP servers include the orchestrator's `alethe_*` tools. */
  orchestrator: boolean
}

/**
 * What a Claude launch in a pane needs beyond its own arguments: the `--mcp-config` files for
 * Graphify, AI memory, Playwright and the orchestrator (each when it is on) and the hooks settings.
 * Claude only reads them at launch, so every launch of a pane (first spawn, restart, resume) has
 * to pass them again (#248). None of this starts a browser: the Playwright config points at the
 * shared one when it runs and otherwise leaves Playwright to open one only when it is needed.
 *
 * A Claude inside a WSL distro reads every path in guest form. Graphify and AI memory stay off
 * there: they run Windows-side binaries over Windows paths and would fail at every call.
 */
export async function claudeLaunchExtras({
  ptyId,
  cwd,
  graphifyRepo,
  onAiMemoryMissing,
}: {
  ptyId: string
  cwd?: string | null
  graphifyRepo?: string | null
  onAiMemoryMissing?: () => void
}): Promise<ClaudeLaunchExtras> {
  const { enabledFeatures, playwrightBrowserMode, playwrightDedicatedHeadless } =
    useProjectsStore.getState().preferences
  const wslTarget = wslTargetFor(cwd, enabledFeatures.wsl)

  // Every lookup below is independent, so they run at once instead of one after another; each
  // still falls back to "not there" on its own failure, and the paths keep their fixed order.
  const graphifyPath = async (): Promise<string | undefined> => {
    if (!graphifyRepo || wslTarget) return undefined
    void graphifyEnsureGraph(graphifyRepo).catch(() => undefined)
    return graphifyMcpConfigPath(graphifyRepo).catch(() => undefined)
  }
  const aiMemoryPath = async (): Promise<string | undefined> => {
    if (!enabledFeatures.aiMemory || !cwd || wslTarget) return undefined
    const status = await aiMemoryDetect().catch(() => undefined)
    if (!status?.installed) {
      onAiMemoryMissing?.()
      return undefined
    }
    return aiMemoryMcpConfigPath(cwd).catch(() => undefined)
  }
  const playwrightPath = async (): Promise<string | undefined> => {
    if (!enabledFeatures.playwright) return undefined
    return playwrightMcpConfigPath({
      dedicated: playwrightBrowserMode === 'dedicated',
      headless: playwrightDedicatedHeadless,
    }).catch(() => undefined)
  }
  const orchestratorConfigPath = async (): Promise<string | undefined> => {
    if (!enabledFeatures.orchestrator) return undefined
    return orchestratorMcpConfigPath(
      ptyId,
      plannerLabelFor(ptyId, 'claude'),
      'claude',
      cwd ?? null,
      orchestrationWasChosen(useProjectsStore.getState().projects, ptyId),
    ).catch(() => undefined)
  }
  const orchestrateDir = async (): Promise<string | undefined> => {
    if (!enabledFeatures.orchestrator) return undefined
    return orchestrateCommandDir().catch(() => undefined)
  }

  const [graphify, aiMemory, playwright, orchestratorPath, hooksSettingsPath, commandDir] =
    await Promise.all([
      graphifyPath(),
      aiMemoryPath(),
      playwrightPath(),
      orchestratorConfigPath(),
      // Tags the pane's hooks with its pty, so SessionStart/UserPromptSubmit keep it on the right
      // conversation; with the orchestrator on, the same file carries the subagent and tool hooks.
      agentHooksSettingsPath(
        ptyId,
        enabledFeatures.orchestrator,
        undefined,
        voiceConversationHooksEnabled(),
        Boolean(wslTarget),
      ).catch(() => undefined),
      orchestrateDir(),
    ])
  const mcpConfigPaths = [graphify, aiMemory, playwright, orchestratorPath].filter(
    (path): path is string => Boolean(path),
  )

  if (wslTarget) {
    return {
      mcpConfigPaths: mcpConfigPaths.map(toWslGuestPath).filter((p): p is string => p !== null),
      hooksSettingsPath: hooksSettingsPath
        ? (toWslGuestPath(hooksSettingsPath) ?? undefined)
        : undefined,
      commandDir: commandDir ? (toWslGuestPath(commandDir) ?? undefined) : undefined,
      orchestrator: Boolean(orchestratorPath),
    }
  }
  return {
    mcpConfigPaths,
    hooksSettingsPath,
    commandDir,
    orchestrator: Boolean(orchestratorPath),
  }
}

/** Ptys whose running Claude was launched with the orchestrator tools. */
const orchestratorLaunches = new Set<string>()
const launchWaiters = new Map<string, Set<() => void>>()
onPtyForgotten((ptyId) => orchestratorLaunches.delete(ptyId))

/**
 * Records what a Claude process that just started in this pty was given. Call it only once the
 * launch went through: a launch that failed, or a spawn that reattached to the process already
 * running, says nothing about the tools that process has.
 */
export function recordClaudeLaunch(ptyId: string, orchestrator: boolean): void {
  if (orchestrator) orchestratorLaunches.add(ptyId)
  else orchestratorLaunches.delete(ptyId)
  for (const wake of launchWaiters.get(ptyId) ?? []) wake()
}

/** Whether the Claude running in this pty was launched with the orchestrator tools. */
export function hasOrchestratorTools(ptyId: string): boolean {
  return orchestratorLaunches.has(ptyId)
}

/**
 * Resolves once the Claude in this pty runs with the orchestrator tools, or false after
 * `timeoutMs`. A parked pane only relaunches once it is resumed, so the tools may come later.
 */
export function waitForOrchestratorTools(ptyId: string, timeoutMs: number): Promise<boolean> {
  if (hasOrchestratorTools(ptyId)) return Promise.resolve(true)
  return new Promise((resolve) => {
    const waiters = launchWaiters.get(ptyId) ?? new Set<() => void>()
    launchWaiters.set(ptyId, waiters)
    const finish = (value: boolean) => {
      clearTimeout(timer)
      waiters.delete(wake)
      if (waiters.size === 0) launchWaiters.delete(ptyId)
      resolve(value)
    }
    const wake = () => {
      if (hasOrchestratorTools(ptyId)) finish(true)
    }
    const timer = setTimeout(() => finish(false), timeoutMs)
    waiters.add(wake)
  })
}
