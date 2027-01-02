import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@tauri-apps/api/window', () => ({
  getCurrentWindow: () => ({
    onFocusChanged: async () => () => undefined,
    setTitle: async () => undefined,
  }),
}))
vi.mock('./useTitleBarUsagePolling', () => ({ useTitleBarUsagePolling: () => undefined }))
vi.mock('./RemoteDevicePill', () => ({ RemoteDevicePill: () => null }))

import type { ClaudeUsageInfo } from '../../lib/tauri'
import { DEFAULT_PREFERENCES } from '../../lib/types'
import { useProjectsStore } from '../../stores/projectsStore'
import { useUiStore } from '../../stores/uiStore'
import { TitleBar } from '.'

const window = { utilization: 42, resets_at: '2026-01-01T00:00:00Z' }
const usage: ClaudeUsageInfo = {
  five_hour: window,
  seven_day: window,
  seven_day_opus: window,
}

function renderWith(leftSidebarVisible: boolean) {
  useProjectsStore.setState({ preferences: { ...DEFAULT_PREFERENCES, leftSidebarVisible } })
  render(<TitleBar />)
}

beforeEach(() => useUiStore.setState({ claudeUsage: usage }))

afterEach(() => {
  cleanup()
  useUiStore.setState({ claudeUsage: null })
})

describe('TitleBar', () => {
  it('shows usage pills and a focusable status popover in three areas', () => {
    useProjectsStore.setState({
      preferences: {
        ...DEFAULT_PREFERENCES,
        topbarStyle: 'three-areas',
      },
    })
    render(<TitleBar />)
    const status = screen.getByRole('button', { name: 'Status' })
    fireEvent.focus(status)
    expect(screen.getByRole('region', { name: 'Status' })).toBeTruthy()
    expect(screen.getByTitle('Open AI usage details')).toBeTruthy()
    fireEvent.keyDown(status, { key: 'Escape' })
    expect(screen.queryByRole('region', { name: 'Status' })).toBeNull()
  })

  it('keeps status available without usage data and respects hidden usage', () => {
    useUiStore.setState({ claudeUsage: null })
    useProjectsStore.setState({
      preferences: {
        ...DEFAULT_PREFERENCES,
        topbarStyle: 'three-areas',
        topbarShowClaudeUsage: false,
      },
    })
    render(<TitleBar />)
    fireEvent.focus(screen.getByRole('button', { name: 'Status' }))
    expect(screen.queryByText('42%')).toBeNull()
    expect(screen.getByRole('button', { name: 'Customize topbar' })).toBeTruthy()
  })

  it('keeps the usage in the topbar and leaves the name to the sidebar while it is open', () => {
    renderWith(true)
    screen.getByTitle('Open AI usage details')
    expect(screen.queryByTitle('Manage accounts')).toBeNull()
  })

  it('shows them again once the sidebar is closed', () => {
    renderWith(false)
    screen.getByTitle('Open AI usage details')
    screen.getByTitle('Manage accounts')
  })

  it('leaves the avatar to the sidebar footer in three areas while the sidebar is open', () => {
    useProjectsStore.setState({
      preferences: { ...DEFAULT_PREFERENCES, topbarStyle: 'three-areas', leftSidebarVisible: true },
    })
    render(<TitleBar />)
    expect(screen.queryByTitle('Manage accounts')).toBeNull()
  })

  it('shows the avatar in three areas once the sidebar is closed', () => {
    useProjectsStore.setState({
      preferences: {
        ...DEFAULT_PREFERENCES,
        topbarStyle: 'three-areas',
        leftSidebarVisible: false,
      },
    })
    render(<TitleBar />)
    screen.getByTitle('Manage accounts')
  })
})
