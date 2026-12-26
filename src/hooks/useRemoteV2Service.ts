import { useEffect } from 'react'

import { translate } from '../lib/i18n'
import { createRemoteV2Session, openRemoteV2Session } from '../lib/remote/remoteV2Sessions'
import {
  listenRemoteV2Activity,
  listenRemoteV2Changed,
  listenRemoteV2CreateSession,
  listenRemoteV2OpenSession,
  type RemoteV2ActivityKind,
  type RemoteV2CreateSessionEvent,
  remoteV2SessionCreated,
} from '../lib/tauri'
import { listenerCleanup } from '../lib/tauri/listeners'
import { useProjectsStore } from '../stores/projectsStore'
import { useUiStore } from '../stores/uiStore'

type MessageKey = Parameters<typeof translate>[1]

const ACTIVITY_TITLES: Record<RemoteV2ActivityKind, MessageKey> = {
  message: 'remote.v2.activityMessage',
  started: 'remote.v2.activityStarted',
  stopped: 'remote.v2.activityStopped',
  resumed: 'remote.v2.activityResumed',
  answered: 'remote.v2.activityAnswered',
  allowed: 'remote.v2.activityAllowed',
  denied: 'remote.v2.activityDenied',
}

const ignoreUnlistenError = (): void => undefined

function pushToast(title: MessageKey, body: string, params: Record<string, string> = {}): void {
  const locale = useProjectsStore.getState().preferences.language
  useUiStore.getState().pushToast({ title: translate(locale, title, params), body })
}

async function answerCreateSession(event: RemoteV2CreateSessionEvent): Promise<void> {
  try {
    const sessionId = await createRemoteV2Session(event)
    await remoteV2SessionCreated(event.requestId, { sessionId })
  } catch (error) {
    await remoteV2SessionCreated(event.requestId, { error: String(error) }).catch(() => undefined)
  }
}

/**
 * The window's side of remote access v2: the tabs a paired phone starts or resumes, a toast for
 * what it did (as v1 does for its messages), and a nudge when a phone waits for the four words.
 */
export function useRemoteV2Service(): void {
  const hydrated = useProjectsStore((store) => store.hydrated)

  useEffect(() => {
    if (!hydrated) return
    const stops = [
      listenerCleanup(
        listenRemoteV2CreateSession((event) => void answerCreateSession(event)),
        ignoreUnlistenError,
      ),
      listenerCleanup(
        listenRemoteV2OpenSession((event) => {
          openRemoteV2Session(event)
        }),
        ignoreUnlistenError,
      ),
      listenerCleanup(
        listenRemoteV2Activity((event) => {
          const title = ACTIVITY_TITLES[event.kind]
          if (title) pushToast(title, event.text, { device: event.device })
        }),
        ignoreUnlistenError,
      ),
      listenerCleanup(
        listenRemoteV2Changed((event) => {
          if (!event.pairingRequest) return
          const locale = useProjectsStore.getState().preferences.language
          pushToast(
            'remote.v2.pairingRequestToastTitle',
            translate(locale, 'remote.v2.pairingRequestToastBody'),
          )
        }),
        ignoreUnlistenError,
      ),
    ]
    return () => stops.forEach((stop) => stop())
  }, [hydrated])
}
