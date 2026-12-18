import { Bot } from 'lucide-react'

import { parseAgentType } from '../../lib/agents/agentProviders'
import { useProjectsStore } from '../../stores/projectsStore'
import { AgentIcon } from '../icons/AgentIcons'

type ChatWorkerIconProps = {
  agent: string
  size?: number
}

export function ChatWorkerIcon({ agent, size = 14 }: ChatWorkerIconProps) {
  const theme = useProjectsStore((state) => state.preferences.uiTheme)
  const type = parseAgentType(agent)
  return type ? <AgentIcon type={type} size={size} theme={theme} /> : <Bot size={size} />
}
