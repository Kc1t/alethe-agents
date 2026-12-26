import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const dialog = vi.hoisted(() => ({ confirmAction: vi.fn(), pickFile: vi.fn(), saveFile: vi.fn() }))
vi.mock('../../lib/platform/dialog', () => dialog)

const backup = vi.hoisted(() => ({
  announceBackup: vi.fn(),
  exportProfileState: vi.fn(),
  importProfileState: vi.fn(),
}))
vi.mock('../../lib/projects/backup', () => backup)

const tauri = vi.hoisted(() => ({
  killPty: vi.fn(),
  resetAppData: vi.fn(),
  wipeAllAppData: vi.fn(),
}))
vi.mock('../../lib/tauri', async (original) => ({
  ...(await original<typeof import('../../lib/tauri')>()),
  ...tauri,
}))

import { useUiStore } from '../../stores/uiStore'
import { MainMenu } from './index'

const settle = () => new Promise((resolve) => setTimeout(resolve))

beforeEach(() => {
  vi.clearAllMocks()
  useUiStore.setState({ showMainMenu: true })
  dialog.pickFile.mockResolvedValue('/backups/alethe.zip')
  dialog.saveFile.mockResolvedValue('/backups/alethe.zip')
  render(<MainMenu />)
})

afterEach(cleanup)

describe('main menu questions answered with "no"', () => {
  beforeEach(() => dialog.confirmAction.mockResolvedValue(false))

  it.each([
    ['Reset app data', tauri.resetAppData],
    ['Erase all data', tauri.wipeAllAppData],
    ['Import backup…', backup.importProfileState],
  ])('%s changes nothing', async (label, action) => {
    fireEvent.click(screen.getByRole('button', { name: new RegExp(label, 'i') }))
    await waitFor(() => expect(dialog.confirmAction).toHaveBeenCalledOnce())
    await settle()
    expect(action).not.toHaveBeenCalled()
    expect(tauri.killPty).not.toHaveBeenCalled()
  })
})

describe('exporting a backup asks about the agent conversations', () => {
  it.each([
    ['no', false],
    ['yes', true],
  ])('answering "%s" is respected', async (_answer, accepted) => {
    dialog.confirmAction.mockResolvedValue(accepted)
    fireEvent.click(screen.getByRole('button', { name: /Export backup/i }))
    await waitFor(() => expect(backup.exportProfileState).toHaveBeenCalledOnce())
    expect(backup.exportProfileState).toHaveBeenCalledWith('/backups/alethe.zip', undefined, {
      includeAgentSessions: accepted,
    })
  })
})
