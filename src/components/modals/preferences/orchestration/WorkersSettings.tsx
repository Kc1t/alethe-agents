import { Minus, Plus } from 'lucide-react'
import { useState } from 'react'

import { useT } from '../../../../lib/i18n'
import {
  MAX_CONCURRENT_LIMITS,
  MAX_TIMEOUT_SECONDS,
  pluginIds,
} from '../../../../lib/orchestrationSettings'
import { useProjectsStore } from '../../../../stores/projectsStore'
import controls from '../../controls.module.css'
import orchestrationStyles from './Orchestration.module.css'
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

  return (
    <div className={orchestrationStyles.stack}>
      <div className={orchestrationStyles.group}>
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
            <button
              type="button"
              className={controls.iconBtn}
              onClick={() => save({ maxConcurrent: concurrency - 1 })}
              disabled={concurrency <= MAX_CONCURRENT_LIMITS.min}
              aria-label={t('prefs.orchestrationConcurrencyDecrease')}
            >
              <Minus size={14} />
            </button>
            <strong className={controls.stepperValue}>{concurrency}</strong>
            <button
              type="button"
              className={controls.iconBtn}
              onClick={() => save({ maxConcurrent: concurrency + 1 })}
              disabled={concurrency >= MAX_CONCURRENT_LIMITS.max}
              aria-label={t('prefs.orchestrationConcurrencyIncrease')}
            >
              <Plus size={14} />
            </button>
          </div>
        </SettingRow>
        <SettingRow
          label={t('prefs.orchestrationDefaultTimeout')}
          hint={t('prefs.orchestrationTimeoutHint')}
        >
          <input
            className={`${controls.input} ${orchestrationStyles.number}`}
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
            <textarea
              className={`${controls.input} ${styles.textarea}`}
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
