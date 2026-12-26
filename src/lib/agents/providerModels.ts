import {
  chatClaudeModels,
  type DiscoveredModel,
  discoverProviderModels,
  orchestratorCodexModels,
} from '../tauri'
import type { AgentType } from '../types'

export async function providerModels(provider: AgentType): Promise<DiscoveredModel[]> {
  if (provider === 'claude') {
    return (await chatClaudeModels()).map((model) => ({ id: model.id, label: model.name }))
  }
  if (provider === 'codex') {
    return (await orchestratorCodexModels()).map((model) => ({
      id: model.model,
      label: model.name,
    }))
  }
  return discoverProviderModels(provider)
}
