import { type ButtonHTMLAttributes, forwardRef } from 'react'

import { cx } from '../cx'
import styles from './IconButton.module.css'

export type IconButtonSize = 'md' | 'sm'

export type IconButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  /** md is a 36px bordered square; sm is a 26px button with no border until hover. */
  size?: IconButtonSize
}

/** A square button that holds only an icon. Give it an aria-label or a title. */
export const IconButton = forwardRef<HTMLButtonElement, IconButtonProps>(function IconButton(
  { size = 'md', className, ...rest },
  ref,
) {
  return (
    <button ref={ref} className={cx(size === 'sm' ? styles.sm : styles.md, className)} {...rest} />
  )
})
