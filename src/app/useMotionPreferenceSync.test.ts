import { act, cleanup, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import type { MotionPreference } from '../lib/types'
import { useProjectsStore } from '../stores/projectsStore'
import { useMotionPreferenceSync } from './useMotionPreferenceSync'

function setMotionPreference(motionPreference: MotionPreference): void {
  useProjectsStore.setState((state) => ({
    preferences: { ...state.preferences, motionPreference },
  }))
}

beforeEach(() => setMotionPreference('reduced'))

afterEach(() => {
  cleanup()
  delete document.documentElement.dataset.motion
})

describe('useMotionPreferenceSync', () => {
  it('leaves the root without data-motion before hydration', () => {
    renderHook(() => useMotionPreferenceSync(false))
    expect(document.documentElement.dataset.motion).toBeUndefined()
  })

  it('puts the setting on the root after hydration', () => {
    const { rerender } = renderHook(({ hydrated }) => useMotionPreferenceSync(hydrated), {
      initialProps: { hydrated: false },
    })
    rerender({ hydrated: true })
    expect(document.documentElement.dataset.motion).toBe('reduced')
  })

  it('follows a change of the setting', () => {
    renderHook(() => useMotionPreferenceSync(true))
    act(() => setMotionPreference('animated'))
    expect(document.documentElement.dataset.motion).toBe('animated')
  })
})
