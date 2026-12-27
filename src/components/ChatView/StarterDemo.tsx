import { Brain, FileText, type LucideIcon, Search, Workflow } from 'lucide-react'
import { useLayoutEffect, useRef, useState } from 'react'

import { useT } from '../../lib/i18n'
import {
  DEMO_AT,
  DEMO_WORKERS,
  demoDoneCount,
  demoWorkerAt,
} from '../../lib/onboarding/orchestrationDemo'
import type { ChatAgent } from '../../lib/types'
import { DotmCheck } from '../ui/DotmCircular2'
import { ChatAgentIcon } from './ChatAgentIcon'
import { agentName } from './chatOptions'
import { ChatSpinner } from './ChatSpinner'
import { ChatWorkerIcon } from './ChatWorkerIcon'
import styles from './StarterDemo.module.css'
import { StarterDemoDiagram } from './StarterDemoDiagram'
import { useChatVisible } from './useChatVisible'
import { useDemoTime } from './useDemoTime'

function Step({ icon: Icon, name, arg, right }: StepProps) {
  return (
    <div className={`${styles.step} ${styles.enter}`}>
      <Icon size={14} />
      <b>{name}</b>
      <span className={styles.arg}>{arg}</span>
      <span className={styles.right}>{right}</span>
    </div>
  )
}

type StepProps = { icon: LucideIcon; name: string; arg: string; right?: string }

function WorkerRow({ index, ms, agent }: { index: number; ms: number; agent: ChatAgent }) {
  const t = useT()
  const { key } = DEMO_WORKERS[index]
  const { phase, seconds, act } = demoWorkerAt(index, ms)
  return (
    <div className={styles.worker}>
      <span className={styles.mark}>
        {phase === 'running' ? <ChatSpinner size={12} /> : null}
        {phase === 'done' ? <DotmCheck size={12} color="var(--status-active)" /> : null}
        {phase === 'queued' ? <i className={styles.dot} /> : null}
      </span>
      <ChatWorkerIcon agent={agent} size={15} />
      <span className={styles.spec}>{t(`onboarding.starter.demo.${key}`)}</span>
      <span className={styles.arg}>
        {phase === 'done' ? t(`onboarding.starter.demo.${key}Done`) : act}
      </span>
      <span className={styles.right}>
        <em data-phase={phase}>{t(`orchestration.chat.phase.${phase}`)}</em>
        {phase === 'queued' ? null : <span className={styles.seconds}>{seconds}s</span>}
      </span>
    </div>
  )
}

/** Keeps the end of the conversation on screen, like a real one that is being written. */
function useFollow() {
  const view = useRef<HTMLDivElement>(null)
  const flow = useRef<HTMLDivElement>(null)
  const [shift, setShift] = useState(0)
  useLayoutEffect(() => {
    if (!view.current || !flow.current) return
    const measure = () =>
      setShift(Math.max(0, (flow.current?.offsetHeight ?? 0) - (view.current?.clientHeight ?? 0)))
    const watcher = new ResizeObserver(measure)
    watcher.observe(view.current)
    watcher.observe(flow.current)
    measure()
    return () => watcher.disconnect()
  }, [])
  return { view, flow, shift }
}

/** A conversation that plays by itself, over and over: one task split between four agents. */
export function StarterDemo({ lead, helper }: { lead: ChatAgent; helper: ChatAgent }) {
  const t = useT()
  const { view, flow, shift } = useFollow()
  const { cycle, ms } = useDemoTime(view, useChatVisible())
  const on = (key: keyof typeof DEMO_AT) => ms >= DEMO_AT[key]
  const total = DEMO_WORKERS.length
  const done = demoDoneCount(ms)
  const settled = done === total

  return (
    <div
      ref={view}
      className={styles.view}
      role="img"
      aria-label={t('onboarding.starter.demo.alt')}
    >
      <div
        ref={flow}
        aria-hidden="true"
        className={`${styles.flow} ${on('fade') ? styles.gone : ''}`}
        style={{ transform: `translateY(${-shift}px)` }}
      >
        <div key={cycle} className={styles.talk}>
          <p className={`${styles.bubble} ${styles.enter}`}>{t('onboarding.starter.demo.ask')}</p>
          <div className={styles.who}>
            <ChatAgentIcon agent={lead} size={18} />
            <b>{agentName(t, lead)}</b>
          </div>
          {on('thought') ? (
            <div className={styles.box}>
              <Step icon={Brain} name={t('onboarding.starter.demo.thought')} arg="2s" />
              {on('search') ? (
                <Step icon={Search} name="Grep" arg="login|session in src/" right="9" />
              ) : null}
              {on('read') ? <Step icon={FileText} name="Read" arg="src/lib/auth.ts" /> : null}
            </div>
          ) : null}
          {on('say') ? (
            <p className={`${styles.text} ${styles.enter}`}>
              {t('onboarding.starter.demo.say', { agent: agentName(t, helper) })}
            </p>
          ) : null}
          {on('card') ? (
            <div className={`${styles.box} ${styles.enter}`}>
              <div className={styles.head}>
                {settled ? <Workflow size={14} /> : <ChatSpinner />}
                <b>{t('orchestration.badge.label')}</b>
                <span className={styles.stack}>
                  <ChatWorkerIcon agent={helper} size={14} />
                </span>
                <span className={styles.right}>
                  {t('orchestration.chat.progress', { done, total })}
                </span>
                <span className={`${styles.button} ${on('diagram') ? styles.pressed : ''}`}>
                  <Workflow size={12} />
                  {t('orchestration.chat.diagram')}
                </span>
              </div>
              <div className={styles.workers}>
                {DEMO_WORKERS.map((worker, index) => (
                  <WorkerRow key={worker.key} index={index} ms={ms} agent={helper} />
                ))}
              </div>
              {on('diagram') ? <StarterDemoDiagram ms={ms} lead={lead} helper={helper} /> : null}
            </div>
          ) : null}
          {on('answer') ? (
            <div className={`${styles.text} ${styles.enter}`}>
              <p>{t('onboarding.starter.demo.answer')}</p>
              <ul>
                <li>{t('onboarding.starter.demo.answerRoute')}</li>
                <li>{t('onboarding.starter.demo.answerScreen')}</li>
                <li>{t('onboarding.starter.demo.answerTests')}</li>
              </ul>
            </div>
          ) : null}
        </div>
      </div>
    </div>
  )
}
