import { ChevronRight } from 'lucide-react'
import { createElement, useEffect, useState } from 'react'

import { firstLine } from '../../lib/chat/chatOrchestration'
import { type ChatLive, modelLabel } from '../../lib/chat/chatStream'
import { comboOf, modelsLeft, silenceLimit, withoutTools } from '../../lib/chat/freewayCombo'
import { type MessageKey, useT } from '../../lib/i18n'
import { pluginIcon } from '../../lib/plugins/icons'
import type { ChatModelSwitchBlock } from '../../lib/types'
import { useChatStore } from '../../stores/chatStore'
import { conversationById } from '../../stores/chatStore.records'
import { ModelIcon } from '../icons/ModelIcon'
import { FAILURE_TEXT } from './chatNotices'
import cardStyles from './ChatOrchestration.module.css'
import { PhaseMark } from './ChatOrchestrationWorker'
import rowStyles from './ChatOrchestrationWorker.module.css'
import { ChatSpinner } from './ChatSpinner'
import threadStyles from './ChatThread.module.css'
import { formatSeconds } from './chatThreadTools'
import { EditCombo } from './EditCombo'
import styles from './ModelTrail.module.css'

const LINE_CHARS = 90
/** A combo can have dozens of models; the next ones say enough. */
const QUEUE_SHOWN = 3

/** Where a model is at, in the words of an orchestration, whose look this shares. */
export type TrailPhase = 'running' | 'done' | 'failed' | 'stopped' | 'queued'

const PHASE_TEXT: Record<TrailPhase, MessageKey> = {
  running: 'chatMode.trail.waiting',
  done: 'chatMode.trail.answered',
  failed: 'chatMode.failure.failing',
  stopped: 'chatMode.trail.stopped',
  queued: 'chatMode.trail.queued',
}

/** Less than half a second would read as "0s". */
const lost = (ms = 0) => (ms < 500 ? undefined : formatSeconds(ms))

type Step = {
  name: string
  phase: TrailPhase
  label: string
  clock?: string
  note?: string
  /** What the provider answered. Opens in full. */
  error?: string
}

function StepRow({ name, phase, label, clock, note, error }: Step) {
  const [open, setOpen] = useState(false)
  const line = error || note
  const row = (
    <>
      <span className={rowStyles.mark}>
        <PhaseMark phase={phase} />
      </span>
      <span className={rowStyles.logo}>
        <ModelIcon name={name} size={15} />
      </span>
      <span className={styles.name}>{modelLabel(name)}</span>
      {line && !open ? <span className={styles.note}>{firstLine(line, LINE_CHARS)}</span> : null}
      <span className={rowStyles.rowRight}>
        <span className={rowStyles[`label_${phase}`]}>{label}</span>
        {clock ? <span>{clock}</span> : null}
        {error ? (
          <ChevronRight size={12} className={open ? rowStyles.chevOpen : rowStyles.chev} />
        ) : (
          <span className={styles.noChevron} />
        )}
      </span>
    </>
  )
  if (!error) return <div className={`${rowStyles.row} ${styles.still}`}>{row}</div>
  return (
    <div className={`${rowStyles.worker} ${open ? rowStyles.workerOpen : ''}`}>
      <button
        type="button"
        className={rowStyles.row}
        onClick={() => setOpen((value) => !value)}
        aria-expanded={open}
      >
        {row}
      </button>
      {open ? <p className={`${rowStyles.detail} ${styles.error}`}>{error}</p> : null}
    </div>
  )
}

type Props = {
  conversationId: string
  /** One for each model that was left, in order. */
  switches: ChatModelSwitchBlock[]
  /** Every model this reply left, also before the ones above. */
  tried: string[]
  /** The model that came after them. */
  model: string
  phase: Exclude<TrailPhase, 'queued'>
  live: ChatLive
  now: number
}

/** The models Freeway goes through for an answer: the ones that failed, this one and the next. */
export function ModelTrail({ conversationId, switches, tried, model, phase, live, now }: Props) {
  const t = useT()
  const freeway = useChatStore((s) => s.openCodeFreeway)
  const loadFreeway = useChatStore((s) => s.loadOpenCodeFreeway)
  const picked = useChatStore((s) => conversationById(s.conversations, conversationId)?.model)
  const isWaiting = phase === 'running'
  const combo = isWaiting ? comboOf(picked ?? '', freeway) : undefined
  const left = combo && freeway ? modelsLeft(combo, freeway, [...tried, model]) : []
  const skipped = combo && freeway ? withoutTools(combo, freeway, model) : []
  const comboName = switches.at(-1)?.combo ?? combo?.name
  const attempt = switches.length + 1

  // Each failure pauses a model, and with that changes what is left
  useEffect(() => {
    if (isWaiting) void loadFreeway()
  }, [isWaiting, attempt, loadFreeway])

  const waiting = (): Omit<Step, 'name' | 'phase'> => {
    const elapsed = live.waitingSince ? Math.max(0, now - live.waitingSince) : 0
    const failed = live.retry?.subagent === undefined ? live.retry : null
    if (failed) {
      const pause = failed.at ? failed.at - now : 0
      return {
        label:
          pause > 0
            ? t('chatMode.wait.again', { time: formatSeconds(pause) })
            : t(PHASE_TEXT.running),
        clock: pause > 0 ? undefined : lost(elapsed),
        note: failed.reason && t(FAILURE_TEXT[failed.reason]),
        error: failed.error,
      }
    }
    const limit = (left.length > 0 && freeway && silenceLimit(freeway, model, combo)) || 0
    return {
      label: t(PHASE_TEXT.running),
      clock: lost(elapsed),
      note:
        limit > elapsed
          ? t('chatMode.trail.switchesIn', { time: formatSeconds(limit - elapsed) })
          : undefined,
    }
  }

  return (
    <div className={`${threadStyles.steps} ${styles.trail}`}>
      <div className={cardStyles.card}>
        <div className={cardStyles.head}>
          <span className={cardStyles.icon}>
            {isWaiting ? <ChatSpinner /> : createElement(pluginIcon('road'), { size: 14 })}
          </span>
          <span className={cardStyles.title}>{t('chatMode.model.freeway')}</span>
          {comboName ? <span className={cardStyles.runLabel}>{comboName}</span> : null}
          <span className={cardStyles.headRight}>
            <span>
              {isWaiting
                ? t('chatMode.trail.attempt', { attempt, total: attempt + left.length })
                : t('chatMode.trail.attempts', { count: attempt })}
            </span>
            <EditCombo name={comboName} />
          </span>
          {isWaiting ? (
            <span className={styles.srOnly} role="status">
              {t('chatMode.wait.model', { model: modelLabel(model) })}
            </span>
          ) : null}
        </div>
        <div className={cardStyles.rows}>
          {skipped
            .filter((name) => !tried.includes(name))
            .map((name) => (
              <StepRow
                key={`skipped-${name}`}
                name={name}
                phase="failed"
                label={t(FAILURE_TEXT.noTools)}
              />
            ))}
          {switches.map(({ from, reason, error, waitedMs }, index) => (
            <StepRow
              key={index}
              name={from}
              phase="failed"
              label={t(FAILURE_TEXT[reason ?? 'failing'])}
              clock={lost(waitedMs)}
              error={error}
            />
          ))}
          <StepRow
            key={`now-${model}`}
            name={model}
            phase={phase}
            {...(isWaiting ? waiting() : { label: t(PHASE_TEXT[phase]) })}
          />
          {left.slice(0, QUEUE_SHOWN).map((name) => (
            <StepRow key={name} name={name} phase="queued" label={t(PHASE_TEXT.queued)} />
          ))}
          {left.length > QUEUE_SHOWN ? (
            <span className={styles.more}>
              {t('chatMode.trail.more', { count: left.length - QUEUE_SHOWN })}
            </span>
          ) : null}
        </div>
      </div>
    </div>
  )
}
