import { renderHook } from '@testing-library/react'
import { beforeEach, describe, expect, it } from 'vitest'

import { CURRENT_VERSION } from '../lib/platform/changelogData'
import { readSeenVersion, saveSeenVersion } from '../lib/platform/whatsNewVisit'
import { useProjectsStore } from '../stores/projectsStore'
import { useUiStore } from '../stores/uiStore'
import { useWhatsNewAfterUpdate } from './useWhatsNewAfterUpdate'

function launch(onboardingDone: boolean) {
  useProjectsStore.getState().setPreferences({ onboardingDone })
  useUiStore.setState({ activeView: 'workspace', whatsNewOpen: false })
  renderHook(() => useWhatsNewAfterUpdate(true)).unmount()
  return useUiStore.getState().activeView
}

describe('useWhatsNewAfterUpdate', () => {
  beforeEach(() => localStorage.clear())

  it('opens the page on the first launch of a version and not on the next one', () => {
    saveSeenVersion('1.0.0')
    expect(launch(true)).toBe('whatsNew')
    expect(launch(true)).toBe('workspace')
  })

  it('leaves a new person in the setup, and counts this version as seen', () => {
    expect(launch(false)).toBe('workspace')
    expect(readSeenVersion()).toBe(CURRENT_VERSION)
    expect(launch(true)).toBe('workspace')
  })

  it('waits for the saved preferences', () => {
    renderHook(() => useWhatsNewAfterUpdate(false))
    expect(readSeenVersion()).toBeNull()
  })
})
