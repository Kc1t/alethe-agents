import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const plugin = vi.hoisted(() => ({ confirm: vi.fn(), open: vi.fn(), save: vi.fn() }))
vi.mock('@tauri-apps/plugin-dialog', () => plugin)

import { confirmAction } from './dialog'

beforeEach(() => {
  vi.clearAllMocks()
  vi.stubGlobal('__TAURI_INTERNALS__', {})
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('confirmAction', () => {
  it('answers with what the person picked in the native dialog', async () => {
    plugin.confirm.mockResolvedValueOnce(true).mockResolvedValueOnce(false)

    expect(await confirmAction('Delete it?')).toBe(true)
    expect(await confirmAction('Delete it?')).toBe(false)
    expect(plugin.confirm).toHaveBeenCalledWith('Delete it?', {
      title: 'Confirm',
      kind: 'warning',
      okLabel: 'Confirm',
      cancelLabel: 'Cancel',
    })
  })

  it('counts a dialog that fails, or that gives no clear answer, as "no"', async () => {
    plugin.confirm.mockRejectedValueOnce(new Error('command not found'))
    expect(await confirmAction('Delete it?')).toBe(false)

    plugin.confirm.mockResolvedValueOnce(undefined)
    expect(await confirmAction('Delete it?')).toBe(false)
  })

  it('answers "no" to a second click while the question is open, then asks again', async () => {
    let answer: (accepted: boolean) => void = () => undefined
    plugin.confirm.mockImplementationOnce(
      () => new Promise<boolean>((resolve) => (answer = resolve)),
    )

    const first = confirmAction('Delete it?')
    expect(await confirmAction('Delete it?')).toBe(false)
    expect(plugin.confirm).toHaveBeenCalledOnce()

    answer(true)
    expect(await first).toBe(true)

    plugin.confirm.mockResolvedValueOnce(true)
    expect(await confirmAction('Delete it?')).toBe(true)
  })

  it('uses the browser question outside the desktop app', async () => {
    vi.unstubAllGlobals()
    const browserConfirm = vi.fn(() => false)
    vi.stubGlobal('confirm', browserConfirm)

    expect(await confirmAction('Delete it?')).toBe(false)
    expect(browserConfirm).toHaveBeenCalledWith('Delete it?')
    expect(plugin.confirm).not.toHaveBeenCalled()
  })
})
