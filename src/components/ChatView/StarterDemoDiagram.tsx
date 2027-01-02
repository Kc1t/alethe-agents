import { type CSSProperties, type ReactNode, useId } from 'react'

import { agentTone, wrapText } from '../../lib/chat/sketchShapes'
import { useT } from '../../lib/i18n'
import {
  DEMO_AT,
  DEMO_WORKERS,
  demoDoneCount,
  demoWorkerAt,
} from '../../lib/onboarding/orchestrationDemo'
import type { ChatAgent } from '../../lib/types'
import { agentName } from './chatOptions'
import { ChatWorkerIcon } from './ChatWorkerIcon'
import diagram from './OrchestrationDiagram.module.css'
import { SketchBox, SketchDefs, SketchStyle } from './OrchestrationSketch'
import { SketchText } from './SketchText'
import styles from './StarterDemoDiagram.module.css'

const WIDTH = 500
const HEIGHT = 366
const QUOTE = { x: 8, y: 8, w: 150, h: 58 }
const LEAD = { x: 196, y: 8, w: 232, h: 58 }
const WAVE = { x: 8, y: 104, w: 448, h: 176 }
const CARD = { w: 210, h: 62, gap: 8 }
const RESULT = { x: 262, y: 306, w: 166, h: 52 }
const REPORT = { x: 24, y: 306, w: 186, h: 52 }
const LOOP_X = 482
const HEAD_AFTER = 520
const FLOW_AFTER = 700

type Box = { x: number; y: number; w: number; h: number }

const around = ({ w, h }: Box) => Math.ceil(2 * (w + h))
const middle = ({ y, h }: Box) => y + h / 2

/** A piece of the drawing. It is drawn line by line when its time comes. */
function Part({ on, length = 0, children }: { on: boolean; length?: number; children: ReactNode }) {
  return (
    <g
      className={`${styles.part} ${length ? styles.pen : ''} ${on ? styles.on : ''}`}
      style={{ '--len': length } as CSSProperties}
    >
      {children}
    </g>
  )
}

export function StarterDemoDiagram({
  ms,
  lead,
  helper,
}: {
  ms: number
  lead: ChatAgent
  helper: ChatAgent
}) {
  const t = useT()
  const uid = useId().replace(/:/g, '')
  const hatch = (tone: string) => `hatch-${uid}-${tone}`
  const marker = `arrow-${uid}`
  const total = DEMO_WORKERS.length
  const done = demoDoneCount(ms)
  const settled = done === total
  const reportTone = settled ? 'tone_done' : 'tone_other'

  const arrow = (
    key: 'plan' | 'out' | 'loop' | 'done' | 'lead',
    d: string,
    length: number,
    flows: boolean,
  ) => {
    const age = ms - DEMO_AT[key]
    const flowing = flows && age > FLOW_AFTER
    return (
      <Part on={age >= 0} length={length}>
        <g className={flowing ? `${diagram.arrowActive} ${styles.flowing}` : diagram.arrow}>
          <path
            className={diagram.line}
            d={d}
            markerEnd={age > HEAD_AFTER ? `url(#${marker})` : undefined}
          />
        </g>
      </Part>
    )
  }

  return (
    <SketchStyle rough>
      <svg className={styles.drawing} viewBox={`0 0 ${WIDTH} ${HEIGHT}`}>
        <SketchDefs hatch={hatch} marker={marker} />

        <Part on={ms >= DEMO_AT.quote} length={around(QUOTE)}>
          <SketchBox {...QUOTE} seed={3} tone="tone_other" />
          <SketchText
            maxWidth={QUOTE.w - 16}
            x={QUOTE.x + QUOTE.w / 2}
            y={middle(QUOTE) + 5}
            textAnchor="middle"
            className={diagram.quote}
          >
            {`"${t('onboarding.starter.demo.quote')}"`}
          </SketchText>
        </Part>
        {arrow(
          'lead',
          `M${QUOTE.x + QUOTE.w + 4} ${middle(QUOTE)} L${LEAD.x - 7} ${middle(LEAD)}`,
          32,
          false,
        )}

        <Part on={ms >= DEMO_AT.lead} length={around(LEAD)}>
          <SketchBox {...LEAD} seed={11} tone={agentTone(lead)} fill={hatch(agentTone(lead))} />
          <Tile x={LEAD.x + 11} y={LEAD.y + 11} agent={lead} />
          <SketchText
            maxWidth={LEAD.w - 68}
            x={LEAD.x + 58}
            y={LEAD.y + 26}
            className={diagram.title}
          >
            {agentName(t, lead)}
          </SketchText>
          <SketchText
            maxWidth={LEAD.w - 68}
            x={LEAD.x + 58}
            y={LEAD.y + 45}
            className={diagram.label}
          >
            {t('orchestration.diagram.lead')}
          </SketchText>
        </Part>
        {arrow(
          'plan',
          `M${LEAD.x + 60} ${LEAD.y + LEAD.h + 5} L${LEAD.x + 60} ${WAVE.y - 6}`,
          30,
          !settled,
        )}

        <Part on={ms >= DEMO_AT.wave}>
          <SketchBox {...WAVE} seed={21} tone="tone_other" dashed />
          <SketchText
            maxWidth={WAVE.w - 28}
            x={WAVE.x + 14}
            y={WAVE.y + 22}
            className={diagram.label}
          >
            {t('orchestration.diagram.wave', { count: total })}
          </SketchText>
        </Part>
        {DEMO_WORKERS.map((worker, index) => {
          const box = {
            x: WAVE.x + 10 + (index % 2) * (CARD.w + CARD.gap),
            y: WAVE.y + 32 + Math.floor(index / 2) * (CARD.h + CARD.gap),
            w: CARD.w,
            h: CARD.h,
          }
          const { phase } = demoWorkerAt(index, ms)
          return (
            <Part key={worker.key} on={ms >= DEMO_AT.worker + index * 190} length={around(box)}>
              <SketchBox
                {...box}
                seed={31 + index * 7}
                tone={agentTone(helper)}
                fill={hatch(agentTone(helper))}
              />
              <Tile x={box.x + 11} y={box.y + 13} agent={helper} />
              <SketchText
                maxWidth={CARD.w - 82}
                x={box.x + 56}
                y={box.y + 21}
                className={diagram.title}
              >
                {agentName(t, helper)}
              </SketchText>
              <SketchText
                maxWidth={CARD.w - 66}
                x={box.x + 56}
                y={box.y + 38}
                className={diagram.label}
              >
                {t(`orchestration.chat.phase.${phase}`)}
              </SketchText>
              <SketchText
                maxWidth={CARD.w - 66}
                x={box.x + 56}
                y={box.y + 54}
                className={diagram.note}
              >
                {wrapText(t(`onboarding.starter.demo.${worker.key}`), 22, 1)[0]}
              </SketchText>
              <circle
                cx={box.x + box.w - 15}
                cy={box.y + 16}
                r={4.5}
                className={`${diagram.status} ${diagram[`status_${phase}`]}`}
              />
            </Part>
          )
        })}

        {arrow(
          'out',
          `M${RESULT.x + RESULT.w / 2} ${WAVE.y + WAVE.h + 4} L${RESULT.x + RESULT.w / 2} ${RESULT.y - 6}`,
          20,
          done > 0 && !settled,
        )}
        <Part on={ms >= DEMO_AT.result} length={around(RESULT)}>
          <SketchBox {...RESULT} seed={53} tone="tone_report" fill={hatch('tone_report')} />
          <rect
            x={RESULT.x + 7}
            y={RESULT.y + 7}
            width={RESULT.w - 14}
            height={RESULT.h - 14}
            rx={8}
            className={diagram.stackFace}
          />
          <SketchText
            maxWidth={RESULT.w - 24}
            x={RESULT.x + RESULT.w / 2}
            y={middle(RESULT) + 5}
            textAnchor="middle"
            className={diagram.mono}
          >
            {`${t('orchestration.diagram.result')} ${done}/${total}`}
          </SketchText>
        </Part>
        {arrow(
          'loop',
          `M${RESULT.x + RESULT.w + 5} ${middle(RESULT)} L${LOOP_X} ${middle(RESULT)} L${LOOP_X} ${middle(LEAD)} L${LEAD.x + LEAD.w + 8} ${middle(LEAD)}`,
          390,
          done > 0 && !settled,
        )}
        {arrow(
          'done',
          `M${RESULT.x - 5} ${middle(RESULT)} L${REPORT.x + REPORT.w + 8} ${middle(REPORT)}`,
          42,
          settled,
        )}

        <Part on={ms >= DEMO_AT.report} length={around(REPORT)}>
          <SketchBox
            key={reportTone}
            {...REPORT}
            seed={61}
            tone={reportTone}
            fill={hatch(reportTone)}
          />
          <SketchText
            maxWidth={REPORT.w - 16}
            x={REPORT.x + REPORT.w / 2}
            y={REPORT.y + 23}
            textAnchor="middle"
            className={diagram.title}
          >
            {t('orchestration.chat.report')}
          </SketchText>
          <SketchText
            maxWidth={REPORT.w - 16}
            x={REPORT.x + REPORT.w / 2}
            y={REPORT.y + 42}
            textAnchor="middle"
            className={diagram.label}
          >
            {t(settled ? 'orchestration.chat.phase.done' : 'orchestration.chat.waiting')}
          </SketchText>
        </Part>
      </svg>
    </SketchStyle>
  )
}

function Tile({ x, y, agent }: { x: number; y: number; agent: ChatAgent }) {
  return (
    <>
      <rect x={x} y={y} width={36} height={36} rx={8} className={diagram.iconTile} />
      <foreignObject x={x + 6} y={y + 6} width={24} height={24}>
        <div className={diagram.icon}>
          <ChatWorkerIcon agent={agent} size={21} />
        </div>
      </foreignObject>
    </>
  )
}
