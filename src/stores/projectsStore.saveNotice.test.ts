import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../lib/tauri', () => ({ recordFrontendError: vi.fn(async () => undefined) }))

import { noteProjectsSaved, noteProjectsSaveFailed } from './projectsStore.saveNotice'
import { useUiStore } from './uiStore'

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
  useUiStore.setState({ toasts: [], notifications: [] })
})

describe('projects save notice', () => {
  it('warns once per run of failures, offers a retry, and confirms the next save', () => {
    const retry = vi.fn()
    noteProjectsSaveFailed(new Error('disk full'), retry)
    noteProjectsSaveFailed(new Error('disk full'), retry)
    let toasts = useUiStore.getState().toasts
    expect(toasts).toHaveLength(1)
    expect(toasts[0]).toMatchObject({
      title: "Couldn't save your projects",
      body: 'disk full. Retrying.',
    })
    toasts[0].actions?.[0].run()
    expect(retry).toHaveBeenCalledOnce()

    noteProjectsSaved()
    toasts = useUiStore.getState().toasts
    expect(toasts.map((toast) => toast.title)).toEqual(['Projects saved'])
    noteProjectsSaved()
    expect(useUiStore.getState().toasts).toHaveLength(1)
  })

  it('says nothing when saves keep working', () => {
    noteProjectsSaved()
    expect(useUiStore.getState().toasts).toEqual([])
  })
})
