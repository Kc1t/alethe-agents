/**
 * A pane that stops streaming keeps its xterm instance mounted so switching back is instant, but
 * its scrollback (8–15 MB for a long agent session) then sits in memory for as long as the tab is
 * open. After this long hidden, the buffer is dropped; showing the pane rebuilds it from the
 * backend's replay, as a resync already does after a long absence.
 */
export const HIDDEN_PANE_RELEASE_MS = 5 * 60_000

export type HiddenPaneRelease = {
  /** The pane stopped streaming: start the countdown (once). */
  hidden: () => void
  /** The pane is back: stops the countdown and says whether the buffer was dropped meanwhile. */
  shown: () => boolean
  dispose: () => void
}

/** `startHidden` starts the countdown for a pane that mounts out of sight. */
export function createHiddenPaneRelease(
  startHidden: boolean,
  release: () => void,
  delay = HIDDEN_PANE_RELEASE_MS,
): HiddenPaneRelease {
  let timer: ReturnType<typeof setTimeout> | null = null
  let released = false
  const cancel = () => {
    if (timer !== null) clearTimeout(timer)
    timer = null
  }
  const hidden = () => {
    if (timer !== null || released) return
    timer = setTimeout(() => {
      timer = null
      released = true
      release()
    }, delay)
  }
  if (startHidden) hidden()
  return {
    hidden,
    shown: () => {
      cancel()
      const wasReleased = released
      released = false
      return wasReleased
    },
    dispose: cancel,
  }
}
