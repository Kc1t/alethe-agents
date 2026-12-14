import { useTerminalsStore } from '../../stores/terminalsStore'
import { isOrchestratorShellPty } from '../orchestrator/orchestratorShells'
import { forgetPty } from '../pty/ptyForgetters'
import { releaseSessionClaim } from '../sessions/sessionDiscovery'
import { removeSession } from '../sessions/sessionResume'
import { killPtys } from '../tauri'

export function cleanupPtys(ptyIds: Array<string | null | undefined>): void {
  const uniqueIds = Array.from(new Set(ptyIds.filter((id): id is string => Boolean(id))))
  if (uniqueIds.length === 0) return

  const { unregister } = useTerminalsStore.getState()
  const owned: string[] = []
  for (const ptyId of uniqueIds) {
    unregister(ptyId)
    // The orchestrator owns these shells: closing a view of one only detaches it, and the service
    // keeps running until it is stopped from the board.
    if (isOrchestratorShellPty(ptyId)) continue
    removeSession(ptyId)
    releaseSessionClaim(ptyId)
    forgetPty(ptyId)
    owned.push(ptyId)
  }
  if (owned.length === 0) return
  void killPtys(owned).catch(() => {
    // The PTYs may already have exited or been killed by another action.
  })
}
