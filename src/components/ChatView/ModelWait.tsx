import { type ChatLive, modelLabel } from '../../lib/chat/chatStream'
import { comboOf } from '../../lib/chat/freewayCombo'
import { useT } from '../../lib/i18n'
import { useChatStore } from '../../stores/chatStore'
import { conversationById } from '../../stores/chatStore.records'
import { FAILURE_TEXT } from './chatNotices'
import { ChatSpinner } from './ChatSpinner'
import { formatSeconds } from './chatThreadTools'
import { ModelTrail } from './ModelTrail'
import styles from './ModelTrail.module.css'

/** From here on the silence is worth a word. */
const SLOW_MS = 10_000
/** Most models start before this, and opening their combo for a moment would only flicker. */
const TRAIL_MS = 5_000

type Props = {
  conversationId: string
  model: string
  /** The reply has nothing in it yet. */
  first: boolean
  live: ChatLive
  now: number
}

/** Which model owes the answer, for how long, and what is known about the delay. */
export function ModelWait({ conversationId, model, first, live, now }: Props) {
  const t = useT()
  const isFree = useChatStore(
    ({ openCodeFreeway }) =>
      openCodeFreeway?.state?.models.some(({ name }) => name === model) ?? false,
  )
  const isOnCombo = useChatStore(({ conversations, openCodeFreeway }) => {
    const picked = conversationById(conversations, conversationId)?.model ?? ''
    return comboOf(picked, openCodeFreeway) !== undefined
  })
  const { retry, waitingSince } = live
  const label = modelLabel(model)
  const elapsed = waitingSince ? Math.max(0, now - waitingSince) : 0
  const pause = retry?.at ? retry.at - now : 0
  const reason = retry?.reason ? t(FAILURE_TEXT[retry.reason]) : ''

  if (first && isOnCombo && elapsed >= TRAIL_MS && retry?.subagent === undefined) {
    return (
      <ModelTrail
        conversationId={conversationId}
        switches={[]}
        tried={[]}
        model={model}
        phase="running"
        live={live}
        now={now}
      />
    )
  }

  const lines = () => {
    if (retry && pause > 0) {
      const who =
        retry.subagent === undefined
          ? label
          : t('chatMode.wait.subagent', { title: retry.subagent })
      return {
        title: `${who}: ${reason}`,
        clock: t('chatMode.wait.again', { time: formatSeconds(pause) }),
        why: retry.error,
      }
    }
    // OpenCode itself is still starting
    if (first && !waitingSince) return { title: t('chatMode.wait.opening') }
    const clock = waitingSince ? formatSeconds(elapsed) : undefined
    if (retry) {
      const title = t('chatMode.wait.attempt', { model: label, attempt: retry.attempt })
      return { title, clock, why: [reason, retry.error].filter(Boolean).join(': ') }
    }
    return {
      title: label ? t('chatMode.wait.model', { model: label }) : t('chatMode.responding'),
      clock,
      why: isFree && elapsed >= SLOW_MS ? t('chatMode.wait.slow') : undefined,
    }
  }
  const { title, clock, why } = lines()

  return (
    <div className={styles.wait}>
      <div className={styles.waitLine}>
        <ChatSpinner />
        <span role="status">{title}</span>
        {clock ? <span className={styles.clock}>{clock}</span> : null}
      </div>
      {why ? <p className={styles.why}>{why}</p> : null}
    </div>
  )
}
