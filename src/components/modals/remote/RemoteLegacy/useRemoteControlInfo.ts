import { useCallback, useEffect, useState } from 'react'

import {
  type RemoteControlInfo,
  remoteControlInfo,
  remoteControlTailscaleStatus,
  type TailscaleStatus,
} from '../../../../lib/tauri'
import { REMOTE_LEGACY_POLL_MS, REMOTE_LEGACY_TAILSCALE_POLL_MS } from './remoteLegacy.constants'

export type RemoteControlState = {
  info: RemoteControlInfo | null
  tailscale: TailscaleStatus | null
  error: string | null
  busy: boolean
  update: (operation: () => Promise<RemoteControlInfo>) => Promise<void>
}

/** Browser access (v1) as the page shows it: its state every second, Tailscale every five. */
export function useRemoteControlInfo(): RemoteControlState {
  const [info, setInfo] = useState<RemoteControlInfo | null>(null)
  const [tailscale, setTailscale] = useState<TailscaleStatus | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const refresh = useCallback(async () => {
    try {
      const next = await remoteControlInfo()
      setInfo((current) =>
        current && JSON.stringify(current) === JSON.stringify(next) ? current : next,
      )
      setError(null)
    } catch (value) {
      setError(String(value))
    }
  }, [])

  useEffect(() => {
    void refresh()
    const timer = window.setInterval(() => void refresh(), REMOTE_LEGACY_POLL_MS)
    return () => window.clearInterval(timer)
  }, [refresh])

  useEffect(() => {
    const check = () =>
      void remoteControlTailscaleStatus()
        .then(setTailscale)
        .catch(() => undefined)
    check()
    const timer = window.setInterval(check, REMOTE_LEGACY_TAILSCALE_POLL_MS)
    return () => window.clearInterval(timer)
  }, [])

  const update = useCallback(async (operation: () => Promise<RemoteControlInfo>) => {
    setBusy(true)
    try {
      setInfo(await operation())
      setError(null)
    } catch (value) {
      setError(String(value))
    } finally {
      setBusy(false)
    }
  }, [])

  return { info, tailscale, error, busy, update }
}
