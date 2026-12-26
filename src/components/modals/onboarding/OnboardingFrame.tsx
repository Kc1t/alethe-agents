import * as Dialog from '@radix-ui/react-dialog'
import { type KeyboardEvent, type ReactNode, useRef } from 'react'

import styles from './OnboardingFrame.module.css'

type FrameProps = {
  narrow?: boolean
  /** What Enter does when the focus is not on a control of its own. */
  onEnter?: () => void
  children: ReactNode
}

/** The centered box of the first-launch setup. It only closes through its own buttons. */
export function OnboardingFrame({ narrow = false, onEnter, children }: FrameProps) {
  const contentRef = useRef<HTMLDivElement>(null)

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key !== 'Enter' || event.defaultPrevented || !onEnter) return
    // Enter inside a dialog opened from here reaches this handler too, through React's tree.
    const target = event.target as Element
    if (!contentRef.current?.contains(target)) return
    if (target.closest('button, input, a, [role="checkbox"]')) return
    event.preventDefault()
    onEnter()
  }

  return (
    <Dialog.Root open onOpenChange={() => undefined}>
      <Dialog.Portal>
        <Dialog.Overlay className={styles.overlay} />
        <Dialog.Content
          ref={contentRef}
          className={styles.content}
          data-narrow={narrow || undefined}
          aria-describedby={undefined}
          tabIndex={-1}
          onOpenAutoFocus={(event) => {
            event.preventDefault()
            contentRef.current?.focus()
          }}
          onKeyDown={onKeyDown}
          onEscapeKeyDown={(event) => event.preventDefault()}
          onPointerDownOutside={(event) => event.preventDefault()}
          onInteractOutside={(event) => event.preventDefault()}
        >
          {children}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}

export function StepBody({ children }: { children: ReactNode }) {
  return <div className={styles.body}>{children}</div>
}

/** Names the dialog too, so each step shows exactly one. */
export function StepHeader({ title, lead }: { title: string; lead: string }) {
  return (
    <header className={styles.header}>
      <Dialog.Title asChild>
        <h1>{title}</h1>
      </Dialog.Title>
      <p>{lead}</p>
    </header>
  )
}

type FooterProps = {
  step: number
  total: number
  stepLabel: string
  secondary: ReactNode
  primary: ReactNode
}

export function StepFooter({ step, total, stepLabel, secondary, primary }: FooterProps) {
  return (
    <footer className={styles.footer}>
      <span className={styles.footerStart}>{secondary}</span>
      <span className={styles.bars} role="img" aria-label={stepLabel}>
        {Array.from({ length: total }, (_, index) => (
          <i key={index} data-on={index < step || undefined} />
        ))}
      </span>
      <span className={styles.footerEnd}>{primary}</span>
    </footer>
  )
}
