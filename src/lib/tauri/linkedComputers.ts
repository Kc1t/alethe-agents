import { invoke } from '@tauri-apps/api/core'
import { listen, type UnlistenFn } from '@tauri-apps/api/event'

export type ComputerPlatform = 'macos' | 'windows' | 'linux'

export type LinkedComputer = {
  id: string
  name: string
  platform: ComputerPlatform
  linkedAt: string
}

export type LinkedComputerStatus = {
  id: string
  name: string
  platform: ComputerPlatform
  online: boolean
  /** Null while it does not answer; false when it does not let linked computers control it. */
  allowsControl: boolean | null
  /** What it said when it was reached and refused this computer. */
  problem: string | null
}

export type LinkErrorKind =
  | 'invalidLink'
  | 'expiredLink'
  | 'ownLink'
  | 'limitReached'
  | 'unsupported'
  | 'unreachable'
  | 'unanswered'
  | 'refused'

export type LinkError = { kind: LinkErrorKind; message: string }

export async function linkedComputers(): Promise<LinkedComputer[]> {
  return invoke<LinkedComputer[]>('linked_computers_list')
}

/** Asks every linked computer whether it answers; one that is off costs a few seconds. */
export async function linkedComputersStatus(): Promise<LinkedComputerStatus[]> {
  return invoke<LinkedComputerStatus[]>('linked_computers_status')
}

/** Links with the computer whose pairing link was pasted; rejects with a `LinkError`. */
export async function connectLinkedComputer(link: string): Promise<LinkedComputer[]> {
  return invoke<LinkedComputer[]>('linked_computers_connect', { link })
}

/** Unlinks here, and tells the other computer when it answers. */
export async function removeLinkedComputer(id: string): Promise<LinkedComputer[]> {
  return invoke<LinkedComputer[]>('linked_computers_remove', { id })
}

export async function setLinkedComputersAllowed(allowed: boolean): Promise<void> {
  await invoke('linked_computers_set_allowed', { allowed })
}

export function listenLinkedComputersChanged(handler: () => void): Promise<UnlistenFn> {
  return listen('remote://computers-changed', () => handler())
}
