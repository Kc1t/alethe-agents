/**
 * When each PTY last saw input or output. Kept out of the terminals store on purpose: it changes
 * several times a second per streaming PTY and nothing renders from it, so a store update would only
 * re-run every selector in the app. Read it imperatively.
 */

export const IO_TIMESTAMP_THROTTLE_MS = 250

const lastIoAt = new Map<string, number>()

/** Records I/O for a PTY, at most once per throttle window. */
export function recordPtyIo(ptyId: string, now = Date.now()): void {
  const previous = lastIoAt.get(ptyId)
  if (previous !== undefined && now - previous < IO_TIMESTAMP_THROTTLE_MS) return
  lastIoAt.set(ptyId, now)
}

/** Starts a PTY's clock over, as on spawn or restart. */
export function resetPtyIo(ptyId: string, now = Date.now()): void {
  lastIoAt.set(ptyId, now)
}

export function ptyLastIoAt(ptyId: string): number | undefined {
  return lastIoAt.get(ptyId)
}

export function forgetPtyIo(ptyId: string): void {
  lastIoAt.delete(ptyId)
}

export function clearPtyIo(): void {
  lastIoAt.clear()
}
