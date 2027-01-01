import { useCallback, useEffect, useMemo, useState } from 'react'

import { resolveAgentCliCommand } from '../../lib/agents/agentProviders'
import { modelLabel } from '../../lib/chat/chatStream'
import { comboModel, isCombo } from '../../lib/chat/freewayCombo'
import { openCodeProviderName } from '../../lib/chat/openCodeProviders'
import type {
  CallableAgent,
  CallableGroup,
  CallableModel,
} from '../../lib/orchestrator/callableTools'
import { isOrchestrationName, WORKER_AGENTS } from '../../lib/orchestrator/orchestrationSettings'
import {
  cachedCliLauncher,
  chatClaudeModels,
  type ChatModelInfo,
  type DiscoveredModel,
  discoverProviderModels,
  type FreewayStatus,
  orchestratorCodexModels,
  refreshCliLauncher,
} from '../../lib/tauri'
import type { WorkerAgent } from '../../lib/types'
import { useChatStore } from '../../stores/chatStore'

/** What planners call the models of Claude, whichever version each one is on. */
const CLAUDE_FAMILIES = ['Opus', 'Sonnet', 'Haiku']
/** Only some accounts have these. */
const CLAUDE_EXTRAS = ['Fable']

/** Antigravity takes seconds to list its models, so the last answer outlives the map. */
let lastAntigravity: DiscoveredModel[] = []

const toModel = (agent: WorkerAgent, id: string, name: string): CallableModel => ({
  key: `${agent}:${id}`,
  name,
})

function claudeModels(listed: ChatModelInfo[] | null): CallableModel[] {
  const has = (family: string) => listed?.some(({ id }) => id.includes(family.toLowerCase()))
  const families = [...CLAUDE_FAMILIES, ...CLAUDE_EXTRAS.filter(has)]
  return families.map((family) => toModel('claude', family.toLowerCase(), family))
}

function comboModels(freeway: FreewayStatus | null): CallableModel[] {
  if (!freeway) return []
  const names = new Map(freeway.state?.models.map(({ ref, name }) => [ref, name]))
  return freeway.combos.map(({ id, name, order }) => ({
    ...toModel('opencode', comboModel(id), name),
    chain: order.map((ref) => toModel('opencode', ref, names.get(ref) ?? modelLabel(ref))),
  }))
}

function openCodeGroups(listed: ChatModelInfo[] | null): CallableGroup[] {
  const groups = new Map<string, CallableModel[]>()
  for (const { id, name } of listed ?? []) {
    if (isCombo(id) || !isOrchestrationName(id)) continue
    const provider = id.split('/')[0]
    groups.set(provider, [...(groups.get(provider) ?? []), toModel('opencode', id, name)])
  }
  return [...groups].map(([id, models]) => ({
    key: `opencode:${id}/`,
    id,
    name: openCodeProviderName(id),
    models,
  }))
}

/** Reads the models of a CLI, or only what is not known yet of them. */
async function readModels(agent: WorkerAgent, isFresh: boolean): Promise<void> {
  const chats = useChatStore.getState()
  switch (agent) {
    case 'codex':
      if (!isFresh) return chats.loadCodexModels()
      return useChatStore.setState({ codexModels: await orchestratorCodexModels() })
    case 'claude':
      if (!isFresh) return chats.loadClaudeModels()
      return useChatStore.setState({ claudeModels: await chatClaudeModels() })
    case 'opencode':
      if (!isFresh) return chats.loadOpenCodeModels()
      await chats.refreshOpenCodeModels()
      return
    case 'antigravity':
      if (isFresh || lastAntigravity.length === 0) {
        lastAntigravity = await discoverProviderModels('antigravity')
      }
  }
}

/** What each CLI that runs workers can be called with. */
export function useCallableAgents() {
  const codex = useChatStore((state) => state.codexModels)
  const claude = useChatStore((state) => state.claudeModels)
  const openCode = useChatStore((state) => state.openCodeModels)
  const freeway = useChatStore((state) => state.openCodeFreeway)
  const [antigravity, setAntigravity] = useState(lastAntigravity)
  const [installed, setInstalled] = useState<Partial<Record<WorkerAgent, boolean>>>({})
  const [loading, setLoading] = useState<ReadonlySet<WorkerAgent>>(new Set(WORKER_AGENTS))

  /** `isFresh` leaves nothing to memory: neither the models nor whether the CLI is there. */
  const load = useCallback(async (agent: WorkerAgent, isFresh = false) => {
    setLoading((agents) => new Set(agents).add(agent))
    try {
      const find = isFresh ? refreshCliLauncher : cachedCliLauncher
      const launcher = await find(resolveAgentCliCommand(agent) ?? agent)
      setInstalled((known) => ({ ...known, [agent]: launcher !== null }))
      if (launcher) await readModels(agent, isFresh)
      setAntigravity(lastAntigravity)
    } catch (error) {
      console.warn(`[orchestration] ${agent} models unavailable`, error)
    } finally {
      setLoading((agents) => new Set([...agents].filter((other) => other !== agent)))
    }
  }, [])

  useEffect(() => {
    for (const agent of WORKER_AGENTS) void load(agent)
  }, [load])

  const agents = useMemo(() => {
    const lists: Record<WorkerAgent, Pick<CallableAgent, 'models' | 'groups'>> = {
      codex: {
        models: (codex ?? []).map(({ model, name }) => toModel('codex', model, name)),
        groups: [],
      },
      claude: { models: claudeModels(claude), groups: [] },
      opencode: { models: comboModels(freeway), groups: openCodeGroups(openCode) },
      antigravity: {
        models: antigravity.map(({ id, label }) => toModel('antigravity', id, label)),
        groups: [],
      },
    }
    return WORKER_AGENTS.map((agent): CallableAgent => ({
      agent,
      installed: installed[agent],
      loading: loading.has(agent),
      ...lists[agent],
    }))
  }, [codex, claude, openCode, freeway, antigravity, installed, loading])

  return { agents, load }
}
