import { Folder, Plug } from 'lucide-react'

import { useT } from '../../../lib/i18n'
import type { McpShare } from '../../../lib/onboarding/tools'
import { folderName, folderParent } from '../../../lib/projects/openFolder'
import { AgentCards } from './AgentCards'
import { InfoRow, RowButton, RowSwitch } from './InfoRow'
import { StepBody, StepHeader } from './OnboardingFrame'
import styles from './SetupStep.module.css'
import type { AgentScan } from './useAgentScan'

type Props = {
  scan: AgentScan
  agentCards: Omit<Parameters<typeof AgentCards>[0], 'scan'>
  /** The MCP servers that some chosen agent does not have yet. Empty hides the line. */
  shares: readonly McpShare[]
  shareMcps: boolean
  onShareMcps: () => void
  /** Says which servers the switch is about. */
  sharesText: string
  folder: string | null
  home: string | null
  onPickFolder: () => void
}

/** The agents found here, the tools they share and the folder to start in. */
export function SetupStep(props: Props) {
  const t = useT()
  const { scan, shares, folder } = props
  const count = scan.installed.length

  const [title, lead] = scan.scanning
    ? [t('onboarding.setup.looking'), t('onboarding.setup.lookingLead')]
    : count === 0
      ? [t('onboarding.setup.none'), t('onboarding.setup.noneLead')]
      : [
          count === 1 ? t('onboarding.setup.foundOne') : t('onboarding.setup.found', { count }),
          t('onboarding.setup.lead'),
        ]

  return (
    <StepBody>
      <StepHeader title={title} lead={lead} />
      <AgentCards scan={scan} {...props.agentCards} />
      {!scan.scanning && count === 0 ? (
        <button type="button" className={styles.rescan} onClick={scan.rescan}>
          {t('onboarding.agentsRescan')}
        </button>
      ) : null}
      <div className={styles.rows}>
        {shares.length > 0 ? (
          <InfoRow
            icon={<Plug size={20} strokeWidth={1.6} />}
            title={t('onboarding.setup.sameMcps')}
            detail={props.sharesText}
            action={
              <RowSwitch
                label={t('onboarding.setup.sameMcps')}
                checked={props.shareMcps}
                onChange={props.onShareMcps}
              />
            }
          />
        ) : null}
        <InfoRow
          icon={<Folder size={20} strokeWidth={1.6} />}
          title={folder ? folderName(folder) : t('onboarding.setup.sample')}
          detail={folder ? folderParent(folder, props.home) : t('onboarding.setup.sampleWhere')}
          action={
            <RowButton onClick={props.onPickFolder}>
              {t(folder ? 'onboarding.setup.folderChange' : 'onboarding.setup.useMine')}
            </RowButton>
          }
        />
      </div>
    </StepBody>
  )
}
