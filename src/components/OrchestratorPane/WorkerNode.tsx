import { Eye, FilePen, GitBranch, Square, Terminal as TerminalIcon } from 'lucide-react'

import { useLiveSeconds } from '../../hooks/useLiveSeconds'
import { type MessageKey, type TFunction } from '../../lib/i18n'
import type { GraphNode } from '../../lib/orchestrator/orchestratorGraph'
import { LANE_OF } from '../../lib/orchestrator/orchestratorRuns'
import { shortcutsForJob } from '../../lib/orchestrator/orchestratorShortcuts'
import { workerSettingDisplay } from '../../lib/orchestrator/orchestratorWorkerDisplay'
import type {
  OrchestratorDecision,
  OrchestratorJob,
  OrchestratorPendingApproval,
} from '../../lib/tauri'
import type { OrchestratorShortcut, Theme } from '../../lib/types'
import { fmtUsd } from '../../lib/usage/costFormat'
import { AgentGlyph } from './AgentGlyph'
import { contextShare, formatElapsed, formatTokens, playbookChip, statusTitle } from './nodeFormat'
import { CLOCK_STATUSES } from './orchestratorPane.constants'
import { canStop, latestLine } from './orchestratorPane.helpers'
import type { AnswerFn, BindNode, WorkerMenuFn } from './orchestratorPane.types'
import styles from './WorkerNode.module.css'

const DECISIONS: { decision: OrchestratorDecision; label: MessageKey; hint: MessageKey }[] = [
  {
    decision: 'accept',
    label: 'orchestrator.answerAccept',
    hint: 'orchestrator.answerAcceptTitle',
  },
  {
    decision: 'acceptForSession',
    label: 'orchestrator.answerSession',
    hint: 'orchestrator.answerSessionTitle',
  },
  {
    decision: 'decline',
    label: 'orchestrator.answerDecline',
    hint: 'orchestrator.answerDeclineTitle',
  },
  { decision: 'abort', label: 'orchestrator.answerAbort', hint: 'orchestrator.answerAbortTitle' },
]

// A planner id is a terminal id, never empty, so the empty string can stand for the group of jobs

export type ApprovalAskProps = {
  job: OrchestratorJob
  ask: OrchestratorPendingApproval
  answering: boolean
  onAnswer: AnswerFn
  t: TFunction
}

/** Everything here comes off `pendingApproval`; nothing is inferred when a field is missing. */
export function ApprovalAsk({ job, ask, answering, onAnswer, t }: ApprovalAskProps) {
  const elsewhere = ask.cwd && ask.cwd !== job.cwd ? ask.cwd : null

  return (
    <div className={styles.ask} onPointerDown={(event) => event.stopPropagation()}>
      <div className={styles.askHead}>
        <span className={styles.askIcon} aria-hidden>
          {ask.kind === 'fileChange' ? <FilePen size={11} /> : <TerminalIcon size={11} />}
        </span>
        <span>{t('orchestrator.askLabel')}</span>
      </div>

      <p className={styles.askWhat}>
        {t(ask.kind === 'fileChange' ? 'orchestrator.askFileChange' : 'orchestrator.askCommand')}
      </p>

      {ask.command && (
        <code className={styles.askCommand} title={ask.command}>
          {ask.command}
        </code>
      )}
      {ask.reason && <p className={styles.askReason}>{ask.reason}</p>}
      {elsewhere && (
        <span className={styles.askCwd} title={elsewhere}>
          {t('orchestrator.askIn', { path: elsewhere })}
        </span>
      )}

      <div className={styles.askActions}>
        {DECISIONS.map((entry) => (
          <button
            key={entry.decision}
            type="button"
            className={styles.askAction}
            data-decision={entry.decision}
            disabled={answering}
            title={t(entry.hint)}
            onClick={() => onAnswer(job.id, entry.decision)}
          >
            {t(entry.label)}
          </button>
        ))}
      </div>

      <p className={styles.askHint}>{t('orchestrator.askHint')}</p>
    </div>
  )
}

type WorkerNodeProps = {
  job: OrchestratorJob
  node: GraphNode
  selected: boolean
  answering: boolean
  theme: Theme
  shortcuts: readonly OrchestratorShortcut[]
  onSelect: (id: string) => void
  onAnswer: AnswerFn
  onStop: (id: string) => void
  onShortcut: (job: OrchestratorJob, shortcut: OrchestratorShortcut) => void
  onContextMenu: WorkerMenuFn
  bind: BindNode
  t: TFunction
}

export function WorkerNode({
  job,
  node,
  selected,
  answering,
  theme,
  shortcuts,
  onSelect,
  onAnswer,
  onStop,
  onShortcut,
  onContextMenu,
  bind,
  t,
}: WorkerNodeProps) {
  const share = contextShare(job)
  const tokens = formatTokens(job.tokens?.total?.totalTokens)
  const cost =
    job.costUsd !== null ? fmtUsd(job.costUsd) : tokens ? t('orchestrator.noPrice') : null
  const elapsed = formatElapsed(useLiveSeconds(job.seconds, CLOCK_STATUSES.has(job.status)))
  const live = latestLine(job.summary) || latestLine(job.spec)
  const stoppable = canStop(job)
  const applicableShortcuts = shortcutsForJob(shortcuts, job)
  const playbook = job.playbook ? playbookChip(job.playbook, t) : null

  return (
    <article
      ref={(element) => bind(job.id, element)}
      onContextMenu={(event) => onContextMenu(event, job.id)}
      className={styles.worker}
      style={{ left: node.x, top: node.y, width: node.width }}
      data-status={job.status}
      data-lane={LANE_OF[job.status]}
      data-selected={selected ? 'true' : undefined}
    >
      {(stoppable || applicableShortcuts.length > 0) && (
        <div className={styles.workerControls}>
          {stoppable && (
            <button
              type="button"
              className={styles.workerControlIcon}
              title={t('orchestrator.stopWorker')}
              aria-label={t('orchestrator.stopWorker')}
              onPointerDown={(event) => event.stopPropagation()}
              onClick={() => onStop(job.id)}
            >
              <Square size={12} />
            </button>
          )}
          {applicableShortcuts.map((shortcut) => (
            <button
              key={shortcut.id}
              type="button"
              className={styles.workerControlLabel}
              onPointerDown={(event) => event.stopPropagation()}
              onClick={() => onShortcut(job, shortcut)}
            >
              {shortcut.name}
            </button>
          ))}
        </div>
      )}

      <button
        type="button"
        className={styles.workerCard}
        title={job.spec}
        onPointerDown={(event) => event.stopPropagation()}
        onClick={() => onSelect(job.id)}
      >
        <span className={styles.workerHead}>
          <AgentGlyph
            agent={job.agent}
            theme={theme}
            title={t('orchestrator.agentTitle', { agent: job.agent })}
            className={styles.glyph}
          />
          <span className={styles.dot} aria-hidden />
          <span className={styles.workerId}>{job.id}</span>
          {elapsed && <span className={styles.workerElapsed}>{elapsed}</span>}
        </span>

        {live && <span className={styles.workerLive}>{live}</span>}

        <span className={styles.meta}>
          <span className={styles.metaStatus} title={statusTitle(job.status, t)}>
            {t(`orchestrator.status.${job.status}`)}
          </span>
          {job.role && (
            <span title={t('orchestrator.roleTitle', { role: job.role })}>{job.role}</span>
          )}
          {playbook && (
            <span className={styles.metaPlaybook} title={playbook.title}>
              {playbook.label}
            </span>
          )}
          {!job.native &&
            (() => {
              const settings = workerSettingDisplay(job)
              const sourceTitle = (field: typeof settings.model) => {
                if (field.source === 'cli') return t('orchestrator.settingFromCli')
                if (field.source === 'running') return t('orchestrator.settingRunning')
                if (field.source === 'role')
                  return t('orchestrator.settingFromRole', { role: field.role ?? job.role ?? '' })
                if (field.source === 'fallback')
                  return t('orchestrator.settingFromFallback', { role: field.role ?? '' })
                return t('orchestrator.settingFromPlanner')
              }
              const display = (field: typeof settings.model) => (
                <span className={field.source === 'cli' ? styles.settingDefault : undefined}>
                  {field.value ?? t('orchestrator.cliDefault')}
                  {field.source === 'role' && (
                    <small className={styles.settingMarker}>
                      {t('orchestrator.settingRoleMarker')}
                    </small>
                  )}
                  {field.source === 'fallback' && (
                    <small className={styles.settingMarker}>
                      {t('orchestrator.settingFallbackMarker')}
                    </small>
                  )}
                </span>
              )
              const title = [
                t('orchestrator.modelSourceTitle', { source: sourceTitle(settings.model) }),
                t('orchestrator.effortSourceTitle', { source: sourceTitle(settings.effort) }),
              ].join('\n')
              return (
                <span className={styles.workerSettings} title={title}>
                  {display(settings.model)} · {display(settings.effort)}
                </span>
              )
            })()}
          {job.readOnly && (
            <span className={styles.metaIcon} title={t('orchestrator.readOnlyTitle')}>
              <Eye size={9} aria-hidden />
              {t('orchestrator.readOnly')}
            </span>
          )}
          {share !== null && (
            <span title={t('orchestrator.contextTitle', { percent: share })}>
              {t('orchestrator.contextChip', { value: share })}
            </span>
          )}
          {tokens && <span title={t('orchestrator.tokensTitle')}>{tokens}</span>}
          {cost && <span title={t('orchestrator.costTitle')}>{cost}</span>}
          {job.worktree && (
            <span className={styles.metaIcon} title={job.worktree}>
              <GitBranch size={9} aria-hidden />
              {t('orchestrator.isolated')}
            </span>
          )}
          {job.hasDiff && <span>{t('orchestrator.hasDiff')}</span>}
        </span>
      </button>

      {job.status === 'blocked' && job.pendingApproval && (
        <ApprovalAsk
          job={job}
          ask={job.pendingApproval}
          answering={answering}
          onAnswer={onAnswer}
          t={t}
        />
      )}

      {job.status === 'failed' && job.outcome && (
        <div className={styles.errBar}>
          <span className={styles.errText} title={job.outcome}>
            {job.outcome}
          </span>
        </div>
      )}

      {share !== null && (
        <span
          className={styles.contextTrack}
          title={t('orchestrator.contextTitle', { percent: share })}
          aria-hidden
        >
          <i style={{ width: `${share}%` }} />
        </span>
      )}
    </article>
  )
}
