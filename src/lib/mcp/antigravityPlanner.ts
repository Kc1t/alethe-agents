import { useProjectsStore } from '../../stores/projectsStore'
import { toWslGuestPath, wslTargetFor } from '../platform/wsl'
import { orchestratorAntigravityDir } from '../tauri'
import type { AgentType } from '../types'
import { plannerLabelFor } from './claudeMcpConfigs'

/**
 * What an Antigravity launch needs to be a planner. Its CLI takes no MCP config, but loads the
 * plugins of every folder in the session's workspace, so the orchestrator tools come in a folder
 * of their own. Like Claude, it only reads them at launch: every launch of the pane passes them.
 */
export async function antigravityPlannerArgs({
  agent,
  ptyId,
  cwd,
}: {
  agent: AgentType | null | undefined
  ptyId: string
  cwd?: string | null
}): Promise<string[]> {
  const { enabledFeatures } = useProjectsStore.getState().preferences
  if (agent !== 'antigravity' || !enabledFeatures.orchestrator) return []
  const dir = await orchestratorAntigravityDir(
    ptyId,
    plannerLabelFor(ptyId, agent),
    cwd ?? null,
  ).catch(() => null)
  const path = dir && wslTargetFor(cwd, enabledFeatures.wsl) ? toWslGuestPath(dir) : dir
  return path ? ['--add-dir', path] : []
}
