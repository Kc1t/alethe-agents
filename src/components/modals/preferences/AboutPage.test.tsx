import { fireEvent, render, screen, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { fetchAletheReleases } from '../../../lib/platform/releases'
import { installRelease } from '../../../lib/platform/updater'
import { openInBrowser } from '../../../lib/tauri/filesystem'
import { EMPTY_PROJECTS_FILE } from '../../../lib/types'
import { useProjectsStore } from '../../../stores/projectsStore'
import { useUiStore } from '../../../stores/uiStore'
import { AboutPage } from './AboutPage'

vi.mock('@tauri-apps/api/app', () => ({
  getVersion: vi.fn(async () => '1.7.0'),
  getTauriVersion: vi.fn(async () => '2.8.0'),
}))

vi.mock('../../../lib/tauri/filesystem', () => ({
  openInBrowser: vi.fn(async () => {}),
  openDataFolder: vi.fn(async () => {}),
  openLogsFolder: vi.fn(async () => {}),
}))

vi.mock('../../../lib/projects/backup', () => ({
  exportProfileState: vi.fn(async () => ({
    skipped: [],
    embeddedImages: 0,
    imageLinksKept: [],
    agentSessions: 0,
  })),
  announceBackup: vi.fn(),
}))

vi.mock('../../../lib/platform/dialog', () => ({
  saveFile: vi.fn(async () => 'C:/backups/alethe.zip'),
}))

vi.mock('../../../lib/platform/updater', () => ({
  checkForUpdate: vi.fn(async () => null),
  installPendingUpdate: vi.fn(async () => {}),
  installRelease: vi.fn(() => new Promise<void>(() => {})),
}))

vi.mock('../../../lib/platform/releases', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../lib/platform/releases')>()),
  fetchAletheReleases: vi.fn(async () => [
    { version: '1.7.0', publishedAt: '2026-09-20T12:00:00Z', installable: true },
    { version: '1.6.0', publishedAt: '2026-08-17T12:00:00Z', installable: true },
    { version: '1.2.3', publishedAt: '2026-07-01T12:00:00Z', installable: false },
  ]),
}))

describe('AboutPage', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    useProjectsStore.setState({ ...structuredClone(EMPTY_PROJECTS_FILE), hydrated: true })
  })

  it('introduces the creator with a photo and links to their profiles', async () => {
    render(<AboutPage />)
    expect(screen.getByText('Kauã Miguel')).toBeInTheDocument()
    expect(screen.getByRole('img', { name: 'Kauã Miguel' })).toBeInTheDocument()
    expect(await screen.findByText('com.kc1t.alethe · Tauri 2.8.0')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Instagram' }))
    expect(openInBrowser).toHaveBeenCalledWith('https://www.instagram.com/kc1t_dev')
  })

  it('opens a pull request on GitHub and a bug in the report window', () => {
    render(<AboutPage />)
    fireEvent.click(screen.getByRole('button', { name: 'Open a pull request' }))
    expect(openInBrowser).toHaveBeenCalledWith('https://github.com/Kc1t/alethe-agents/compare')
    fireEvent.click(screen.getByRole('button', { name: 'Report a bug' }))
    expect(useUiStore.getState().openModal).toBe('report')
    expect(openInBrowser).toHaveBeenCalledTimes(1)
  })

  it('lists only older releases and asks before installing one', async () => {
    render(<AboutPage />)
    await screen.findByText('v1.7.0')
    fireEvent.click(screen.getByRole('button', { name: 'Show older versions' }))

    const older = await screen.findByText('v1.6.0')
    expect(fetchAletheReleases).toHaveBeenCalledTimes(1)
    const list = older.closest('ul') as HTMLElement
    expect(within(list).queryByText('v1.7.0')).not.toBeInTheDocument()
    const row = older.closest('li') as HTMLElement

    fireEvent.click(within(row).getByRole('button', { name: 'Install' }))
    expect(within(row).getByText(/export a backup first/)).toBeInTheDocument()
    expect(installRelease).not.toHaveBeenCalled()

    fireEvent.click(within(row).getByRole('button', { name: 'Install v1.6.0' }))
    expect(installRelease).toHaveBeenCalledWith('1.6.0', expect.any(Function))
    expect(await within(row).findByText('Downloading v1.6.0… 0%')).toBeInTheDocument()
  })

  it('sends releases the updater cannot install to their GitHub page', async () => {
    render(<AboutPage />)
    fireEvent.click(screen.getByRole('button', { name: 'Show older versions' }))
    const row = (await screen.findByText('v1.2.3')).closest('li') as HTMLElement
    fireEvent.click(within(row).getByRole('button', { name: 'Download' }))
    expect(openInBrowser).toHaveBeenCalledWith(
      'https://github.com/Kc1t/alethe-agents/releases/tag/v1.2.3',
    )
    expect(installRelease).not.toHaveBeenCalled()
  })
})
