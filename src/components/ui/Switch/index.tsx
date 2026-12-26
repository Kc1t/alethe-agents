import { cx } from '../cx'
import styles from './Switch.module.css'

export type SwitchProps = {
  checked: boolean
  label: string
  onChange: (next: boolean) => void
  disabled?: boolean
  className?: string
}

/** An on/off switch that names what it turns on through its label. */
export function Switch({ checked, label, onChange, disabled = false, className }: SwitchProps) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      className={cx(styles.switch, className)}
      onClick={() => onChange(!checked)}
    />
  )
}
