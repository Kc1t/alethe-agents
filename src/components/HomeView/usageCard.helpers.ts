import { getLocale, translate } from '../../lib/i18n'
import { getCachedAntigravityUsage } from '../../lib/usage/antigravityUsageCache'
import { loadClaudeUsage } from '../../lib/usage/claudeUsageCache'
import { getCachedCodexUsage } from '../../lib/usage/codexUsageCache'
import { getCachedKimiUsage } from '../../lib/usage/kimiUsageCache'
import { getCachedOpenCodeUsage } from '../../lib/usage/opencodeUsageCache'
import { getCachedOpenRouterUsage } from '../../lib/usage/openrouterUsageCache'
import { useUiStore } from '../../stores/uiStore'

export function formatDiff(diff: number): string {
  if (Number.isNaN(diff)) return '—'
  if (diff <= 0) return translate(getLocale(), 'widget.resetting')
  const h = Math.floor(diff / 3_600_000)
  const m = Math.floor((diff % 3_600_000) / 60_000)
  if (h >= 24) {
    const d = Math.floor(h / 24)
    return `${d}d ${h % 24}h`
  }
  return h > 0 ? `${h}h ${m}m` : `${m}m`
}

export function formatResetTime(resetsAt: string): string {
  if (!resetsAt) return '—'
  try {
    return formatDiff(new Date(resetsAt).getTime() - Date.now())
  } catch {
    return resetsAt
  }
}

export function formatResetMs(resetsAtMs: number): string {
  if (!resetsAtMs) return '—'
  return formatDiff(resetsAtMs - Date.now())
}

export function meterColor(util: number, base: string): string {
  if (util >= 80) return 'var(--status-offline)'
  if (util >= 50) return 'var(--status-waiting)'
  return base
}

export function pctNum(v: number): number {
  return Math.round(v)
}

export async function refreshClaude(): Promise<void> {
  await loadClaudeUsage(true)
}

export async function refreshCodex(): Promise<void> {
  const { setCodexUsage } = useUiStore.getState()
  try {
    setCodexUsage(await getCachedCodexUsage(true))
  } catch {
    setCodexUsage(null)
  }
}

export async function refreshKimi(): Promise<void> {
  const { setKimiUsage } = useUiStore.getState()
  try {
    setKimiUsage(await getCachedKimiUsage(true))
  } catch {
    setKimiUsage(null)
  }
}

export async function refreshOpenCode(): Promise<void> {
  const { setOpenCodeUsage } = useUiStore.getState()
  try {
    setOpenCodeUsage(await getCachedOpenCodeUsage(true))
  } catch {
    setOpenCodeUsage(null)
  }
}

export async function refreshOpenRouter(): Promise<void> {
  const { setOpenRouterUsage } = useUiStore.getState()
  try {
    setOpenRouterUsage(await getCachedOpenRouterUsage(true))
  } catch {
    setOpenRouterUsage(null)
  }
}

export async function refreshAntigravity(): Promise<void> {
  const { setAntigravityUsage } = useUiStore.getState()
  try {
    setAntigravityUsage(await getCachedAntigravityUsage(true))
  } catch {
    setAntigravityUsage(null)
  }
}
