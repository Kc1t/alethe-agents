import { act, renderHook, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'

import { useUiSurfaceColor } from './useUiSurfaceColor'

const root = document.documentElement

afterEach(() => {
  delete root.dataset.visualStyle
  root.style.removeProperty('--bg')
})

describe('useUiSurfaceColor', () => {
  it('gives the interface background while the Clean style is on', () => {
    root.style.setProperty('--bg', '#000000')
    root.dataset.visualStyle = 'clean'
    const { result } = renderHook(() => useUiSurfaceColor())
    expect(result.current).toBe('#000000')
  })

  it('lets the terminal theme keep its own background in other styles', async () => {
    root.style.setProperty('--bg', '#000000')
    root.dataset.visualStyle = 'clean'
    const { result } = renderHook(() => useUiSurfaceColor())
    act(() => {
      root.dataset.visualStyle = 'normal'
    })
    await waitFor(() => expect(result.current).toBeNull())
  })
})
