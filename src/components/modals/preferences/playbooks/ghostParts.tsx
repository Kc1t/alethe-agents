import type { ReactNode } from 'react'

import type { TFunction } from '../../../../lib/i18n'
import {
  type FlowGraph,
  ghostActive,
  type GhostNode,
  type RoleNode,
  rounded,
} from '../../../../lib/playbooks/graph'
import { condShortText, shortModel } from '../../../../lib/playbooks/labels'
import { isSpareCond, type PlaybooksState } from '../../../../lib/playbooks/state'
import { type Tone, trunc } from './flowShared'
import styles from './Playbooks.module.css'
import { SvgProviderMark } from './ProviderMark'

export function ghostParts(
  n: GhostNode,
  graph: FlowGraph,
  s: PlaybooksState,
  t: TFunction,
): [ReactNode, ReactNode] {
  const parent = graph.byId[n.parent] as RoleNode
  const reached = graph.sim.reached.has(parent.id)
  const r = parent.resolved
  const active = ghostActive(n, parent, graph.sim)
  const tone: Tone = n.alt.spare || isSpareCond(n.alt.cond) ? 'on' : 'warn'
  const opacity = active ? 1 : reached ? 0.4 : 0.2
  const [px, py] = n.side === 'left' ? [parent.x, parent.cy] : [parent.x + parent.w, parent.cy]
  const [gx, gy] = n.side === 'left' ? [n.x + n.w, n.cy] : [n.x, n.cy]
  const mid = (px + gx) / 2
  const use =
    active && (n.alt.spare || n.alt.implicit || n.alt.key === 'fallback') ? r.final : n.alt.use
  const link = (
    <path
      key={`${n.id}-link`}
      className={styles.edge}
      data-tone={active ? tone : 'idle'}
      d={rounded(
        [
          [px, py],
          [mid, py],
          [mid, gy],
          [gx, gy],
        ],
        12,
      )}
      fill="none"
      strokeWidth={active ? 1.6 : 1.1}
      strokeDasharray={active ? undefined : '3 4'}
      opacity={opacity}
    />
  )
  const card = (
    <g key={n.id} className={styles.node} data-node={parent.id} opacity={opacity}>
      <rect
        className={styles.shape}
        data-tone={active ? tone : 'border'}
        x={n.x}
        y={n.y}
        width={n.w}
        height={n.h}
        rx={9}
        strokeWidth={active ? 1.6 : 1}
        strokeDasharray={active ? undefined : '4 3'}
      />
      <text
        className={active ? (tone === 'on' ? styles.svgOn : styles.svgWarn) : styles.svgMuted}
        x={n.x + 10}
        y={n.y + 15}
        fontSize={10.5}
      >
        {trunc(t('playbooks.ifCondition', { condition: condShortText(s, t, n.alt.cond) }), 30)}
      </text>
      <SvgProviderMark id={use.provider} x={n.x + 10} y={n.y + 21} size={13} />
      <text className={`${styles.svgText} ${styles.mono}`} x={n.x + 29} y={n.y + 32} fontSize={11}>
        {trunc(`${shortModel(s, use).toLowerCase()}${n.alt.as ? ` · ${n.alt.as}` : ''}`, 26)}
      </text>
    </g>
  )
  return [link, card]
}
