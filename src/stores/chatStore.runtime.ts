/** Live agent-process registries of the chat store, shared by its engine and actions. */
import type { UnlistenFn } from '@tauri-apps/api/event'

import type { CodexLink, ProcessInfo } from './chatStore.types'

export const processes = new Map<string, ProcessInfo>()
export const listeners = new Map<string, UnlistenFn[]>()
export const starting = new Map<string, { cancelled: boolean }>()
export const codexLinks = new Map<string, CodexLink>()

export function detach(id: string) {
  for (const unlisten of listeners.get(id) ?? []) unlisten()
  listeners.delete(id)
  processes.delete(id)
  const link = codexLinks.get(id)
  link?.reject(new Error('process stopped'))
  for (const waiter of link?.waiting.values() ?? []) waiter.reject(new Error('process stopped'))
  codexLinks.delete(id)
}
