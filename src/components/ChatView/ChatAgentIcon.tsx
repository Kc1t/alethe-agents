import type { ChatAgent } from '../../lib/types'
import { ClaudeIcon, CodexIcon } from '../icons/AgentIcons'

export function ChatAgentIcon({ agent, size = 16 }: { agent: ChatAgent; size?: number }) {
  return agent === 'codex' ? <CodexIcon size={size} /> : <ClaudeIcon size={size} />
}
