import { renderHook } from '@testing-library/react'
import { expect, it, vi } from 'vitest'

import { useStableHandlers } from './useStableHandlers'

it('keeps the same handlers across renders and calls the latest version', () => {
  const first = vi.fn()
  const second = vi.fn()
  const { result, rerender } = renderHook(({ onEdit }) => useStableHandlers({ onEdit }), {
    initialProps: { onEdit: first },
  })
  const { onEdit } = result.current

  rerender({ onEdit: second })
  result.current.onEdit('text')

  expect(result.current.onEdit).toBe(onEdit)
  expect(first).not.toHaveBeenCalled()
  expect(second).toHaveBeenCalledWith('text')
})
