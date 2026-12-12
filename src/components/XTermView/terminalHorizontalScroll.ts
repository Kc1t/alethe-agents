/**
 * A terminal pane never scrolls sideways: xterm sizes its grid to the pane, and a stray horizontal
 * offset (a wide line before a fit, a focus scroll into the textarea) would hide the prompt.
 *
 * The old guard looked the elements up and wrote `scrollLeft` on all of them after every output
 * flush and every keystroke, and read `scrollWidth` on every keystroke. Each of those forces a
 * layout, so under load typing and output paid for one per call. This guard looks the elements up
 * once and only resets an element when it actually scrolled sideways.
 */

/** Overflow after typing is checked at most this often; the resize observer covers the rest. */
export const KEYSTROKE_OVERFLOW_CHECK_MS = 1_000
/** A grid this many pixels wider than the pane counts as overflowing (rounding noise below it). */
const OVERFLOW_TOLERANCE_PX = 2

export type HorizontalScrollGuard = {
  /** Puts every element back at the left edge, writing only the ones that moved. */
  reset: () => void
  /** After a keystroke: true when the grid overflows the pane and a refit is due. */
  overflowsAfterKeystroke: () => boolean
  dispose: () => void
}

export function guardHorizontalScroll(
  container: HTMLElement,
  now: () => number = () => performance.now(),
): HorizontalScrollGuard {
  const screen = container.querySelector<HTMLElement>('.xterm-screen')
  if (screen) screen.style.maxWidth = '100%'
  const scrollers = [
    container,
    container.querySelector<HTMLElement>('.xterm'),
    container.querySelector<HTMLElement>('.xterm-viewport'),
  ].filter((element): element is HTMLElement => element !== null)

  const resetElement = (element: HTMLElement) => {
    if (element.scrollLeft !== 0) element.scrollLeft = 0
  }
  const onScroll = (event: Event) => resetElement(event.currentTarget as HTMLElement)
  for (const element of scrollers) {
    element.addEventListener('scroll', onScroll, { passive: true })
  }

  let lastOverflowCheck = Number.NEGATIVE_INFINITY
  return {
    reset: () => scrollers.forEach(resetElement),
    overflowsAfterKeystroke: () => {
      const at = now()
      if (at - lastOverflowCheck < KEYSTROKE_OVERFLOW_CHECK_MS) return false
      lastOverflowCheck = at
      return container.scrollWidth > container.clientWidth + OVERFLOW_TOLERANCE_PX
    },
    dispose: () => {
      for (const element of scrollers) element.removeEventListener('scroll', onScroll)
    },
  }
}
