import { useEffect, useState } from 'react'

import { type AppSetup, type OtherApp, scanOtherApps } from '../../../lib/tauri'
import { withTimeout } from './withTimeout'

const SCAN_TIMEOUT_MS = 8000

export type OtherApps = {
  found: readonly AppSetup[]
  chosen: readonly AppSetup[]
  onToggle: (app: OtherApp) => void
}

export function useOtherApps(): OtherApps {
  const [found, setFound] = useState<readonly AppSetup[]>([])
  const [declined, setDeclined] = useState<readonly OtherApp[]>([])
  useEffect(() => {
    let cancelled = false
    void withTimeout(scanOtherApps(), SCAN_TIMEOUT_MS, []).then((apps) => {
      if (!cancelled) setFound(apps)
    })
    return () => {
      cancelled = true
    }
  }, [])
  return {
    found,
    chosen: found.filter(({ app }) => !declined.includes(app)),
    onToggle: (app) =>
      setDeclined((current) =>
        current.includes(app) ? current.filter((id) => id !== app) : [...current, app],
      ),
  }
}
