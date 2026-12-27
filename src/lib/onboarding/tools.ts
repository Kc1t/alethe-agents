import type { MessageKey } from '../i18n'
import type { McpServerGroup } from '../mcp/mcp'
import { mcpErrorKey } from '../mcp/mcp'
import { mcpSync } from '../tauri/mcp'
import type { SkillAgentSnapshot } from '../tauri/skills'
import type { McpAgent, McpAgentSnapshot } from '../types'

export type ToolCount = { mcps: number; skills: number }

/** One MCP server and the agents that would receive a copy of it. */
export type McpShare = { name: string; from: McpAgent; to: McpAgent[] }

/** What each agent already has set up, by agent id. Alethe's own server does not count. */
export function toolCounts(
  snapshots: readonly McpAgentSnapshot[],
  skills: readonly SkillAgentSnapshot[],
): Partial<Record<string, ToolCount>> {
  const counts: Partial<Record<string, ToolCount>> = {}
  for (const snapshot of snapshots) {
    const mcps = snapshot.servers.filter((record) => !record.managedByAlethe).length
    counts[snapshot.agent] = { mcps, skills: 0 }
  }
  for (const entry of skills) {
    counts[entry.agent] = { mcps: counts[entry.agent]?.mcps ?? 0, skills: entry.skills.length }
  }
  return counts
}

/** The copies that would give the chosen agents the same servers. */
export function mcpShares(
  groups: readonly McpServerGroup[],
  chosen: ReadonlySet<string>,
): McpShare[] {
  return groups
    .map((group) => ({
      name: group.name,
      from: group.records[0].agent,
      to: group.missingAgents.filter((agent) => chosen.has(agent)),
    }))
    .filter((share) => share.to.length > 0)
}

/** Copies the servers one by one, so a file that cannot be written does not stop the others. */
export async function copyMcps(
  shares: readonly McpShare[],
): Promise<{ written: number; errors: MessageKey[] }> {
  const errors = new Set<MessageKey>()
  let written = 0
  for (const share of shares) {
    try {
      for (const outcome of await mcpSync(share.from, share.to, 'global', null, share.name)) {
        if (outcome.status === 'written') written += 1
        else if (outcome.status === 'failed' && outcome.error) {
          errors.add(mcpErrorKey(outcome.error))
        }
      }
    } catch (error) {
      errors.add(mcpErrorKey(error instanceof Error ? error.message : String(error)))
    }
  }
  return { written, errors: [...errors] }
}
