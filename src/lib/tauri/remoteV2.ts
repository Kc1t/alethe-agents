import { invoke } from '@tauri-apps/api/core'
import { listen, type UnlistenFn } from '@tauri-apps/api/event'

/** Event names of remote access v2 (`src-tauri/src/remote/v2/app_desktop.rs`). */
export const REMOTE_V2_EVENTS = {
  changed: 'remote-v2://changed',
  createSession: 'remote-v2://create-session',
  openSession: 'remote-v2://open-session',
  activity: 'remote-v2://activity',
} as const

export type RemoteV2Pairing = {
  /** The typed code, when this computer has an IPv4 address on the network. */
  code: string | null
  /** Unix milliseconds. */
  expiresAt: number
  qrSvg: string
}

export type RemoteV2PairingRequest = {
  id: number
  name: string
  os: string
  model: string | null
  words: string[]
}

export type RemoteV2Device = {
  id: string
  name: string
  os: string
  model: string | null
  /** Unix milliseconds. */
  pairedAt: number
  lastSeenAt: number
  connected: boolean
}

export type RemoteV2Info = {
  enabled: boolean
  running: boolean
  starting: boolean
  port: number | null
  error: string | null
  pairing: RemoteV2Pairing | null
  request: RemoteV2PairingRequest | null
  devices: RemoteV2Device[]
  /** Names of removed phones whose removal is not saved yet: a restart could trust them again. */
  unsavedRemovals: string[]
}

export type RemoteV2PairingAction =
  | { kind: 'open' }
  | { kind: 'close' }
  | { kind: 'approve'; id: number }
  | { kind: 'reject'; id: number }

export type RemoteV2Agent = 'claude' | 'codex'

/** A phone asked for a new agent tab; the window creates it and answers with its id. */
export type RemoteV2CreateSessionEvent = {
  requestId: number
  projectId: string
  agent: RemoteV2Agent
  task: string
  extraArgs: string[]
  separateBranch: boolean
  device: string
}

/** A phone resumed a tab whose terminal is closed; showing the tab starts it. */
export type RemoteV2OpenSessionEvent = {
  projectId: string
  terminalId: string
  tabId: string
}

export const REMOTE_V2_ACTIVITY_KINDS = [
  'message',
  'started',
  'stopped',
  'resumed',
  'answered',
  'allowed',
  'denied',
] as const

export type RemoteV2ActivityKind = (typeof REMOTE_V2_ACTIVITY_KINDS)[number]

/** What a phone did. `text` is the message or task, or the session's title. */
export type RemoteV2ActivityEvent = {
  device: string
  kind: RemoteV2ActivityKind
  text: string
}

export type RemoteV2ChangedEvent = {
  pairingRequest: boolean
}

export function remoteV2Info(): Promise<RemoteV2Info> {
  return invoke<RemoteV2Info>('remote_v2_info')
}

export function setRemoteV2Enabled(enabled: boolean): Promise<RemoteV2Info> {
  return invoke<RemoteV2Info>('remote_v2_set_enabled', { enabled })
}

export function remoteV2Pairing(action: RemoteV2PairingAction): Promise<RemoteV2Info> {
  return invoke<RemoteV2Info>('remote_v2_pairing', { action })
}

export function revokeRemoteV2Device(id: string): Promise<RemoteV2Info> {
  return invoke<RemoteV2Info>('remote_v2_revoke_device', { id })
}

export function remoteV2SessionCreated(
  requestId: number,
  result: { sessionId: string } | { error: string },
): Promise<void> {
  return invoke<void>('remote_v2_session_created', {
    requestId,
    sessionId: 'sessionId' in result ? result.sessionId : null,
    error: 'error' in result ? result.error : null,
  })
}

export function listenRemoteV2Changed(
  handler: (event: RemoteV2ChangedEvent) => void,
): Promise<UnlistenFn> {
  return listen<RemoteV2ChangedEvent>(REMOTE_V2_EVENTS.changed, (event) => handler(event.payload))
}

export function listenRemoteV2CreateSession(
  handler: (event: RemoteV2CreateSessionEvent) => void,
): Promise<UnlistenFn> {
  return listen<RemoteV2CreateSessionEvent>(REMOTE_V2_EVENTS.createSession, (event) =>
    handler(event.payload),
  )
}

export function listenRemoteV2OpenSession(
  handler: (event: RemoteV2OpenSessionEvent) => void,
): Promise<UnlistenFn> {
  return listen<RemoteV2OpenSessionEvent>(REMOTE_V2_EVENTS.openSession, (event) =>
    handler(event.payload),
  )
}

export function listenRemoteV2Activity(
  handler: (event: RemoteV2ActivityEvent) => void,
): Promise<UnlistenFn> {
  return listen<RemoteV2ActivityEvent>(REMOTE_V2_EVENTS.activity, (event) => handler(event.payload))
}
