import type { HTMLAttributes } from 'react'

import { cx } from '../cx'
import styles from './IconLabel.module.css'

/** An icon and its text on one line, with the icon kept at its own size. */
export function IconLabel({ className, ...rest }: HTMLAttributes<HTMLSpanElement>) {
  return <span className={cx(styles.iconLabel, className)} {...rest} />
}
