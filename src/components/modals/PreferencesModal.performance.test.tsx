import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { settingsContributions } from '../../lib/plugins'
import { useProjectsStore } from '../../stores/projectsStore'
import { useUiStore } from '../../stores/uiStore'
import { PreferencesModal } from './PreferencesModal'

const accountRender = vi.hoisted(() => vi.fn())
const aboutModule = vi.hoisted(() => ({
  load: vi.fn(),
  resolve: undefined as (() => void) | undefined,
}))
vi.mock('./preferences/AboutPage', async () => {
  aboutModule.load()
  await new Promise<void>((resolve) => {
    aboutModule.resolve = resolve
  })
  return {
    AboutPage: () => (
      <section data-setting-id="app-version" tabIndex={-1}>
        Version content
      </section>
    ),
  }
})
vi.mock('./preferences/AccountPage', () => ({
  AccountPage: () => {
    accountRender()
    return <div>Account content</div>
  },
}))

describe('Settings shell rendering', () => {
  beforeEach(() => {
    accountRender.mockClear()
    useUiStore.getState().closeModal()
    HTMLElement.prototype.scrollTo = vi.fn()
  })

  afterEach(() => {
    act(() => useUiStore.getState().closeModal())
  })

  it('loads a heavy page only when selected and focuses search targets after it arrives', async () => {
    useUiStore.getState().openModal_('preferences')
    render(<PreferencesModal />)
    expect(aboutModule.load).not.toHaveBeenCalled()
    HTMLElement.prototype.scrollIntoView = vi.fn()
    fireEvent.change(screen.getByRole('textbox', { name: 'Search settings' }), {
      target: { value: 'build info' },
    })
    fireEvent.click(screen.getByRole('option'))
    expect(screen.getByRole('status')).toBeInTheDocument()
    await waitFor(() => expect(aboutModule.resolve).toBeDefined())
    await act(async () => aboutModule.resolve?.())
    await waitFor(() => expect(screen.getByText('Version content')).toHaveFocus())
    expect(aboutModule.load).toHaveBeenCalledTimes(1)
  })

  it('does no search-index work while closed', () => {
    const title = vi.fn(() => 'Contributed setting')
    const contribution = settingsContributions.add('performance-test', {
      id: 'performance-test',
      title,
      component: () => null,
    })
    try {
      render(<PreferencesModal />)
      expect(title).not.toHaveBeenCalled()
      expect(accountRender).not.toHaveBeenCalled()
      act(() => useUiStore.getState().openModal_('preferences'))
      expect(title).toHaveBeenCalledTimes(1)
      expect(screen.getByText('Account content')).toBeInTheDocument()
    } finally {
      act(() => contribution.dispose())
    }
  })

  it('keeps the active page idle while typing, navigating results, and showing no matches', () => {
    useUiStore.getState().openModal_('preferences')
    render(<PreferencesModal />)
    const count = accountRender.mock.calls.length
    const search = screen.getByRole('textbox', { name: 'Search settings' })
    fireEvent.change(search, { target: { value: 'language' } })
    expect(screen.getByRole('option', { name: /Language/ })).toBeInTheDocument()
    fireEvent.keyDown(search, { key: 'ArrowDown' })
    fireEvent.change(search, { target: { value: 'no-such-setting-123' } })
    expect(screen.queryByRole('option')).not.toBeInTheDocument()
    expect(accountRender).toHaveBeenCalledTimes(count)
  })

  it('ignores unrelated preferences while keeping the profile name current', () => {
    useUiStore.getState().openModal_('preferences')
    render(<PreferencesModal />)
    const preferences = useProjectsStore.getState().preferences
    const count = accountRender.mock.calls.length
    act(() => {
      useProjectsStore.setState({ preferences: { ...preferences, terminalFontSize: 19 } })
    })
    expect(accountRender).toHaveBeenCalledTimes(count)
    act(() => {
      useProjectsStore.setState({ preferences: { ...preferences, displayName: 'Updated profile' } })
    })
    expect(screen.getByText('Updated profile')).toBeInTheDocument()
    act(() => useProjectsStore.setState({ preferences }))
  })
})
