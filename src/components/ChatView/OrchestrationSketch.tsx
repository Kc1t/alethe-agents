import { createContext, type ReactNode, useContext } from 'react'

import { sketchRect } from '../../lib/chat/sketchShapes'
import styles from './OrchestrationDiagram.module.css'

const TONES = ['tone_claude', 'tone_codex', 'tone_other', 'tone_report', 'tone_done']

const RoughContext = createContext(true)

/** Rough draws by hand; without it the same shapes come out straight. */
export function SketchStyle({ rough, children }: { rough: boolean; children: ReactNode }) {
  return <RoughContext.Provider value={rough}>{children}</RoughContext.Provider>
}

export function SketchDefs({ hatch, marker }: { hatch: (tone: string) => string; marker: string }) {
  return (
    <defs>
      {TONES.map((tone) => (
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
  )
}

export function SketchBox({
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

export function Lines({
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

export function Arrow({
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
