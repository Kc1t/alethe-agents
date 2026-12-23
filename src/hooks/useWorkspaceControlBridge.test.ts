import { renderHook, waitFor } from '@testing-library/react'
import { beforeEach, expect, it, vi } from 'vitest'

import type { WorkspaceControlEvent } from '../lib/tauri/workspaceControl'
import { useWorkspaceControlBridge } from './useWorkspaceControlBridge'

const mocks = vi.hoisted(() => ({
  handle: vi.fn(),
  reply: vi.fn(async () => undefined),
  stop: vi.fn(),
  listener: null as ((event: WorkspaceControlEvent) => void) | null,
}))
vi.mock('../lib/workspaceControl', () => ({ handleWorkspaceRequest: mocks.handle }))
vi.mock('../lib/tauri/workspaceControl', () => ({
  replyWorkspaceControl: mocks.reply,
  listenWorkspaceControl: async (handler: (event: WorkspaceControlEvent) => void) => {
    mocks.listener = handler
    return mocks.stop
  },
}))

const ask = (id: string) => mocks.listener?.({ id, request: { kind: 'workspace' } })

beforeEach(() => vi.clearAllMocks())

it('answers each request once, with its result or with why it failed', async () => {
  const { unmount } = renderHook(() => useWorkspaceControlBridge())
  mocks.handle.mockResolvedValueOnce({ projects: [] })
  ask('1')
  await waitFor(() => expect(mocks.reply).toHaveBeenCalledWith('1', { result: { projects: [] } }))
  mocks.handle.mockRejectedValueOnce(new Error('unknown project x'))
  ask('2')
  await waitFor(() => expect(mocks.reply).toHaveBeenCalledWith('2', { error: 'unknown project x' }))
  expect(mocks.reply).toHaveBeenCalledTimes(2)
  unmount()
  await waitFor(() => expect(mocks.stop).toHaveBeenCalled())
})
