import type { ReactNode } from 'react'

import styles from './HomeKbd.module.css'

type Props = {
  children: ReactNode
}

/** A keyboard shortcut chip, shared by the action cards and the footer shortcuts. */
export function HomeKbd({ children }: Props) {
  return <kbd className={styles.kbd}>{children}</kbd>
}
