import { useEffect, useRef } from 'react'

import { translate } from '../lib/i18n'
import { openRemoteAgent } from '../lib/remote/remoteOpenAgent'
import {
  listenRemoteAutoDisabled,
  listenRemoteMessages,
  listenRemoteOpenAgent,
  listenRemoteStartFailed,
  setRemoteControlEnabled,
  setRemoteControlMaxDevices,
  setRemoteControlReachMode,
  setRemoteControlReadOnly,
  setRemoteControlSessionExpiry,
  setRemoteControlShellInput,
} from '../lib/tauri'
import { linkedComputers, setLinkedComputersAllowed } from '../lib/tauri/linkedComputers'
import { listenerCleanup } from '../lib/tauri/listeners'
import { flushProjectsState, useProjectsStore } from '../stores/projectsStore'
import { useUiStore } from '../stores/uiStore'

// The backend treats the highest id it has seen as the authoritative
// enable/disable request, so ids must keep growing across remounts and HMR.
let remoteControlRequestId = Date.now() * 1_000

const ignoreUnlistenError = (): void => undefined

function nextRemoteControlRequestId(): number {
  remoteControlRequestId += 1
  return remoteControlRequestId
}

/** The person already agreed to this by linking a computer and allowing its calls. */
async function turnOnForLinkedComputers(): Promise<boolean> {
  const linked = await linkedComputers().catch(() => [])
  const store = useProjectsStore.getState()
  if (linked.length === 0 || !store.preferences.remoteAllowComputerControl) return false
  store.setPreferences({ remoteEnabled: true })
  return true
}

const RETRY_DELAYS_MS = [5_000, 15_000, 60_000, 300_000]
let retries = 0
let retryTimer: number | undefined

/**
 * With another computer linked, a network that was not ready must not leave this one out of reach
 * until somebody notices.
 */
function retryForLinkedComputers(): void {
  const delay = RETRY_DELAYS_MS[Math.min(retries, RETRY_DELAYS_MS.length - 1)]
  window.clearTimeout(retryTimer)
  retryTimer = window.setTimeout(() => {
    void turnOnForLinkedComputers().then((isTrying) => {
      if (isTrying) retries += 1
    })
  }, delay)
}

function stopRetrying(): void {
  retries = 0
  window.clearTimeout(retryTimer)
}

export function useRemoteControlService() {
  const startupSyncedRef = useRef(false)
  const syncSequence = useRef(0)
  const syncQueue = useRef(Promise.resolve())
  const hydrated = useProjectsStore((store) => store.hydrated)
  const enabled = useProjectsStore((store) => store.preferences.remoteEnabled)
  const maxDevices = useProjectsStore((store) => store.preferences.remoteMaxDevices)
  const expiry = useProjectsStore((store) => store.preferences.remoteSessionExpirySecs)
  const readOnly = useProjectsStore((store) => store.preferences.remoteReadOnly)
  const allowShellInput = useProjectsStore((store) => store.preferences.remoteAllowShellInput)
  const allowComputers = useProjectsStore((store) => store.preferences.remoteAllowComputerControl)
  const useTailscale = useProjectsStore((store) => store.preferences.remoteUseTailscale)

  useEffect(() => {
    if (!hydrated) return
    const sequence = ++syncSequence.current
    const requestId = nextRemoteControlRequestId()

    // Remote control is off every time the app opens: a saved preference must not silently reopen a
    // network listener.
    let wanted = enabled
    if (!startupSyncedRef.current) {
      startupSyncedRef.current = true
      if (enabled) {
        useProjectsStore.getState().setPreferences({ remoteEnabled: false })
        wanted = false
      }
      // The exception: a restart would otherwise end the link with other computers in silence.
      if (allowComputers) void turnOnForLinkedComputers()
    }

    if (!wanted) {
      // Disabling bypasses the queue: it must not wait behind a pending enable.
      void setRemoteControlEnabled(false, requestId).catch((error: unknown) => {
        if (useProjectsStore.getState().preferences.remoteEnabled) return
        const locale = useProjectsStore.getState().preferences.language
        useUiStore.getState().pushToast({
          title: translate(locale, 'remote.disableFailedTitle'),
          body: translate(locale, 'remote.disableFailedBody', { error: String(error) }),
        })
      })
      return
    }

    const sync = async () => {
      if (sequence !== syncSequence.current) return

      try {
        // Fail closed: every policy must be applied before a listener opens.
        await Promise.all([
          setRemoteControlMaxDevices(maxDevices),
          setRemoteControlSessionExpiry(expiry),
          setRemoteControlReadOnly(readOnly),
          setRemoteControlShellInput(allowShellInput),
          setLinkedComputersAllowed(allowComputers),
        ])
        if (sequence !== syncSequence.current) return
        await setRemoteControlReachMode(useTailscale)
        if (sequence !== syncSequence.current) return

        const status = await setRemoteControlEnabled(true, requestId)
        if (sequence !== syncSequence.current) return
        if (!status.enabled) {
          throw new Error('Remote control did not report active listeners.')
        }
        stopRetrying()
      } catch (error) {
        if (sequence !== syncSequence.current) return
        const store = useProjectsStore.getState()
        if (!store.preferences.remoteEnabled) return

        const stopError = await setRemoteControlEnabled(false, requestId).then(
          () => null,
          (stopFailure: unknown) => stopFailure,
        )
        if (sequence !== syncSequence.current) return

        const locale = store.preferences.language
        store.setPreferences({ remoteEnabled: false })
        const persistenceError = await flushProjectsState().then(
          () => null,
          (saveFailure: unknown) => saveFailure,
        )
        if (stopError || persistenceError) {
          useUiStore.getState().pushToast({
            title: translate(locale, 'remote.rollbackFailedTitle'),
            body: translate(locale, 'remote.rollbackFailedBody', {
              error: String(error),
              rollbackError: String(stopError ?? persistenceError),
            }),
          })
          return
        }
        retryForLinkedComputers()
        // The person already read it once.
        if (retries > 0) return
        useUiStore.getState().pushToast({
          title: translate(locale, 'remote.enableFailedTitle'),
          body: translate(locale, 'remote.enableFailedBody', { error: String(error) }),
        })
      }
    }

    syncQueue.current = syncQueue.current.catch(() => undefined).then(sync)
  }, [
    allowComputers,
    allowShellInput,
    enabled,
    expiry,
    hydrated,
    maxDevices,
    readOnly,
    useTailscale,
  ])

  useEffect(() => {
    if (!hydrated) return
    return listenerCleanup(
      listenRemoteStartFailed(() => {
        const locale = useProjectsStore.getState().preferences.language
        useProjectsStore.getState().setPreferences({ remoteEnabled: false })
        retryForLinkedComputers()
        // The person already read it once.
        if (retries > 0) return
        useUiStore.getState().pushToast({
          title: translate(locale, 'remote.startFailedToastTitle'),
          body: translate(locale, 'remote.startFailedToastBody'),
        })
      }),
      ignoreUnlistenError,
    )
  }, [hydrated])

  useEffect(() => {
    if (!enabled) return
    const stops = [
      listenerCleanup(
        listenRemoteOpenAgent((event) => {
          if (!openRemoteAgent(event)) return
          const locale = useProjectsStore.getState().preferences.language
          useUiStore.getState().pushToast({
            title: translate(locale, 'remote.openAgentToastTitle', { device: event.deviceName }),
            body: event.agent === 'claude' ? 'Claude Code' : 'Codex',
          })
        }),
        ignoreUnlistenError,
      ),
      listenerCleanup(
        listenRemoteMessages((event) => {
          const locale = useProjectsStore.getState().preferences.language
          useUiStore.getState().pushToast({
            title: translate(locale, 'remote.toastTitle', { device: event.deviceName }),
            body: event.preview,
          })
        }),
        ignoreUnlistenError,
      ),
      listenerCleanup(
        listenRemoteAutoDisabled(() => {
          const locale = useProjectsStore.getState().preferences.language
          useProjectsStore.getState().setPreferences({ remoteEnabled: false })
          useUiStore.getState().pushToast({
            title: translate(locale, 'remote.autoDisabledToastTitle'),
            body: translate(locale, 'remote.autoDisabledToastBody'),
          })
        }),
        ignoreUnlistenError,
      ),
    ]
    return () => stops.forEach((stop) => stop())
  }, [enabled])
}
