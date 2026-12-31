import { create } from 'zustand'

import { resolveAgentCliCommand } from '../lib/agents/agentProviders'
import { findCliLauncher } from '../lib/tauri'
import { type AgentType, ALL_AGENT_TYPES, isShellAgentType } from '../lib/types'
const CODING_AGENTS = ALL_AGENT_TYPES.filter((agent) => !isShellAgentType(agent))
type HomeAgentsState = {
  installed: AgentType[]
  loading: boolean
  error: string | null
  scan: () => Promise<void>
}
export const useHomeAgentsStore = create<HomeAgentsState>((set, get) => ({
  installed: [],
  loading: true,
  error: null,
  scan: async () => {
    if (!get().loading) set({ loading: true })
    try {
      const found = await Promise.all(
        CODING_AGENTS.map(async (agent) => {
          const command = resolveAgentCliCommand(agent)
          return command && (await findCliLauncher(command)) ? agent : null
        }),
      )
      set({
        installed: found.filter((agent): agent is (typeof CODING_AGENTS)[number] => agent !== null),
        loading: false,
        error: null,
      })
    } catch (error) {
      set({ loading: false, error: String(error) })
    }
  },
}))
