import { Clock, RefreshCw, Route } from 'lucide-react'
import { type ReactNode, useState } from 'react'

import { useT } from '../../lib/i18n'
import { USAGE_PROVIDERS, type UsageProviderDef } from '../../lib/usage/usageProviders'
import { useProjectsStore } from '../../stores/projectsStore'
import { AntigravityIcon, ClaudeIcon, CodexIcon, KimiIcon } from '../icons/AgentIcons'
import { OpenCodeUsageIcon } from './OpenCodeUsageIcon'
import {
  meterColor,
  pctNum,
  refreshAntigravity,
  refreshClaude,
  refreshCodex,
  refreshKimi,
  refreshOpenCode,
  refreshOpenRouter,
} from './usageCard.helpers'
import usageCardStyles from './UsageCard.module.css'
import styles from './UsageStrip.module.css'

const PROVIDER_CARD: Record<
  UsageProviderDef['id'],
  { name: string; badgeClass: string; icon: ReactNode; refresh: () => Promise<void> }
> = {
  claude: {
    name: 'claude code',
    badgeClass: styles.badgeClaude,
    icon: <ClaudeIcon size={16} />,
    refresh: refreshClaude,
  },
  codex: {
    name: 'codex',
    badgeClass: styles.badgeCodex,
    icon: <CodexIcon size={16} />,
    refresh: refreshCodex,
  },
  antigravity: {
    name: 'antigravity',
    badgeClass: styles.badgeAntigravity,
    icon: <AntigravityIcon size={16} />,
    refresh: refreshAntigravity,
  },
  kimi: {
    name: 'kimi code',
    badgeClass: styles.badgeKimi,
    icon: <KimiIcon size={16} />,
    refresh: refreshKimi,
  },
  opencode: {
    name: 'opencode',
    badgeClass: styles.badgeOpenCode,
    icon: <OpenCodeUsageIcon size={16} />,
    refresh: refreshOpenCode,
  },
  openrouter: {
    name: 'openrouter',
    badgeClass: styles.badgeOpenRouter,
    icon: <Route size={16} />,
    refresh: refreshOpenRouter,
  },
}

/** Stands in for a provider whose usage reading is off: says so and offers to turn it on. */
export function UsageOffCard({ providerId }: { providerId: UsageProviderDef['id'] }) {
  const t = useT()
  const provider = USAGE_PROVIDERS.find((entry) => entry.id === providerId)!
  const card = PROVIDER_CARD[providerId]

  const turnOn = () => {
    const { preferences, setPreferences } = useProjectsStore.getState()
    setPreferences({ usageAccess: { ...preferences.usageAccess, [providerId]: true } })
    void card.refresh()
  }

  return (
    <div className={usageCardStyles.usageCard}>
      <div className={usageCardStyles.cardHead}>
        <div className={`${usageCardStyles.badge} ${card.badgeClass}`}>{card.icon}</div>
        <span className={usageCardStyles.name}>{card.name}</span>
      </div>
      <div className={styles.usageEmpty}>
        <span className={styles.usageEmptyTitle}>{t('widget.usageOff')}</span>
        <span className={styles.usageEmptyHint}>
          {t(provider.credential === 'key' ? 'widget.usageOffKeyHint' : 'widget.usageOffHint', {
            provider: provider.label,
            vendor: provider.vendor,
          })}
        </span>
        <button type="button" className={styles.usageEmptyAction} onClick={turnOn}>
          {t('widget.turnOnUsage')}
        </button>
      </div>
    </div>
  )
}

export function CardHead({
  badgeClass,
  icon,
  name,
  plan,
  accent,
  hasData,
  onRefresh,
}: {
  badgeClass: string
  icon: ReactNode
  name: string
  plan?: string
  accent: string
  hasData: boolean
  onRefresh: () => Promise<void>
}) {
  const t = useT()
  const [refreshing, setRefreshing] = useState(false)
  const handle = async () => {
    setRefreshing(true)
    try {
      await onRefresh()
    } finally {
      setRefreshing(false)
    }
  }
  return (
    <div className={usageCardStyles.cardHead}>
      <div className={`${usageCardStyles.badge} ${badgeClass}`}>{icon}</div>
      <span className={usageCardStyles.name}>{name}</span>
      {plan && <span className={usageCardStyles.plan}>{plan}</span>}
      <div className={usageCardStyles.headRight}>
        {hasData && (
          <span className={usageCardStyles.live}>
            <span className={usageCardStyles.liveDot} style={{ background: accent }} />
            {t('widget.live')}
          </span>
        )}
        <button
          type="button"
          className={usageCardStyles.iconBtn}
          onClick={handle}
          disabled={refreshing}
          title={hasData ? t('widget.refreshUsage') : t('widget.tryAgain')}
        >
          <RefreshCw size={12} className={refreshing ? usageCardStyles.iconBtnSpin : undefined} />
        </button>
      </div>
    </div>
  )
}

export function Hero({
  percent,
  reset,
  sub,
  critical,
}: {
  percent: number
  reset: string
  sub: ReactNode
  critical?: boolean
}) {
  return (
    <>
      <div className={usageCardStyles.hero}>
        <div className={usageCardStyles.heroNumWrap}>
          <span className={usageCardStyles.heroNum}>{pctNum(percent)}</span>
          <span className={usageCardStyles.heroDen}>%</span>
        </div>
        <span className={usageCardStyles.timechip}>
          <Clock size={11} />
          <b>{reset}</b>
        </span>
      </div>
      <div className={`${usageCardStyles.heroSub} ${critical ? usageCardStyles.heroSubCrit : ''}`}>
        {sub}
      </div>
    </>
  )
}

export function Meter({
  label,
  reset,
  value,
  util,
  base,
}: {
  label: string
  reset?: string
  value: string
  util: number
  base: string
}) {
  const color = meterColor(util, base)
  const pulse = util >= 80
  return (
    <div className={styles.meter}>
      <div className={styles.meterRow}>
        <span className={styles.meterLabel}>
          {label}
          {reset && <span className={styles.meterReset}>{reset}</span>}
        </span>
        <span className={styles.meterValue}>{value}</span>
      </div>
      <div className={styles.meterBar}>
        <div
          className={`${styles.meterFill} ${pulse ? styles.meterFillPulse : ''}`}
          style={{ width: `${Math.min(util, 100)}%`, background: color }}
        />
      </div>
    </div>
  )
}

export function CardFoot({
  accent,
  left,
  right,
}: {
  accent: string
  left: ReactNode
  right: ReactNode
}) {
  return (
    <div className={usageCardStyles.cardFoot}>
      <span className={usageCardStyles.cardFootLeft}>
        <span className={usageCardStyles.cardFootDot} style={{ background: accent }} />
        {left}
      </span>
      <span className={usageCardStyles.cardFootRight}>{right}</span>
    </div>
  )
}

export function StatCell({ label, value, crit }: { label: string; value: string; crit?: boolean }) {
  return (
    <div className={styles.statCell}>
      <span className={styles.statLabel}>{label}</span>
      <span className={`${styles.statValue} ${crit ? styles.statValueCrit : ''}`}>{value}</span>
    </div>
  )
}
