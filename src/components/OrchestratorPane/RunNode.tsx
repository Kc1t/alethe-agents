import type { TFunction } from '../../lib/i18n'
import type { GraphNode } from '../../lib/orchestrator/orchestratorGraph'
import type { OrchestratorRun } from '../../lib/orchestrator/orchestratorRuns'
import type { ShellAttachment } from '../../lib/orchestrator/orchestratorShells'
import { LANE_LABEL } from './orchestratorPane.constants'
import { laneTitle } from './orchestratorPane.helpers'
import type { BindNode } from './orchestratorPane.types'
import styles from './RunNode.module.css'

type RunNodeProps = {
  run: OrchestratorRun
  node: GraphNode
  onClear: () => void
  bind: BindNode
  t: TFunction
}

export function RunNode({ run, node, onClear, bind, t }: RunNodeProps) {
  const total = run.jobs.length

  return (
    <article
      ref={(element) => bind(node.id, element)}
      className={styles.run}
      style={{ left: node.x, top: node.y, width: node.width }}
      data-lane={run.state}
    >
      <button
        type="button"
        className={styles.runCard}
        title={t('orchestrator.runNodeTitle')}
        onPointerDown={(event) => event.stopPropagation()}
        onClick={onClear}
      >
        <span className={styles.runEyebrow}>
          <span className={styles.dot} aria-hidden />
          <span className={styles.runKind}>{t('orchestrator.runEyebrow')}</span>
          <span className={styles.runState} title={laneTitle(run.state, t)}>
            {t(LANE_LABEL[run.state])}
          </span>
        </span>
        <span className={styles.runLabel}>{run.label}</span>
        <span className={styles.runFoot}>
          <span>{t('orchestrator.workerCount', { count: total })}</span>
          {run.rules ? <span title={t('orchestrator.runRulesTitle')}>{run.rules}</span> : null}
          {run.counts.blocked > 0 && (
            <em className={styles.runBlocked} title={t('orchestrator.blockedTitle')}>
              {t('orchestrator.runBlocked', { count: run.counts.blocked })}
            </em>
          )}
          <b>{t('orchestrator.runDone', { done: run.counts.finished, total })}</b>
        </span>
      </button>
    </article>
  )
}

type ShellGroupNodeProps = {
  node: GraphNode
  attachment: ShellAttachment
  count: number
  bind: BindNode
  t: TFunction
}

/** Laid out like `RunNode`, but never clickable — it groups shells, it does not steer anything. */
export function ShellGroupNode({ node, attachment, count, bind, t }: ShellGroupNodeProps) {
  return (
    <article
      ref={(element) => bind(node.id, element)}
      className={styles.shellGroup}
      style={{ left: node.x, top: node.y, width: node.width }}
      data-attachment={attachment}
    >
      <div className={styles.shellGroupCard}>
        <span className={styles.runEyebrow}>
          <span className={styles.dot} aria-hidden />
          <span className={styles.runKind}>{t('orchestrator.shellsEyebrow')}</span>
        </span>
        <span className={styles.runLabel}>
          {t(
            attachment === 'attached'
              ? 'orchestrator.shellsLabel'
              : 'orchestrator.shellsOrphanLabel',
          )}
        </span>
        <span className={styles.runFoot}>
          <span>
            {t(count === 1 ? 'orchestrator.shellCount' : 'orchestrator.shellCountPlural', {
              count,
            })}
          </span>
        </span>
      </div>
    </article>
  )
}
