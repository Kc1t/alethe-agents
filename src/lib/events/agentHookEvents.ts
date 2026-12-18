import { listen } from '@tauri-apps/api/event'

import type { AgentHookPayload } from '../../stores/agentCanvasStore'
import { createSharedListener, type ListenerRegistration } from './sharedListener'

/** Tauri event the backend emits for every agent hook (agent_events.rs). */
export const AGENT_HOOK_EVENT = 'agent-hook'

type HookHandler = (payload: AgentHookPayload) => void

const plannerHandlers = new Map<string, Set<HookHandler>>()

const hooks = createSharedListener<AgentHookPayload>((emit) =>
  listen<AgentHookPayload>(AGENT_HOOK_EVENT, (event) => emit(event.payload)),
)

function routeToPlanner(payload: AgentHookPayload): void {
  const handlers = payload.plannerId ? plannerHandlers.get(payload.plannerId) : undefined
  if (!handlers) return
  for (const handler of [...handlers]) handler(payload)
}

let plannerRoute: ListenerRegistration | null = null

/**
 * Subscribes to every agent hook through one shared Tauri listener. Resolves to the unsubscribe
 * once the listener is attached, like `listen`, so a caller can subscribe before it spawns.
 */
export async function onAgentHook(handler: HookHandler): Promise<() => void> {
  const { ready, remove } = hooks.add(handler)
  await ready
  return remove
}

/**
 * Subscribes to the hooks of one terminal (`plannerId`), routed by id instead of every subscriber
 * checking every hook.
 */
export async function onAgentHookFor(plannerId: string, handler: HookHandler): Promise<() => void> {
  let handlers = plannerHandlers.get(plannerId)
  if (!handlers) {
    handlers = new Set()
    plannerHandlers.set(plannerId, handlers)
  }
  handlers.add(handler)
  plannerRoute ??= hooks.add(routeToPlanner)
  const { ready } = plannerRoute
  let removed = false
  const remove = () => {
    if (removed) return
    removed = true
    const current = plannerHandlers.get(plannerId)
    current?.delete(handler)
    if (current?.size === 0) plannerHandlers.delete(plannerId)
    if (plannerHandlers.size > 0 || !plannerRoute) return
    plannerRoute.remove()
    plannerRoute = null
  }
  await ready
  return remove
}
