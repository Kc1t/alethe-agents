import { Button } from '../../components/ui/Button'
import { Input } from '../../components/ui/Input'
import { Switch } from '../../components/ui/Switch'
import { agentAccentVar, agentLabel } from '../agents/agentProviders'
import {
  PluginAgentIcon,
  PluginAgentInstallButton,
  PluginDropdown,
  PluginModal,
} from './presentationComponents'
import type { PluginAgents, PluginComponents } from './types'

export const pluginAgents: Pick<PluginAgents, 'label' | 'accent'> = {
  label: (agent) => agentLabel(agent),
  accent: (agent) => agentAccentVar(agent),
}

export const pluginComponents: PluginComponents = {
  AgentIcon: PluginAgentIcon,
  AgentInstallButton: PluginAgentInstallButton,
  Button,
  Dropdown: PluginDropdown,
  Input,
  Modal: PluginModal,
  Switch,
}
