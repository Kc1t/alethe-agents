import { plannerLabelFor } from '../../lib/mcp/claudeMcpConfigs'
import { orchestrationWasChosen } from '../../lib/orchestrator/plannerIds'
import {
  aiMemoryCodexConfigWrite,
  aiMemoryDetect,
  aiMemoryOpenCodeConfigWrite,
  codexHooksConfigWrite,
  codexMcpConfigWrite,
  graphifyCodexConfigWrite,
  graphifyEnsureGraph,
  graphifyOpenCodeConfigWrite,
} from '../../lib/tauri'
import type { AgentType } from '../../lib/types'
import { useProjectsStore } from '../../stores/projectsStore'

export type RepoAgentConfigsInput = {
  command: AgentType | null | undefined
  cwd: string | null | undefined
  ptyId: string
  graphifyRepo: string | null | undefined
  /** Whether the pane runs inside a WSL distro. */
  inWsl: boolean
  isDisposed: () => boolean
  onAiMemoryMissing: () => void
}

/**
 * Codex and OpenCode read in-repo config files instead of launch flags, so these are written
 * before the spawn. Graphify and ai-memory run Windows-side binaries over Windows paths, so neither
 * crosses into a distro.
 *
 * Every writer here rewrites the same repo config file (read, edit, write) with no lock, so the
 * writes stay one after another; only the ai-memory detection, which writes nothing, runs while
 * the first write is under way. Resolves false once the pane was disposed midway.
 */
export async function writeRepoAgentConfigs({
  command,
  cwd,
  ptyId,
  graphifyRepo,
  inWsl,
  isDisposed,
  onAiMemoryMissing,
}: RepoAgentConfigsInput): Promise<boolean> {
  if (command !== 'codex' && command !== 'opencode') return true
  const { enabledFeatures } = useProjectsStore.getState().preferences
  const aiMemoryStatus =
    enabledFeatures.aiMemory && cwd && !inWsl ? aiMemoryDetect().catch(() => undefined) : null

  if (graphifyRepo && !inWsl) {
    void graphifyEnsureGraph(graphifyRepo).catch(() => undefined)
    const write = command === 'opencode' ? graphifyOpenCodeConfigWrite : graphifyCodexConfigWrite
    await write(graphifyRepo).catch(() => {})
    if (isDisposed()) return false
  }

  if (aiMemoryStatus && cwd) {
    if ((await aiMemoryStatus)?.installed) {
      const write = command === 'opencode' ? aiMemoryOpenCodeConfigWrite : aiMemoryCodexConfigWrite
      await write(cwd).catch(() => {})
    } else {
      onAiMemoryMissing()
    }
    if (isDisposed()) return false
  }

  if (enabledFeatures.orchestrator && command === 'codex' && cwd) {
    // Codex has its own native subagents (SubagentStart/Stop), just no http hook handler:
    // codexHooksConfigWrite points them at a generated forwarder instead.
    await codexHooksConfigWrite(cwd, ptyId).catch(() => undefined)
    if (isDisposed()) return false
    // Registers this Codex terminal as a planner too, so it can call alethe_delegate.
    await codexMcpConfigWrite(
      cwd,
      ptyId,
      plannerLabelFor(ptyId, command),
      command,
      orchestrationWasChosen(useProjectsStore.getState().projects, ptyId),
    ).catch(() => undefined)
    if (isDisposed()) return false
  }
  return true
}
