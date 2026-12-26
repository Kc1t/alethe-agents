import { Minus, Plus } from 'lucide-react'
import { useState } from 'react'

import { useT } from '../../../../lib/i18n'
import {
  MAX_CONCURRENT_LIMITS,
  MAX_TIMEOUT_SECONDS,
  ORCHESTRATION_STARTS,
  pluginIds,
} from '../../../../lib/orchestrator/orchestrationSettings'
import type { RoutingSettings } from '../../../../lib/types'
import { useProjectsStore } from '../../../../stores/projectsStore'
import { Dropdown } from '../../../ui/Dropdown'
import { IconButton } from '../../../ui/IconButton'
import { Input, Textarea } from '../../../ui/Input'
import orchestrationStyles from './Orchestration.module.css'
import {
  BOTH_CRITICAL,
  BOTH_CRITICAL_LABEL,
  CRITICAL_THRESHOLD_RANGE,
  percentFrom,
} from './quotaLimits'
import { Disclosure, SettingRow, Switch } from './rowControls'
import { secondsFrom, useOrchestrationSettings } from './useOrchestrationSettings'
import styles from './WorkersSettings.module.css'

export function WorkersSettings() {
  const t = useT()
  const { settings, save } = useOrchestrationSettings()
  const workersOnScreen = useProjectsStore((state) => state.preferences.workersOnScreen)
  const setPreferences = useProjectsStore((state) => state.setPreferences)
  // The plugin list as typed, so a trailing comma or line survives until the field loses focus.
  const [pluginsDraft, setPluginsDraft] = useState<string | null>(null)
  const concurrency = settings.maxConcurrent
  const routing = settings.routing
  const saveRouting = (patch: Partial<RoutingSettings>) =>
    save({ routing: { ...routing, ...patch } })

  return (
    <div className={orchestrationStyles.stack}>
      <div className={orchestrationStyles.group}>
        <SettingRow label={t('prefs.orchestrationStart')} hint={t('prefs.orchestrationStartHint')}>
          <Dropdown
            rootClassName={orchestrationStyles.select}
            value={settings.start}
            ariaLabel={t('prefs.orchestrationStart')}
            options={ORCHESTRATION_STARTS.map((value) => ({
              value,
              label: t(`prefs.orchestrationStart.${value}`),
            }))}
            onChange={(value) => {
              const start = ORCHESTRATION_STARTS.find((mode) => mode === value)
              if (start) save({ start })
            }}
          />
        </SettingRow>
        <SettingRow
          label={t('prefs.orchestrationWorkersOnScreen')}
          hint={t('prefs.orchestrationWorkersOnScreenHint')}
        >
          <Switch
            checked={workersOnScreen}
            label={t('prefs.orchestrationWorkersOnScreen')}
            onChange={(next) => setPreferences({ workersOnScreen: next })}
          />
        </SettingRow>
        <SettingRow
          label={t('prefs.orchestrationConcurrency')}
          hint={t('prefs.orchestrationConcurrencyHint')}
        >
          <div className={styles.stepper}>
            <IconButton
              type="button"
              onClick={() => save({ maxConcurrent: concurrency - 1 })}
              disabled={concurrency <= MAX_CONCURRENT_LIMITS.min}
              aria-label={t('prefs.orchestrationConcurrencyDecrease')}
            >
              <Minus size={14} />
            </IconButton>
            <strong className={styles.stepperValue}>{concurrency}</strong>
            <IconButton
              type="button"
              onClick={() => save({ maxConcurrent: concurrency + 1 })}
              disabled={concurrency >= MAX_CONCURRENT_LIMITS.max}
              aria-label={t('prefs.orchestrationConcurrencyIncrease')}
            >
              <Plus size={14} />
            </IconButton>
          </div>
        </SettingRow>
        <SettingRow
          label={t('prefs.routingCriticalThreshold')}
          hint={t('prefs.routingCriticalThresholdHint')}
        >
          <Input
            className={orchestrationStyles.number}
            type="number"
            min={CRITICAL_THRESHOLD_RANGE.min}
            max={CRITICAL_THRESHOLD_RANGE.max}
            step={1}
            aria-label={t('prefs.routingCriticalThreshold')}
            value={routing.criticalThreshold}
            onChange={(event) => {
              const percent = percentFrom(
                event.target.value,
                CRITICAL_THRESHOLD_RANGE.min,
                CRITICAL_THRESHOLD_RANGE.max,
              )
              if (percent !== undefined) saveRouting({ criticalThreshold: percent })
            }}
          />
          <span className={orchestrationStyles.unit}>%</span>
        </SettingRow>
        <SettingRow label={t('prefs.routingOnBothCritical')}>
          <Dropdown
            rootClassName={orchestrationStyles.select}
            value={routing.onBothCritical}
            ariaLabel={t('prefs.routingOnBothCritical')}
            options={BOTH_CRITICAL.map((value) => ({
              value,
              label: t(BOTH_CRITICAL_LABEL[value]),
            }))}
            onChange={(value) => {
              const onBothCritical = BOTH_CRITICAL.find((entry) => entry === value)
              if (onBothCritical) saveRouting({ onBothCritical })
            }}
          />
        </SettingRow>
        <SettingRow
          label={t('prefs.orchestrationDefaultTimeout')}
          hint={t('prefs.orchestrationTimeoutHint')}
        >
          <Input
            className={orchestrationStyles.number}
            type="number"
            min={0}
            max={MAX_TIMEOUT_SECONDS}
            step={1}
            aria-label={t('prefs.orchestrationDefaultTimeout')}
            value={settings.defaultTimeoutSeconds}
            onChange={(event) => {
              const seconds = secondsFrom(event.target.value)
              if (typeof seconds === 'number') save({ defaultTimeoutSeconds: seconds })
            }}
          />
          <span className={orchestrationStyles.unit}>{t('prefs.orchestrationSecondsUnit')}</span>
        </SettingRow>
      </div>

      <Disclosure label={t('prefs.orchestrationAdvanced')}>
        <div className={orchestrationStyles.group}>
          <SettingRow
            stacked
            label={t('prefs.orchestrationWorkerPlugins')}
            hint={t('prefs.orchestrationWorkerPluginsHint')}
          >
            <Textarea
              className={styles.textarea}
              aria-label={t('prefs.orchestrationWorkerPlugins')}
              rows={3}
              spellCheck={false}
              value={pluginsDraft ?? settings.workerDisabledPlugins.join('\n')}
              onChange={(event) => {
                setPluginsDraft(event.target.value)
                save({ workerDisabledPlugins: pluginIds(event.target.value.split(/[\s,]+/)) })
              }}
              onBlur={() => setPluginsDraft(null)}
            />
          </SettingRow>
        </div>
      </Disclosure>
    </div>
  )
}
