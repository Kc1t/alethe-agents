import { X } from 'lucide-react'

import { TIER_NAMES } from '../../../../lib/playbooks/catalog'
import { allLowOptions, tierLabel } from '../../../../lib/playbooks/labels'
import { type Phase, profileNow, quotaNow, type QuotaRule } from '../../../../lib/playbooks/state'
import { usePlaybooks } from './context'
import { Field, Hint, NumberField, PanelHead, Row, Section, Select } from './fields'
import playbooksStyles from './Playbooks.module.css'
import styles from './SimplePanels.module.css'

export function SimpleSettings() {
  const { s, t, touch } = usePlaybooks()
  const q = quotaNow(s)
  const setQuota = (key: keyof QuotaRule, value: number) => {
    const target = s.profile === 'base' ? s.quota : (profileNow(s).quota ??= {})
    target[key] = value as never
    touch(true)
  }
  const both = allLowOptions(t)
  const bothLabel = both.find((option) => option.value === q.onBothCritical)?.label ?? ''
  return (
    <aside className={playbooksStyles.simpleSide} aria-label={t('playbooks.simple.settings')}>
      <Section title={t('playbooks.simple.spend')}>
        <div className={playbooksStyles.simpleSeg} role="radiogroup">
          {Object.entries(s.profiles).map(([key, profile]) => (
            <button
              key={key}
              type="button"
              role="radio"
              aria-checked={key === s.activeProfile}
              onClick={() => {
                if (key === s.activeProfile && key === s.profile) return
                s.profile = key
                s.activeProfile = key
                touch(true)
              }}
            >
              {profile.name ?? key}
            </button>
          ))}
        </div>
        <Hint>{profileNow(s).summary ?? ''}</Hint>
      </Section>
      <Section title={t('playbooks.simple.limits')}>
        <Row>
          <Field label={t('playbooks.tokensLowAt')}>
            <NumberField
              value={q.criticalThreshold}
              min={1}
              max={100}
              ariaLabel={t('playbooks.tokensLowAt')}
              onCommit={(value) => setQuota('criticalThreshold', value)}
            />
          </Field>
          <Field label={t('playbooks.simple.stopAt')}>
            <NumberField
              value={q.stopAt}
              min={1}
              max={100}
              ariaLabel={t('playbooks.simple.stopAt')}
              onCommit={(value) => setQuota('stopAt', value)}
            />
          </Field>
        </Row>
        <Field label={t('playbooks.whenAllLow')}>
          <Select
            value={q.onBothCritical}
            ariaLabel={t('playbooks.whenAllLow')}
            options={both}
            onChange={(value) => {
              s.quota.onBothCritical = value
              touch(true)
            }}
          />
        </Field>
        <Field label={t('playbooks.budgetLowAt')}>
          <NumberField
            value={s.budgetRule.warnAt}
            min={1}
            max={100}
            ariaLabel={t('playbooks.budgetLowAt')}
            onCommit={(value) => {
              s.budgetRule.warnAt = value
              touch(true)
            }}
          />
        </Field>
      </Section>
      <Section title={t('playbooks.simple.inPractice')}>
        <p className={styles.simplePlain}>
          {t('playbooks.simple.summary', {
            profile: profileNow(s).name ?? s.profile,
            low: q.criticalThreshold,
            stop: q.stopAt,
            both: bothLabel.toLowerCase(),
          })}
        </p>
      </Section>
    </aside>
  )
}

export function SimplePhasePanel({
  phase,
  onClose,
  onAdvanced,
}: {
  phase: Phase
  onClose: () => void
  onAdvanced: () => void
}) {
  const { t, touch } = usePlaybooks()
  const lead = phase.who === 'lead'
  return (
    <aside className={playbooksStyles.simpleSide} aria-label={t('playbooks.inspector')}>
      <div className={styles.simpleHead}>
        <div>
          <PanelHead
            kind={lead ? t('playbooks.kindRoleLead') : t('playbooks.simple.step')}
            title={phase.role ?? phase.id}
          />
        </div>
        <button
          type="button"
          className={playbooksStyles.iconButton}
          aria-label={t('common.close')}
          onClick={onClose}
        >
          <X size={14} />
        </button>
      </div>
      {phase.does ? <Hint>{phase.does}</Hint> : null}
      <Field label={t('playbooks.simple.who')}>
        <div className={playbooksStyles.simpleSeg} role="radiogroup">
          {TIER_NAMES.map((tier) => (
            <button
              key={tier}
              type="button"
              role="radio"
              aria-checked={(phase.tier ?? 'standard') === tier}
              onClick={() => {
                phase.tier = tier
                touch()
              }}
            >
              {tierLabel(t, tier)}
            </button>
          ))}
        </div>
      </Field>
      <label className={styles.simpleCheck}>
        <input
          type="checkbox"
          checked={Boolean(phase.readOnly)}
          onChange={(event) => {
            phase.readOnly = event.target.checked
            touch()
          }}
        />
        {t('playbooks.simple.readOnly')}
      </label>
      <button type="button" className={playbooksStyles.button} onClick={onAdvanced}>
        {t('playbooks.simple.moreInAdvanced')}
      </button>
    </aside>
  )
}
