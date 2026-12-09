import { useEffect } from 'react'

import { getLocale, translate } from '../lib/i18n'
import { notifyLowBalance } from '../lib/notifications'
import {
  type OpenCodeGoAlertLevel,
  openCodeGoAlertLevel,
  openCodeGoWorstWindow,
  shouldWarn,
} from '../lib/opencodeGoAlerts'
import { getCachedOpenCodeGoUsage } from '../lib/opencodeGoUsageCache'
import type { OpenCodeGoUsage } from '../lib/tauri'
import { useProjectsStore } from '../stores/projectsStore'
import { useUiStore } from '../stores/uiStore'

const POLL_MS = 5 * 60_000
const STARTUP_DELAY_MS = 3500

/** The level last warned about, for the life of the window: a restart warns once more. */
let lastWarned: OpenCodeGoAlertLevel = 'none'

function warn(level: Exclude<OpenCodeGoAlertLevel, 'none'>, usage: OpenCodeGoUsage): void {
  const worst = openCodeGoWorstWindow(usage)
  if (!worst) return
  const locale = getLocale()
  void notifyLowBalance(
    translate(locale, `openCodeGo.alert.${level}Title`),
    translate(locale, `openCodeGo.alert.${level}Body`, {
      pct: Math.round(worst.percent),
      window: translate(
        locale,
        `widget.${worst.id === 'rolling' ? 'usage5h' : worst.id === 'weekly' ? 'week' : 'month'}`,
      ),
    }),
  )
}

/**
 * Reads OpenCode Go usage while its reading is on, for the topbar, the usage cards and the
 * allowance warnings, and warns once each time a window reaches a worse level.
 */
export function useOpenCodeGoUsage(): void {
  const access = useProjectsStore((s) => s.preferences.usageAccess['opencode-go'])
  const setUsage = useUiStore((s) => s.setOpenCodeGoUsage)

  useEffect(() => {
    if (!access) {
      lastWarned = 'none'
      return
    }
    let cancelled = false
    const tick = async () => {
      try {
        const usage = await getCachedOpenCodeGoUsage()
        if (cancelled) return
        setUsage(usage)
        const level = openCodeGoAlertLevel(usage)
        if (level === 'none') lastWarned = 'none'
        else if (shouldWarn(lastWarned, level)) {
          lastWarned = level
          warn(level, usage)
        }
      } catch {
        if (!cancelled) setUsage(null)
      }
    }
    const startup = window.setTimeout(() => void tick(), STARTUP_DELAY_MS)
    const interval = window.setInterval(() => void tick(), POLL_MS)
    return () => {
      cancelled = true
      window.clearTimeout(startup)
      window.clearInterval(interval)
    }
  }, [access, setUsage])
}
