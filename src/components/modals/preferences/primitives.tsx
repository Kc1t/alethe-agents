import type { ReactNode } from 'react'
import { useCallback, useSyncExternalStore } from 'react'

import {
  collapsedSections,
  isSectionCollapsed,
  setSectionCollapsed,
  subscribeCollapsedSections,
} from '../../../lib/settingsSections'
import preferencesModalStyles from '../PreferencesModal.module.css'
import styles from './primitives.module.css'

export function SettingsSection({
  id,
  title,
  description,
  defaultCollapsed = false,
  children,
}: {
  id: string
  title: string
  description: string
  // Tall, read-only sections can start folded.
  defaultCollapsed?: boolean
  children: ReactNode
}) {
  const getCollapsed = useCallback(
    () => isSectionCollapsed(collapsedSections(), id, defaultCollapsed),
    [id, defaultCollapsed],
  )
  const collapsed = useSyncExternalStore(subscribeCollapsedSections, getCollapsed, getCollapsed)
  const bodyId = `${id}-body`
  return (
    <section
      className={styles.section}
      data-setting-id={id}
      data-collapsed={collapsed ? '' : undefined}
      tabIndex={-1}
    >
      <div className={styles.sectionHeading}>
        <h2>
          <button
            type="button"
            className={styles.sectionToggle}
            aria-expanded={!collapsed}
            aria-controls={bodyId}
            onClick={() => setSectionCollapsed(id, !collapsed)}
          >
            <span className={styles.sectionChevron} aria-hidden="true" />
            {title}
          </button>
        </h2>
        <p>{description}</p>
      </div>
      <div className={styles.sectionBody} id={bodyId} hidden={collapsed}>
        {children}
      </div>
    </section>
  )
}

export function Avatar({
  url,
  initial,
  large = false,
}: {
  url: string | null
  initial: string
  large?: boolean
}) {
  return url ? (
    <img
      src={url}
      alt=""
      draggable={false}
      className={`${preferencesModalStyles.avatar} ${large ? preferencesModalStyles.avatarLarge : ''}`}
    />
  ) : (
    <span
      className={`${preferencesModalStyles.avatar} ${preferencesModalStyles.avatarFallback} ${large ? preferencesModalStyles.avatarLarge : ''}`}
    >
      {initial}
    </span>
  )
}
