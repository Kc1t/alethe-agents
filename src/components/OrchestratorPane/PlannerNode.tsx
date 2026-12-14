import type { TFunction } from '../../lib/i18n'
import type { GraphNode } from '../../lib/orchestrator/orchestratorGraph'
import type { PlannerGroup } from '../../lib/orchestrator/orchestratorRuns'
import type { Theme } from '../../lib/types'
import { AgentGlyph } from './AgentGlyph'
import type { BindNode } from './orchestratorPane.types'
import styles from './PlannerNode.module.css'

type PlannerNodeProps = {
  group: PlannerGroup
  node: GraphNode
  theme: Theme
  onReveal: (() => void) | null
  detached: boolean
  bind: BindNode
  t: TFunction
}

export function PlannerNode({ group, node, theme, onReveal, detached, bind, t }: PlannerNodeProps) {
  const name = group.label ?? t('orchestrator.noPlanner')
  return (
    <article
      ref={(element) => bind(node.id, element)}
      className={styles.planner}
      style={{ left: node.x, top: node.y, width: node.width }}
      data-lane={group.state}
    >
      <button
        type="button"
        className={styles.plannerCard}
        disabled={onReveal === null}
        title={
          onReveal
            ? t('orchestrator.plannerNodeTitle')
            : detached
              ? t('orchestrator.plannerInMainWindow')
              : t('orchestrator.plannerGone')
        }
        onPointerDown={(event) => event.stopPropagation()}
        onClick={() => onReveal?.()}
      >
        <AgentGlyph
          agent={group.agent}
          theme={theme}
          size={17}
          title={group.agent ? t('orchestrator.agentTitle', { agent: group.agent }) : undefined}
          className={styles.glyph}
        />
        <span className={styles.plannerText}>
          <span className={styles.plannerKind}>{t('orchestrator.plannerEyebrow')}</span>
          <span className={styles.plannerName}>{name}</span>
        </span>
        <span className={styles.plannerCount}>
          {t('orchestrator.runCount', { count: group.runs.length })}
        </span>
      </button>
    </article>
  )
}
