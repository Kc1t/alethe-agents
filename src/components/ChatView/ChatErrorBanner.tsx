import { useT } from '../../lib/i18n'
import type { ChatAgent } from '../../lib/types'
import { AgentInstallButton } from '../AgentInstall/AgentInstallButton'
import { agentNeeds, chatErrorText } from './chatErrors'
import { agentName } from './chatOptions'
import styles from './ChatPane.module.css'

type Props = {
  error: string
  agent: ChatAgent
  /** Runs once the agent that was missing, or too old, is in. */
  onInstalled: () => void
}

/** Why the last message got no answer, with a way out when what is missing is the agent. */
export function ChatErrorBanner({ error, agent, onInstalled }: Props) {
  const t = useT()
  const needs = agentNeeds(error, agent)
  return (
    <div className={styles.banner} role="alert">
      <span>{chatErrorText(t, error, agent)}</span>
      {needs && (
        <AgentInstallButton
          agent={agent}
          label={agentName(t, agent)}
          isUpdate={needs === 'update'}
          onInstalled={onInstalled}
        />
      )}
    </div>
  )
}
