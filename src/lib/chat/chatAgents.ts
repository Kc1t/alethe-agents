import type { AgentType, ChatAgent } from '../types'

/** The agents a chat can run on, in the order the pickers list them. */
export const CHAT_AGENTS = ['claude', 'codex', 'antigravity'] as const satisfies ChatAgent[]

export function isChatAgent(agent: AgentType | string | null | undefined): agent is ChatAgent {
  return CHAT_AGENTS.some((known) => known === agent)
}
