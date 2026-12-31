import { useEffect, useRef, useState } from 'react'

import { usePolling } from '../../../../hooks/usePolling'
import { PLAN_DAYS, RESET_HOURS, ROUTES } from '../../../../lib/playbooks/catalog'
import {
  ageText,
  hoursText,
  spareWhy,
  usagePresetLabel,
  windowLabel,
} from '../../../../lib/playbooks/labels'
import {
  expiresOf,
  hasMainReading,
  hasReading,
  longWindow,
  lowProviders,
  mainLoad,
  presetUsage,
  providerLabel,
  quotaNow,
  resetOf,
  shownUsageSource,
  spareOf,
  usageKey,
  usageOf,
  usagePresetIds,
  windowRead,
  windowsOf,
} from '../../../../lib/playbooks/state'
import { usePlaybooks } from './context'
import { Select } from './fields'
import { ProviderMark } from './ProviderMark'
import styles from './UsageBar.module.css'

const AGE_REFRESH_MS = 60_000
const OLD_READING_MS = 30 * 60_000

const withCurrent = (list: number[], value: number | null) =>
  value === null || list.includes(value) ? list : [...list, value].sort((a, b) => a - b)

function Range({
  label,
  value,
  read,
  hot,
  onCommit,
}: {
  label: string
  value: number
  read: boolean
  hot: number
  onCommit: (value: number) => void
}) {
  const [draft, setDraft] = useState(value)
  const commit = () => {
    if (draft !== value) onCommit(draft)
  }
  return (
    <div className={styles.usageLine}>
      <span>{label}</span>
      <input
        type="range"
        min={0}
        max={100}
        step={1}
        value={draft}
        aria-label={label}
        onChange={(event) => setDraft(Number(event.target.value))}
        onPointerUp={commit}
        onKeyUp={commit}
      />
      <span className={draft >= hot ? `${styles.usageValue} ${styles.hot}` : styles.usageValue}>
        {read || draft !== value ? `${draft}%` : '—'}
      </span>
    </div>
  )
}

export function UsageBar({ onChange }: { onChange: () => void }) {
  const { s, t, select } = usePlaybooks()
  const [open, setOpen] = useState<string | null>(null)
  const rootRef = useRef<HTMLDivElement>(null)
  const q = quotaNow(s)
  const low = lowProviders(s)
  const [now, setNow] = useState(() => Date.now())
  const fromSkill = Object.values(s.usageSource).some((source) => source.from === 'skill')
  usePolling(() => setNow(Date.now()), AGE_REFRESH_MS, fromSkill)

  const ageOf = (provider: string) => {
    const source = shownUsageSource(s, provider)
    if (source?.from !== 'skill') return null
    const minutes = Math.max(1, Math.floor((now - source.observedAt) / 60_000))
    return { text: ageText(t, minutes), old: now - source.observedAt > OLD_READING_MS }
  }
  // Alethe does read a provider the skill saved, whatever the catalog says.
  const isRead = (provider: string) =>
    Boolean(s.catalog[provider]?.reader) || s.usageSource[provider]?.from === 'skill'

  useEffect(() => {
    if (!open) return
    const close = (event: PointerEvent) => {
      const target = event.target as Element | null
      if (rootRef.current?.contains(target)) return
      if (target?.closest('[data-alethe-dropdown-menu]')) return
      setOpen(null)
    }
    document.addEventListener('pointerdown', close)
    return () => document.removeEventListener('pointerdown', close)
  }, [open])

  const tone = (value: number) =>
    value >= q.criticalThreshold ? 'danger' : value >= q.criticalThreshold - 20 ? 'warn' : 'normal'
  const current = open && s.providers.includes(open) ? open : null
  const def = current ? s.catalog[current] : null
  const spare = current ? spareOf(s, current) : null
  const age = current ? ageOf(current) : null
  const source = current ? shownUsageSource(s, current) : null
  const reason = source?.from === 'none' ? source.reason : null
  const noReadingNote =
    reason === 'off'
      ? t('playbooks.noReadingOffNote')
      : reason === 'reset'
        ? t('playbooks.noReadingResetNote')
        : t('playbooks.noReadingNote')
  const set = (key: string, value: number | null) => {
    if (!current) return
    s.usage[current][key] = value
    onChange()
  }

  return (
    <div ref={rootRef} className={styles.usage}>
      {s.providers.map((id) => {
        const load = mainLoad(s, id)
        const known = hasMainReading(s, id)
        const reader = isRead(id)
        const age = known ? ageOf(id) : null
        const detail = windowsOf(s, id)
          .filter((w) => w.main && windowRead(s, id, w.key))
          .map((w) => `${windowLabel(t, w)} ${usageOf(s, id, w.key)}%`)
          .join(', ')
        const provider = providerLabel(s, id)
        const title = !known
          ? t('playbooks.noReadingTitle', { provider })
          : age
            ? t('playbooks.skillPillTitle', { provider, detail, age: age.text })
            : reader
              ? t('playbooks.usagePillTitle', { provider, detail })
              : t('playbooks.usageSimulatedTitle', { provider, detail })
        return (
          <button
            key={id}
            type="button"
            className={
              reader && known && !age?.old
                ? styles.usagePill
                : `${styles.usagePill} ${styles.unread}`
            }
            data-tone={tone(load)}
            title={title}
            aria-label={title}
            aria-pressed={open === id}
            onClick={() => setOpen(open === id ? null : id)}
          >
            <ProviderMark id={id} size={13} />
            {known ? (
              <span>
                {load}%{age?.old ? <span className={styles.age}> · {age.text}</span> : null}
              </span>
            ) : (
              <span className={styles.noReading}>{t('playbooks.noReading')}</span>
            )}
            {spareOf(s, id) ? (
              <span className={styles.dot} data-tone="on" />
            ) : low.includes(id) ? (
              <span className={styles.dot} data-tone="danger" />
            ) : null}
          </button>
        )
      })}
      {Object.entries(s.routes).map(([rid, route]) => {
        const label = ROUTES[rid]?.label ?? rid
        const title = route.running
          ? t('playbooks.routeRunning', { route: label, port: String(route.port ?? '') })
          : t('playbooks.routeStopped', { route: label })
        return (
          <button
            key={rid}
            type="button"
            className={`${styles.usagePill} ${styles.routePill}`}
            title={title}
            aria-label={title}
            onClick={() => select(`route:${rid}`)}
          >
            <ProviderMark id={rid} size={13} />
            {route.running ? t('playbooks.on') : t('playbooks.off')}
          </button>
        )
      })}
      {current && def ? (
        <div className={styles.popover} role="dialog" aria-label={t('playbooks.usageTitle')}>
          <div className={styles.popoverTitle}>
            {t('playbooks.usageTitle')}
            <span className={styles.tabs}>
              {s.providers.map((id) => (
                <button
                  key={id}
                  type="button"
                  aria-label={providerLabel(s, id)}
                  aria-pressed={id === current}
                  onClick={() => setOpen(id)}
                >
                  <ProviderMark id={id} size={13} />
                </button>
              ))}
            </span>
          </div>
          <div className={styles.presets}>
            {usagePresetIds(s).map((key) => (
              <button
                key={key}
                type="button"
                aria-pressed={key === usageKey(s)}
                onClick={() => {
                  s.usage = presetUsage(s, key)
                  onChange()
                }}
              >
                {usagePresetLabel(t, key)}
              </button>
            ))}
          </div>
          <div className={styles.popoverProvider}>
            <ProviderMark id={current} size={13} />
            {def.label}
            {low.includes(current) ? (
              <span className={styles.state} data-tone="danger">
                {t('playbooks.stateLow')}
              </span>
            ) : spare ? (
              <span className={styles.state} data-tone="on">
                {t('playbooks.stateSpare')}
              </span>
            ) : null}
          </div>
          {!hasReading(s, current) ? (
            <p className={styles.unreadNote}>{noReadingNote}</p>
          ) : !isRead(current) ? (
            <p className={styles.unreadNote}>{t('playbooks.unreadNote')}</p>
          ) : null}
          {age ? (
            <p className={styles.origin}>{t('playbooks.skillRead', { age: age.text })}</p>
          ) : null}
          {windowsOf(s, current).map((w) => (
            <Range
              key={`${current}:${w.key}:${usageOf(s, current, w.key)}`}
              label={windowLabel(t, w)}
              value={usageOf(s, current, w.key)}
              read={windowRead(s, current, w.key)}
              hot={q.criticalThreshold}
              onCommit={(value) => set(w.key, value)}
            />
          ))}
          {longWindow(s, current) && hasReading(s, current) ? (
            <>
              <div className={styles.usageMeta}>
                <span>{t('playbooks.resets')}</span>
                <Select
                  value={String(resetOf(s, current) ?? 168)}
                  ariaLabel={t('playbooks.resets')}
                  options={withCurrent(RESET_HOURS, resetOf(s, current) ?? 168).map((hours) => ({
                    value: String(hours),
                    label: t('playbooks.inTime', { time: hoursText(t, hours) }),
                  }))}
                  onChange={(value) => set('reset', Number(value))}
                />
              </div>
              <div className={styles.usageMeta}>
                <span>{t('playbooks.plan')}</span>
                <Select
                  value={expiresOf(s, current) === null ? 'renews' : String(expiresOf(s, current))}
                  ariaLabel={t('playbooks.plan')}
                  options={[
                    { value: 'renews', label: t('playbooks.renews') },
                    ...withCurrent(PLAN_DAYS, expiresOf(s, current)).map((days) => ({
                      value: String(days),
                      label: t('playbooks.endsIn', { time: hoursText(t, days * 24) }),
                    })),
                  ]}
                  onChange={(value) => set('expires', value === 'renews' ? null : Number(value))}
                />
              </div>
            </>
          ) : null}
          {spare ? (
            <p className={styles.why}>
              {t('playbooks.spareLine', { why: spareWhy(t, spare), percent: spare.left })}
            </p>
          ) : null}
          <p className={styles.foot}>
            {t('playbooks.usageFoot', {
              low: q.criticalThreshold,
              stop: q.stopAt,
              spare: q.spareMinLeft,
              hours: q.spareWithinHours,
            })}
          </p>
        </div>
      ) : null}
    </div>
  )
}
