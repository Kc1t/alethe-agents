import { describe, expect, it } from 'vitest'

import { installToast } from './engineInstall'

const tr = (key: string, params?: Record<string, string>) =>
  params ? `${key}:${JSON.stringify(params)}` : key

describe('installToast', () => {
  it('announces a download once', () => {
    const first = installToast({ phase: 'downloading', received: 0, total: 10 }, false, tr)
    expect(first.toast?.title).toBe('voiceEngine.downloadingTitle')
    expect(first.announced).toBe(true)
    const later = installToast({ phase: 'downloading', received: 5, total: 10 }, true, tr)
    expect(later.toast).toBeNull()
    expect(later.announced).toBe(true)
  })

  it('reports ready only after an announced download', () => {
    expect(installToast({ phase: 'ready' }, false, tr).toast).toBeNull()
    const done = installToast({ phase: 'ready' }, true, tr)
    expect(done.toast?.title).toBe('voiceEngine.readyTitle')
    expect(done.announced).toBe(false)
  })

  it('always reports a failure with its reason', () => {
    const failed = installToast({ phase: 'failed', error: 'offline' }, false, tr)
    expect(failed.toast?.body).toBe('voiceEngine.failedBody:{"error":"offline"}')
    expect(failed.announced).toBe(false)
  })
})
