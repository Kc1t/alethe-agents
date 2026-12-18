import { type ButtonHTMLAttributes, forwardRef, type HTMLAttributes } from 'react'

import { cx } from '../cx'
import styles from './OptionCard.module.css'

export type OptionCardProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  selected: boolean
}

/**
 * A card-sized choice button: an icon or OptionCardIndicator, then OptionCardText.
 * The caller sets the aria state (radio or pressed) that fits its group.
 */
export const OptionCard = forwardRef<HTMLButtonElement, OptionCardProps>(function OptionCard(
  { selected, className, ...rest },
  ref,
) {
  return (
    <button
      ref={ref}
      className={cx(styles.card, selected && styles.selected, className)}
      {...rest}
    />
  )
})

/** Title and hint: put a <strong> and a <small> inside. */
export function OptionCardText({ className, ...rest }: HTMLAttributes<HTMLSpanElement>) {
  return <span className={cx(styles.text, className)} {...rest} />
}

/** The radio-style dot that fills when its card is selected. */
export function OptionCardIndicator({ className, ...rest }: HTMLAttributes<HTMLSpanElement>) {
  return <span aria-hidden className={cx(styles.indicator, className)} {...rest} />
}
