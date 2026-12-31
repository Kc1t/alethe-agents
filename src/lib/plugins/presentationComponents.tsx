import { AgentIcon } from '../../components/icons/AgentIcons'
import { Dropdown } from '../../components/ui/Dropdown'
import { Modal } from '../../components/ui/Modal'
import { useProjectsStore } from '../../stores/projectsStore'
import { useUiStore } from '../../stores/uiStore'
import type { PluginDropdownProps, PluginModalProps } from './types'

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

export function PluginModal({ title, children, footer, width }: PluginModalProps) {
  const close = useUiStore((state) => state.closeModal)
  return (
    <Modal open onClose={close} title={title} footer={footer} width={width}>
      {children}
    </Modal>
  )
}
