/** How often the page reads the state again while it is open (the countdown ticks with it). */
export const REMOTE_V2_POLL_MS = 1000

/** How long a pairing code works (`PAIRING_WINDOW` in alethe-proto): the countdown bar's full width. */
export const REMOTE_V2_PAIRING_WINDOW_MS = 120_000

/** How long the copy button shows its check mark after copying the typed code. */
export const REMOTE_V2_COPY_FEEDBACK_MS = 1500

/** A last-seen time older than this many days shows a date instead of "yesterday" or a weekday. */
export const REMOTE_V2_RELATIVE_DAYS = 6

/** Operating system names as the phones report them; anything else is shown as sent. */
export const REMOTE_V2_OS_NAMES: Readonly<Record<string, string>> = {
  android: 'Android',
  ios: 'iOS',
  windows: 'Windows',
  mac: 'macOS',
  linux: 'Linux',
}
