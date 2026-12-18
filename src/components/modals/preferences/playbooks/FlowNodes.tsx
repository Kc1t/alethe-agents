import { type CSSProperties } from 'react'

import { agentAccentVar } from '../../../../lib/agents/agentProviders'
import {
  arrowHead,
  type DecisionNode,
  type EndNode,
  type EntryNode,
  type FlowEdge,
  type FlowGraph,
  type Point2,
  type RoleNode,
  roleStatus,
  rounded,
  route,
} from '../../../../lib/playbooks/graph'
import { condShortText, shortModel } from '../../../../lib/playbooks/labels'
import { formatUsd, modelPrice } from '../../../../lib/playbooks/prices'
import { isProblemCond } from '../../../../lib/playbooks/state'
import { usePlaybooks } from './context'
import styles from './FlowNodes.module.css'
import { type Tone, trunc } from './flowShared'
import playbooksStyles from './Playbooks.module.css'
import { SvgProviderMark } from './ProviderMark'

function wrapLines(text: string, width: number): string[] {
  const lines: string[] = []
  let current = ''
  text.split(' ').forEach((word) => {
    if ((current + ' ' + word).trim().length > width) {
      lines.push(current.trim())
      current = word
    } else current += ` ${word}`
  })
  if (current.trim()) lines.push(current.trim())
  return lines
}

export function Edge({
  edge,
  on,
  graph,
  laneX,
}: {
  edge: FlowEdge
  on: boolean
  graph: FlowGraph
  laneX: number
}) {
  const { t } = usePlaybooks()
  const points: Point2[] = route(edge, graph, laneX)
  const end = points[points.length - 1]
  const prev = points[points.length - 2]
  const len = Math.hypot(end[0] - prev[0], end[1] - prev[1]) || 1
  points[points.length - 1] = [
    end[0] - ((end[0] - prev[0]) / len) * 2,
    end[1] - ((end[1] - prev[1]) / len) * 2,
  ]
  const to = graph.byId[edge.to]
  const blocked = on && graph.sim.blocked && (to.type === 'role' ? !to.lead : to.type === 'end')
  const special = edge.kind === 'fail' || edge.kind === 'recheck'
  const tone: Tone = !on ? 'idle' : blocked ? 'danger' : special ? 'warn' : 'on'
  return (
    <g className={playbooksStyles.edge} data-tone={tone}>
      <path
        d={rounded(points)}
        fill="none"
        strokeWidth={on ? 1.8 : 1.2}
        strokeDasharray={on && !blocked ? undefined : '5 5'}
        strokeLinejoin="round"
      />
      <path className={playbooksStyles.arrow} d={arrowHead(points)} />
      {edge.label === 'recheck' ? (
        <text
          className={on ? playbooksStyles.edgeLabel : playbooksStyles.svgMuted}
          x={(points[1][0] + points[2][0]) / 2}
          y={points[1][1] - 7}
          fontSize={10.5}
          textAnchor="middle"
        >
          {t('playbooks.recheck')}
        </text>
      ) : null}
    </g>
  )
}

export function Role({ n, graph }: { n: RoleNode; graph: FlowGraph }) {
  const { s, t, selectedId } = usePlaybooks()
  const sim = graph.sim
  const status = roleStatus(n, sim)
  const reached = sim.reached.has(n.id)
  const selected = selectedId === n.id
  const tone: Tone = selected
    ? 'selected'
    : status === 'blocked'
      ? 'danger'
      : status === 'warn'
        ? 'warn'
        : status === 'spare'
          ? 'on'
          : 'border'
  const { switched, stuck, chosen } = n.resolved
  const planned = n.resolved.planned
  const fallbackOn =
    reached &&
    (switched || Boolean(n.resolved.spent) || Boolean(chosen && isProblemCond(s, chosen.cond)))
  const agent = s.catalog[planned.provider]?.agent ?? planned.provider
  const price = n.lead ? null : modelPrice(planned.provider, planned.model)
  let note = ''
  if (reached && stuck) note = t('playbooks.noProviderLeft')
  else if (reached && chosen && !isProblemCond(s, chosen.cond))
    note = condShortText(s, t, chosen.cond)
  return (
    <>
      <g className={playbooksStyles.node} data-node={n.id} opacity={reached ? 1 : 0.36}>
        {n.workers > 1 ? (
          <rect
            className={playbooksStyles.shape}
            data-tone="border"
            x={n.x + 5}
            y={n.y - 5}
            width={n.w}
            height={n.h}
            rx={10}
            strokeWidth={1}
            opacity={0.8}
          />
        ) : null}
        <rect
          className={playbooksStyles.shape}
          data-tone={tone}
          x={n.x}
          y={n.y}
          width={n.w}
          height={n.h}
          rx={10}
          strokeWidth={selected ? 2 : 1.3}
        />
        <rect
          className={styles.chip}
          style={{ '--chip-accent': agentAccentVar(agent) } as CSSProperties}
          x={n.x + 9}
          y={n.y + 15}
          width={24}
          height={24}
          rx={6}
          opacity={fallbackOn ? 0.45 : 1}
        />
        <SvgProviderMark
          id={planned.provider}
          x={n.x + 13}
          y={n.y + 19}
          size={16}
          faded={fallbackOn}
        />
        {planned.via ? (
          <SvgProviderMark
            id={planned.via}
            x={n.x + 25}
            y={n.y + 31}
            size={11}
            faded={fallbackOn}
          />
        ) : null}
        <text
          className={playbooksStyles.svgText}
          x={n.x + 40}
          y={n.y + 24}
          fontSize={13}
          fontWeight={600}
        >
          {trunc(n.title, 20)}
        </text>
        {n.workers > 1 ? (
          <text
            className={playbooksStyles.svgMuted}
            x={n.x + n.w - 10}
            y={n.y + 22}
            fontSize={11.5}
            textAnchor="end"
          >
            ×{n.workers}
          </text>
        ) : null}
        {n.lead ? (
          <text
            className={playbooksStyles.svgMuted}
            x={n.x + n.w - 10}
            y={n.y + 22}
            fontSize={11}
            fontStyle="italic"
            textAnchor="end"
          >
            {t('playbooks.you')}
          </text>
        ) : null}
        <text
          className={`${playbooksStyles.svgMuted} ${playbooksStyles.mono}`}
          x={n.x + 40}
          y={n.y + 41}
          fontSize={11}
          opacity={fallbackOn ? 0.5 : 1}
          textDecoration={fallbackOn ? 'line-through' : undefined}
        >
          {trunc(shortModel(s, planned).toLowerCase(), price ? 17 : 26)}
        </text>
        {price ? (
          <text
            className={`${playbooksStyles.svgMuted} ${playbooksStyles.mono}`}
            x={n.x + n.w - 10}
            y={n.y + 41}
            fontSize={10}
            textAnchor="end"
          >
            <title>{t('playbooks.priceTitle')}</title>
            {`${formatUsd(price.input)}/${formatUsd(price.output)}`}
          </text>
        ) : null}
      </g>
      {note ? (
        <text
          className={stuck ? playbooksStyles.svgWarn : playbooksStyles.svgMuted}
          x={n.cx + 10}
          y={n.y + n.h + 15}
          fontSize={10.5}
        >
          {note}
        </text>
      ) : null}
    </>
  )
}

export function Decision({ n, graph }: { n: DecisionNode; graph: FlowGraph }) {
  const { t, selectedId } = usePlaybooks()
  const reached = graph.sim.reached.has(n.id)
  const selected = selectedId === n.id
  const lines = wrapLines(n.text, 17)
  const shown =
    lines.length > 3 ? [...lines.slice(0, 2), trunc(lines.slice(2).join(' '), 17)] : lines
  const open = graph.sim.openOf[n.id] ?? new Set<number>()
  return (
    <>
      <g className={playbooksStyles.node} data-node={n.id} opacity={reached ? 1 : 0.36}>
        <path
          className={playbooksStyles.shape}
          data-tone={selected ? 'selected' : 'border'}
          d={`M${n.cx} ${n.y} L${n.x + n.w} ${n.cy} L${n.cx} ${n.y + n.h} L${n.x} ${n.cy} Z`}
          strokeWidth={selected ? 2 : 1.3}
          strokeLinejoin="round"
        />
        {shown.map((line, i) => (
          <text
            key={i}
            className={playbooksStyles.svgText}
            x={n.cx}
            y={n.cy + 4 + (i - (shown.length - 1) / 2) * 14}
            fontSize={11.5}
            textAnchor="middle"
            fontWeight={i === 0 ? 600 : 400}
          >
            {line}
          </text>
        ))}
      </g>
      {([0, 1] as const).map((i) => {
        const isOpen = reached && open.has(i)
        const className = isOpen
          ? n.gate && i === 1
            ? playbooksStyles.svgWarn
            : playbooksStyles.svgOn
          : playbooksStyles.svgMuted
        const [x, y] = i === 0 ? [n.cx + 7, n.y + n.h + 15] : [n.x + n.w + 7, n.cy - 7]
        return (
          <text key={i} className={className} x={x} y={y} fontSize={11} opacity={isOpen ? 1 : 0.8}>
            {t(n.labels[i] === 'yes' ? 'playbooks.yes' : 'playbooks.no')}
          </text>
        )
      })}
    </>
  )
}

export function Entry({ n }: { n: EntryNode }) {
  const { t, selectedId } = usePlaybooks()
  return (
    <g className={playbooksStyles.node} data-node={n.id}>
      <rect
        className={playbooksStyles.shape}
        data-tone={selectedId === n.id ? 'selected' : 'border'}
        x={n.x}
        y={n.y}
        width={n.w}
        height={n.h}
        rx={10}
        strokeWidth={1.3}
      />
      <text
        className={playbooksStyles.svgText}
        x={n.x + 16}
        y={n.y + 23}
        fontSize={13.5}
        fontWeight={700}
      >
        {t('playbooks.planner')}
      </text>
      <text
        className={playbooksStyles.svgMuted}
        x={n.x + n.w - 10}
        y={n.y + 22}
        fontSize={11}
        fontStyle="italic"
        textAnchor="end"
      >
        {t('playbooks.you')}
      </text>
      <text className={playbooksStyles.svgMuted} x={n.x + 16} y={n.y + 41} fontSize={12}>
        {t('playbooks.plannerHint')}
      </text>
    </g>
  )
}

export function End({ n, graph }: { n: EndNode; graph: FlowGraph }) {
  const { t } = usePlaybooks()
  const reached = graph.sim.reached.has(n.id)
  const blocked = graph.sim.blocked && reached
  const sub = blocked
    ? t('playbooks.blockedHint')
    : n.next
      ? t('playbooks.thenNext', { next: n.next })
      : null
  return (
    <>
      <g className={playbooksStyles.node} data-node={n.id} opacity={reached ? 1 : 0.36}>
        <rect
          className={playbooksStyles.shape}
          data-tone={blocked ? 'danger' : 'border'}
          x={n.x}
          y={n.y}
          width={n.w}
          height={n.h}
          rx={n.h / 2}
          strokeWidth={1.3}
        />
        <text
          className={blocked ? playbooksStyles.svgDanger : playbooksStyles.svgText}
          x={n.cx}
          y={n.cy + 4.5}
          fontSize={13}
          fontWeight={700}
          textAnchor="middle"
        >
          {blocked ? t('playbooks.blocked') : t('playbooks.result')}
        </text>
      </g>
      {sub ? (
        <text
          className={blocked ? playbooksStyles.svgDanger : playbooksStyles.svgMuted}
          x={n.cx}
          y={n.y + n.h + 16}
          fontSize={10.5}
          textAnchor="middle"
        >
          {sub}
        </text>
      ) : null}
    </>
  )
}
