import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import type * as tauri from '../../lib/tauri'
import type { LinkDesk } from '../../lib/tauri'
import { EMPTY_PROJECTS_FILE } from '../../lib/types'
import { useProjectsStore } from '../../stores/projectsStore'
import { useUiStore } from '../../stores/uiStore'
import { ComputersModal } from './ComputersModal'
import { ComputersSidebar } from './ComputersSidebar'
import { COMPUTERS_MODAL_ID } from './manifest'
import { RequestNotice } from './RequestNotice'
import { useComputersStore } from './store'

const mocks = vi.hoisted(() => ({
  list: vi.fn<typeof tauri.linkedComputers>(),
  status: vi.fn<typeof tauri.linkedComputersStatus>(),
  connect: vi.fn<typeof tauri.connectLinkedComputer>(),
  remove: vi.fn<typeof tauri.removeLinkedComputer>(),
  desk: vi.fn<typeof tauri.linkDesk>(),
  setOpen: vi.fn<typeof tauri.setLinkDeskOpen>(),
  ask: vi.fn<typeof tauri.askToLink>(),
  confirm: vi.fn<typeof tauri.confirmLinkCode>(),
  cancel: vi.fn<typeof tauri.cancelLink>(),
  answer: vi.fn<typeof tauri.answerLink>(),
  turnOn: vi.fn<() => Promise<void>>(),
}))
vi.mock('../../lib/tauri', async (importOriginal) => ({
  ...(await importOriginal<typeof tauri>()),
  linkedComputers: mocks.list,
  linkedComputersStatus: mocks.status,
  connectLinkedComputer: mocks.connect,
  removeLinkedComputer: mocks.remove,
  linkDesk: mocks.desk,
  setLinkDeskOpen: mocks.setOpen,
  askToLink: mocks.ask,
  confirmLinkCode: mocks.confirm,
  cancelLink: mocks.cancel,
  answerLink: mocks.answer,
}))
vi.mock('../../lib/remote/linkedRemoteControl', () => ({
  turnOnForLinkedComputers: mocks.turnOn,
}))

const LINK = 'http://192.168.0.10:9340/?pair=token'
const TOWER = {
  id: 'link-1',
  name: 'Tower',
  platform: 'windows',
  linkedAt: '2026-01-02T03:04:05Z',
}
const LAPTOP = { id: 'machine-2', name: 'Laptop', platform: 'macos' }

function deskWith(overrides: Partial<LinkDesk> = {}): LinkDesk {
  return {
    here: { name: 'Desk', platform: 'linux' },
    network: 'lan',
    nearby: [],
    outgoing: null,
    incoming: null,
    ...overrides,
  }
}

const asked = (overrides: Partial<NonNullable<LinkDesk['outgoing']>> = {}) =>
  deskWith({
    outgoing: {
      name: 'Laptop',
      platform: 'macos',
      code: '089526',
      progress: 'comparing',
      error: null,
      ...overrides,
    },
  })

const wanted = (accepted = false) =>
  deskWith({
    incoming: { name: 'Laptop', platform: 'macos', code: '089526', accepted, expiresIn: 90 },
  })

const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }))

async function openWith(desk: LinkDesk) {
  mocks.setOpen.mockResolvedValue(desk)
  mocks.desk.mockResolvedValue(desk)
  const view = render(<ComputersModal />)
  await screen.findByText('Desk')
  return view
}

beforeEach(() => {
  vi.clearAllMocks()
  useProjectsStore.setState({ ...structuredClone(EMPTY_PROJECTS_FILE), hydrated: false })
  useUiStore.setState({ openModal: COMPUTERS_MODAL_ID })
  useComputersStore.getState().reset()
  mocks.list.mockResolvedValue([])
  mocks.status.mockResolvedValue([])
  mocks.setOpen.mockResolvedValue(deskWith())
  mocks.desk.mockResolvedValue(deskWith())
  mocks.answer.mockResolvedValue(true)
})

describe('the computers around this one', () => {
  it.each([
    [true, true, null, 'Online'],
    [true, false, null, 'Does not let agents in'],
    [false, null, null, 'Off'],
    [false, null, 'linked computers are turned off here', 'Refused'],
  ])('says how each linked computer is', async (online, allowsControl, problem, text) => {
    mocks.list.mockResolvedValue([TOWER])
    mocks.status.mockResolvedValue([
      { id: TOWER.id, name: TOWER.name, platform: TOWER.platform, online, allowsControl, problem },
    ])
    await openWith(deskWith())
    const tower = (await screen.findByText('Tower')).closest('li')
    expect(tower).not.toBeNull()
    if (!tower) return
    expect(within(tower).getByText('Windows')).toBeInTheDocument()
    expect(await within(tower).findByText(text)).toBeInTheDocument()
  })

  it('removes one', async () => {
    mocks.list.mockResolvedValue([TOWER])
    await openWith(deskWith())
    await screen.findByText('Tower')
    mocks.list.mockResolvedValue([])
    click('Remove Tower')
    await waitFor(() => expect(screen.queryByText('Tower')).not.toBeInTheDocument())
    expect(mocks.remove).toHaveBeenCalledWith(TOWER.id)
  })

  it('is found by others only while it is on screen', async () => {
    const { unmount } = await openWith(deskWith())
    expect(mocks.setOpen.mock.calls).toEqual([[true]])
    unmount()
    await waitFor(() => expect(mocks.setOpen.mock.calls).toEqual([[true], [false]]))
  })
})

describe('linking with a click', () => {
  it('shows the number to compare after asking a computer found on the network', async () => {
    await openWith(deskWith({ nearby: [LAPTOP] }))
    mocks.desk.mockResolvedValue(asked())
    click('Link Laptop')
    expect(await screen.findByText('089 526')).toBeInTheDocument()
    expect(mocks.ask).toHaveBeenCalledWith(LAPTOP.id)
    expect(mocks.confirm).not.toHaveBeenCalled()
    click('It is the same')
    await waitFor(() => expect(mocks.confirm).toHaveBeenCalledOnce())
  })

  it('says why asking did not work', async () => {
    await openWith(deskWith({ nearby: [LAPTOP] }))
    mocks.ask.mockRejectedValue({ kind: 'busy', message: 'raw' })
    click('Link Laptop')
    expect(await screen.findByRole('alert')).toHaveTextContent('Another request is open there')
  })

  it.each([
    [asked({ progress: 'linked' }), 'Laptop is linked'],
    [asked({ progress: 'refused' }), 'Laptop refused the link'],
    [asked({ progress: 'expired' }), 'The request expired. Try again.'],
    [asked({ progress: 'failed', error: 'limitReached' }), /as many linked computers/],
  ])('tells how a request ended and puts it away', async (desk, text) => {
    await openWith(desk)
    expect(screen.getByText(text)).toBeInTheDocument()
    expect(screen.queryByText('089 526')).not.toBeInTheDocument()
    click('OK')
    await waitFor(() => expect(mocks.cancel).toHaveBeenCalledOnce())
  })

  it('links only after the person accepts here', async () => {
    await openWith(wanted())
    expect(screen.getByText('089 526')).toBeInTheDocument()
    expect(mocks.answer).not.toHaveBeenCalled()
    click('Accept')
    await waitFor(() => expect(mocks.answer).toHaveBeenCalledWith(true))
  })

  it.each([
    ['tailscale' as const, /set to Tailscale/],
    ['none' as const, /not on a local network/],
    ['blocked' as const, /could not be searched/],
    ['lan' as const, /on the other computer/],
  ])('says why nobody is found', async (network, text) => {
    await openWith(deskWith({ network }))
    expect(screen.getByText(text)).toBeInTheDocument()
  })
})

describe('letting agents work here', () => {
  it('is off until the person turns it on, and then shows the trusted folders', async () => {
    await openWith(deskWith())
    const allow = screen.getByRole('switch', {
      name: 'Agents on other computers can work here',
    })
    expect(allow).not.toBeChecked()
    expect(screen.queryByText('Trusted folders')).not.toBeInTheDocument()
    fireEvent.click(allow)
    expect(useProjectsStore.getState().preferences.remoteAllowComputerControl).toBe(true)
    expect(screen.getByText('Trusted folders')).toBeInTheDocument()
    expect(mocks.turnOn).toHaveBeenCalledOnce()
  })
})

describe('linking with a pasted link', () => {
  const paste = async () => {
    click('Link with a link')
    fireEvent.change(await screen.findByLabelText('Link from the other computer'), {
      target: { value: LINK },
    })
    click('Link')
  }

  it('links and clears it', async () => {
    mocks.connect.mockResolvedValue([TOWER])
    await openWith(deskWith())
    mocks.list.mockResolvedValue([TOWER])
    await paste()
    expect(await screen.findByText('Tower')).toBeInTheDocument()
    expect(mocks.connect).toHaveBeenCalledWith(LINK)
    expect(screen.getByLabelText('Link from the other computer')).toHaveValue('')
  })

  it('explains one that did not work and keeps it for another try', async () => {
    mocks.connect.mockRejectedValue({ kind: 'expiredLink', message: 'raw' })
    await openWith(deskWith())
    await paste()
    expect(await screen.findByRole('alert')).toHaveTextContent('expired or was already used')
    expect(screen.getByLabelText('Link from the other computer')).toHaveValue(LINK)
  })
})

describe('a request that arrives with the screen closed', () => {
  it('can be refused at once, but accepted only where the number shows', () => {
    useUiStore.setState({ openModal: null })
    useComputersStore.setState({ desk: wanted() })
    render(<RequestNotice />)
    expect(screen.getByRole('alert')).toHaveTextContent('Laptop wants to link')
    expect(screen.queryByRole('button', { name: 'Accept' })).not.toBeInTheDocument()
    click('Refuse')
    expect(mocks.answer).toHaveBeenCalledWith(false)
    click('See the code')
    expect(useUiStore.getState().openModal).toBe(COMPUTERS_MODAL_ID)
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('says nothing once it was accepted', () => {
    useUiStore.setState({ openModal: null })
    useComputersStore.setState({ desk: wanted(true) })
    render(<RequestNotice />)
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })
})

it('opens from the sidebar', async () => {
  useUiStore.setState({ openModal: null })
  render(<ComputersSidebar />)
  await act(async () => undefined)
  click('Link a computer')
  expect(useUiStore.getState().openModal).toBe(COMPUTERS_MODAL_ID)
})
