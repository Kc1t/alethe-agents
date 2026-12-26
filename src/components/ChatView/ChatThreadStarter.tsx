import { Workflow } from 'lucide-react'
import { useState } from 'react'

import { agentLabel } from '../../lib/agents/agentProviders'
import { useT } from '../../lib/i18n'
import { enableOrchestratorFeature } from '../../lib/orchestrator/orchestratorUsageAccess'
import type { ChatConversation } from '../../lib/types'
import { useProjectsStore } from '../../stores/projectsStore'
import styles from './ChatThreadStarter.module.css'
import { StarterOrchestration } from './StarterOrchestration'

type ChatThreadStarterProps = {
  conv: ChatConversation
  /** Puts a message in the box, for the person to send. */
  onWrite: (text: string) => void
}

/** The first conversation of a new user: what the app does with a task, and what to press. */
export function ChatThreadStarter({ conv, onWrite }: ChatThreadStarterProps) {
  const t = useT()
  const [splitting, setSplitting] = useState(false)
  const other = conv.agent === 'claude' ? 'codex' : 'claude'
  const hasOther = useProjectsStore((s) => s.preferences.enabledAgents[other])
  const agent = agentLabel(conv.agent)
  const trySplitting = () => {
    enableOrchestratorFeature()
    onWrite(t('onboarding.starter.example.message', { agent }))
    setSplitting(true)
  }

  return (
    <div className={styles.starter}>
      <div className={styles.drawing}>
        <StarterOrchestration lead={conv.agent} helper={hasOther ? other : conv.agent} />
      </div>
      <h2 className={styles.title}>{t('onboarding.starter.ready')}</h2>
      <p className={styles.hint}>{t('onboarding.starter.readyHint', { agent })}</p>
      {splitting ? null : (
        <button type="button" className={styles.split} onClick={trySplitting}>
          <Workflow size={13} />
          {t('onboarding.starter.example.try')}
        </button>
      )}
    </div>
  )
}
