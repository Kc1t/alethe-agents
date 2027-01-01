import type { AgentType } from '../types'
import type { CycleLabel, ProviderDef, QuotaWindow, WindowLabel } from './catalog'

const FORMAT_VERSION = 1
const MAX_PROVIDERS = 64
const MAX_WINDOWS = 8
const MAX_ALIASES = 8
const MAX_LABEL_LENGTH = 40
const MAX_CLI_LENGTH = 64
const PROVIDER_ID_PATTERN = /^[a-z][a-z0-9-]{0,31}$/
const WINDOW_ID_PATTERN = /^[a-z0-9]{1,16}$/
// Route names and words that conditions already use.
const RESERVED_PROVIDER_IDS = new Set([
  'price',
  'spent',
  'all',
  'both',
  'budget',
  'auto',
  'router9',
])
// Fields a usage reading has besides its windows.
const RESERVED_WINDOW_IDS = new Set(['reset', 'expires'])

// Routing gates and live readings call the 5-hour window `short`.
const USAGE_KEYS = new Map([['5h', 'short']])

const WINDOW_LABEL_KEYS = new Map<string, WindowLabel>([
  ['5h', 'fiveHours'],
  ['week', 'week'],
  ['opus', 'opusWeek'],
  ['month', 'month'],
  ['credits', 'credits'],
  ['premium', 'premium'],
  ['day', 'day'],
])

const CYCLE_LABEL_KEYS = new Map<string, CycleLabel>([
  ['week', 'week'],
  ['month', 'month'],
  ['credit cycle', 'creditCycle'],
  ['premium cycle', 'premiumCycle'],
])

type PageData = { agent?: AgentType; models?: string[]; shortWindows?: Map<string, string> }

const PAGE_DATA = new Map<string, PageData>([
  ['claude', { models: ['haiku', 'sonnet', 'opus'], shortWindows: new Map([['opus', 'Opus']]) }],
  ['agy', { agent: 'antigravity' }],
])

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const cappedText = (value: unknown, max: number): string | null =>
  typeof value === 'string' ? value.trim().slice(0, max) || null : null

const isWindowId = (value: unknown): value is string =>
  typeof value === 'string' &&
  WINDOW_ID_PATTERN.test(value) &&
  !RESERVED_WINDOW_IDS.has(value) &&
  !(value in Object.prototype)

function readWindow(entry: unknown, shortWindows: PageData['shortWindows']): QuotaWindow | null {
  if (!isRecord(entry)) return null
  const { id, main, cycle, aliases } = entry
  const label = cappedText(entry.label, MAX_LABEL_LENGTH)
  if (!isWindowId(id) || !label) return null
  if (main !== undefined && typeof main !== 'boolean') return null
  const window: QuotaWindow = { key: USAGE_KEYS.get(id) ?? id, token: id, label }
  const labelKey = WINDOW_LABEL_KEYS.get(id)
  if (labelKey) window.labelKey = labelKey
  if (main) window.main = true
  if (cycle !== undefined) {
    const text = cappedText(cycle, MAX_LABEL_LENGTH)
    if (!text) return null
    window.cycle = text
    const cycleKey = CYCLE_LABEL_KEYS.get(text)
    if (cycleKey) window.cycleKey = cycleKey
  }
  if (aliases !== undefined) {
    if (!Array.isArray(aliases) || aliases.length > MAX_ALIASES || !aliases.every(isWindowId))
      return null
    window.aliases = aliases
  }
  const short = shortWindows?.get(id)
  if (short) window.short = short
  return window
}

// Every name a condition or a reading can use for a window has to point at one window only.
function hasSharedName(windows: QuotaWindow[]): boolean {
  const names = windows.flatMap((w) => [
    w.token,
    ...(w.key === w.token ? [] : [w.key]),
    ...(w.aliases ?? []),
  ])
  return new Set(names).size !== names.length
}

function readWindows(value: unknown, page: PageData | undefined): QuotaWindow[] | null {
  if (!Array.isArray(value) || !value.length || value.length > MAX_WINDOWS) return null
  const windows: QuotaWindow[] = []
  for (const entry of value) {
    const window = readWindow(entry, page?.shortWindows)
    if (!window) return null
    windows.push(window)
  }
  return hasSharedName(windows) || !windows.some((w) => w.main) ? null : windows
}

function readProvider(id: string, entry: unknown): ProviderDef | null {
  if (!PROVIDER_ID_PATTERN.test(id) || RESERVED_PROVIDER_IDS.has(id) || id in Object.prototype)
    return null
  if (!isRecord(entry)) return null
  const { adapter, readOnly, effort, reader, dialect } = entry
  const page = PAGE_DATA.get(id)
  const label = cappedText(entry.label, MAX_LABEL_LENGTH)
  const cli = cappedText(entry.cli, MAX_CLI_LENGTH)
  const windows = readWindows(entry.windows, page)
  if (!label || !cli || !windows) return null
  if (adapter !== 'built-in' && adapter !== 'custom') return null
  if (typeof readOnly !== 'boolean' || typeof effort !== 'boolean' || typeof reader !== 'boolean')
    return null
  if (dialect !== undefined && dialect !== 'anthropic' && dialect !== 'openai') return null
  const provider: ProviderDef = {
    label,
    agent: page?.agent ?? id,
    cli,
    adapter,
    readOnly,
    effort,
    reader,
    models: [...(page?.models ?? [])],
    windows,
  }
  if (dialect) provider.dialect = dialect
  return provider
}

export function readProviderCatalog(data: unknown): Record<string, ProviderDef> | null {
  if (!isRecord(data) || data.formatVersion !== FORMAT_VERSION || !isRecord(data.providers))
    return null
  const entries = Object.entries(data.providers)
  if (!entries.length || entries.length > MAX_PROVIDERS) return null
  const catalog: Record<string, ProviderDef> = {}
  for (const [id, entry] of entries) {
    const provider = readProvider(id, entry)
    if (!provider) return null
    catalog[id] = provider
  }
  return catalog
}

/** A skill's `providers.json` is untrusted: one invalid value rejects the whole file. */
export function parseProviderCatalog(text: string): Record<string, ProviderDef> | null {
  let data: unknown
  try {
    data = JSON.parse(text)
  } catch {
    return null
  }
  return readProviderCatalog(data)
}
