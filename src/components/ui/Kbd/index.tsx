import type { HTMLAttributes } from 'react'

import { cx } from '../cx'
import styles from './Kbd.module.css'

export type KbdChordProps = HTMLAttributes<HTMLSpanElement> & {
  /** Key caps in press order, modifiers first, already in the platform's notation. */
  keys: readonly string[]
}

/** A keyboard chord drawn as a row of key caps. */
export function KbdChord({ keys, className, ...rest }: KbdChordProps) {
  return (
    <span className={cx(styles.chord, className)} {...rest}>
      {keys.map((key, index) => (
        <kbd key={`${index}-${key}`} className={styles.key}>
          {key}
        </kbd>
      ))}
    </span>
  )
}
