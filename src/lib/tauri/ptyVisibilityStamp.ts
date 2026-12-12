/**
 * Orders the visibility changes this page sends to the backend. `set_pty_visible`,
 * `resume_pty_output` and the runtime report run off the main thread there and can land out of
 * order; the backend drops a change whose stamp is older than the last one it applied. `page`
 * tells a reload apart, since `seq` starts over with it.
 */
export type PtyVisibilityStamp = { page: number; seq: number }

const PAGE_ID_RANGE = 2 ** 32

const page = Math.floor(Math.random() * PAGE_ID_RANGE)
let seq = 0

/** Take the stamp in the same tick the visibility value is read, so it orders that value. */
export function nextPtyVisibilityStamp(): PtyVisibilityStamp {
  seq += 1
  return { page, seq }
}
