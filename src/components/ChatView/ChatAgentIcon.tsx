import type { ChatAgent } from '../../lib/types'
import { AntigravityIcon, ClaudeIcon, CodexIcon } from '../icons/AgentIcons'

export function ChatAgentIcon({ agent, size = 16 }: { agent: ChatAgent; size?: number }) {
  if (agent === 'antigravity') return <AntigravityIcon size={size} />
  return agent === 'codex' ? <CodexIcon size={size} /> : <ClaudeIcon size={size} />
}
