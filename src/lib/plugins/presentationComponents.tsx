import { useState } from 'react'

import { AgentInstallModal } from '../../components/AgentInstall/AgentInstallModal'
import { AgentIcon } from '../../components/icons/AgentIcons'
import { Button } from '../../components/ui/Button'
import { Dropdown } from '../../components/ui/Dropdown'
import { Modal } from '../../components/ui/Modal'
import { useAgentOperationBusy } from '../../hooks/useAgentInstall'
import { useProjectsStore } from '../../stores/projectsStore'
import { useUiStore } from '../../stores/uiStore'
import { agentLabel } from '../agents/agentProviders'
import { useT } from '../i18n'
import type { PluginAgentInstallButtonProps, PluginDropdownProps, PluginModalProps } from './types'

export function PluginAgentIcon({ agent, size = 16 }: { agent: string; size?: number }) {
  const theme = useProjectsStore((state) => state.preferences.uiTheme)
  return <AgentIcon type={agent} size={size} theme={theme} />
}

export function PluginAgentInstallButton({
  agent,
  isUpdate = false,
  onInstalled,
  onOpenChange,
}: PluginAgentInstallButtonProps) {
  const t = useT()
  const [open, setOpen] = useState(false)
  const busyAgent = useAgentOperationBusy()
  const insideModal = useUiStore((state) => state.openModal !== null)
  const label = agentLabel(agent)

  const show = (next: boolean) => {
    setOpen(next)
    onOpenChange?.(next)
  }

  return (
    <>
      <Button
        type="button"
        size="sm"
        disabled={busyAgent !== null && busyAgent !== agent}
        onClick={() => show(true)}
      >
        {t(isUpdate ? 'agentInstall.updateTitle' : 'agentInstall.installTitle', { agent: label })}
      </Button>
      <AgentInstallModal
        agent={agent}
        label={label}
        isUpdate={isUpdate}
        open={open}
        onClose={() => show(false)}
        onInstalled={onInstalled}
        nested={insideModal}
      />
    </>
  )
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
