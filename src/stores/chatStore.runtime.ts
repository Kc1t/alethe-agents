/** Live agent-process registries of the chat store, shared by its engine and actions. */
import type { UnlistenFn } from '@tauri-apps/api/event'

import { CANCELLED } from './chatStore.constants'
import type { AcpLink, ChatStarting, CodexLink, ProcessInfo } from './chatStore.types'

export const processes = new Map<string, ProcessInfo>()
export const listeners = new Map<string, UnlistenFn[]>()
export const starting = new Map<string, ChatStarting>()
export const codexLinks = new Map<string, CodexLink>()
export const acpLinks = new Map<string, AcpLink>()

export function detach(id: string) {
  for (const unlisten of listeners.get(id) ?? []) unlisten()
  listeners.delete(id)
  processes.delete(id)
  const link = codexLinks.get(id)
  const acpLink = acpLinks.get(id)
  codexLinks.delete(id)
  acpLinks.delete(id)
  link?.reject(new Error('process stopped'))
  for (const waiter of [
    ...(link?.waiting.values() ?? []),
    ...(acpLink?.waiting.values() ?? []),
    ...(acpLink?.guardWaiters ?? []),
  ])
    waiter.reject(new Error('process stopped'))
}

/** One start of a chat at a time: two share its events, and the end of one would stop the other. */
export async function runStart(id: string, run: (start: ChatStarting) => Promise<void>) {
  const before = starting.get(id)
  let settle: () => void = () => undefined
  const settled = new Promise<void>((resolve) => {
    settle = resolve
  })
  const start = { cancelled: false, settled }
  starting.set(id, start)
  try {
    await before?.settled
    if (start.cancelled) throw new Error(CANCELLED)
    await run(start)
  } finally {
    if (starting.get(id) === start) starting.delete(id)
    settle()
  }
}

/** Stops the start a chat is in the middle of; false when there is none. */
export function cancelStart(id: string): boolean {
  const start = starting.get(id)
  if (!start) return false
  start.cancelled = true
  // OpenCode can take many seconds to open a session; without its connection it gives up at once
  if (acpLinks.has(id)) detach(id)
  return true
}
