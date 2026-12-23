import { useProjectsStore } from '../../stores/projectsStore'
import { OpenCodeIcon } from '../icons/AgentIcons'

export function OpenCodeUsageIcon({ size = 16 }: { size?: number }) {
  const uiTheme = useProjectsStore((s) => s.preferences.uiTheme)
  return <OpenCodeIcon size={size} theme={uiTheme} />
}
