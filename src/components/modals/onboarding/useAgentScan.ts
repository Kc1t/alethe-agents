import { useCallback, useEffect, useRef, useState } from 'react'

import { resolveAgentCliCommand } from '../../../lib/agents/agentProviders'
import { isOutdated, latestVersionFor } from '../../../lib/agents/agentVersions'
import { groupServersByName, type McpServerGroup } from '../../../lib/mcp/mcp'
import { type ToolCount, toolCounts } from '../../../lib/onboarding/tools'
import { agentCliVersion, findCliLauncher, mcpScan, skillsScan } from '../../../lib/tauri'
import {
  AGENT_TYPE_LABELS,
  ALL_AGENT_TYPES,
  type BuiltinAgentType,
  isShellAgentType,
} from '../../../lib/types'
import { withTimeout } from './withTimeout'

const CLI_TIMEOUT_MS = 4000
const TOOLS_TIMEOUT_MS = 8000

export type CodingAgent = Exclude<BuiltinAgentType, 'shell' | 'wsl'>

export type ScannedAgent = { id: CodingAgent; label: string; outdated: boolean }

export const CODING_AGENTS: { id: CodingAgent; label: string }[] = ALL_AGENT_TYPES.filter(
  (id): id is CodingAgent => !isShellAgentType(id),
).map((id) => ({ id, label: AGENT_TYPE_LABELS[id] }))

export type AgentScan = {
  scanning: boolean
  installed: ScannedAgent[]
  missing: { id: CodingAgent; label: string }[]
  /** Absent until the agent's files were read. */
  tools: Partial<Record<string, ToolCount>>
  mcpGroups: McpServerGroup[]
  rescan: () => void
}

async function isInstalled(agent: CodingAgent): Promise<boolean> {
  const command = resolveAgentCliCommand(agent)
  if (!command) return false
  return (await withTimeout(findCliLauncher(command), CLI_TIMEOUT_MS, null)) !== null
}

async function hasUpdate(agent: CodingAgent): Promise<boolean> {
  const command = resolveAgentCliCommand(agent)
  if (!command) return false
  const [version, latest] = await Promise.all([
    withTimeout(agentCliVersion(command), CLI_TIMEOUT_MS, null),
    latestVersionFor(agent),
  ])
  return Boolean(version && latest && isOutdated(version, latest))
}

/**
 * Finds the agents on this computer, then what each one already has. The agents show first: the
 * MCP servers, the skills and the newest versions fill in as they arrive.
 */
export function useAgentScan(): AgentScan {
  const [found, setFound] = useState<ReadonlySet<CodingAgent> | null>(null)
  const [outdated, setOutdated] = useState<ReadonlySet<CodingAgent>>(new Set())
  const [tools, setTools] = useState<AgentScan['tools']>({})
  const [mcpGroups, setMcpGroups] = useState<McpServerGroup[]>([])
  const runRef = useRef(0)

  const scan = useCallback(async () => {
    const run = ++runRef.current
    const isCurrent = () => runRef.current === run

    const readTools = async () => {
      const [snapshots, skills] = await Promise.all([
        withTimeout(mcpScan('global'), TOOLS_TIMEOUT_MS, []),
        withTimeout(skillsScan(), TOOLS_TIMEOUT_MS, []),
      ])
      if (!isCurrent()) return
      setTools(toolCounts(snapshots, skills))
      setMcpGroups(groupServersByName(snapshots))
    }
    const readAgents = async () => {
      const flags = await Promise.all(CODING_AGENTS.map((agent) => isInstalled(agent.id)))
      if (!isCurrent()) return
      const ids = CODING_AGENTS.filter((_, index) => flags[index]).map((agent) => agent.id)
      setFound(new Set(ids))
      const updates = await Promise.all(ids.map(hasUpdate))
      if (isCurrent()) setOutdated(new Set(ids.filter((_, index) => updates[index])))
    }
    await Promise.all([readTools(), readAgents()])
  }, [])

  useEffect(() => {
    void scan()
    const runs = runRef
    return () => {
      runs.current += 1
    }
  }, [scan])

  return {
    scanning: found === null,
    installed: CODING_AGENTS.filter((agent) => found?.has(agent.id)).map((agent) => ({
      ...agent,
      outdated: outdated.has(agent.id),
    })),
    missing: CODING_AGENTS.filter((agent) => !found?.has(agent.id)),
    tools,
    mcpGroups,
    rescan: () => void scan(),
  }
}
