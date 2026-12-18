import { getCurrentWebviewWindow } from '@tauri-apps/api/webviewWindow'
import { AppWindow, LayoutGrid, Network, X } from 'lucide-react'

import type { useOrchestratorQuotaWarnings } from '../../hooks/useOrchestratorQuotaWarnings'
import { startAgentCanvasMirror } from '../../lib/agents/agentCanvasMirror'
import { formatReset } from '../../lib/agents/agentCanvasUtils'
import type { TFunction } from '../../lib/i18n'
import type { aggregateAgentSpend } from '../../lib/orchestrator/orchestratorRuns'
import { openOrchestrationWindow, type OrchestratorSnapshot } from '../../lib/tauri'
import type { Preferences, Terminal, Theme } from '../../lib/types'
import { fmtUsd } from '../../lib/usage/costFormat'
import type { useUiStore } from '../../stores/uiStore'
import { ClaudeIcon, CodexIcon } from '../icons/AgentIcons'
import { AgentGlyph } from './AgentGlyph'
import { formatTokens } from './nodeFormat'
import styles from './OrchestratorHeader.module.css'

const QUOTA_PILL_LOW = 50
const QUOTA_PILL_CRITICAL = 80

function quotaWindowLabel(window: string, t: TFunction): string {
  if (window === '5h') return t('orchestrator.quotaWindowSession')
  if (window === 'week') return t('orchestrator.quotaWindowWeekly')
  if (window === 'opus') return t('orchestrator.quotaWindowOpus')
  return t('orchestrator.quotaWindowModel', { model: window })
}

export type OrchestratorHeaderProps = {
  projectId: string
  terminal: Terminal
  detached: boolean
  theme: Theme
  workersOnScreen: boolean
  snapshot: OrchestratorSnapshot
  spendByAgent: ReturnType<typeof aggregateAgentSpend>
  quotaWarnings: ReturnType<typeof useOrchestratorQuotaWarnings>
  blockedAll: number
  interruptedAll: number
  setPreferences: (patch: Partial<Preferences>) => void
  closePane: (projectId: string, terminalId: string) => void
  pushToast: ReturnType<typeof useUiStore.getState>['pushToast']
  t: TFunction
}

/** The board's title bar: spend and quota per agent, live counts and the pane's own actions. */
export function OrchestratorHeader({
  projectId,
  terminal,
  detached,
  theme,
  workersOnScreen,
  snapshot,
  spendByAgent,
  quotaWarnings,
  blockedAll,
  interruptedAll,
  setPreferences,
  closePane,
  pushToast,
  t,
}: OrchestratorHeaderProps) {
  return (
    <header className={styles.head}>
      <div className={styles.headLeft}>
        <span className={styles.iconWrap}>
          <Network size={16} />
        </span>
        <span className={styles.title}>{t('orchestrator.title')}</span>
      </div>
      <div className={styles.headRight}>
        <div className={styles.counts}>
          {spendByAgent.map((spend) => {
            const price =
              spend.pricedWorkers > 0 ? fmtUsd(spend.costUsd) : t('orchestrator.noPrice')
            return (
              <span
                key={spend.agent}
                className={styles.spendChip}
                title={t('orchestrator.agentSpendTitle', {
                  agent: spend.agent,
                  cost: price,
                  tokens: formatTokens(spend.totalTokens) ?? '0',
                })}
              >
                <AgentGlyph agent={spend.agent} theme={theme} size={11} className={styles.glyph} />
                <span>{spend.agent}</span>
                <b>{price}</b>
              </span>
            )
          })}
          {quotaWarnings.map((warning) => {
            const resets = warning.resetsAt
              ? formatReset(warning.resetsAt, t('orchestrator.quotaResetsNow'))
              : '—'
            const window = quotaWindowLabel(warning.window, t)
            const detail = t('orchestrator.quotaWarning', {
              agent: warning.agent,
              pct: warning.pct,
              window,
              resets,
            })
            return (
              <span
                key={warning.agent}
                className={`${styles.usagePill} ${warning.agent === 'claude' ? styles.claudeUsage : styles.codexUsage} ${styles.quotaPill}`}
                data-level={
                  warning.pct >= QUOTA_PILL_CRITICAL
                    ? 'critical'
                    : warning.pct >= QUOTA_PILL_LOW
                      ? 'low'
                      : 'normal'
                }
                aria-label={detail}
                title={`${detail}\n${t('orchestrator.quotaWarningTitle', {
                  agent: warning.agent,
                  pct: warning.pct,
                  window,
                })}`}
              >
                {warning.agent === 'claude' ? <ClaudeIcon size={13} /> : <CodexIcon size={13} />}
                <span>{t('orchestrator.percent', { value: warning.pct })}</span>
              </span>
            )
          })}
          {blockedAll > 0 && (
            <span
              className={styles.countAlert}
              data-lane="blocked"
              title={t('orchestrator.blockedTitle')}
            >
              {t('orchestrator.runBlocked', { count: blockedAll })}
            </span>
          )}
          {interruptedAll > 0 && (
            <span
              className={styles.countAlert}
              data-lane="interrupted"
              title={t('orchestrator.interruptedTitle')}
            >
              {t('orchestrator.runInterrupted', { count: interruptedAll })}
            </span>
          )}
          <span
            className={styles.secondaryCount}
            title={t('orchestrator.running', { count: String(snapshot.running) })}
          >
            {t('orchestrator.running', { count: String(snapshot.running) })}
          </span>
          <span
            className={styles.secondaryCount}
            title={t('orchestrator.queued', { count: String(snapshot.queued) })}
          >
            {t('orchestrator.queued', { count: String(snapshot.queued) })}
          </span>
          <span
            className={styles.secondaryCount}
            title={t('orchestrator.limit', { count: String(snapshot.concurrencyLimit) })}
          >
            {t('orchestrator.limit', { count: String(snapshot.concurrencyLimit) })}
          </span>
        </div>
        <div className={styles.actions}>
          {!detached && (
            <button
              type="button"
              className={styles.action}
              aria-pressed={workersOnScreen}
              title={t(
                workersOnScreen
                  ? 'orchestrator.workersOnScreenOn'
                  : 'orchestrator.workersOnScreenOff',
              )}
              aria-label={t(
                workersOnScreen
                  ? 'orchestrator.workersOnScreenOn'
                  : 'orchestrator.workersOnScreenOff',
              )}
              onPointerDown={(event) => event.stopPropagation()}
              onClick={() => setPreferences({ workersOnScreen: !workersOnScreen })}
            >
              <LayoutGrid size={14} />
            </button>
          )}
          {!detached && (
            <button
              type="button"
              className={styles.action}
              title={t('orchestrator.openInWindow')}
              aria-label={t('orchestrator.openInWindow')}
              onPointerDown={(event) => event.stopPropagation()}
              onClick={() => {
                // The detached board shows this window's subagents; start handing them over.
                startAgentCanvasMirror()
                void openOrchestrationWindow(terminal.id).catch((error: unknown) =>
                  pushToast({
                    title: t('orchestrator.openInWindowFailed'),
                    body: error instanceof Error ? error.message : String(error),
                  }),
                )
              }}
            >
              <AppWindow size={14} />
            </button>
          )}
          <button
            type="button"
            className={`${styles.action} ${styles.danger}`}
            title={t('common.close')}
            aria-label={t('common.close')}
            onPointerDown={(event) => event.stopPropagation()}
            onClick={() =>
              detached
                ? void getCurrentWebviewWindow().destroy()
                : closePane(projectId, terminal.id)
            }
          >
            <X size={14} />
          </button>
        </div>
      </div>
    </header>
  )
}
