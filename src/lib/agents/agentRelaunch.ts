import { useProjectsStore } from '../../stores/projectsStore'
import { useTerminalsStore } from '../../stores/terminalsStore'
import { claudeLaunchExtras, recordClaudeLaunch } from '../mcp/claudeMcpConfigs'
import { wslTargetFor } from '../platform/wsl'
import { ptyLaunchTarget } from '../pty/ptyLaunchTarget'
import { type AgentLaunch, buildAgentLaunch } from '../sessions/sessionLaunch'
import { claudeSessionExists, restartPty } from '../tauri'
import type { AgentRuntimeProfile, AgentType } from '../types'
import { preparePtyRuntimeLaunch } from './agentRuntimeAdapter'
import { opencodeBridgeEnv } from './opencodeBridgeEnv'

/**
 * Claude only writes a conversation to disk once its first message is sent, so a pane killed before
 * that has an id that `--resume` refuses ("No conversation found"). A failed check counts as saved:
 * it must not discard a known conversation.
 */
async function isUnsavedClaudeSession(cwd: string, sessionId: string): Promise<boolean> {
  return !(await claudeSessionExists(cwd, sessionId).catch(() => true))
}

/** The bridge listener binds to 127.0.0.1, which a WSL terminal can't reach. */
function inWsl(cwd: string | undefined): boolean {
  return wslTargetFor(cwd, useProjectsStore.getState().preferences.enabledFeatures.wsl) !== null
}

/**
 * Replaces the process in a pane's pty with a fresh launch of its agent. Every relaunch goes
 * through here so a Claude pane always gets its MCP servers and hooks back, which it only reads at
 * launch (#248). Throws when the restart fails; the launch is only recorded once it went through.
 */
export async function relaunchAgentPty({
  ptyId,
  agent,
  runtimeProfile,
  extraArgs,
  sessionId,
  cwd,
  graphifyRepo,
  runAsAdmin,
}: {
  ptyId: string
  agent: AgentType
  runtimeProfile?: AgentRuntimeProfile
  extraArgs?: string[]
  sessionId?: string
  cwd?: string
  graphifyRepo?: string | null
  runAsAdmin?: boolean
}): Promise<AgentLaunch> {
  const prepared = preparePtyRuntimeLaunch(agent, runtimeProfile, extraArgs ?? [], undefined, {
    claudeFullscreen: useProjectsStore.getState().preferences.claudeFullscreen,
  })
  const extras =
    agent === 'claude' ? await claudeLaunchExtras({ ptyId, cwd, graphifyRepo }) : undefined
  const unsaved =
    agent === 'claude' && sessionId && cwd ? await isUnsavedClaudeSession(cwd, sessionId) : false
  // An unsaved conversation starts over under the same id, so the tab, its saved record and its
  // claim all stay valid.
  const launch = buildAgentLaunch(
    agent,
    prepared.args,
    unsaved ? undefined : sessionId,
    unsaved && sessionId ? () => sessionId : undefined,
    extras?.mcpConfigPaths,
    extras?.hooksSettingsPath,
    extras?.commandDir,
  )
  useTerminalsStore.getState().beginRestart(ptyId)
  await restartPty({
    id: ptyId,
    cols: 80,
    rows: 24,
    // A plain shell tab has no CLI and restarts on the shell chosen in Preferences, if any.
    ...ptyLaunchTarget(agent),
    cwd: cwd || undefined,
    extraArgs: launch.args,
    runAsAdmin: agent === 'shell' && runAsAdmin,
    env: {
      ...(prepared.env ?? {}),
      ...(await opencodeBridgeEnv(agent, inWsl(cwd))),
      ALETHE_PLANNER: ptyId,
    },
  })
  if (extras) recordClaudeLaunch(ptyId, extras.orchestrator)
  return launch
}
