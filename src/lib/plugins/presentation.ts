import { agentAccentVar, agentLabel } from '../agents/agentProviders'
import { PluginAgentIcon, PluginDropdown } from './presentationComponents'
import type { PluginAgents, PluginComponents } from './types'

export const pluginAgents: Pick<PluginAgents, 'label' | 'accent'> = {
  label: (agent) => agentLabel(agent),
  accent: (agent) => agentAccentVar(agent),
}

export const pluginComponents: PluginComponents = {
  AgentIcon: PluginAgentIcon,
  Dropdown: PluginDropdown,
}
