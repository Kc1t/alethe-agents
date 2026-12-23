import { AgentIcon } from '../../components/icons/AgentIcons'
import { Dropdown } from '../../components/ui/Dropdown'
import { useProjectsStore } from '../../stores/projectsStore'
import type { PluginDropdownProps } from './types'

export function PluginAgentIcon({ agent, size = 16 }: { agent: string; size?: number }) {
  const theme = useProjectsStore((state) => state.preferences.uiTheme)
  return <AgentIcon type={agent} size={size} theme={theme} />
}

export function PluginDropdown({
  value,
  options,
  onChange,
  ariaLabel,
  disabled,
}: PluginDropdownProps) {
  return (
    <Dropdown
      value={value}
      options={options}
      onChange={onChange}
      ariaLabel={ariaLabel}
      disabled={disabled}
    />
  )
}
