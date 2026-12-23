import { type ButtonHTMLAttributes, forwardRef, type HTMLAttributes } from 'react'

import { cx } from '../cx'
import styles from './Pill.module.css'

/** A grid of Pill buttons that share the row's width. */
export function PillGroup({ className, ...rest }: HTMLAttributes<HTMLDivElement>) {
  return <div className={cx(styles.group, className)} {...rest} />
}

export type PillProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  selected: boolean
}

/** A boxed choice button for picking one value out of a few. The caller sets any aria state. */
export const Pill = forwardRef<HTMLButtonElement, PillProps>(function Pill(
  { selected, className, ...rest },
  ref,
) {
  return (
    <button
      ref={ref}
      className={cx(styles.pill, selected && styles.selected, className)}
      {...rest}
    />
  )
})
