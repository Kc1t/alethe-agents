import { act, cleanup, renderHook, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

import type { OrchestratorJobActivity } from '../../lib/tauri'

const bridge = vi.hoisted(() => ({ listen: vi.fn(), read: vi.fn() }))
vi.mock('../../lib/tauri', () => ({
  listenOrchestratorJobActivity: bridge.listen,
  orchestratorJobActivity: bridge.read,
}))

import { useWorkerActivity } from './useWorkerActivity'

const update = (jobId: string, text: string): OrchestratorJobActivity => ({
  jobId,
  items: [{ id: 'message', seq: 1, at: 1, kind: 'message', text }],
})

beforeEach(() => {
  bridge.listen.mockResolvedValue(() => {})
  bridge.read.mockImplementation(async (id: string) => update(id, id))
})
afterEach(() => {
  cleanup()
  vi.resetAllMocks()
})

it('registers live updates before reading the initial buffer', async () => {
  let registered: (off: () => void) => void = () => {}
  bridge.listen.mockReturnValue(new Promise<() => void>((resolve) => (registered = resolve)))
  const view = renderHook(() => useWorkerActivity('first'))
  await act(async () => {})
  expect(bridge.read).not.toHaveBeenCalled()
  await act(async () => registered(() => {}))
  await waitFor(() => expect(view.result.current.items[0]?.text).toBe('first'))
})

it('drops the previous job activity when the job changes', async () => {
  const view = renderHook(({ id }) => useWorkerActivity(id), { initialProps: { id: 'first' } })
  await waitFor(() => expect(view.result.current.items[0]?.text).toBe('first'))
  bridge.read.mockImplementation(() => new Promise(() => {}))
  view.rerender({ id: 'second' })
  expect(view.result.current.items).toEqual([])
  expect(view.result.current.available).toBeNull()
})

it('continues receiving live updates when the initial buffer fails', async () => {
  bridge.read.mockRejectedValue(new Error('Unavailable'))
  const view = renderHook(() => useWorkerActivity('first'))
  await waitFor(() => expect(view.result.current.available).toBe(false))
  await act(async () => bridge.listen.mock.calls[0][0](update('first', 'Live output')))
  expect(view.result.current.items[0]?.text).toBe('Live output')
})
