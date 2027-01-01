import { Download } from 'lucide-react'
import { useState } from 'react'

import { useAgentOperationBusy } from '../../hooks/useAgentInstall'
import { useT } from '../../lib/i18n'
import type { AgentType } from '../../lib/types'
import styles from './agentActions.module.css'
import { AgentInstallModal } from './AgentInstallModal'

type Props = {
  agent: AgentType
  label: string
  onInstalled?: () => void
  /** The agent is there already and gets a newer version. */
  isUpdate?: boolean
  nested?: boolean
  cwd?: string | null
}

export function AgentInstallButton({
  agent,
  label,
  onInstalled,
  isUpdate = false,
  nested,
  cwd,
}: Props) {
  const t = useT()
  const [open, setOpen] = useState(false)
  const busyAgent = useAgentOperationBusy()

  return (
    <>
      <button
        type="button"
        className={styles.installBtn}
        disabled={busyAgent !== null && busyAgent !== agent}
        onClick={() => setOpen(true)}
      >
        <Download size={13} />
        {t(isUpdate ? 'onboarding.agentUpdateAction' : 'agentInstall.install')}
      </button>
      <AgentInstallModal
        agent={agent}
        label={label}
        open={open}
        onClose={() => setOpen(false)}
        onInstalled={onInstalled}
        isUpdate={isUpdate}
        nested={nested}
        cwd={cwd}
      />
    </>
  )
}
