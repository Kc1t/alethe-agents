import { cx } from '../cx'
import styles from './Switch.module.css'

export type SwitchProps = {
  checked: boolean
  /** The accessible name: a switch has no visible text of its own. */
  label: string
  onChange: (checked: boolean) => void
  disabled?: boolean
  title?: string
  className?: string
}

/** An on/off switch (`role="switch"`). It reports the next value; the caller owns the state. */
export function Switch({
  checked,
  label,
  onChange,
  disabled = false,
  title,
  className,
}: SwitchProps) {
  return (
    <button
      type="button"
      role="switch"
      className={cx(styles.switch, className)}
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      title={title}
      onClick={() => onChange(!checked)}
    />
  )
}
