import { ArrowRight, RotateCcw } from 'lucide-react'

import { firstLine } from '../../lib/chat/chatOrchestration'
import {
  type EarlierAttempt,
  type FailureReason,
  failureReason,
  retryPrompt,
} from '../../lib/chat/orchestrationHistory'
import { useT } from '../../lib/i18n'
import type { OrchestratorJob } from '../../lib/tauri'
import { useChatStore } from '../../stores/chatStore'
import { paneOfConversation } from '../../stores/chatStore.helpers'
import styles from './ChatOrchestrationHistory.module.css'
import { ChatWorkerIcon } from './ChatWorkerIcon'
import { workerModelText } from './workerModel'

const SPEC_CHARS = 70
const RETRY_AGENTS = ['claude', 'codex'] as const

function useFailureLabel(): (reason: FailureReason) => string {
  const t = useT()
  return (reason) => t(`orchestration.history.reason.${reason}`)
}

function Handoff({ to, later }: { to: OrchestratorJob | null; later: string | null }) {
  const t = useT()
  if (to) {
    return (
      <span className={styles.handoff}>
        <ArrowRight size={11} />
        <ChatWorkerIcon agent={to.agent} size={12} />
        {workerModelText(t, to)}
      </span>
    )
  }
  return later ? (
    <span className={styles.handoff}>
      <ArrowRight size={11} />
      {later}
    </span>
  ) : (
    <span className={styles.notRetried}>{t('orchestration.history.notRetried')}</span>
  )
}

export function EarlierAttempts({
  attempts,
  nextRun,
}: {
  attempts: EarlierAttempt[]
  nextRun: string | null
}) {
  const t = useT()
  const reasonLabel = useFailureLabel()
  if (attempts.length === 0) return null
  return (
    <div className={styles.earlier}>
      <div className={styles.heading}>{t('orchestration.history.earlier')}</div>
      {attempts.map(({ job, reason, takenBy }) => (
        <div key={job.id} className={styles.attempt}>
          <ChatWorkerIcon agent={job.agent} size={13} />
          <span className={styles.spec}>{firstLine(job.spec, SPEC_CHARS)}</span>
          <span className={`${styles.reason} ${styles[`reason_${reason}`]}`}>
            {reasonLabel(reason)}
          </span>
          <Handoff to={takenBy} later={nextRun} />
        </div>
      ))}
    </div>
  )
}

export function RetryOffer({
  conversationId,
  failed,
}: {
  conversationId: string
  failed: OrchestratorJob[]
}) {
  const t = useT()
  const busy = useChatStore((state) => state.live[conversationId]?.busy ?? false)
  const reasonLabel = useFailureLabel()
  if (failed.length === 0 || busy) return null
  const reason = failed.some((job) => failureReason(job) === 'limit') ? 'limit' : 'error'
  const failedAgents = new Set(failed.map((job) => job.agent))
  const send = (agent: string) => {
    const state = useChatStore.getState()
    const pane = paneOfConversation(state, conversationId)
    if (pane === null) return
    void state.send(pane, retryPrompt(failed, agent))
  }
  return (
    <div className={styles.retry} role="group">
      <RotateCcw size={13} className={styles.retryIcon} />
      <span className={styles.retryText}>
        {t('orchestration.history.retryAsk', {
          count: failed.length,
          reason: reasonLabel(reason),
        })}
      </span>
      {RETRY_AGENTS.map((agent) => (
        <button
          key={agent}
          type="button"
          className={`${styles.retryBtn} ${failedAgents.has(agent) ? '' : styles.retryBtnSuggested}`}
          onClick={() => send(agent)}
        >
          <ChatWorkerIcon agent={agent} size={13} />
          {t('orchestration.history.retryTo', { agent: t(`chatMode.agent.${agent}`) })}
        </button>
      ))}
    </div>
  )
}
