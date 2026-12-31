import type { ChatAgent } from '../../lib/types'
import { useProjectsStore } from '../../stores/projectsStore'
import { ClaudeIcon, CodexIcon, OpenCodeIcon } from '../icons/AgentIcons'

export function ChatAgentIcon({ agent, size = 16 }: { agent: ChatAgent; size?: number }) {
  const theme = useProjectsStore((s) => s.preferences.uiTheme)
  if (agent === 'opencode') return <OpenCodeIcon size={size} theme={theme} />
  return agent === 'codex' ? <CodexIcon size={size} /> : <ClaudeIcon size={size} />
}
