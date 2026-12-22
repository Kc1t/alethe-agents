import { invoke } from '@tauri-apps/api/core'

export type LinkedComputer = {
  id: string
  name: string
  platform: string
  linkedAt: string
}

export type LinkedComputerStatus = {
  id: string
  name: string
  platform: string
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
  | 'busy'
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

/** Turns being found, link requests and calls on or off as a whole. The links stay stored. */
export async function setLinkedComputersActive(active: boolean): Promise<void> {
  await invoke('linked_computers_set_active', { active })
}

export type NearbyComputer = { id: string; name: string; platform: string }

/** `tailscale` and `none`: nobody can be found there. `blocked`: the network could not be searched. */
export type LinkDeskNetwork = 'lan' | 'tailscale' | 'none' | 'blocked'

export type OutgoingLinkProgress =
  'comparing' | 'waiting' | 'linked' | 'refused' | 'expired' | 'failed'

/** The request made here. */
export type OutgoingLink = {
  name: string
  platform: string
  code: string
  progress: OutgoingLinkProgress
  error: LinkErrorKind | null
}

/** The request another computer made. */
export type IncomingLink = {
  name: string
  platform: string
  code: string
  /** Accepted here; the other side did not confirm yet. */
  accepted: boolean
  expiresIn: number
}

/** Everything about linking with a click, as `docs/COMPUTER_LINK.md` section 4 describes it. */
export type LinkDesk = {
  here: { name: string; platform: string }
  network: LinkDeskNetwork
  nearby: NearbyComputer[]
  outgoing: OutgoingLink | null
  incoming: IncomingLink | null
}

export async function linkDesk(): Promise<LinkDesk> {
  return invoke<LinkDesk>('link_desk')
}

/** This computer is announced, and looks for others, while its screen is open. */
export async function setLinkDeskOpen(open: boolean): Promise<LinkDesk> {
  return invoke<LinkDesk>('link_desk_set_open', { open })
}

/** Asks a computer found on the network; rejects with a `LinkError`. */
export async function askToLink(id: string): Promise<void> {
  await invoke('link_desk_ask', { id })
}

/** The person saw the same number on the other computer. */
export async function confirmLinkCode(): Promise<void> {
  await invoke('link_desk_confirm')
}

/** Gives up the request made here, or puts away one that ended. */
export async function cancelLink(): Promise<void> {
  await invoke('link_desk_cancel')
}

export async function answerLink(accept: boolean): Promise<boolean> {
  return invoke<boolean>('link_desk_answer', { accept })
}
