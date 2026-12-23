import { type MutableRefObject, useRef } from 'react'

import { usePolling } from '../../hooks/usePolling'
import { getCachedAntigravityUsage } from '../../lib/usage/antigravityUsageCache'
import { loadClaudeUsage } from '../../lib/usage/claudeUsageCache'
import { getCachedCodexUsage } from '../../lib/usage/codexUsageCache'
import { getCachedKimiUsage } from '../../lib/usage/kimiUsageCache'
import { observeClaudeReset, observeCodexReset } from '../../lib/usage/limitResetWatch'
import { getCachedOpenCodeUsage } from '../../lib/usage/opencodeUsageCache'
import { useProjectsStore } from '../../stores/projectsStore'
import { useUiStore } from '../../stores/uiStore'

const CLAUDE_POLL_INTERVAL_MS = 5 * 60_000

/** Keeps the provider usage readings behind the top bar pills fresh while the window is active. */
export function useTitleBarUsagePolling(activeRef: MutableRefObject<boolean>): void {
  const setCodexUsage = useUiStore((s) => s.setCodexUsage)
  const setAntigravityUsage = useUiStore((s) => s.setAntigravityUsage)
  const setKimiUsage = useUiStore((s) => s.setKimiUsage)
  const setOpenCodeUsage = useUiStore((s) => s.setOpenCodeUsage)
  const usageAccess = useProjectsStore((s) => s.preferences.usageAccess)

  // Each provider polls only while its usage reading is on: off schedules no timer at all.
  usePolling(
    async (isCancelled) => {
      if (!activeRef.current) return
      const usage = await loadClaudeUsage()
      if (usage && !isCancelled()) observeClaudeReset(usage)
    },
    CLAUDE_POLL_INTERVAL_MS,
    usageAccess.claude,
    1500,
  )

  const codexFailuresRef = useRef(0)
  usePolling(
    async (isCancelled) => {
      if (!activeRef.current) return
      try {
        const usage = await getCachedCodexUsage()
        if (!isCancelled()) {
          setCodexUsage(usage)
          observeCodexReset(usage)
          codexFailuresRef.current = 0
        }
      } catch {
        codexFailuresRef.current += 1
        if (codexFailuresRef.current >= 3 && !isCancelled()) setCodexUsage(null)
      }
    },
    CLAUDE_POLL_INTERVAL_MS,
    usageAccess.codex,
    2500,
  )

  usePolling(
    async (isCancelled) => {
      if (!activeRef.current) return
      try {
        const usage = await getCachedAntigravityUsage()
        if (!isCancelled()) setAntigravityUsage(usage)
      } catch {
        if (!isCancelled()) setAntigravityUsage(null)
      }
    },
    CLAUDE_POLL_INTERVAL_MS,
    usageAccess.antigravity,
    3000,
  )

  usePolling(
    async (isCancelled) => {
      if (!activeRef.current) return
      try {
        const usage = await getCachedKimiUsage()
        if (!isCancelled()) setKimiUsage(usage)
      } catch {
        if (!isCancelled()) setKimiUsage(null)
      }
    },
    60_000,
    usageAccess.kimi,
  )

  usePolling(
    async (isCancelled) => {
      if (!activeRef.current) return
      try {
        const usage = await getCachedOpenCodeUsage()
        if (!isCancelled()) setOpenCodeUsage(usage)
      } catch {
        if (!isCancelled()) setOpenCodeUsage(null)
      }
    },
    60_000,
    usageAccess.opencode,
  )
}
