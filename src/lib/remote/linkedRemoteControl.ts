import { useProjectsStore } from '../../stores/projectsStore'
import { linkedComputers } from '../tauri/linkedComputers'
import { remoteControlConnectedDevices } from '../tauri/misc'

let turnedOnForLinks = false

/**
 * Turns remote control on when a linked computer may work here. The person already agreed to this
 * by linking a computer and allowing its agents. No computer counts while linked computers are off.
 * Returns whether it did.
 */
export async function turnOnForLinkedComputers(): Promise<boolean> {
  const linked = await linkedComputers().catch(() => [])
  const { preferences, setPreferences } = useProjectsStore.getState()
  if (linked.length === 0 || !preferences.remoteAllowComputerControl) return false
  if (!preferences.remoteEnabled) turnedOnForLinks = true
  setPreferences({ remoteEnabled: true })
  return true
}

/** Undoes `turnOnForLinkedComputers`, unless a phone is using remote control by now. */
export async function turnOffForLinkedComputers(): Promise<void> {
  if (!turnedOnForLinks) return
  turnedOnForLinks = false
  const devices = await remoteControlConnectedDevices().catch(() => 1)
  if (devices === 0) useProjectsStore.getState().setPreferences({ remoteEnabled: false })
}
