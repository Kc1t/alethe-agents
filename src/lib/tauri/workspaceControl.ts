import { invoke } from '@tauri-apps/api/core'
import { listen, type UnlistenFn } from '@tauri-apps/api/event'

import type { WorkspaceRequest } from '../workspaceControl/types'

export type WorkspaceControlEvent = { id: string; request: WorkspaceRequest }

/** Fires when an agent uses a tool that needs the projects or terminals this window holds. */
export function listenWorkspaceControl(
  handler: (event: WorkspaceControlEvent) => void,
): Promise<UnlistenFn> {
  return listen<WorkspaceControlEvent>('workspace-control://request', (event) =>
    handler(event.payload),
  )
}

/** Answers one request, with what it found or with why it could not be done. */
export async function replyWorkspaceControl(
  id: string,
  answer: { result: unknown } | { error: string },
): Promise<void> {
  await invoke('workspace_control_reply', {
    id,
    result: 'result' in answer ? (answer.result ?? null) : null,
    error: 'error' in answer ? answer.error : null,
  })
}
