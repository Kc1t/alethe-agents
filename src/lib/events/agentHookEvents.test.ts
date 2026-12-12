import { beforeEach, describe, expect, it, vi } from 'vitest'

import type { AgentHookPayload } from '../../stores/agentCanvasStore'
import { onAgentHook, onAgentHookFor } from './agentHookEvents'

const tauri = vi.hoisted(() => ({
  handler: undefined as undefined | ((event: { payload: AgentHookPayload }) => void),
  listen: vi.fn(),
}))
vi.mock('@tauri-apps/api/event', () => ({
  listen: tauri.listen,
}))

const emit = (payload: AgentHookPayload) => tauri.handler?.({ payload })

beforeEach(() => {
  tauri.listen.mockReset()
  tauri.listen.mockImplementation(async (_name: string, handler: typeof tauri.handler) => {
    tauri.handler = handler
    return () => {
      tauri.handler = undefined
    }
  })
})

describe('agent hook dispatcher', () => {
  it('serves every subscriber from one Tauri listener', async () => {
    const all = vi.fn()
    const forPane = vi.fn()
    const offAll = await onAgentHook(all)
    const offPane = await onAgentHookFor('pty-1', forPane)

    emit({ hook_event_name: 'Stop', plannerId: 'pty-1' })

    expect(tauri.listen).toHaveBeenCalledTimes(1)
    expect(all).toHaveBeenCalledTimes(1)
    expect(forPane).toHaveBeenCalledTimes(1)
    offAll()
    offPane()
    expect(tauri.handler).toBeUndefined()
  })

  it('routes hooks only to the terminal they came from', async () => {
    const first = vi.fn()
    const second = vi.fn()
    const offFirst = await onAgentHookFor('pty-1', first)
    const offSecond = await onAgentHookFor('pty-2', second)

    emit({ hook_event_name: 'SessionStart', plannerId: 'pty-2' })
    emit({ hook_event_name: 'SessionStart' })

    expect(first).not.toHaveBeenCalled()
    expect(second).toHaveBeenCalledTimes(1)
    offSecond()
    emit({ hook_event_name: 'SessionStart', plannerId: 'pty-2' })
    expect(second).toHaveBeenCalledTimes(1)
    offFirst()
    expect(tauri.handler).toBeUndefined()
  })
})
