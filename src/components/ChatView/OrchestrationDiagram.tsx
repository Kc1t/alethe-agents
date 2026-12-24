import { createContext, useContext, useId } from 'react'

import { agentLabel } from '../../lib/agents/agentProviders'
import type { DiagramStyle } from '../../lib/chat/chatOrchestration'
import type { EarlierAttempt } from '../../lib/chat/orchestrationHistory'
import { useT } from '../../lib/i18n'
import type { OrchestratorJob } from '../../lib/tauri'
import type { ChatConversation } from '../../lib/types'
import { agentName } from './chatOptions'
import { ChatWorkerIcon } from './ChatWorkerIcon'
import styles from './OrchestrationDiagram.module.css'
import { workerModelText } from './workerModel'

export type DiagramPhase = 'queued' | 'running' | 'blocked' | 'done' | 'stopped' | 'failed'

export type DiagramWorker = {
  key: string
  job: OrchestratorJob | null
  agent: string
  model: string | null
  effort: string | null
  spec: string
  phase: DiagramPhase
}

const RoughContext = createContext(true)

const WIDTH = 1000
const WAVE = { x: 560, y: 96, w: 290, card: 84, gap: 12 }
const LEAD = { x: 250, w: 230, h: 170 }
const REPORT = { x: 240, w: 250, h: 110 }
const EARLIER = { x: 20, w: 190, row: 22, max: 4 }

function jitter(seed: number): number {
  const value = Math.sin(seed * 12.9898) * 43758.5453
  return (value - Math.floor(value) - 0.5) * 2.4
}

function sketchRect(
  x: number,
  y: number,
  w: number,
  h: number,
  seed: number,
  rough = true,
): string {
  const r = Math.min(14, w / 6, h / 6)
  const j = (n: number) => (rough ? jitter(seed + n) : 0)
  return [
    `M${x + r + j(1)} ${y + j(2)}`,
    `L${x + w - r + j(3)} ${y + j(4)}`,
    `Q${x + w + j(5)} ${y + j(6)} ${x + w + j(7)} ${y + r + j(8)}`,
    `L${x + w + j(9)} ${y + h - r + j(10)}`,
    `Q${x + w + j(11)} ${y + h + j(12)} ${x + w - r + j(13)} ${y + h + j(14)}`,
    `L${x + r + j(15)} ${y + h + j(16)}`,
    `Q${x + j(17)} ${y + h + j(18)} ${x + j(19)} ${y + h - r + j(20)}`,
    `L${x + j(21)} ${y + r + j(22)}`,
    `Q${x + j(23)} ${y + j(24)} ${x + r + j(1)} ${y + j(2)}`,
  ].join(' ')
}

function SketchBox({
  x,
  y,
  w,
  h,
  seed,
  fill,
  tone,
  dashed = false,
}: {
  x: number
  y: number
  w: number
  h: number
  seed: number
  fill?: string
  tone: string
  dashed?: boolean
}) {
  const rough = useContext(RoughContext)
  const shape = sketchRect(x, y, w, h, seed, rough)
  return (
    <g className={`${styles[tone] ?? styles.tone_other} ${dashed ? styles.dashed : ''}`}>
      {fill && rough ? <path d={shape} fill={`url(#${fill})`} stroke="none" /> : null}
      {fill && !rough ? <path d={shape} className={styles.solid} /> : null}
      <path className={styles.line} d={shape} />
      {dashed || !rough ? null : (
        <path className={styles.lineGhost} d={sketchRect(x, y, w, h, seed + 40)} />
      )}
    </g>
  )
}

function wrap(text: string, max: number, lines: number): string[] {
  const words = text.replace(/\s+/g, ' ').trim().split(' ')
  const out: string[] = []
  let current = ''
  for (const word of words) {
    if ((current + ' ' + word).trim().length > max && current) {
      out.push(current)
      current = word
      if (out.length === lines) break
    } else current = (current + ' ' + word).trim()
  }
  if (out.length < lines && current) out.push(current)
  if (out.length === lines && words.join(' ').length > out.join(' ').length) {
    const last = out[lines - 1]
    out[lines - 1] = `${last.slice(0, Math.max(0, max - 1))}…`
  }
  return out
}

function Lines({
  x,
  y,
  lines,
  className,
  step = 17,
  anchor,
}: {
  x: number
  y: number
  lines: string[]
  className: string
  step?: number
  anchor?: 'middle'
}) {
  return (
    <text x={x} y={y} className={className} textAnchor={anchor}>
      {lines.map((line, index) => (
        <tspan key={index} x={x} dy={index === 0 ? 0 : step}>
          {line}
        </tspan>
      ))}
    </text>
  )
}

function Arrow({
  d,
  marker,
  label,
  lx,
  ly,
  active = false,
}: {
  d: string
  marker: string
  label?: string
  lx?: number
  ly?: number
  active?: boolean
}) {
  return (
    <g className={active ? styles.arrowActive : styles.arrow}>
      <path d={d} className={styles.line} markerEnd={`url(#${marker})`} />
      {label ? (
        <text x={lx} y={ly} className={styles.note} textAnchor="middle">
          {label}
        </text>
      ) : null}
    </g>
  )
}

function toneOf(agent: string): string {
  return agent === 'claude' || agent === 'codex' ? `tone_${agent}` : 'tone_other'
}

export function OrchestrationDiagram({
  workers,
  conv,
  prompt,
  settled,
  onOpen,
  attempts,
  look,
}: {
  workers: DiagramWorker[]
  conv: ChatConversation
  prompt: string
  settled: boolean
  onOpen: (key: string) => void
  attempts: EarlierAttempt[]
  look: DiagramStyle
}) {
  const t = useT()
  const explain = look === 'explain'
  const uid = useId().replace(/:/g, '')
  const hatch = (tone: string) => `hatch-${uid}-${tone}`
  const marker = `arrow-${uid}`
  const count = Math.max(workers.length, 1)
  const waveH = 44 + count * WAVE.card + (count - 1) * WAVE.gap + 20
  const waveMid = WAVE.y + waveH / 2
  const leadY = Math.max(120, waveMid - LEAD.h / 2)
  const leadMid = leadY + LEAD.h / 2
  const reportY = leadY + LEAD.h + 70
  const shownAttempts = attempts.slice(-EARLIER.max)
  const earlierY = leadMid + 60
  const earlierH = shownAttempts.length > 0 ? 40 + shownAttempts.length * EARLIER.row : 0
  const gapY = leadY + LEAD.h + 35
  const height = Math.max(WAVE.y + waveH, reportY + REPORT.h, earlierY + earlierH) + 24
  const running = workers.some((worker) => worker.phase === 'running' || worker.phase === 'queued')
  const done = workers.filter((worker) => worker.phase === 'done').length
  const hasDiff = workers.some((worker) => worker.job?.hasDiff)
  const stackX = 880
  const stackY = waveMid - 50
  const tones = ['tone_claude', 'tone_codex', 'tone_other', 'tone_report', 'tone_done']

  return (
    <RoughContext.Provider value={look !== 'clean'}>
      <svg
        className={`${styles.sketch} ${look === 'clean' ? styles.clean : ''}`}
        viewBox={`0 0 ${WIDTH} ${height}`}
        role="img"
        aria-label={t('orchestration.chat.diagram')}
      >
        <defs>
          {tones.map((tone) => (
            <pattern
              key={tone}
              id={hatch(tone)}
              width="7"
              height="7"
              patternUnits="userSpaceOnUse"
              patternTransform="rotate(45)"
            >
              <line x1="0" y1="0" x2="0" y2="7" className={`${styles.hatch} ${styles[tone]}`} />
            </pattern>
          ))}
          <marker
            id={marker}
            viewBox="0 0 10 10"
            refX="9"
            refY="5"
            markerWidth="7"
            markerHeight="7"
            orient="auto"
          >
            <path d="M1 1 L9 5 L1 9" className={styles.head} />
          </marker>
        </defs>

        <SketchBox x={20} y={leadMid - 37} w={190} h={74} seed={3} tone="tone_other" />
        <Lines
          x={115}
          y={leadMid + (prompt.length > 22 ? -6 : 5)}
          anchor="middle"
          className={styles.quote}
          lines={wrap(`"${prompt || t('orchestration.diagram.promptFallback')}"`, 24, 2)}
        />
        {shownAttempts.length > 0 ? (
          <g>
            <SketchBox
              x={EARLIER.x}
              y={earlierY}
              w={EARLIER.w}
              h={earlierH}
              seed={7}
              tone="tone_other"
              dashed
            />
            <text x={EARLIER.x + 12} y={earlierY + 22} className={styles.label}>
              {t('orchestration.history.earlierShort', { count: attempts.length })}
            </text>
            {shownAttempts.map(({ job, reason }, index) => {
              const rowY = earlierY + 32 + index * EARLIER.row
              return (
                <g key={job.id}>
                  <foreignObject x={EARLIER.x + 12} y={rowY} width={14} height={14}>
                    <div className={styles.icon}>
                      <ChatWorkerIcon agent={job.agent} size={13} />
                    </div>
                  </foreignObject>
                  <text x={EARLIER.x + 32} y={rowY + 11} className={styles.note}>
                    {
                      wrap(
                        `${workerModelText(t, job)} · ${t(`orchestration.history.reason.${reason}`)}`,
                        24,
                        1,
                      )[0]
                    }
                  </text>
                </g>
              )
            })}
            <Arrow
              marker={marker}
              d={`M${EARLIER.x + EARLIER.w + 4} ${earlierY + 24} L230 ${earlierY + 24} L230 ${gapY} L520 ${gapY} L${WAVE.x - 8} ${waveMid + 30}`}
              label={t('orchestration.history.redelegated')}
              lx={380}
              ly={gapY - 6}
            />
          </g>
        ) : null}
        <Arrow marker={marker} d={`M214 ${leadMid} L${LEAD.x - 8} ${leadMid}`} />

        <SketchBox
          x={LEAD.x}
          y={leadY}
          w={LEAD.w}
          h={LEAD.h}
          seed={11}
          tone={toneOf(conv.agent)}
          fill={hatch(toneOf(conv.agent))}
        />
        <text x={LEAD.x + LEAD.w / 2} y={leadY + 44} textAnchor="middle" className={styles.title}>
          {agentName(t, conv.agent)}
        </text>
        <text x={LEAD.x + LEAD.w / 2} y={leadY + 66} textAnchor="middle" className={styles.label}>
          {t('orchestration.diagram.lead')}
        </text>
        {explain ? (
          <Lines
            x={LEAD.x + LEAD.w / 2}
            y={leadY + 104}
            anchor="middle"
            className={styles.label}
            lines={wrap(t('orchestration.diagram.leadDetail'), 26, 3)}
          />
        ) : null}

        <Arrow
          marker={marker}
          active={running}
          d={`M${LEAD.x + LEAD.w + 6} ${leadMid - 10} C${520} ${leadMid - 10} ${520} ${waveMid} ${WAVE.x - 8} ${waveMid}`}
          label={t('orchestration.diagram.plan', { count: workers.length })}
          lx={520}
          ly={leadMid - 24}
        />

        <SketchBox x={WAVE.x} y={WAVE.y} w={WAVE.w} h={waveH} seed={21} tone="tone_other" dashed />
        <text x={WAVE.x + 18} y={WAVE.y + 28} className={styles.label}>
          {t('orchestration.diagram.wave', { count: workers.length })}
        </text>
        {workers.map((worker, index) => {
          const y = WAVE.y + 44 + index * (WAVE.card + WAVE.gap)
          const cx = WAVE.x + 20
          const tone = toneOf(worker.agent)
          const meta = [
            workerModelText(t, worker),
            t(`orchestration.chat.phase.${worker.phase}`),
          ].join(' · ')
          return (
            <g key={worker.key} className={styles.node} onClick={() => onOpen(worker.key)}>
              <SketchBox
                x={cx}
                y={y}
                w={WAVE.w - 40}
                h={WAVE.card}
                seed={31 + index * 7}
                tone={tone}
                fill={hatch(tone)}
              />
              <rect
                x={cx + 12}
                y={y + 20}
                width={38}
                height={38}
                rx={8}
                className={styles.iconTile}
              />
              <foreignObject x={cx + 19} y={y + 27} width={24} height={24}>
                <div className={styles.icon}>
                  <ChatWorkerIcon agent={worker.agent} size={22} />
                </div>
              </foreignObject>
              <text x={cx + 62} y={y + 26} className={styles.title}>
                {worker.agent === 'claude' || worker.agent === 'codex'
                  ? agentName(t, worker.agent)
                  : agentLabel(worker.agent)}
              </text>
              <text x={cx + 62} y={y + 46} className={styles.label}>
                {wrap(meta, 30, 1)[0]}
              </text>
              <text x={cx + 62} y={y + 66} className={styles.note}>
                {wrap(worker.spec, 28, 1)[0]}
              </text>
              <circle
                cx={cx + WAVE.w - 56}
                cy={y + 18}
                r={5}
                className={`${styles.status} ${styles[`status_${worker.phase}`]}`}
              />
            </g>
          )
        })}

        <Arrow
          marker={marker}
          active={done > 0}
          d={`M${WAVE.x + WAVE.w + 8} ${waveMid + 8} L${stackX - 8} ${waveMid - 6}`}
        />
        <SketchBox
          x={stackX}
          y={stackY}
          w={110}
          h={104}
          seed={53}
          tone="tone_report"
          fill={hatch('tone_report')}
        />
        <rect
          x={stackX + 6}
          y={stackY + 8}
          width={98}
          height={88}
          rx={10}
          className={styles.stackFace}
        />
        <Lines
          x={stackX + 18}
          y={stackY + 34}
          className={styles.mono}
          step={22}
          lines={[
            t('orchestration.diagram.result'),
            hasDiff ? t('orchestration.diagram.diff') : t('orchestration.diagram.noDiff'),
            `${done}/${workers.length}`,
          ]}
        />
        {explain ? (
          <text x={stackX + 55} y={stackY + 132} textAnchor="middle" className={styles.note}>
            {t('orchestration.diagram.transcripts')}
          </text>
        ) : null}

        <Arrow
          marker={marker}
          active={done > 0 && !settled}
          d={`M${stackX + 60} ${stackY - 12} L${stackX + 60} 40 L${LEAD.x + LEAD.w / 2} 40 L${LEAD.x + LEAD.w / 2} ${leadY - 8}`}
          label={explain ? t('orchestration.diagram.loop') : undefined}
          lx={(stackX + 60 + LEAD.x + LEAD.w / 2) / 2}
          ly={30}
        />

        <Arrow
          marker={marker}
          active={settled}
          d={`M${LEAD.x + LEAD.w / 2} ${leadY + LEAD.h + 8} L${LEAD.x + LEAD.w / 2} ${reportY - 8}`}
          label={t('orchestration.diagram.done')}
          lx={LEAD.x + LEAD.w / 2 + 34}
          ly={leadY + LEAD.h + 40}
        />
        <SketchBox
          x={REPORT.x}
          y={reportY}
          w={REPORT.w}
          h={REPORT.h}
          seed={61}
          tone={settled ? 'tone_done' : 'tone_other'}
          fill={hatch(settled ? 'tone_done' : 'tone_other')}
        />
        <text
          x={REPORT.x + REPORT.w / 2}
          y={reportY + 40}
          textAnchor="middle"
          className={styles.title}
        >
          {t('orchestration.chat.report')}
        </text>
        <Lines
          x={REPORT.x + REPORT.w / 2}
          y={reportY + 66}
          anchor="middle"
          className={styles.label}
          lines={wrap(
            settled
              ? explain
                ? t('orchestration.diagram.reportDone')
                : t('orchestration.chat.phase.done')
              : t('orchestration.chat.waiting'),
            30,
            2,
          )}
        />
      </svg>
    </RoughContext.Provider>
  )
}
