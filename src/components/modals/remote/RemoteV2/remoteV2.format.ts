import { REMOTE_V2_OS_NAMES, REMOTE_V2_RELATIVE_DAYS } from './remoteV2.constants'

const DAY_MS = 86_400_000

/** "m:ss" for a pairing countdown. */
export function formatCountdown(seconds: number): string {
  const whole = Math.max(0, Math.round(seconds))
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`
}

/** "Pixel 9 · Android": what the phone reported about itself, empty parts left out. */
export function describePhone(model: string | null, os: string): string {
  return [model, REMOTE_V2_OS_NAMES[os] ?? os].filter(Boolean).join(' · ')
}

function startOfDay(ms: number): number {
  const day = new Date(ms)
  day.setHours(0, 0, 0, 0)
  return day.getTime()
}

/**
 * When a phone was last seen, short: "today, 18:40", "yesterday, 18:40", then the date. The words
 * come from `Intl`, so every locale gets its own without a message key per day.
 */
export function formatLastSeen(at: number, now: number, locale: string): string {
  const time = new Date(at).toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' })
  const days = Math.round((startOfDay(now) - startOfDay(at)) / DAY_MS)
  if (days >= 0 && days <= 1) {
    const day = new Intl.RelativeTimeFormat(locale, { numeric: 'auto' }).format(-days, 'day')
    return `${day}, ${time}`
  }
  if (days > 1 && days <= REMOTE_V2_RELATIVE_DAYS) {
    return `${new Date(at).toLocaleDateString(locale, { weekday: 'long' })}, ${time}`
  }
  return new Date(at).toLocaleDateString(locale, { day: 'numeric', month: 'short' })
}
