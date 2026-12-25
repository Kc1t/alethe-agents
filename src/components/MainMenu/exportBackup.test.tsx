import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const { confirmMock, saveFileMock, exportMock } = vi.hoisted(() => ({
  confirmMock: vi.fn(),
  saveFileMock: vi.fn(),
  exportMock: vi.fn(),
}))

vi.mock('@tauri-apps/plugin-dialog', () => ({ confirm: confirmMock }))
vi.mock('../../lib/platform/dialog', () => ({ saveFile: saveFileMock, pickFile: vi.fn() }))
vi.mock('../../lib/projects/backup', () => ({
  exportProfileState: exportMock,
  importProfileState: vi.fn(),
  announceBackup: vi.fn(),
}))

import { translate } from '../../lib/i18n'
import { useUiStore } from '../../stores/uiStore'
import { MainMenu } from '.'

describe('MainMenu export backup', () => {
  beforeEach(() => {
    confirmMock.mockReset()
    saveFileMock.mockReset().mockResolvedValue('C:/out/backup.alethe.zip')
    exportMock.mockReset().mockResolvedValue({ skipped: [] })
    useUiStore.setState({ showMainMenu: true })
  })

  it.each([true, false])(
    'sends a plain boolean when the transcript question answers %s',
    async (answer) => {
      confirmMock.mockResolvedValue(answer)
      render(<MainMenu />)

      fireEvent.click(screen.getByText(translate('en', 'menu.exportBackup')))

      await waitFor(() => expect(exportMock).toHaveBeenCalled())
      expect(exportMock).toHaveBeenCalledWith('C:/out/backup.alethe.zip', undefined, {
        includeAgentSessions: answer,
      })
    },
  )
})
