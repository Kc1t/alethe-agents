import { Check, Copy, Eye, Hash, MoreHorizontal, RotateCcw, Square, X } from 'lucide-react'
import { type MouseEvent, useState } from 'react'

import { useLiveSeconds } from '../../hooks/useLiveSeconds'
import { useT } from '../../lib/i18n'
import { writeClipboardText } from '../../lib/tauri/filesystem'
import {
  orchestratorAnswer,
  orchestratorCancelJob,
  type OrchestratorDecision,
  type OrchestratorJob,
  orchestratorRestart,
} from '../../lib/tauri/orchestrator'
import type { Theme } from '../../lib/types'
import { fmtUsd } from '../../lib/usage/costFormat'
import { useUiStore } from '../../stores/uiStore'
import { AgentGlyph } from '../OrchestratorPane/AgentGlyph'
import { formatElapsed } from '../OrchestratorPane/nodeFormat'
import { ContextMenu, type MenuItem } from '../ProjectSidebar/ContextMenu'
import { DotmCircular2 } from '../ui/DotmCircular2'
import { jobTitle, LIVE_STATUSES, TIMELESS_STATUSES } from './agentsPanel.helpers'
import styles from './AgentsPanel.module.css'

type AgentJobRowProps = {
  job: OrchestratorJob
  theme: Theme
  onOpenBoard: (() => void) | null
}

/** One orchestrator job: status, title, cost and elapsed time, with its actions. */
export function AgentJobRow({ job, theme, onOpenBoard }: AgentJobRowProps) {
  const t = useT()
  const pushToast = useUiStore((s) => s.pushToast)
  const [acting, setActing] = useState(false)
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null)
  const live = LIVE_STATUSES.has(job.status)
  const liveSeconds = useLiveSeconds(TIMELESS_STATUSES.has(job.status) ? null : job.seconds, live)
  const elapsed = formatElapsed(liveSeconds)
  const answering = job.runningModel ?? job.model
  const model = job.native ? t('agentsPanel.subagent') : answering
  const details = job.native
    ? []
    : [answering, job.effort, job.role].filter((value): value is string => Boolean(value))
  const cost = job.costUsd !== null ? fmtUsd(job.costUsd) : null
  const ask = job.native ? null : job.pendingApproval
  const canStop = live && !job.native
  const canRestart = !live && !job.native
  const restartLabel =
    job.status === 'interrupted' ? t('agentsPanel.resume') : t('orchestrator.menuRestart')

  const run = async (action: () => Promise<unknown>, failure: string) => {
    setActing(true)
    try {
      await action()
    } catch {
      pushToast({ title: failure, body: '' })
    } finally {
      setActing(false)
    }
  }

  const cancel = () => run(() => orchestratorCancelJob(job.id), t('orchestrator.stopFailed'))
  const restart = () => run(() => orchestratorRestart(job.id), t('agentsPanel.restartFailed'))
  const answer = (decision: OrchestratorDecision) => () =>
    run(() => orchestratorAnswer(job.id, decision), t('orchestrator.answerFailed'))
  const copy = (text: string) =>
    void writeClipboardText(text)
      .then(() => pushToast({ title: t('agentsPanel.copied'), body: '' }))
      .catch(() => {})

  const openMenu = (event: MouseEvent) => {
    event.preventDefault()
    setMenu({ x: event.clientX, y: event.clientY })
  }

  const menuItems: MenuItem[] = []
  if (onOpenBoard) {
    menuItems.push({
      kind: 'item',
      label: t('agentsPanel.openOnBoard'),
      icon: <Eye size={13} />,
      onClick: onOpenBoard,
    })
  }
  if (canRestart) {
    menuItems.push({
      kind: 'item',
      label: restartLabel,
      icon: <RotateCcw size={13} />,
      onClick: () => void restart(),
    })
  }
  menuItems.push(
    {
      kind: 'item',
      label: t('agentsPanel.copyPrompt'),
      icon: <Copy size={13} />,
      onClick: () => copy(job.spec),
    },
    {
      kind: 'item',
      label: t('agentsPanel.copyId'),
      icon: <Hash size={13} />,
      onClick: () => copy(job.id),
    },
  )
  if (canStop) {
    menuItems.push(
      { kind: 'separator' },
      {
        kind: 'item',
        label: t('orchestrator.menuStop'),
        icon: <Square size={13} />,
        danger: true,
        onClick: () => void cancel(),
      },
    )
  }

  return (
    <article
      className={styles.job}
      data-status={job.status}
      onContextMenu={openMenu}
      onDoubleClick={onOpenBoard ?? undefined}
    >
      <span className={styles.avatar} title={job.agent ?? undefined}>
        <AgentGlyph agent={job.agent} theme={theme} size={16} className={styles.avatarGlyph} />
        <span className={styles.statusBadge}>
          {job.status === 'running' ? (
            <DotmCircular2
              size={8}
              dotSize={2}
              cellPadding={0}
              speed={1.2}
              ariaLabel={t('orchestrator.status.running')}
            />
          ) : (
            <span className={styles.dot} aria-hidden />
          )}
        </span>
      </span>
      <div className={styles.jobBody}>
        <div className={styles.jobTop}>
          <span className={styles.jobTitle} title={job.spec}>
            {jobTitle(job)}
          </span>
          {elapsed && <span className={styles.elapsed}>{elapsed}</span>}
        </div>
        <div className={styles.jobMeta}>
          <span className={styles.statusLabel}>{t(`orchestrator.status.${job.status}`)}</span>
          {model ? (
            <span className={styles.details} title={details.join(' · ') || undefined}>
              {model}
            </span>
          ) : null}
          {cost && (
            <span className={styles.cost} title={t('orchestrator.costTitle')}>
              {cost}
            </span>
          )}
        </div>
        {ask ? (
          <div className={styles.ask}>
            <span className={styles.askWhat}>
              {t(
                ask.kind === 'fileChange'
                  ? 'orchestrator.askFileChange'
                  : 'orchestrator.askCommand',
              )}
            </span>
            {ask.command ? (
              <code className={styles.askCommand} title={ask.command}>
                {ask.command}
              </code>
            ) : null}
            <div className={styles.actions}>
              <button
                type="button"
                className={styles.answerButton}
                data-decision="accept"
                onClick={answer('accept')}
                disabled={acting}
                title={t('orchestrator.answerAcceptTitle')}
              >
                <Check size={11} />
                {t('orchestrator.answerAccept')}
              </button>
              <button
                type="button"
                className={styles.answerButton}
                onClick={answer('decline')}
                disabled={acting}
                title={t('orchestrator.answerDeclineTitle')}
              >
                <X size={11} />
                {t('orchestrator.answerDecline')}
              </button>
            </div>
          </div>
        ) : null}
      </div>
      <div className={styles.rowActions}>
        {canStop ? (
          <button
            type="button"
            className={styles.iconAction}
            onClick={() => void cancel()}
            disabled={acting}
            title={t('orchestrator.menuStop')}
            aria-label={t('orchestrator.menuStop')}
          >
            <Square size={11} />
          </button>
        ) : null}
        {canRestart ? (
          <button
            type="button"
            className={styles.iconAction}
            data-reveal
            onClick={() => void restart()}
            disabled={acting}
            title={restartLabel}
            aria-label={restartLabel}
          >
            <RotateCcw size={11} />
          </button>
        ) : null}
        <button
          type="button"
          className={styles.iconAction}
          data-reveal
          onClick={openMenu}
          title={t('agentsPanel.more')}
          aria-label={t('agentsPanel.more')}
        >
          <MoreHorizontal size={12} />
        </button>
      </div>
      {menu ? (
        <ContextMenu x={menu.x} y={menu.y} items={menuItems} onClose={() => setMenu(null)} />
      ) : null}
    </article>
  )
}
