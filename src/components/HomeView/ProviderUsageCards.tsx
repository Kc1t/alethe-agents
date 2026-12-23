import { useT } from '../../lib/i18n'
import {
  type AntigravityUsage,
  type ClaudeUsage,
  codexHeadlineWindow,
  type CodexUsage,
  hasCodexWindow,
} from '../../lib/tauri'
import { getCachedKimiUsage } from '../../lib/usage/kimiUsageCache'
import { getCachedOpenCodeUsage } from '../../lib/usage/opencodeUsageCache'
import { useUiStore } from '../../stores/uiStore'
import { AntigravityIcon, ClaudeIcon, CodexIcon, KimiIcon } from '../icons/AgentIcons'
import { OpenCodeUsageIcon } from './OpenCodeUsageIcon'
import { opencodeWindowLabel } from './opencodeUsageLabel'
import { CardFoot, CardHead, Hero, Meter, StatCell } from './UsageCard'
import {
  formatResetMs,
  formatResetTime,
  pctNum,
  refreshAntigravity,
  refreshClaude,
  refreshCodex,
} from './usageCard.helpers'
import usageCardStyles from './UsageCard.module.css'
import styles from './UsageStrip.module.css'

export function ClaudeCard({ usage }: { usage: ClaudeUsage | null }) {
  const t = useT()
  const usageError = useUiStore((s) => s.claudeUsageError)
  const accent = 'var(--agent-claude)'

  const head = (
    <CardHead
      badgeClass={styles.badgeClaude}
      icon={<ClaudeIcon size={16} />}
      name="claude code"
      plan={usage ? 'max · 5x' : undefined}
      accent={accent}
      // A reading kept from before a failed refresh is not live.
      hasData={!!usage && !usageError}
      onRefresh={refreshClaude}
    />
  )

  if (!usage) {
    const unavailable = usageError === 'unavailable'
    return (
      <div className={usageCardStyles.usageCard}>
        {head}
        <div className={styles.usageEmpty}>
          <span className={styles.usageEmptyTitle}>
            {unavailable ? t('widget.usageUnavailable') : t('widget.noTokenConfigured')}
          </span>
          <span className={styles.usageEmptyHint}>
            {unavailable ? t('widget.usageUnavailableHint') : t('widget.connectToSeeUsage')}
          </span>
        </div>
      </div>
    )
  }

  const modelLimits = usage.model_limits ?? []
  const maxUtil = Math.max(
    usage.five_hour.utilization,
    usage.seven_day.utilization,
    usage.seven_day_opus.utilization,
    ...modelLimits.map((limit) => limit.utilization),
  )

  return (
    <div className={usageCardStyles.usageCard}>
      {head}
      <Hero
        percent={usage.five_hour.utilization}
        reset={formatResetTime(usage.five_hour.resets_at)}
        critical={usage.five_hour.utilization >= 80}
        sub={
          <>
            {t('widget.usage5h')} ·{' '}
            <b>
              {t('widget.week')} {pctNum(usage.seven_day.utilization)}%
            </b>
          </>
        }
      />
      <div className={styles.cardBody}>
        <div className={styles.meterList}>
          <Meter
            label="5h"
            value={`${pctNum(usage.five_hour.utilization)}%`}
            util={usage.five_hour.utilization}
            base={accent}
          />
          <Meter
            label={t('widget.week')}
            value={`${pctNum(usage.seven_day.utilization)}%`}
            util={usage.seven_day.utilization}
            base={accent}
          />
          <Meter
            label="opus"
            value={`${pctNum(usage.seven_day_opus.utilization)}%`}
            util={usage.seven_day_opus.utilization}
            base={accent}
          />
          {modelLimits.map((limit) => (
            <Meter
              key={limit.model}
              label={limit.model.toLowerCase()}
              value={`${pctNum(limit.utilization)}%`}
              util={limit.utilization}
              base={accent}
            />
          ))}
        </div>
        <div className={styles.statGrid}>
          <StatCell
            label={t('widget.resetLabel', { w: '5h' })}
            value={formatResetTime(usage.five_hour.resets_at)}
          />
          <StatCell
            label={t('widget.resetLabel', { w: t('widget.week') })}
            value={formatResetTime(usage.seven_day.resets_at)}
          />
          <StatCell
            label={t('widget.resetLabel', { w: 'opus' })}
            value={formatResetTime(usage.seven_day_opus.resets_at)}
          />
          <StatCell
            label={t('widget.peakLabel')}
            value={`${pctNum(maxUtil)}%`}
            crit={maxUtil >= 80}
          />
        </div>
      </div>
      <CardFoot
        accent={accent}
        left={[
          '5h',
          t('widget.week'),
          'opus',
          ...modelLimits.map((l) => l.model.toLowerCase()),
        ].join(' · ')}
        right={t('widget.peak', { v: `${pctNum(maxUtil)}%` })}
      />
    </div>
  )
}

export function CodexCard({
  usage,
  showResetCreditAction,
}: {
  usage: CodexUsage | null
  showResetCreditAction: boolean
}) {
  const t = useT()
  const openModal = useUiStore((s) => s.openModal_)
  const accent = 'var(--agent-codex)'

  const head = (
    <CardHead
      badgeClass={styles.badgeCodex}
      icon={<CodexIcon size={16} />}
      name="codex"
      plan={usage?.plan || undefined}
      accent={accent}
      hasData={!!usage}
      onRefresh={refreshCodex}
    />
  )

  if (!usage) {
    return (
      <div className={usageCardStyles.usageCard}>
        {head}
        <div className={styles.usageEmpty}>
          <span className={styles.usageEmptyTitle}>{t('widget.codexNotSignedIn')}</span>
          <span className={styles.usageEmptyHint}>{t('widget.codexSignInHint')}</span>
        </div>
      </div>
    )
  }

  const maxUtil = Math.max(usage.primary.used_percent, usage.secondary.used_percent)
  const has5h = hasCodexWindow(usage.primary)
  const headline = codexHeadlineWindow(usage)

  return (
    <div className={usageCardStyles.usageCard}>
      {head}
      <Hero
        percent={headline.used_percent}
        reset={formatResetMs(headline.resets_at_ms)}
        critical={usage.rate_limited || headline.used_percent >= 80}
        sub={
          usage.rate_limited ? (
            t('widget.limitReached')
          ) : has5h ? (
            <>
              {t('widget.usage5h')} ·{' '}
              <b>
                {t('widget.week')} {pctNum(usage.secondary.used_percent)}%
              </b>
            </>
          ) : (
            t('widget.week')
          )
        }
      />
      <div className={styles.cardBody}>
        <div className={styles.meterList}>
          {has5h ? (
            <Meter
              label="5h"
              value={`${pctNum(usage.primary.used_percent)}%`}
              util={usage.primary.used_percent}
              base={accent}
            />
          ) : null}
          <Meter
            label={t('widget.week')}
            value={`${pctNum(usage.secondary.used_percent)}%`}
            util={usage.secondary.used_percent}
            base={accent}
          />
        </div>
        <div className={styles.statGrid}>
          {has5h ? (
            <StatCell
              label={t('widget.resetLabel', { w: '5h' })}
              value={formatResetMs(usage.primary.resets_at_ms)}
            />
          ) : null}
          <StatCell
            label={t('widget.resetLabel', { w: t('widget.week') })}
            value={formatResetMs(usage.secondary.resets_at_ms)}
          />
          <StatCell
            label={t('widget.statusLabel')}
            value={usage.rate_limited ? t('widget.statusLimited') : t('widget.statusOk')}
            crit={usage.rate_limited}
          />
        </div>
        {showResetCreditAction && usage.reset_credits > 0 ? (
          <div className={styles.resetCreditBox}>
            <span className={styles.resetCreditTitle}>{t('widget.resetCreditHeading')}</span>
            <button
              type="button"
              className={styles.resetCreditButton}
              onClick={() => openModal('resetCredit')}
            >
              {t('widget.resetCredits', { n: usage.reset_credits })}
            </button>
          </div>
        ) : null}
      </div>
      <CardFoot
        accent={accent}
        left={has5h ? `5h · ${t('widget.week')}` : t('widget.week')}
        right={t('widget.peak', { v: `${pctNum(maxUtil)}%` })}
      />
    </div>
  )
}

export function AntigravityCard({ usage }: { usage: AntigravityUsage | null }) {
  const t = useT()
  const accent = 'var(--agent-antigravity)'

  const hasData = usage?.status === 'ready' && usage.buckets.length > 0
  const head = (
    <CardHead
      badgeClass={styles.badgeAntigravity}
      icon={<AntigravityIcon size={16} />}
      name="antigravity"
      plan={hasData ? `${usage.buckets.length} ${t('widget.quotaBucketsShort')}` : undefined}
      accent={accent}
      hasData={hasData}
      onRefresh={refreshAntigravity}
    />
  )

  if (!usage || !hasData) {
    const emptyTitle =
      usage?.status === 'no_cli'
        ? t('widget.antigravityNotInstalled')
        : usage?.status === 'no_auth'
          ? t('widget.antigravityNotSignedIn')
          : t('widget.usageUnavailable')
    return (
      <div className={usageCardStyles.usageCard}>
        {head}
        <div className={styles.usageEmpty}>
          <span className={styles.usageEmptyTitle}>{emptyTitle}</span>
          <span className={styles.usageEmptyHint}>{t('widget.antigravityUsageHint')}</span>
        </div>
      </div>
    )
  }

  const primary = usage.buckets[0]
  return (
    <div className={usageCardStyles.usageCard}>
      {head}
      <Hero
        percent={usage.used_percent}
        reset={formatResetTime(primary.resets_at)}
        critical={usage.rate_limited || usage.used_percent >= 80}
        sub={
          usage.rate_limited
            ? t('widget.limitReached')
            : t('widget.mostUsedBucket', { name: primary.label })
        }
      />
      <div className={styles.cardBody}>
        <div className={styles.meterList}>
          {usage.buckets.map((bucket) => (
            <Meter
              key={`${bucket.label}:${bucket.resets_at}`}
              label={bucket.label}
              reset={formatResetTime(bucket.resets_at)}
              value={`${pctNum(bucket.used_percent)}%`}
              util={bucket.used_percent}
              base={accent}
            />
          ))}
        </div>
        <div className={styles.statGrid}>
          <StatCell
            label={t('widget.statusLabel')}
            value={usage.rate_limited ? t('widget.statusLimited') : t('widget.statusOk')}
            crit={usage.rate_limited}
          />
          <StatCell
            label={t('widget.remainingLabel')}
            value={`${pctNum(primary.remaining_percent)}%`}
            crit={primary.remaining_percent <= 1}
          />
          <StatCell
            label={t('widget.modelsLabel')}
            value={String(usage.buckets.reduce((sum, bucket) => sum + bucket.models.length, 0))}
          />
          <StatCell
            label={t('widget.peakLabel')}
            value={`${pctNum(usage.used_percent)}%`}
            crit={usage.used_percent >= 80}
          />
        </div>
      </div>
      <CardFoot
        accent={accent}
        left={usage.buckets.map((bucket) => bucket.label).join(' · ')}
        right={t('widget.quotaBuckets', { n: usage.buckets.length })}
      />
    </div>
  )
}

export function KimiCard() {
  const t = useT()
  const usage = useUiStore((s) => s.kimiUsage)
  const setUsage = useUiStore((s) => s.setKimiUsage)
  const accent = 'var(--agent-kimi)'
  const ready = usage?.status === 'ready' && usage.windows.length > 0
  const label = (key: string) =>
    key === 'limit_5h'
      ? '5h'
      : key === 'limit_7d'
        ? t('widget.week')
        : key === 'limit_month_code'
          ? t('widget.kimiMonthlyCode')
          : t('widget.kimiMonthlyTotal')
  const refresh = async () => {
    try {
      setUsage(await getCachedKimiUsage(true))
    } catch {
      setUsage(null)
    }
  }
  return (
    <div className={usageCardStyles.usageCard}>
      <CardHead
        badgeClass={styles.badgeKimi}
        icon={<KimiIcon size={16} />}
        name="Kimi Code"
        accent={accent}
        hasData={ready}
        onRefresh={refresh}
      />
      {ready ? (
        <>
          <Hero
            percent={usage.windows[0].used_percent}
            reset={formatResetTime(usage.windows[0].resets_at)}
            critical={usage.windows[0].used_percent >= 80}
            sub={label(usage.windows[0].label)}
          />
          <div className={styles.cardBody}>
            <div className={styles.meterList}>
              {usage.windows.map((window) => (
                <Meter
                  key={window.label}
                  label={label(window.label)}
                  reset={formatResetTime(window.resets_at)}
                  value={`${pctNum(window.used_percent)}%`}
                  util={window.used_percent}
                  base={accent}
                />
              ))}
            </div>
          </div>
          <CardFoot
            accent={accent}
            left={t('widget.live')}
            right={t('widget.peak', {
              v: `${pctNum(Math.max(...usage.windows.map((w) => w.used_percent)))}%`,
            })}
          />
        </>
      ) : (
        <div className={styles.usageEmpty}>
          <span className={styles.usageEmptyTitle}>
            {usage?.status === 'no_auth'
              ? t('widget.kimiNotSignedIn')
              : t('widget.usageUnavailable')}
          </span>
          <span className={styles.usageEmptyHint}>{t('widget.kimiUsageHint')}</span>
        </div>
      )}
    </div>
  )
}

export function OpenCodeCard() {
  const t = useT()
  const usage = useUiStore((s) => s.opencodeUsage)
  const setUsage = useUiStore((s) => s.setOpenCodeUsage)
  const accent = 'var(--agent-opencode)'
  const ready = usage?.status === 'ready' && usage.windows.length > 0
  const refresh = async () => {
    try {
      setUsage(await getCachedOpenCodeUsage(true))
    } catch {
      setUsage(null)
    }
  }
  return (
    <div className={usageCardStyles.usageCard}>
      <CardHead
        badgeClass={styles.badgeOpenCode}
        icon={<OpenCodeUsageIcon size={16} />}
        name="OpenCode Go"
        accent={accent}
        hasData={ready}
        onRefresh={refresh}
      />
      {ready ? (
        <>
          <Hero
            percent={usage.windows[0].limited ? 100 : usage.windows[0].used_percent}
            reset={formatResetTime(usage.windows[0].resets_at)}
            critical={usage.windows[0].limited || usage.windows[0].used_percent >= 80}
            sub={opencodeWindowLabel(t, usage.windows[0].label)}
          />
          <div className={styles.cardBody}>
            <div className={styles.meterList}>
              {usage.windows.map((window) => (
                <Meter
                  key={window.label}
                  label={opencodeWindowLabel(t, window.label)}
                  reset={formatResetTime(window.resets_at)}
                  value={`${pctNum(window.limited ? 100 : window.used_percent)}%`}
                  util={window.limited ? 100 : window.used_percent}
                  base={accent}
                />
              ))}
            </div>
          </div>
          <CardFoot
            accent={accent}
            left={usage.workspace ?? t('widget.live')}
            right={t('widget.peak', {
              v: `${pctNum(Math.max(...usage.windows.map((w) => w.used_percent)))}%`,
            })}
          />
        </>
      ) : (
        <div className={styles.usageEmpty}>
          <span className={styles.usageEmptyTitle}>
            {usage?.status === 'no_auth'
              ? t('widget.opencodeNotSignedIn')
              : usage?.status === 'no_go'
                ? t('widget.opencodeNoGo')
                : usage?.status === 'not_installed'
                  ? t('widget.opencodeNotInstalled')
                  : t('widget.usageUnavailable')}
          </span>
          {usage?.status === 'no_go' ? null : (
            <span className={styles.usageEmptyHint}>{t('widget.opencodeUsageHint')}</span>
          )}
        </div>
      )}
    </div>
  )
}
