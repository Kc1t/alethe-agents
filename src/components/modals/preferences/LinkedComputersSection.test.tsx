import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import type * as tauri from '../../../lib/tauri'
import { EMPTY_PROJECTS_FILE } from '../../../lib/types'
import { useProjectsStore } from '../../../stores/projectsStore'
import { LinkedComputersSection } from './LinkedComputersSection'

const mocks = vi.hoisted(() => ({
  list: vi.fn<typeof tauri.linkedComputers>(),
  status: vi.fn<typeof tauri.linkedComputersStatus>(),
  connect: vi.fn<typeof tauri.connectLinkedComputer>(),
  remove: vi.fn<typeof tauri.removeLinkedComputer>(),
}))
vi.mock('../../../lib/tauri', async (importOriginal) => ({
  ...(await importOriginal<typeof tauri>()),
  linkedComputers: mocks.list,
  linkedComputersStatus: mocks.status,
  connectLinkedComputer: mocks.connect,
  removeLinkedComputer: mocks.remove,
  listenLinkedComputersChanged: async () => () => undefined,
}))

const LINK = 'http://192.168.0.10:9340/?pair=token'
const TOWER = {
  id: 'link-1',
  name: 'Tower',
  platform: 'windows' as const,
  linkedAt: '2026-01-02T03:04:05Z',
}
const status = (online: boolean, allowsControl: boolean | null) => [
  { id: TOWER.id, name: TOWER.name, platform: TOWER.platform, online, allowsControl },
]

function paste(link: string): void {
  fireEvent.change(screen.getByLabelText('Link from the other computer'), {
    target: { value: link },
  })
  fireEvent.click(screen.getByRole('button', { name: 'Connect' }))
}

beforeEach(() => {
  vi.clearAllMocks()
  useProjectsStore.setState({ ...structuredClone(EMPTY_PROJECTS_FILE), hydrated: false })
  mocks.list.mockResolvedValue([])
  mocks.status.mockResolvedValue([])
})

describe('linked computers in the remote control settings', () => {
  it('is off until the person lets linked computers in', () => {
    render(<LinkedComputersSection />)
    const allow = screen.getByRole('switch', { name: 'Let linked computers control this Alethe' })
    expect(allow).not.toBeChecked()
    fireEvent.click(allow)
    expect(useProjectsStore.getState().preferences.remoteAllowComputerControl).toBe(true)
  })

  it.each([
    [status(true, true), 'Online, can be controlled from here'],
    [status(true, false), 'Online, but control is off there'],
    [status(false, null), 'Not answering'],
  ])('says whether each one answers', async (answered, text) => {
    mocks.list.mockResolvedValue([TOWER])
    mocks.status.mockResolvedValue(answered)
    render(<LinkedComputersSection />)
    expect(await screen.findByText('Tower')).toBeInTheDocument()
    expect(await screen.findByText(text)).toBeInTheDocument()
  })

  it('links with a pasted link and clears it', async () => {
    mocks.connect.mockResolvedValue([TOWER])
    render(<LinkedComputersSection />)
    mocks.list.mockResolvedValue([TOWER])
    paste(LINK)
    expect(await screen.findByText('Tower')).toBeInTheDocument()
    expect(mocks.connect).toHaveBeenCalledWith(LINK)
    expect(screen.getByLabelText('Link from the other computer')).toHaveValue('')
  })

  it('explains a link that did not work and keeps it for another try', async () => {
    mocks.connect.mockRejectedValue({ kind: 'expiredLink', message: 'raw' })
    render(<LinkedComputersSection />)
    paste(LINK)
    expect(await screen.findByRole('alert')).toHaveTextContent('expired or was already used')
    expect(screen.getByLabelText('Link from the other computer')).toHaveValue(LINK)
  })

  it('removes a link', async () => {
    mocks.list.mockResolvedValue([TOWER])
    mocks.remove.mockResolvedValue([])
    render(<LinkedComputersSection />)
    const remove = await screen.findByRole('button', { name: 'Remove' })
    mocks.list.mockResolvedValue([])
    fireEvent.click(remove)
    await waitFor(() => expect(screen.queryByText('Tower')).not.toBeInTheDocument())
    expect(mocks.remove).toHaveBeenCalledWith('link-1')
  })
})
