import { type ButtonHTMLAttributes, forwardRef, type ReactNode } from 'react'

import { cx } from '../cx'
import styles from './Banner.module.css'

type BannerProps = {
  icon: ReactNode
  title: ReactNode
  /** The line under the title. */
  children: ReactNode
  /** BannerButton elements shown at the right. */
  actions?: ReactNode
  className?: string
}

/** A warning strip at the top of a panel that offers a fix, such as "Initialize git". */
export function Banner({ icon, title, children, actions, className }: BannerProps) {
  return (
    <div className={cx(styles.banner, className)}>
      <span className={styles.icon}>{icon}</span>
      <div className={styles.text}>
        <strong>{title}</strong>
        <span>{children}</span>
      </div>
      {actions}
    </div>
  )
}

export const BannerButton = forwardRef<HTMLButtonElement, ButtonHTMLAttributes<HTMLButtonElement>>(
  function BannerButton({ className, ...rest }, ref) {
    return <button ref={ref} className={cx(styles.action, className)} {...rest} />
  },
)
