import type { AgentType } from '../../lib/types'

export type PendingMergeCard = {
  id: string
  projectId: string
  projectName: string
  terminalId: string
  worktreeAgentId: string
  branchName: string
  worktreePath: string
  agentName: string
  /** Provider of the agent running in this worktree (terminal's active tab)
   *  — only used to pick the right icon (AgentIcon), has no effect on the gate. */
  agentType: AgentType
  gsdWatcherEnabled: boolean
  /** false when this worktree's provider isn't OpenCode — the GSD plugin
   *  (which writes `.planning/status.md`) is only installed in OpenCode
   *  terminals, so gate Layer 1 could never pass here. */
  gsdGateApplicable: boolean
}
