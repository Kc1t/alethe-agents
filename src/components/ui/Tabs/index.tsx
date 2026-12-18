import { type ButtonHTMLAttributes, forwardRef, type HTMLAttributes } from 'react'

import { cx } from '../cx'
import styles from './Tabs.module.css'

/** The row that holds Tab buttons. Renders role="tablist". */
export function TabList({ className, ...rest }: HTMLAttributes<HTMLDivElement>) {
  return <div role="tablist" className={cx(styles.list, className)} {...rest} />
}

export type TabProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  selected: boolean
}

/** One tab. Sets role="tab" and aria-selected from `selected`. */
export const Tab = forwardRef<HTMLButtonElement, TabProps>(function Tab(
  { selected, className, ...rest },
  ref,
) {
  return (
    <button
      ref={ref}
      role="tab"
      aria-selected={selected}
      className={cx(styles.tab, selected && styles.selected, className)}
      {...rest}
    />
  )
})
