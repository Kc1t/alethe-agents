import { useCallback, useEffect, useState } from 'react'

import { listenRemoteV2Changed, type RemoteV2Info, remoteV2Info } from '../../../../lib/tauri'
import { listenerCleanup } from '../../../../lib/tauri/listeners'
import { REMOTE_V2_POLL_MS } from './remoteV2.constants'

export type RemoteV2State = {
  info: RemoteV2Info | null
  /** When the state was last read, for the pairing countdown. */
  now: number
  error: string | null
  busy: boolean
  run: (operation: () => Promise<RemoteV2Info>) => Promise<void>
}

const ignoreUnlistenError = (): void => undefined

/** Remote access v2 as the page shows it: read every second and whenever the host reports a change. */
export function useRemoteV2Info(): RemoteV2State {
  const [info, setInfo] = useState<RemoteV2Info | null>(null)
  const [now, setNow] = useState(() => Date.now())
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const refresh = useCallback(async () => {
    try {
      const next = await remoteV2Info()
      setInfo((current) =>
        current && JSON.stringify(current) === JSON.stringify(next) ? current : next,
      )
      setNow(Date.now())
    } catch (cause) {
      setError(String(cause))
    }
  }, [])

  useEffect(() => {
    void refresh()
    const timer = window.setInterval(() => void refresh(), REMOTE_V2_POLL_MS)
    const stop = listenerCleanup(
      listenRemoteV2Changed(() => void refresh()),
      ignoreUnlistenError,
    )
    return () => {
      window.clearInterval(timer)
      stop()
    }
  }, [refresh])

  const run = useCallback(async (operation: () => Promise<RemoteV2Info>) => {
    setBusy(true)
    try {
      setInfo(await operation())
      setNow(Date.now())
      setError(null)
    } catch (cause) {
      setError(String(cause))
    } finally {
      setBusy(false)
    }
  }, [])

  return { info, now, error, busy, run }
}
