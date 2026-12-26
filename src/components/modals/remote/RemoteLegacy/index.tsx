import { ChevronDown } from 'lucide-react'
import { useCallback, useSyncExternalStore } from 'react'

import { useT } from '../../../../lib/i18n'
import {
  collapsedSections,
  isSectionCollapsed,
  setSectionCollapsed,
  subscribeCollapsedSections,
} from '../../../../lib/settingsSections'
import { Collapse } from '../../../ui/Collapse'
import { LegacySettings } from './LegacySettings'
import { REMOTE_LEGACY_SECTION_ID } from './remoteLegacy.constants'
import styles from './RemoteLegacySection.module.css'
import { useRemoteControlInfo } from './useRemoteControlInfo'

const BODY_ID = `${REMOTE_LEGACY_SECTION_ID}-body`

/**
 * The old browser access (v1), folded into one row at the bottom of the page. Its state polls even
 * while folded so the row can say whether it is on.
 */
export function RemoteLegacySection() {
  const t = useT()
  const state = useRemoteControlInfo()
  const getCollapsed = useCallback(
    () => isSectionCollapsed(collapsedSections(), REMOTE_LEGACY_SECTION_ID, true),
    [],
  )
  const collapsed = useSyncExternalStore(subscribeCollapsedSections, getCollapsed, getCollapsed)
  const on = state.info?.enabled === true

  return (
    <section className={styles.legacy} data-setting-id={REMOTE_LEGACY_SECTION_ID} tabIndex={-1}>
      <button
        type="button"
        className={styles.toggle}
        aria-expanded={!collapsed}
        aria-controls={BODY_ID}
        onClick={() => setSectionCollapsed(REMOTE_LEGACY_SECTION_ID, !collapsed)}
      >
        <ChevronDown className={styles.chevron} size={14} aria-hidden="true" />
        <span>{t('remote.legacy.title')}</span>
        <span className={styles.state}>{on ? t('remote.statusOn') : t('remote.statusOff')}</span>
      </button>
      <Collapse open={!collapsed}>
        <div id={BODY_ID} className={styles.body}>
          <LegacySettings state={state} />
        </div>
      </Collapse>
    </section>
  )
}
