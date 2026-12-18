import { Minus, Plus } from 'lucide-react'

import { useT } from '../../../lib/i18n'
import { IDLE_SUSPEND_MINUTES } from '../../../lib/pty/idleAgentSuspend'
import { useProjectsStore } from '../../../stores/projectsStore'
import { IconButton } from '../../ui/IconButton'
import styles from './IdleAgentSuspendSetting.module.css'
import { SettingRow, Switch } from './orchestration/rowControls'

/** Opt-in: suspends quiet Claude Code and Codex tabs; Resume picks up the same conversation. */
export function IdleAgentSuspendSetting() {
  const t = useT()
  const minutes = useProjectsStore((state) => state.preferences.idleAgentSuspendMinutes)
  const setPreferences = useProjectsStore((state) => state.setPreferences)
  const enabled = minutes > 0
  const { min, max, step, suggested } = IDLE_SUSPEND_MINUTES

  return (
    <div className={styles.rows}>
      <SettingRow label={t('prefs.idleAgentSuspend')} hint={t('prefs.idleAgentSuspendHint')}>
        <Switch
          checked={enabled}
          label={t('prefs.idleAgentSuspend')}
          onChange={(next) => setPreferences({ idleAgentSuspendMinutes: next ? suggested : 0 })}
        />
      </SettingRow>
      {enabled ? (
        <SettingRow label={t('prefs.idleAgentSuspendAfter')}>
          <div className={styles.stepper}>
            <IconButton
              type="button"
              onClick={() => setPreferences({ idleAgentSuspendMinutes: minutes - step })}
              disabled={minutes <= min}
              aria-label={t('prefs.idleAgentSuspendDecrease')}
            >
              <Minus size={14} />
            </IconButton>
            <strong className={styles.stepperValue}>{minutes}</strong>
            <IconButton
              type="button"
              onClick={() => setPreferences({ idleAgentSuspendMinutes: minutes + step })}
              disabled={minutes >= max}
              aria-label={t('prefs.idleAgentSuspendIncrease')}
            >
              <Plus size={14} />
            </IconButton>
          </div>
        </SettingRow>
      ) : null}
    </div>
  )
}
