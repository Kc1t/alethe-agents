import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

import { settingsContributions } from '../../lib/plugins'
import { useUiStore } from '../../stores/uiStore'
import { PreferencesModal } from './PreferencesModal'

beforeAll(() => {
  Element.prototype.scrollTo = vi.fn()
})

afterEach(() => {
  cleanup()
  useUiStore.getState().closeModal()
})

vi.mock('./preferences/voice/VoicePage', () => ({
  VoicePage: () => <div data-testid="voice-page" />,
}))

vi.mock('./preferences/playbooks/PlaybooksPage', () => ({
  PlaybooksPage: () => <div data-testid="playbooks-page" />,
}))

describe('PreferencesModal', () => {
  it('opens the core Voice page by its stable modal context id', () => {
    useUiStore.getState().openModal_('preferences', { category: 'voice' })
    render(<PreferencesModal />)
    expect(screen.getByTestId('voice-page')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Voice Manage cloud/ })).toHaveAttribute(
      'aria-current',
      'page',
    )
  })

  it('finds Voice resource settings through Preferences search', () => {
    useUiStore.getState().openModal_('preferences')
    render(<PreferencesModal />)
    fireEvent.change(screen.getByPlaceholderText('Search settings'), {
      target: { value: 'hugging face' },
    })
    fireEvent.click(screen.getByRole('option', { name: /Voice/ }))
    expect(screen.getByTestId('voice-page')).toBeInTheDocument()
  })
  it('closes an open dropdown on Escape and keeps the settings open', () => {
    useUiStore.getState().openModal_('preferences')
    render(<PreferencesModal />)

    fireEvent.click(screen.getByText('Appearance'))
    fireEvent.click(screen.getByLabelText('Topbar style'))
    expect(screen.getByRole('listbox', { name: 'Topbar style' })).toBeInTheDocument()

    fireEvent.keyDown(document, { key: 'Escape' })

    expect(screen.queryByRole('listbox', { name: 'Topbar style' })).not.toBeInTheDocument()
    expect(useUiStore.getState().openModal).toBe('preferences')
  })
})

describe('PreferencesModal window size', () => {
  beforeEach(() => {
    localStorage.clear()
  })

  const sizeToggle = () =>
    screen.getByRole('button', { name: /Maximize window|Restore window size/ })

  it('keeps the size when moving from another page to Playbooks', () => {
    useUiStore.getState().openModal_('preferences', { category: 'appearance' })
    render(<PreferencesModal />)
    expect(sizeToggle()).toHaveAccessibleName('Maximize window')

    fireEvent.click(screen.getByRole('button', { name: /^Playbooks/ }))

    expect(screen.getByTestId('playbooks-page')).toBeInTheDocument()
    expect(sizeToggle()).toHaveAccessibleName('Maximize window')
  })

  it('keeps a maximized window large on every page and on the next opening', () => {
    useUiStore.getState().openModal_('preferences', { category: 'appearance' })
    const { unmount } = render(<PreferencesModal />)
    fireEvent.click(sizeToggle())
    fireEvent.click(screen.getByRole('button', { name: /^Playbooks/ }))
    expect(sizeToggle()).toHaveAccessibleName('Restore window size')
    fireEvent.click(screen.getByText('Appearance'))
    expect(sizeToggle()).toHaveAccessibleName('Restore window size')

    unmount()
    useUiStore.getState().closeModal()
    useUiStore.getState().openModal_('preferences', { category: 'appearance' })
    render(<PreferencesModal />)
    expect(sizeToggle()).toHaveAccessibleName('Restore window size')
  })

  it('opens large on Playbooks when no size was chosen', () => {
    useUiStore.getState().openModal_('preferences', { category: 'playbooks' })
    render(<PreferencesModal />)
    expect(sizeToggle()).toHaveAccessibleName('Restore window size')
  })
})

describe('contributed Voice preferences', () => {
  it('renders Voice settings below core content, keeps default settings in Integrations, and searches the correct category', () => {
    const voice = settingsContributions.add('test', {
      id: 'test-conversation',
      category: 'voice',
      title: () => 'Conversation controls',
      keywords: 'conversation controls',
      component: () => <div>Voice plugin settings</div>,
    })
    const integrations = settingsContributions.add('test', {
      id: 'test-integration',
      title: () => 'Integration controls',
      component: () => <div>Integration plugin settings</div>,
    })
    try {
      useUiStore.getState().openModal_('preferences', { category: 'voice' })
      render(<PreferencesModal />)
      expect(screen.getByText('Voice plugin settings')).toBeInTheDocument()
      expect(screen.queryByText('Integration plugin settings')).not.toBeInTheDocument()
      expect(
        screen
          .getByTestId('voice-page')
          .compareDocumentPosition(screen.getByText('Voice plugin settings')) &
          Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy()
      fireEvent.click(screen.getByText('Integrations', { selector: 'strong' }))
      expect(screen.getByText('Integration plugin settings')).toBeInTheDocument()
      expect(screen.queryByText('Voice plugin settings')).not.toBeInTheDocument()
      fireEvent.change(screen.getByPlaceholderText('Search settings'), {
        target: { value: 'conversation controls' },
      })
      fireEvent.click(screen.getByRole('option', { name: /Conversation controls/ }))
      expect(screen.getByTestId('voice-page')).toBeInTheDocument()
      expect(screen.getByText('Voice plugin settings')).toBeInTheDocument()
    } finally {
      voice.dispose()
      integrations.dispose()
    }
  })
})
