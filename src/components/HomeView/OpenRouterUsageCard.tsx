import { KeyRound, Route } from 'lucide-react'
import { useState } from 'react'

import { useT } from '../../lib/i18n'
import type { MessageKey } from '../../lib/i18n/messages/en'
import {
  deleteOpenRouterManagementKey,
  type OpenRouterUsage,
  setOpenRouterManagementKey,
} from '../../lib/tauri'
import { formatUsd } from '../../lib/usage/openrouterAlerts'
import { CardFoot, CardHead, Hero, Meter, StatCell } from './UsageCard'
import { formatResetTime, refreshOpenRouter } from './usageCard.helpers'
import usageCardStyles from './UsageCard.module.css'
import styles from './UsageStrip.module.css'

const OPENROUTER_KEY_ERRORS: Record<string, MessageKey> = {
  openrouter_not_management_key: 'openrouter.keyErrorNotManagement',
  openrouter_key_rejected: 'openrouter.keyErrorRejected',
  openrouter_network: 'openrouter.keyErrorNetwork',
  voice_key_invalid_format: 'openrouter.keyErrorFormat',
}

/** Adds, replaces or removes the management key that unlocks the account balance and activity. */
function ManagementKeyForm({ hasKey, onDone }: { hasKey: boolean; onDone?: () => void }) {
  const t = useT()
  const [value, setValue] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<MessageKey | null>(null)

  const run = async (work: () => Promise<void>) => {
    setBusy(true)
    setError(null)
    try {
      await work()
      setValue('')
      await refreshOpenRouter()
      onDone?.()
    } catch (reason) {
      setError(OPENROUTER_KEY_ERRORS[String(reason)] ?? 'openrouter.keyErrorOther')
    } finally {
      setBusy(false)
    }
  }

  return (
    <form
      className={styles.orKeyForm}
      onSubmit={(event) => {
        event.preventDefault()
        if (value.trim()) void run(() => setOpenRouterManagementKey(value))
      }}
    >
      <span className={styles.resetCreditTitle}>
        {hasKey ? t('openrouter.keyReplaceTitle') : t('openrouter.keyAddTitle')}
      </span>
      <span className={styles.orKeyHint}>{t('openrouter.keyHint')}</span>
      <div className={styles.orKeyRow}>
        <input
          type="password"
          className={styles.orKeyInput}
          value={value}
          onChange={(event) => setValue(event.target.value)}
          placeholder="sk-or-v1-…"
          autoComplete="off"
          spellCheck={false}
          aria-label={t('openrouter.keyAddTitle')}
          disabled={busy}
        />
        <button type="submit" className={styles.resetCreditButton} disabled={busy || !value.trim()}>
          {t('openrouter.keySave')}
        </button>
        {hasKey ? (
          <button
            type="button"
            className={styles.resetCreditButton}
            disabled={busy}
            onClick={() => void run(deleteOpenRouterManagementKey)}
          >
            {t('openrouter.keyRemove')}
          </button>
        ) : null}
      </div>
      {error ? <span className={styles.orKeyError}>{t(error)}</span> : null}
    </form>
  )
}

export function OpenRouterCard({ usage }: { usage: OpenRouterUsage | null }) {
  const t = useT()
  const [managing, setManaging] = useState(false)
  const accent = 'var(--accent)'
  const ready = usage?.status === 'ready'
  const headline = ready ? usage.headline : null

  const head = (
    <CardHead
      badgeClass={styles.badgeOpenRouter}
      icon={<Route size={16} />}
      name="openrouter"
      plan={
        headline
          ? t(`openrouter.source.${headline.source}`)
          : usage?.key?.is_free_tier
            ? t('openrouter.freeTier')
            : undefined
      }
      accent={accent}
      hasData={ready}
      onRefresh={refreshOpenRouter}
    />
  )

  if (!usage || !ready) {
    const title =
      usage?.status === 'no_key'
        ? t('openrouter.noKey')
        : usage?.key_error === 'auth' || usage?.management_error === 'auth'
          ? t('openrouter.keyRejected')
          : t('widget.usageUnavailable')
    return (
      <div className={usageCardStyles.usageCard}>
        {head}
        <div className={styles.usageEmpty}>
          <span className={styles.usageEmptyTitle}>{title}</span>
          <span className={styles.usageEmptyHint}>{t('openrouter.noKeyHint')}</span>
        </div>
        {usage ? <ManagementKeyForm hasKey={usage.has_management_key} /> : null}
      </div>
    )
  }

  const { account, key, budget, activity } = usage
  const days = usage.days_left
  const lowDays = days !== null && days <= 3
  const spentWeek = activity?.spend_7d ?? key?.usage_weekly ?? null
  const spentMonth = key?.usage_monthly ?? null
  const topModels = activity?.top_models.slice(0, 3) ?? []
  const sources = [
    account ? t('openrouter.source.account') : null,
    key?.limit ? t('openrouter.source.key') : null,
    budget ? t('openrouter.source.budget') : null,
  ].filter(Boolean)

  return (
    <div className={usageCardStyles.usageCard}>
      {head}
      {headline ? (
        <Hero
          percent={headline.used_percent}
          reset={
            days !== null ? t('openrouter.daysShort', { n: Math.max(0, Math.round(days)) }) : '—'
          }
          critical={headline.used_percent >= 80 || lowDays}
          sub={
            <>
              {t('openrouter.usedOf', { total: formatUsd(headline.total_usd) })} ·{' '}
              <b>{t('openrouter.left', { v: formatUsd(headline.remaining_usd) })}</b>
            </>
          }
        />
      ) : (
        <>
          <div className={usageCardStyles.hero}>
            <div className={usageCardStyles.heroNumWrap}>
              <span className={usageCardStyles.heroNum}>
                {formatUsd(spentMonth ?? spentWeek ?? 0)}
              </span>
            </div>
          </div>
          <div className={usageCardStyles.heroSub}>
            {spentMonth !== null ? t('openrouter.spentMonth') : t('openrouter.spentWeek')} ·{' '}
            <b>{t('openrouter.noCap')}</b>
          </div>
        </>
      )}
      <div className={styles.cardBody}>
        <div className={styles.meterList}>
          {account ? (
            <Meter
              label={t('openrouter.source.account')}
              value={`${formatUsd(account.total_usage)} / ${formatUsd(account.total_credits)}`}
              util={account.used_percent}
              base={accent}
            />
          ) : null}
          {key && key.limit ? (
            <Meter
              label={t('openrouter.source.key')}
              reset={key.limit_reset ?? undefined}
              value={`${formatUsd(key.limit - (key.limit_remaining ?? 0))} / ${formatUsd(key.limit)}`}
              util={((key.limit - (key.limit_remaining ?? 0)) / key.limit) * 100}
              base={accent}
            />
          ) : null}
          {budget && budget.limit_usd > 0 ? (
            <Meter
              label={t('openrouter.source.budget')}
              reset={budget.resets_at ? formatResetTime(budget.resets_at) : undefined}
              value={`${formatUsd(budget.spend_usd)} / ${formatUsd(budget.limit_usd)}`}
              util={(budget.spend_usd / budget.limit_usd) * 100}
              base={accent}
            />
          ) : null}
          {topModels.map((model) => (
            <Meter
              key={model.model}
              label={model.model.split('/').pop() ?? model.model}
              value={formatUsd(model.usage)}
              util={
                activity && activity.spend_30d > 0 ? (model.usage / activity.spend_30d) * 100 : 0
              }
              base="var(--fg-faint)"
            />
          ))}
        </div>
        <div className={styles.statGrid}>
          <StatCell label={t('openrouter.today')} value={key ? formatUsd(key.usage_daily) : '—'} />
          <StatCell
            label={t('openrouter.last7d')}
            value={spentWeek !== null ? formatUsd(spentWeek) : '—'}
          />
          <StatCell
            label={activity ? t('openrouter.last30d') : t('openrouter.month')}
            value={
              activity
                ? formatUsd(activity.spend_30d)
                : spentMonth !== null
                  ? formatUsd(spentMonth)
                  : '—'
            }
          />
          <StatCell
            label={t('openrouter.perDay')}
            value={usage.daily_burn_usd !== null ? formatUsd(usage.daily_burn_usd) : '—'}
          />
          <StatCell
            label={t('openrouter.daysLeft')}
            value={
              days !== null ? t('openrouter.daysShort', { n: Math.max(0, Math.round(days)) }) : '—'
            }
            crit={lowDays}
          />
          <StatCell
            label={t('openrouter.requests30d')}
            value={activity ? String(activity.requests_30d) : '—'}
          />
        </div>
        {!usage.has_management_key || managing ? (
          <ManagementKeyForm hasKey={usage.has_management_key} onDone={() => setManaging(false)} />
        ) : null}
      </div>
      <CardFoot
        accent={accent}
        left={sources.length > 0 ? sources.join(' · ') : t('openrouter.source.key')}
        right={
          usage.has_management_key ? (
            <button
              type="button"
              className={styles.orKeyToggle}
              onClick={() => setManaging((open) => !open)}
              aria-expanded={managing}
            >
              <KeyRound size={11} />
              {t('openrouter.keyManage')}
            </button>
          ) : (
            t('openrouter.keyMissingShort')
          )
        }
      />
    </div>
  )
}
