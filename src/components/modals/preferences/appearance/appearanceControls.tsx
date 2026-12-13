import type { ReactNode } from 'react'

import styles from './appearanceControls.module.css'

export type SegmentOption<T extends string> = { value: T; label: string; icon?: ReactNode }

export function Segmented<T extends string>({
  value,
  options,
  ariaLabel,
  onChange,
}: {
  value: T
  options: SegmentOption<T>[]
  ariaLabel: string
  onChange: (value: T) => void
}) {
  return (
    <div className={styles.segmented} role="radiogroup" aria-label={ariaLabel}>
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          role="radio"
          aria-checked={value === option.value}
          className={value === option.value ? styles.segmentOn : undefined}
          onClick={() => onChange(option.value)}
        >
          {option.icon}
          {option.label}
        </button>
      ))}
    </div>
  )
}

export function SettingRow({
  settingId,
  title,
  description,
  children,
}: {
  settingId?: string
  title: string
  description?: string
  children: ReactNode
}) {
  return (
    <div className={styles.row} data-setting-id={settingId} tabIndex={settingId ? -1 : undefined}>
      <div className={styles.rowCopy}>
        <strong>{title}</strong>
        {description ? <span>{description}</span> : null}
      </div>
      <div className={styles.rowControl}>{children}</div>
    </div>
  )
}

export function SettingRows({ children }: { children: ReactNode }) {
  return <div className={styles.rows}>{children}</div>
}
