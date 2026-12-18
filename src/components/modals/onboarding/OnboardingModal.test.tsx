import { act, cleanup, render, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

const tauri = vi.hoisted(() => ({
  findCliLauncher: vi.fn(async () => null),
  agentCliVersion: vi.fn(async () => null),
  cloudSyncStatus: vi.fn(async () => ({ connected: false, login: null })),
}))

vi.mock('../../../lib/tauri', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../lib/tauri')>()),
  ...tauri,
}))

import { useProjectsStore } from '../../../stores/projectsStore'
import { OnboardingModal } from './OnboardingModal'

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

describe('OnboardingModal', () => {
  it('does not detect agent CLIs before the saved preferences load', async () => {
    useProjectsStore.setState({ hydrated: false })
    render(<OnboardingModal />)
    await act(async () => {
      await Promise.resolve()
    })
    expect(tauri.findCliLauncher).not.toHaveBeenCalled()
    expect(tauri.cloudSyncStatus).not.toHaveBeenCalled()
  })

  it('does not detect agent CLIs once onboarding is done', async () => {
    const preferences = useProjectsStore.getState().preferences
    useProjectsStore.setState({
      hydrated: true,
      preferences: { ...preferences, onboardingDone: true },
    })
    render(<OnboardingModal />)
    await act(async () => {
      await Promise.resolve()
    })
    expect(tauri.findCliLauncher).not.toHaveBeenCalled()
  })

  it('detects agent CLIs on a hydrated first launch', async () => {
    const preferences = useProjectsStore.getState().preferences
    useProjectsStore.setState({
      hydrated: false,
      preferences: { ...preferences, onboardingDone: false },
    })
    render(<OnboardingModal />)
    act(() => useProjectsStore.setState({ hydrated: true }))
    await waitFor(() => expect(tauri.findCliLauncher).toHaveBeenCalled())
  })
})
