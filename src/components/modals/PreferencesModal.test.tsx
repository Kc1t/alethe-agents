import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeAll, beforeEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { orchestratorPlaybooks, orchestratorSavePlaybooks } from '../../lib/tauri'
import { settingsContributions } from '../../lib/plugins'
import { useUiStore } from '../../stores/uiStore'
import { PreferencesModal } from './PreferencesModal'

vi.mock('../../lib/tauri', async (original) => ({
  ...(await original<typeof import('../../lib/tauri')>()),
  orchestratorPlaybooks: vi.fn(),
  orchestratorSavePlaybooks: vi.fn(),
  getClaudeUsage: vi.fn(async () => {
    throw new Error('off')
  }),
}))

const BUNDLED = readFileSync(
  resolve(__dirname, '../../../src-tauri/assets/skills/alethe/playbooks.yaml'),
  'utf8',
)
const PATH = 'C:/Users/me/alethe-playbooks.yaml'

beforeAll(() => {
  Element.prototype.scrollTo = vi.fn()
  Element.prototype.setPointerCapture = vi.fn()
})

beforeEach(() => {
  vi.mocked(orchestratorPlaybooks).mockResolvedValue({ text: BUNDLED, path: PATH, custom: false })
  vi.mocked(orchestratorSavePlaybooks).mockImplementation(async (text) => ({
    text,
    path: PATH,
    custom: true,
  }))
})

afterEach(() => {
  cleanup()
  useUiStore.getState().closeModal()
})

const openPlaybooks = async () => {
  useUiStore.getState().openModal_('preferences')
  render(<PreferencesModal />)
  fireEvent.click(screen.getByText('Playbooks'))
  return screen.findByRole('application', { name: 'Flow of the selected playbook' })
}

vi.mock('./preferences/voice/VoicePage', () => ({
  VoicePage: () => <div data-testid="voice-page" />,
}))

vi.mock('./preferences/playbooks/PlaybooksPage', () => ({
  PlaybooksPage: () => <div data-testid="playbooks-page" />,
}))

describe('PreferencesModal', { timeout: 20_000 }, () => {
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
  
  it('keeps the settings open when Escape is pressed inside the playbooks editor', async () => {
    await openPlaybooks()
    fireEvent.click(screen.getByRole('button', { name: 'New playbook' }))
    expect(screen.getByRole('complementary', { name: 'Details' })).toBeInTheDocument()

    const canvas = screen.getByRole('application', { name: 'Flow of the selected playbook' })
    fireEvent.keyDown(canvas, { key: 'Escape' })

    expect(screen.queryByRole('complementary', { name: 'Details' })).not.toBeInTheDocument()
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
    expect(useUiStore.getState().openModal).toBe('preferences')
  })

  it('asks before leaving unsaved playbooks for another page', async () => {
    await openPlaybooks()
    fireEvent.click(screen.getByRole('button', { name: 'New playbook' }))

    fireEvent.click(screen.getByText('Appearance'))
    const dialog = screen.getByRole('alertdialog', { name: 'Unsaved playbook changes' })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }))
    expect(screen.getByRole('application', { name: 'Flow of the selected playbook' })).toBeTruthy()

    fireEvent.click(screen.getByText('Appearance'))
    fireEvent.click(screen.getByRole('button', { name: 'Discard changes' }))
    expect(screen.getByLabelText('Topbar style')).toBeInTheDocument()
    expect(orchestratorSavePlaybooks).not.toHaveBeenCalled()
  })

  it('saves unsaved playbooks before closing when asked to', async () => {
    await openPlaybooks()
    fireEvent.click(screen.getByRole('button', { name: 'New playbook' }))

    fireEvent.click(screen.getAllByRole('button', { name: 'Close' })[0])
    expect(useUiStore.getState().openModal).toBe('preferences')
    fireEvent.click(screen.getByRole('button', { name: 'Save and continue' }))

    await waitFor(() => expect(useUiStore.getState().openModal).toBeNull())
    expect(orchestratorSavePlaybooks).toHaveBeenCalledTimes(1)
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
