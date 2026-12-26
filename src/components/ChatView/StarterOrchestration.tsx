import { useEffect, useId, useState } from 'react'

import { agentTone } from '../../lib/chat/sketchShapes'
import { useT } from '../../lib/i18n'
import type { ChatAgent } from '../../lib/types'
import { agentName } from './chatOptions'
import { ChatWorkerIcon } from './ChatWorkerIcon'
import type { DiagramPhase } from './OrchestrationDiagram'
import diagram from './OrchestrationDiagram.module.css'
import { Arrow, SketchBox, SketchDefs, SketchStyle } from './OrchestrationSketch'
import styles from './StarterOrchestration.module.css'

const WIDTH = 480
const HEIGHT = 340
const MIDDLE = WIDTH / 2
const WORKER = { y: 182, w: 146, h: 64 }
const STEP_MS = 1100

const TASKS = [
  { key: 'onboarding.starter.example.screen', x: 6, doneAt: 3 },
  { key: 'onboarding.starter.example.server', x: 167, doneAt: 4 },
  { key: 'onboarding.starter.example.tests', x: 328, doneAt: 2 },
] as const

const LAST_STEP = Math.max(...TASKS.map((task) => task.doneAt))

/** Plays the example once and stays on the finished picture. */
function useExampleStep(): number {
  const [step, setStep] = useState(() =>
    window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? LAST_STEP : 0,
  )
  useEffect(() => {
    if (step >= LAST_STEP) return
    const timer = setTimeout(() => setStep(step + 1), STEP_MS)
    return () => clearTimeout(timer)
  }, [step])
  return step
}

function phaseAt(step: number, doneAt: number): DiagramPhase {
  if (step >= doneAt) return 'done'
  return step === 0 ? 'queued' : 'running'
}

/** What a split task looks like, drawn like the real diagram but made for a narrow pane. */
export function StarterOrchestration({ lead, helper }: { lead: ChatAgent; helper: ChatAgent }) {
  const t = useT()
  const step = useExampleStep()
  const uid = useId().replace(/:/g, '')
  const hatch = (tone: string) => `hatch-${uid}-${tone}`
  const marker = `arrow-${uid}`
  const settled = step >= LAST_STEP
  const agents = [lead, helper, lead]

  return (
    <SketchStyle rough>
      <svg
        className={styles.drawing}
        viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
        role="img"
        aria-label={t('onboarding.starter.example.alt')}
      >
        <SketchDefs hatch={hatch} marker={marker} />
        <text x={8} y={20} className={diagram.note}>
          {t('onboarding.starter.example.tag')}
        </text>

        <SketchBox x={130} y={6} w={220} h={40} seed={3} tone="tone_other" />
        <text x={MIDDLE} y={31} textAnchor="middle" className={diagram.quote}>
          {`"${t('onboarding.starter.example.prompt')}"`}
        </text>
        <Arrow marker={marker} d={`M${MIDDLE} 50 L${MIDDLE} 70`} />

        <SketchBox
          x={130}
          y={74}
          w={220}
          h={64}
          seed={11}
          tone={agentTone(lead)}
          fill={hatch(agentTone(lead))}
        />
        <text x={MIDDLE} y={102} textAnchor="middle" className={diagram.title}>
          {agentName(t, lead)}
        </text>
        <text x={MIDDLE} y={123} textAnchor="middle" className={diagram.label}>
          {t('onboarding.starter.example.lead')}
        </text>

        {TASKS.map((task, index) => {
          const agent = agents[index]
          const phase = phaseAt(step, task.doneAt)
          const middle = task.x + WORKER.w / 2
          return (
            <g key={task.key}>
              <Arrow
                marker={marker}
                active={phase === 'running'}
                d={`M${MIDDLE + (index - 1) * 40} 142 L${middle} ${WORKER.y - 6}`}
              />
              <SketchBox
                x={task.x}
                y={WORKER.y}
                w={WORKER.w}
                h={WORKER.h}
                seed={31 + index * 7}
                tone={agentTone(agent)}
                fill={hatch(agentTone(agent))}
              />
              <rect
                x={task.x + 10}
                y={WORKER.y + 16}
                width={32}
                height={32}
                rx={8}
                className={diagram.iconTile}
              />
              <foreignObject x={task.x + 14} y={WORKER.y + 20} width={24} height={24}>
                <div className={diagram.icon}>
                  <ChatWorkerIcon agent={agent} size={18} />
                </div>
              </foreignObject>
              <text x={task.x + 52} y={WORKER.y + 29} className={diagram.title}>
                {t(task.key)}
              </text>
              <text x={task.x + 52} y={WORKER.y + 48} className={diagram.label}>
                {t(`orchestration.chat.phase.${phase}`)}
              </text>
              <circle
                cx={task.x + WORKER.w - 12}
                cy={WORKER.y + 13}
                r={4.5}
                className={`${diagram.status} ${diagram[`status_${phase}`]}`}
              />
              <Arrow
                marker={marker}
                d={`M${middle} ${WORKER.y + WORKER.h + 6} L${MIDDLE + (index - 1) * 60} 286`}
              />
            </g>
          )
        })}

        <SketchBox
          x={120}
          y={292}
          w={240}
          h={42}
          seed={61}
          tone={settled ? 'tone_done' : 'tone_other'}
          fill={hatch(settled ? 'tone_done' : 'tone_other')}
        />
        <text x={MIDDLE} y={318} textAnchor="middle" className={diagram.quote}>
          {t('onboarding.starter.example.result')}
        </text>
      </svg>
    </SketchStyle>
  )
}
