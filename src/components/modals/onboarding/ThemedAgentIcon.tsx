import type { AgentType } from '../../../lib/types'
import { useProjectsStore } from '../../../stores/projectsStore'
import { AgentIcon } from '../../icons/AgentIcons'

/** An agent's logo in the version made for the interface theme it is shown on. */
export function ThemedAgentIcon({ type, size }: { type: AgentType; size: number }) {
  const theme = useProjectsStore((s) => s.preferences.uiTheme)
  return <AgentIcon type={type} size={size} theme={theme} />
}
