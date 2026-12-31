import { useLayoutEffect, useMemo, useRef, useState } from 'react'

import { agentLabel } from '../../lib/agents/agentProviders'
import { useT } from '../../lib/i18n'
import { layoutCallable, type MapBox } from '../../lib/orchestrator/callableLayout'
import { type CallableAgent, type CallableRow, rowsOf } from '../../lib/orchestrator/callableTools'
import type { WorkerAgent } from '../../lib/types'
import { AgentCard } from './AgentCard'
import styles from './CallableMap.module.css'
import { PlannerCard } from './PlannerCard'
import { RowCard } from './RowCard'

/** What the map is drawn for until it is measured. */
const START_WIDTH = 900

const ROW_HEIGHT = { model: 36, combo: 50, group: 38, more: 28, install: 56 }

const heightOf = (row: CallableRow) =>
  row.kind === 'model' && row.model.chain ? ROW_HEIGHT.combo : ROW_HEIGHT[row.kind]

const place = (box: MapBox | null | undefined) =>
  box ? { left: box.x, top: box.y, width: box.width, height: box.height } : undefined

function useWidth() {
  const frame = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(START_WIDTH)
  useLayoutEffect(() => {
    const element = frame.current
    if (!element) return
    const measure = () => {
      if (element.clientWidth > 0) setWidth(element.clientWidth)
    }
    measure()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    return () => observer.disconnect()
  }, [])
  return { frame, width }
}

type Props = {
  agents: CallableAgent[]
  turnedOff: readonly string[]
  onSwitch: (key: string, on: boolean) => void
  onInstalled: (agent: WorkerAgent) => void
}

/** The planner, the CLIs it can call and what each one can run, with a switch on every step. */
export function CallableMap({ agents, turnedOff, onSwitch, onInstalled }: Props) {
  const t = useT()
  const { frame, width } = useWidth()
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set())
  const blocks = useMemo(
    () =>
      agents.map((entry) => ({
        entry,
        isOn: entry.installed !== false && !turnedOff.includes(entry.agent),
        rows: rowsOf(entry, turnedOff, open),
      })),
    [agents, turnedOff, open],
  )
  const { boxes, edges, ports, planner, ...size } = useMemo(() => {
    const toLine = (row: CallableRow) => ({
      key: row.key,
      parent: row.parent,
      height: heightOf(row),
      on: !row.isOff && !row.isLocked,
      loose: row.kind === 'more' || row.kind === 'install',
    })
    return layoutCallable(
      blocks.map(({ entry, isOn, rows }) => ({
        key: entry.agent,
        on: isOn,
        lines: rows.map(toLine),
      })),
      width,
    )
  }, [blocks, width])

  const toggle = (key: string) =>
    setOpen((keys) => {
      const next = new Set(keys)
      if (!next.delete(key)) next.add(key)
      return next
    })

  return (
    <div ref={frame} className={styles.frame}>
      <div className={styles.map} style={size} role="group" aria-label={t('callable.title')}>
        {planner ? (
          <PlannerCard style={place(planner)} isAlone={!blocks.some(({ isOn }) => isOn)} />
        ) : null}
        {blocks.map(({ entry, rows }) => (
          <div key={entry.agent} role="group" aria-label={agentLabel(entry.agent)}>
            <AgentCard
              entry={entry}
              turnedOff={turnedOff}
              style={place(boxes.get(entry.agent))}
              onSwitch={onSwitch}
            />
            {rows.map((row) => (
              <RowCard
                key={row.key}
                row={row}
                agent={entry.agent}
                style={place(boxes.get(row.key))}
                onSwitch={onSwitch}
                onToggle={toggle}
                onInstalled={onInstalled}
              />
            ))}
          </div>
        ))}
        <svg className={styles.edges} {...size} aria-hidden>
          {edges.map(({ key, d, on }) => (
            <path key={key} className={styles.edge} d={d} data-on={on} />
          ))}
          {ports.map(({ at: [x, y], on }) => (
            <circle key={`${x} ${y}`} className={styles.port} cx={x} cy={y} r={3} data-on={on} />
          ))}
        </svg>
      </div>
    </div>
  )
}
