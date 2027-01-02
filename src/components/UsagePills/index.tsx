import { Route } from 'lucide-react'
import type { ReactElement } from 'react'

import { useT } from '../../lib/i18n'
import { codexHeadlineWindow, hasCodexWindow } from '../../lib/tauri'
import { formatUsd, openRouterAlertLevel } from '../../lib/usage/openrouterAlerts'
import { useProjectsStore } from '../../stores/projectsStore'
import { useUiStore } from '../../stores/uiStore'
import { OpenCodeUsageIcon } from '../HomeView/OpenCodeUsageIcon'
import { opencodeWindowLabel } from '../HomeView/opencodeUsageLabel'
import { AntigravityIcon, ClaudeIcon, CodexIcon, KimiIcon } from '../icons/AgentIcons'
import styles from './UsagePills.module.css'

function usagePillColor(utilization: number): string {
  if (utilization >= 80) return 'var(--status-offline)'
  if (utilization >= 50) return 'var(--status-waiting)'
  return 'var(--status-working)'
}

function formatResetTime(resetsAt: string): string {
  try {
    const diff = new Date(resetsAt).getTime() - Date.now()
    if (diff <= 0) return 'resetting...'
    const h = Math.floor(diff / 3_600_000)
    const m = Math.floor((diff % 3_600_000) / 60_000)
    return h > 0 ? `${h}h ${m}m` : `${m}m`
  } catch {
    return resetsAt
  }
}

const OPENROUTER_PILL_COLOR = {
  none: 'var(--status-working)',
  low: 'var(--status-waiting)',
  critical: 'var(--status-offline)',
  empty: 'var(--status-offline)',
} as const

function formatPct(value: number): string {
  return `${value.toFixed(0)}%`
}

type Props = { placement: 'topbar' | 'sidebar' }

/** The provider usage pills, each with a hover popover of its details. */
export function UsagePills({ placement }: Props): ReactElement {
  const t = useT()
  const claudeUsage = useUiStore((s) => s.claudeUsage)
  const claudeUsageStale = useUiStore((s) => s.claudeUsageError !== null)
  const codexUsage = useUiStore((s) => s.codexUsage)
  const antigravityUsage = useUiStore((s) => s.antigravityUsage)
  const openrouterUsage = useUiStore((s) => s.openrouterUsage)
  const kimiUsage = useUiStore((s) => s.kimiUsage)
  const opencodeUsage = useUiStore((s) => s.opencodeUsage)
  const openModal = useUiStore((s) => s.openModal_)
  const preferences = useProjectsStore((s) => s.preferences)
  const usageAccess = preferences.usageAccess
  const antigravityReady =
    antigravityUsage?.status === 'ready' && antigravityUsage.buckets.length > 0
  const openrouterReady = openrouterUsage?.status === 'ready'
  const openrouterHeadline = openrouterReady ? openrouterUsage.headline : null
  const openrouterPillText = !openrouterReady
    ? '—'
    : openrouterHeadline
      ? formatUsd(openrouterHeadline.remaining_usd)
      : openrouterUsage.key
        ? formatUsd(openrouterUsage.key.usage_monthly)
        : '—'
  return (
    <div className={styles.pills} data-placement={placement}>
      {preferences.topbarShowClaudeUsage && claudeUsage !== null ? (
        <div className={styles.usageWidget}>
          <button
            type="button"
            className={`${styles.usagePill} ${styles.claudeUsage}`}
            // Kept from before a refresh the usage service refused, so not current.
            data-stale={claudeUsageStale ? 'true' : undefined}
            style={
              {
                '--pill-color': usagePillColor(claudeUsage.five_hour.utilization),
              } as React.CSSProperties
            }
            onClick={() => openModal('aiUsage')}
            title={t('ui.titlebar.openUsageDetails')}
            aria-label={t('ui.titlebar.openUsageDetails')}
          >
            <ClaudeIcon size={13} />
            <span>{claudeUsage.five_hour.utilization.toFixed(0)}%</span>
          </button>
          <div
            className={styles.usagePopover}
            role="tooltip"
            aria-label={t('ui.titlebar.itemClaude')}
          >
            <div className={styles.usagePopoverTitle}>{t('ui.titlebar.itemClaude')}</div>
            <div className={styles.usagePopoverMain}>
              <span>{t('widget.usage5h')}</span>
              <strong>{formatPct(claudeUsage.five_hour.utilization)}</strong>
            </div>
            <div className={styles.usagePopoverLine}>
              <span>{t('widget.week')}</span>
              <strong>{formatPct(claudeUsage.seven_day.utilization)}</strong>
            </div>
            <div className={styles.usagePopoverLine}>
              <span>{t('ws.usageOpusLabel')}</span>
              <strong>{formatPct(claudeUsage.seven_day_opus.utilization)}</strong>
            </div>
            {(claudeUsage.model_limits ?? []).map((limit) => (
              <div key={limit.model} className={styles.usagePopoverLine}>
                <span>{t('ws.usageModelLabel', { model: limit.model.toLowerCase() })}</span>
                <strong>{formatPct(limit.utilization)}</strong>
              </div>
            ))}
            <div className={styles.usagePopoverFooter}>
              {t('widget.resetLabel', { w: '5h' })} ·{' '}
              {formatResetTime(claudeUsage.five_hour.resets_at)}
            </div>
          </div>
        </div>
      ) : null}
      {preferences.topbarShowCodexUsage && codexUsage !== null ? (
        <div className={styles.usageWidget}>
          <button
            type="button"
            className={`${styles.usagePill} ${styles.codexUsage}`}
            style={
              {
                '--pill-color': usagePillColor(codexHeadlineWindow(codexUsage).used_percent),
              } as React.CSSProperties
            }
            onClick={() => openModal('aiUsage')}
            title={t('ui.titlebar.openUsageDetails')}
            aria-label={t('ui.titlebar.openUsageDetails')}
          >
            <CodexIcon size={13} />
            <span>{codexHeadlineWindow(codexUsage).used_percent.toFixed(0)}%</span>
          </button>
          <div
            className={styles.usagePopover}
            role="tooltip"
            aria-label={t('ui.titlebar.itemCodex')}
          >
            <div className={styles.usagePopoverTitle}>{t('ui.titlebar.itemCodex')}</div>
            {hasCodexWindow(codexUsage.primary) ? (
              <>
                <div className={styles.usagePopoverMain}>
                  <span>{t('widget.usage5h')}</span>
                  <strong>{formatPct(codexUsage.primary.used_percent)}</strong>
                </div>
                <div className={styles.usagePopoverLine}>
                  <span>{t('widget.week')}</span>
                  <strong>{formatPct(codexUsage.secondary.used_percent)}</strong>
                </div>
              </>
            ) : (
              <div className={styles.usagePopoverMain}>
                <span>{t('widget.week')}</span>
                <strong>{formatPct(codexUsage.secondary.used_percent)}</strong>
              </div>
            )}
            <div className={styles.usagePopoverLine}>
              <span>{t('widget.statusLabel')}</span>
              <strong>
                {codexUsage.rate_limited ? t('widget.statusLimited') : t('widget.statusOk')}
              </strong>
            </div>
            <div className={styles.usagePopoverFooter}>
              {t('widget.creditsLabel')} · {codexUsage.reset_credits}
            </div>
          </div>
        </div>
      ) : null}
      {preferences.topbarShowAntigravityUsage && antigravityUsage !== null ? (
        <div className={styles.usageWidget}>
          <button
            type="button"
            className={`${styles.usagePill} ${styles.antigravityUsage}`}
            style={
              {
                '--pill-color': antigravityReady
                  ? usagePillColor(antigravityUsage.used_percent)
                  : 'var(--fg-faint)',
              } as React.CSSProperties
            }
            onClick={() => openModal('aiUsage')}
            title={t('ui.titlebar.openUsageDetails')}
            aria-label={t('ui.titlebar.openUsageDetails')}
          >
            <AntigravityIcon size={13} />
            <span>{antigravityReady ? formatPct(antigravityUsage.used_percent) : '—'}</span>
          </button>
          <div
            className={styles.usagePopover}
            role="tooltip"
            aria-label={t('ui.titlebar.itemAntigravity')}
          >
            <div className={styles.usagePopoverTitle}>{t('ui.titlebar.itemAntigravity')}</div>
            {antigravityReady ? (
              <>
                <div className={styles.usagePopoverMain}>
                  <span>{t('widget.mostUsed')}</span>
                  <strong>{formatPct(antigravityUsage.used_percent)}</strong>
                </div>
                {antigravityUsage.buckets.map((bucket) => (
                  <div
                    className={styles.usagePopoverLine}
                    key={`${bucket.label}:${bucket.resets_at}`}
                  >
                    <span title={bucket.models.join(', ')}>{bucket.label}</span>
                    <strong>
                      {formatPct(bucket.used_percent)} · {formatResetTime(bucket.resets_at)}
                    </strong>
                  </div>
                ))}
              </>
            ) : (
              <div className={styles.usagePopoverMain}>
                <span>{t('widget.statusLabel')}</span>
                <strong>
                  {antigravityUsage.status === 'no_cli'
                    ? t('widget.antigravityNotInstalled')
                    : antigravityUsage.status === 'no_auth'
                      ? t('widget.antigravityNotSignedIn')
                      : t('widget.usageUnavailable')}
                </strong>
              </div>
            )}
            {antigravityUsage.cli_path ? (
              <div className={styles.usagePopoverFooter} title={antigravityUsage.cli_path}>
                {antigravityUsage.cli_path.split(/[\\/]/).pop()}
              </div>
            ) : null}
          </div>
        </div>
      ) : null}
      {preferences.topbarShowKimiUsage && usageAccess.kimi ? (
        <div className={styles.usageWidget}>
          <button
            type="button"
            className={styles.usagePill}
            style={{ '--pill-color': 'var(--agent-kimi)' } as React.CSSProperties}
            onClick={() => openModal('aiUsage')}
            title={t('ui.titlebar.itemKimi')}
            aria-label={t('ui.titlebar.itemKimi')}
          >
            <KimiIcon size={13} />
            <span>
              {kimiUsage?.status === 'ready' && kimiUsage.windows.length
                ? formatPct(kimiUsage.windows[0].used_percent)
                : '—'}
            </span>
          </button>
          <div className={styles.usagePopover} role="tooltip">
            <div className={styles.usagePopoverTitle}>{t('ui.titlebar.itemKimi')}</div>
            {kimiUsage?.status === 'ready' ? (
              kimiUsage.windows.map((window) => (
                <div className={styles.usagePopoverLine} key={window.label}>
                  <span>
                    {window.label === 'limit_5h'
                      ? '5h'
                      : window.label === 'limit_7d'
                        ? t('widget.week')
                        : window.label === 'limit_month_code'
                          ? t('widget.kimiMonthlyCode')
                          : t('widget.kimiMonthlyTotal')}
                  </span>
                  <strong>
                    {formatPct(window.used_percent)} · {formatResetTime(window.resets_at)}
                  </strong>
                </div>
              ))
            ) : (
              <div className={styles.usagePopoverMain}>{t('widget.kimiUsageHint')}</div>
            )}
          </div>
        </div>
      ) : null}
      {preferences.topbarShowOpenCodeUsage && usageAccess.opencode ? (
        <div className={styles.usageWidget}>
          <button
            type="button"
            className={styles.usagePill}
            style={{ '--pill-color': 'var(--agent-opencode)' } as React.CSSProperties}
            onClick={() => openModal('aiUsage')}
            title={t('ui.titlebar.itemOpenCode')}
            aria-label={t('ui.titlebar.itemOpenCode')}
          >
            <OpenCodeUsageIcon size={13} />
            <span>
              {opencodeUsage?.status === 'ready' && opencodeUsage.windows.length
                ? formatPct(
                    opencodeUsage.windows[0].limited ? 100 : opencodeUsage.windows[0].used_percent,
                  )
                : '—'}
            </span>
          </button>
          <div className={styles.usagePopover} role="tooltip">
            <div className={styles.usagePopoverTitle}>{t('ui.titlebar.itemOpenCode')}</div>
            {opencodeUsage?.status === 'ready' ? (
              opencodeUsage.windows.map((window) => (
                <div className={styles.usagePopoverLine} key={window.label}>
                  <span>{opencodeWindowLabel(t, window.label)}</span>
                  <strong>
                    {formatPct(window.limited ? 100 : window.used_percent)} ·{' '}
                    {formatResetTime(window.resets_at)}
                  </strong>
                </div>
              ))
            ) : (
              <div className={styles.usagePopoverMain}>{t('widget.opencodeUsageHint')}</div>
            )}
          </div>
        </div>
      ) : null}
      {preferences.topbarShowOpenRouterUsage && openrouterUsage !== null ? (
        <div className={styles.usageWidget}>
          <button
            type="button"
            className={`${styles.usagePill} ${styles.openrouterUsage}`}
            style={
              {
                '--pill-color': openrouterHeadline
                  ? OPENROUTER_PILL_COLOR[openRouterAlertLevel(openrouterUsage)]
                  : 'var(--fg-faint)',
              } as React.CSSProperties
            }
            onClick={() => openModal('aiUsage')}
            title={t('ui.titlebar.openUsageDetails')}
            aria-label={t('ui.titlebar.openUsageDetails')}
          >
            <Route size={13} />
            <span>{openrouterPillText}</span>
          </button>
          <div
            className={styles.usagePopover}
            role="tooltip"
            aria-label={t('ui.titlebar.itemOpenRouter')}
          >
            <div className={styles.usagePopoverTitle}>{t('ui.titlebar.itemOpenRouter')}</div>
            {openrouterReady ? (
              <>
                {openrouterHeadline ? (
                  <>
                    <div className={styles.usagePopoverMain}>
                      <span>{t('openrouter.remaining')}</span>
                      <strong>{formatUsd(openrouterHeadline.remaining_usd)}</strong>
                    </div>
                    <div className={styles.usagePopoverLine}>
                      <span>{t(`openrouter.source.${openrouterHeadline.source}`)}</span>
                      <strong>
                        {formatPct(openrouterHeadline.used_percent)} ·{' '}
                        {formatUsd(openrouterHeadline.total_usd)}
                      </strong>
                    </div>
                  </>
                ) : (
                  <div className={styles.usagePopoverMain}>
                    <span>{t('openrouter.spentMonth')}</span>
                    <strong>{openrouterPillText}</strong>
                  </div>
                )}
                {openrouterUsage.key ? (
                  <div className={styles.usagePopoverLine}>
                    <span>{t('openrouter.today')}</span>
                    <strong>{formatUsd(openrouterUsage.key.usage_daily)}</strong>
                  </div>
                ) : null}
                {openrouterUsage.daily_burn_usd !== null ? (
                  <div className={styles.usagePopoverLine}>
                    <span>{t('openrouter.perDay')}</span>
                    <strong>{formatUsd(openrouterUsage.daily_burn_usd)}</strong>
                  </div>
                ) : null}
                {openrouterUsage.days_left !== null ? (
                  <div className={styles.usagePopoverLine}>
                    <span>{t('openrouter.daysLeft')}</span>
                    <strong>
                      {t('openrouter.daysShort', {
                        n: Math.max(0, Math.round(openrouterUsage.days_left)),
                      })}
                    </strong>
                  </div>
                ) : null}
              </>
            ) : (
              <div className={styles.usagePopoverMain}>
                <span>{t('widget.statusLabel')}</span>
                <strong>
                  {openrouterUsage.status === 'no_key'
                    ? t('openrouter.noKey')
                    : t('widget.usageUnavailable')}
                </strong>
              </div>
            )}
          </div>
        </div>
      ) : null}
    </div>
  )
}
