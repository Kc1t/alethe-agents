import { getLocale, type MessageKey, translate } from '../../lib/i18n'
import type { LinkedComputerStatus, LinkError, LinkErrorKind } from '../../lib/tauri'

const ERROR_KEYS: Record<LinkErrorKind, MessageKey> = {
  invalidLink: 'computers.errorInvalid',
  expiredLink: 'computers.errorExpired',
  ownLink: 'computers.errorOwn',
  limitReached: 'computers.errorLimit',
  busy: 'computers.errorBusy',
  unsupported: 'computers.errorUnsupported',
  unreachable: 'computers.errorUnreachable',
  unanswered: 'computers.errorUnreachable',
  refused: 'computers.errorRefused',
}

const SYSTEM_NAMES: Record<string, string> = {
  macos: 'macOS',
  windows: 'Windows',
  linux: 'Linux',
}

export type ComputerState = 'checking' | 'online' | 'notAllowed' | 'refused' | 'offline'

export const STATE_KEYS = {
  checking: 'computers.checking',
  online: 'computers.online',
  notAllowed: 'computers.notAllowed',
  refused: 'computers.refusedState',
  offline: 'computers.offline',
} as const satisfies Record<ComputerState, MessageKey>

export const STATE_HINT_KEYS: Partial<Record<ComputerState, MessageKey>> = {
  notAllowed: 'computers.notAllowedHint',
  refused: 'computers.refusedHint',
  offline: 'computers.offlineHint',
}

export function errorKey(kind: LinkErrorKind): MessageKey {
  return ERROR_KEYS[kind]
}

function isLinkError(value: unknown): value is LinkError {
  return (
    typeof value === 'object' &&
    value !== null &&
    'kind' in value &&
    typeof value.kind === 'string' &&
    value.kind in ERROR_KEYS
  )
}

export function linkErrorText(failure: unknown): string {
  return isLinkError(failure) ? translate(getLocale(), errorKey(failure.kind)) : String(failure)
}

export function systemName(platform: string): string {
  return SYSTEM_NAMES[platform] ?? platform
}

export function computerState(status: LinkedComputerStatus | undefined): ComputerState {
  if (!status) return 'checking'
  if (status.problem) return 'refused'
  if (!status.online) return 'offline'
  return status.allowsControl ? 'online' : 'notAllowed'
}

/** `123456` as `123 456`, which is easier to compare across two screens. */
export function spacedCode(code: string): string {
  return `${code.slice(0, 3)} ${code.slice(3)}`
}
