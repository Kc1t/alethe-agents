import type { ChatAgent } from '../../lib/types'
import { useUiStore } from '../../stores/uiStore'

export function useUsagePercent(agent: ChatAgent): number | null {
  const claude = useUiStore((s) => s.claudeUsage?.five_hour?.utilization ?? null)
  const codex = useUiStore((s) => s.codexUsage?.primary?.used_percent ?? null)
  const value = { claude, codex, opencode: null }[agent]
  return value === null ? null : Math.round(value)
}
