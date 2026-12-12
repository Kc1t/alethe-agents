import type { Project } from '../types'

/** How long a terminal's last-used mark stays current before another touch refreshes it. */
export const TERMINAL_USAGE_REFRESH_MS = 30_000

/**
 * Whether touching this terminal's usage now would change nothing anyone reads: it was touched
 * less than {@link TERMINAL_USAGE_REFRESH_MS} ago, its active sub-tab carries that same touch, and
 * no other terminal has been used since or at the same moment. Recency lists keep their order, and a click inside a busy
 * pane no longer rewrites `projects` and schedules a save.
 */
export function isTerminalUsageFresh(
  projects: readonly Project[],
  terminalId: string,
  now: number,
): boolean {
  let lastUsedAt: number | null = null
  let newestOther = 0
  for (const project of projects) {
    for (const terminal of project.terminals) {
      const used = terminal.lastUsedAt ?? 0
      if (terminal.id !== terminalId) {
        if (used > newestOther) newestOther = used
        continue
      }
      const activeTab = terminal.tabs.find((tab) => tab.id === terminal.activeTabId)
      if (activeTab && (activeTab.lastUsedAt ?? 0) < used) return false
      lastUsedAt = used
    }
  }
  if (lastUsedAt === null || lastUsedAt === 0) return false
  if (now - lastUsedAt >= TERMINAL_USAGE_REFRESH_MS) return false
  return newestOther < lastUsedAt
}
