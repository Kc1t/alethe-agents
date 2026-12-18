import { type ButtonHTMLAttributes, forwardRef } from 'react'

import { cx } from '../cx'
import styles from './Button.module.css'

export type ButtonVariant = 'secondary' | 'primary' | 'danger' | 'danger-quiet' | 'link'
export type ButtonSize = 'md' | 'sm'

export type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  /** secondary is the plain bordered button; danger-quiet turns red only on hover; link has no box. */
  variant?: ButtonVariant
  /** Ignored by the link variant. */
  size?: ButtonSize
}

const VARIANT_CLASS: Record<ButtonVariant, string | undefined> = {
  secondary: undefined,
  primary: styles.primary,
  danger: styles.danger,
  'danger-quiet': styles.dangerQuiet,
  link: undefined,
}

/** The app's text button. Leaves `type` to the caller, like a native button. */
export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { variant = 'secondary', size = 'md', className, ...rest },
  ref,
) {
  const classes =
    variant === 'link'
      ? cx(styles.link, className)
      : cx(styles.button, VARIANT_CLASS[variant], size === 'sm' && styles.sm, className)
  return <button ref={ref} className={classes} {...rest} />
})
