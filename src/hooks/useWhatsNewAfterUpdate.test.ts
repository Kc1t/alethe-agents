import { renderHook } from '@testing-library/react'
import { beforeEach, describe, expect, it } from 'vitest'

import { CURRENT_VERSION } from '../lib/platform/changelogData'
import { readSeenVersion, saveSeenVersion } from '../lib/platform/whatsNewVisit'
import { useProjectsStore } from '../stores/projectsStore'
import { useUiStore } from '../stores/uiStore'
import { useWhatsNewAfterUpdate } from './useWhatsNewAfterUpdate'

function launch() {
  useUiStore.setState({ activeView: 'workspace', whatsNewOpen: false })
  renderHook(() => useWhatsNewAfterUpdate(true)).unmount()
  const { activeView, whatsNewOpen } = useUiStore.getState()
  return { activeView, whatsNewOpen }
}

describe('useWhatsNewAfterUpdate', () => {
  beforeEach(() => {
    localStorage.clear()
    useProjectsStore.getState().setPreferences({ whatsNewAfterUpdate: true })
  })

  it('adds the tab on the first launch of a version without leaving the current view', () => {
    saveSeenVersion('1.0.0')
    expect(launch()).toEqual({ activeView: 'workspace', whatsNewOpen: true })
    expect(launch()).toEqual({ activeView: 'workspace', whatsNewOpen: false })
  })

  it('adds the tab on a first install too, and counts this version as seen', () => {
    expect(launch().whatsNewOpen).toBe(true)
    expect(readSeenVersion()).toBe(CURRENT_VERSION)
  })

  it('stays away when the person turned it off', () => {
    useProjectsStore.getState().setPreferences({ whatsNewAfterUpdate: false })
    saveSeenVersion('1.0.0')
    expect(launch().whatsNewOpen).toBe(false)
  })

  it('waits for the saved preferences', () => {
    renderHook(() => useWhatsNewAfterUpdate(false))
    expect(readSeenVersion()).toBeNull()
  })
})
