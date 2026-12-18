import { type KeyboardEvent, useCallback, useRef, useState } from 'react'

import { messageOf } from '../../../lib/errors'

export type GuardedSubmit = {
  /** True while a submit is running; a second one is ignored until it ends. */
  pending: boolean
  /** Why the last submit failed, or null. */
  error: string | null
  submit: () => void
}

/**
 * Runs a modal's async submit at most once at a time and keeps its failure for the modal to show,
 * instead of letting a double press create twice or a rejection vanish into the console.
 */
export function useGuardedSubmit(run: () => Promise<void>): GuardedSubmit {
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const running = useRef(false)
  const runRef = useRef(run)
  runRef.current = run
  const submit = useCallback(() => {
    if (running.current) return
    running.current = true
    setPending(true)
    setError(null)
    void runRef
      .current()
      .catch((failure: unknown) => {
        console.error('[modal] submit failed', failure)
        setError(messageOf(failure))
      })
      .finally(() => {
        running.current = false
        setPending(false)
      })
  }, [])
  return { pending, error, submit }
}

/** Ctrl+Enter (Cmd+Enter on a Mac keyboard) submits from anywhere in the form. */
export function submitOnCtrlEnter(event: KeyboardEvent, submit: () => void): void {
  if (event.key !== 'Enter' || !(event.metaKey || event.ctrlKey)) return
  event.preventDefault()
  submit()
}
