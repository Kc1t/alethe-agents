import { act, cleanup, render, renderHook, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { SubmitError } from './SubmitError'
import { useGuardedSubmit } from './useGuardedSubmit'

afterEach(cleanup)

describe('useGuardedSubmit', () => {
  it('ignores a second submit while the first runs', async () => {
    let finish: () => void = () => undefined
    const run = vi.fn(() => new Promise<void>((resolve) => (finish = resolve)))
    const { result } = renderHook(() => useGuardedSubmit(run))
    act(() => result.current.submit())
    act(() => result.current.submit())
    expect(run).toHaveBeenCalledOnce()
    expect(result.current.pending).toBe(true)
    await act(async () => finish())
    expect(result.current.pending).toBe(false)
  })

  it('keeps the failure for the modal and clears it on the next try', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const run = vi
      .fn()
      .mockRejectedValueOnce(new Error('no such folder'))
      .mockResolvedValue(undefined)
    const { result } = renderHook(() => useGuardedSubmit(run))
    await act(async () => result.current.submit())
    expect(result.current.error).toBe('no such folder')
    render(<SubmitError error={result.current.error} />)
    expect(screen.getByRole('alert').textContent).toBe("Couldn't open it: no such folder")
    await act(async () => result.current.submit())
    expect(result.current.error).toBeNull()
  })
})
