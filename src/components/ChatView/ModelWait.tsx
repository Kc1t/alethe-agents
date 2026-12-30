import { type ChatLive, modelLabel } from '../../lib/chat/chatStream'
import { comboOf } from '../../lib/chat/freewayCombo'
import { useT } from '../../lib/i18n'
import { useChatStore } from '../../stores/chatStore'
import { conversationById } from '../../stores/chatStore.records'
import { FAILURE_TEXT } from './chatNotices'
import { ChatSpinner } from './ChatSpinner'
import threadStyles from './ChatThread.module.css'
import { formatSeconds } from './chatThreadTools'
import { EditCombo } from './EditCombo'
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

type Line = {
  title: string
  /** The model, when the title is not about something else. */
  name?: string
  clock?: string
  why?: string
  /** The same for a screen reader, without the clock that changes every second. */
  status: string
}

/** Which model owes the answer, for how long, and what is known about the delay. */
export function ModelWait({ conversationId, model, first, live, now }: Props) {
  const t = useT()
  const isFree = useChatStore(
    ({ openCodeFreeway }) =>
      openCodeFreeway?.state?.models.some(({ name }) => name === model) ?? false,
  )
  const combo = useChatStore(({ conversations, openCodeFreeway }) => {
    const picked = conversationById(conversations, conversationId)?.model ?? ''
    return comboOf(picked, openCodeFreeway)?.name
  })
  const { retry, waitingSince } = live
  const label = modelLabel(model)
  const elapsed = waitingSince ? Math.max(0, now - waitingSince) : 0
  const pause = retry?.at ? retry.at - now : 0

  if (first && combo && elapsed >= TRAIL_MS && retry?.subagent === undefined) {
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

  const line = (): Line => {
    const onModel = label
      ? {
          title: t('chatMode.trail.waiting'),
          name: label,
          status: t('chatMode.wait.model', { model: label }),
        }
      : { title: t('chatMode.responding'), status: t('chatMode.responding') }
    const clock = waitingSince ? formatSeconds(elapsed) : undefined
    if (retry) {
      const why = [retry.reason && t(FAILURE_TEXT[retry.reason]), retry.error]
        .filter(Boolean)
        .join(': ')
      if (pause > 0) {
        const title = t('chatMode.wait.subagent', { title: retry.subagent ?? '' })
        const who = retry.subagent === undefined ? onModel : { title, status: title }
        const again = t('chatMode.wait.again', { time: formatSeconds(pause) })
        return { ...who, clock: again, why, status: `${who.status}: ${why}` }
      }
      const attempt = t('chatMode.wait.attempt', { attempt: retry.attempt })
      return { ...onModel, clock: [attempt, clock].filter(Boolean).join(' · '), why }
    }
    // OpenCode itself is still starting
    if (first && !waitingSince) {
      const title = t('chatMode.wait.opening')
      return { title, status: title }
    }
    const isSlow = isFree && elapsed >= SLOW_MS
    return { ...onModel, clock, why: isSlow ? t('chatMode.wait.slow') : undefined }
  }
  const { title, name, clock, why, status } = line()

  return (
    <div className={`${threadStyles.thinkingWrap} ${styles.wait}`}>
      <div className={threadStyles.thinkingLine}>
        <ChatSpinner />
        <span>{title}</span>
        {name ? <span className={threadStyles.mono}>{name}</span> : null}
        {clock ? <span className={threadStyles.thinkingTime}>{clock}</span> : null}
        <EditCombo name={combo} />
        <span className={styles.srOnly} role="status">
          {status}
        </span>
      </div>
      {why ? <p className={styles.why}>{why}</p> : null}
    </div>
  )
}
