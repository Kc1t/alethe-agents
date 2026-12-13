import { ChevronDown, ChevronRight } from 'lucide-react'
import { type ReactNode, useId, useState } from 'react'

import styles from './Orchestration.module.css'

type SettingRowProps = {
  label: string
  hint?: string
  stacked?: boolean
  children: ReactNode
}

export function SettingRow({ label, hint, stacked = false, children }: SettingRowProps) {
  return (
    <div className={`${styles.row} ${stacked ? styles.rowStacked : ''}`}>
      <div className={styles.rowCopy}>
        <span className={styles.rowLabel}>{label}</span>
        {hint ? <span className={styles.rowHint}>{hint}</span> : null}
      </div>
      <div className={styles.rowControl}>{children}</div>
    </div>
  )
}

type SwitchProps = {
  checked: boolean
  label: string
  onChange: (checked: boolean) => void
  disabled?: boolean
  title?: string
}

export function Switch({ checked, label, onChange, disabled = false, title }: SwitchProps) {
  return (
    <button
      type="button"
      role="switch"
      className={styles.switch}
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      title={title}
      onClick={() => onChange(!checked)}
    />
  )
}

export type ChoiceOption<T extends string> = {
  value: T
  label: ReactNode
  name?: string
}

type ChoiceChipsProps<T extends string> = {
  value: T
  options: readonly ChoiceOption<T>[]
  label: string
  onChange: (value: T) => void
}

export function ChoiceChips<T extends string>({
  value,
  options,
  label,
  onChange,
}: ChoiceChipsProps<T>) {
  return (
    <div className={styles.chips} role="radiogroup" aria-label={label}>
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          role="radio"
          aria-checked={option.value === value}
          aria-label={option.name}
          className={styles.chip}
          onClick={() => onChange(option.value)}
        >
          {option.label}
        </button>
      ))}
    </div>
  )
}

type DisclosureProps = {
  label: string
  children: ReactNode
}

export function Disclosure({ label, children }: DisclosureProps) {
  const [open, setOpen] = useState(false)
  const bodyId = useId()
  return (
    <>
      <button
        type="button"
        className={styles.disclosure}
        aria-expanded={open}
        aria-controls={bodyId}
        onClick={() => setOpen((value) => !value)}
      >
        {open ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
        {label}
      </button>
      {open ? <div id={bodyId}>{children}</div> : null}
    </>
  )
}
