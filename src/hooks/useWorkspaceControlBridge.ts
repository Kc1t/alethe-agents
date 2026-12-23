import { useEffect } from 'react'

import { listenerCleanup } from '../lib/tauri/listeners'
import { listenWorkspaceControl, replyWorkspaceControl } from '../lib/tauri/workspaceControl'
import { handleWorkspaceRequest } from '../lib/workspaceControl'

/** Lets the agents that may control the workspace read and change what this window holds. */
export function useWorkspaceControlBridge(): void {
  useEffect(
    () =>
      listenerCleanup(
        listenWorkspaceControl(({ id, request }) => {
          handleWorkspaceRequest(request)
            .then(
              (result) => ({ result }),
              (error: unknown) => ({
                error: error instanceof Error ? error.message : String(error),
              }),
            )
            .then((answer) => replyWorkspaceControl(id, answer))
            .catch((error: unknown) => {
              console.warn('[workspace-control] could not answer:', error)
            })
        }),
        () => undefined,
      ),
    [],
  )
}
