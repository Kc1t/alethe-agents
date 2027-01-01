import { getLocale, intlLocale, type TFunction } from '../../lib/i18n'
import { AGENT_TYPE_LABELS } from '../../lib/types'
import type { HomeProject } from './homeProjects'

const MINUTE_MS = 60_000
const HOUR_MINUTES = 60
const DAY_MINUTES = 24 * HOUR_MINUTES
const AGENT_LABELS = new Map<string, string>(Object.entries(AGENT_TYPE_LABELS))

type Span = { value: number; unit: 'minute' | 'hour' | 'day' }

function span(from: number, now: number): Span {
  const minutes = Math.max(1, Math.floor((now - from) / MINUTE_MS))
  if (minutes < HOUR_MINUTES) return { value: minutes, unit: 'minute' }
  if (minutes < DAY_MINUTES) return { value: Math.floor(minutes / HOUR_MINUTES), unit: 'hour' }
  return { value: Math.floor(minutes / DAY_MINUTES), unit: 'day' }
}

/** "4 minutes ago", "yesterday". */
function ago(from: number, now: number): string {
  const { value, unit } = span(from, now)
  return new Intl.RelativeTimeFormat(intlLocale(getLocale()), {
    numeric: 'auto',
  }).format(-value, unit)
}

/** "12 min", "2 hr". */
function duration(from: number, now: number): string {
  const { value, unit } = span(from, now)
  return new Intl.NumberFormat(intlLocale(getLocale()), {
    style: 'unit',
    unit,
    unitDisplay: 'short',
  }).format(value)
}

export function homeStatus(row: HomeProject, now: number, t: TFunction): string {
  const agent = AGENT_LABELS.get(row.agent) ?? row.agent
  if (row.status === 'waiting') {
    if (!row.detail) return t('home.waiting', { agent })
    return row.question
      ? `${t('home.waiting', { agent })}: ${row.detail}`
      : t('home.permissionRequest', { agent, detail: row.detail })
  }
  if (row.status === 'idle')
    return row.at ? t('home.openedAt', { time: ago(row.at, now) }) : t('home.learn.idle')
  if (!row.at) return t(`home.${row.status}`, { agent })
  return row.status === 'working'
    ? t('home.workingFor', { agent, time: duration(row.at, now) })
    : t('home.finishedAgo', { agent, time: ago(row.at, now) })
}
