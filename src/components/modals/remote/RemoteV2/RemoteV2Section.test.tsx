import { readFileSync } from 'node:fs'

import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import type { RemoteV2Info } from '../../../../lib/tauri'

const mocks = vi.hoisted(() => ({
  info: vi.fn<() => Promise<RemoteV2Info>>(),
  setEnabled: vi.fn<(enabled: boolean) => Promise<RemoteV2Info>>(),
  pairing: vi.fn<(action: unknown) => Promise<RemoteV2Info>>(),
  revoke: vi.fn<(id: string) => Promise<RemoteV2Info>>(),
  copy: vi.fn<(text: string) => Promise<void>>(),
}))

vi.mock('../../../../lib/tauri', () => ({
  remoteV2Info: mocks.info,
  setRemoteV2Enabled: mocks.setEnabled,
  remoteV2Pairing: mocks.pairing,
  revokeRemoteV2Device: mocks.revoke,
  writeClipboardText: mocks.copy,
  listenRemoteV2Changed: vi.fn(async () => () => undefined),
}))

import { RemoteV2Section } from '.'

const OFF: RemoteV2Info = {
  enabled: false,
  running: false,
  starting: false,
  port: null,
  error: null,
  pairing: null,
  request: null,
  devices: [],
  unsavedRemovals: [],
}

const ON: RemoteV2Info = { ...OFF, enabled: true, running: true, port: 9470 }

const OFFER = { code: 'K7Q2-9XWD-41', expiresAt: Date.now() + 102_000, qrSvg: '<svg></svg>' }

const REQUEST = {
  id: 4,
  name: 'Ana phone',
  os: 'android',
  model: 'Pixel 9',
  words: ['amber', 'harbor', 'violet', 'summit'],
}

const PHONES: RemoteV2Info['devices'] = [
  {
    id: 'ab12',
    name: 'Work phone',
    os: 'android',
    model: 'SM-S911B',
    pairedAt: 1,
    lastSeenAt: Date.now(),
    connected: true,
  },
  {
    id: 'cd34',
    name: 'Old phone',
    os: 'android',
    model: null,
    pairedAt: 1,
    lastSeenAt: new Date(2026, 0, 3, 9, 0).getTime(),
    connected: false,
  },
]

const accessSwitch = () => screen.getByRole('switch', { name: 'App access' })

beforeEach(() => {
  mocks.info.mockReset()
  mocks.setEnabled.mockReset()
  mocks.pairing.mockReset()
  mocks.revoke.mockReset()
  mocks.copy.mockReset()
})

describe('RemoteV2Section states', () => {
  it('a · off: only the switch row, and turning it on shows Starting…', async () => {
    mocks.info.mockResolvedValue(OFF)
    mocks.setEnabled.mockResolvedValue({ ...OFF, enabled: true, starting: true })
    render(<RemoteV2Section />)

    expect(screen.getByRole('heading', { name: 'Phone' })).toBeInTheDocument()
    // The switch shows before the first info arrives, disabled until then.
    expect(accessSwitch()).toBeDisabled()
    await waitFor(() => expect(accessSwitch()).toBeEnabled())
    expect(accessSwitch()).toHaveAttribute('aria-checked', 'false')
    expect(screen.getByText('Off')).toBeInTheDocument()
    expect(screen.queryByText('Phones')).not.toBeInTheDocument()

    fireEvent.click(accessSwitch())

    expect(mocks.setEnabled).toHaveBeenCalledWith(true)
    expect(await screen.findByText('Starting…')).toBeInTheDocument()
    expect(accessSwitch()).toHaveAttribute('aria-checked', 'true')
  })

  it('says when it could not start, with the error on its own line', async () => {
    mocks.info.mockResolvedValue({ ...OFF, enabled: true, error: 'port 9470 is taken' })
    render(<RemoteV2Section />)

    expect(await screen.findByText("Couldn't start")).toBeInTheDocument()
    expect(screen.getByText('Error: port 9470 is taken')).toBeInTheDocument()
  })

  it('b · on with no phones: the list head, the pair button and the empty line', async () => {
    mocks.info.mockResolvedValue(ON)
    mocks.pairing.mockResolvedValue({ ...ON, pairing: OFFER })
    render(<RemoteV2Section />)

    expect(await screen.findByText('On')).toBeInTheDocument()
    expect(screen.getByText('Phones')).toBeInTheDocument()
    expect(screen.getByText('No phone paired.')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Pair phone' }))

    expect(mocks.pairing).toHaveBeenCalledWith({ kind: 'open' })
    expect(await screen.findByText('K7Q2-9XWD-41')).toBeInTheDocument()
  })

  it('c · pairing open: QR, typed code with copy, countdown and Cancel', async () => {
    mocks.info.mockResolvedValue({ ...ON, pairing: OFFER })
    mocks.pairing.mockResolvedValue(ON)
    mocks.copy.mockResolvedValue()
    render(<RemoteV2Section />)

    expect(
      await screen.findByRole('img', { name: 'QR code to pair the Alethe phone app' }),
    ).toHaveAttribute('src', expect.stringContaining(encodeURIComponent('<svg></svg>')))
    expect(screen.getByText('Waiting for the phone')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Pair phone' })).not.toBeInTheDocument()
    expect(screen.getByRole('timer')).toHaveAccessibleName(/^Expires in 1:4\d$/)

    fireEvent.click(screen.getByRole('button', { name: 'Copy code' }))
    expect(mocks.copy).toHaveBeenCalledWith('K7Q2-9XWD-41')
    expect(await screen.findByRole('button', { name: 'Code copied' })).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(mocks.pairing).toHaveBeenCalledWith({ kind: 'close' })
  })

  it('c · without a typed code it says so in one line and keeps the QR', async () => {
    mocks.info.mockResolvedValue({ ...ON, pairing: { ...OFFER, code: null } })
    render(<RemoteV2Section />)

    expect(
      await screen.findByText(
        'No code to type: this computer has no IPv4 address. Scan the QR code.',
      ),
    ).toBeInTheDocument()
    expect(screen.getByRole('img')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Copy code' })).not.toBeInTheDocument()
  })

  it('d · the four words take the pairing spot, with the phone on its own line', async () => {
    mocks.info.mockResolvedValue({ ...ON, pairing: OFFER, request: REQUEST })
    mocks.pairing.mockResolvedValue(ON)
    render(<RemoteV2Section />)

    const group = await screen.findByRole('group', { name: 'Check the words' })
    for (const word of REQUEST.words) {
      expect(within(group).getByText(word)).toBeInTheDocument()
    }
    expect(within(group).getByText('Ana phone · Pixel 9 · Android')).toHaveAttribute(
      'title',
      'Name and model sent by the phone',
    )
    // The QR gives way to the words, and the head shows neither the button nor "waiting".
    expect(screen.queryByRole('img')).not.toBeInTheDocument()
    expect(screen.queryByText('Waiting for the phone')).not.toBeInTheDocument()

    fireEvent.click(within(group).getByRole('button', { name: 'Pair' }))
    expect(mocks.pairing).toHaveBeenCalledWith({ kind: 'approve', id: 4 })
  })

  it("d · They don't match rejects the phone", async () => {
    mocks.info.mockResolvedValue({ ...ON, request: REQUEST })
    mocks.pairing.mockResolvedValue(ON)
    render(<RemoteV2Section />)

    fireEvent.click(await screen.findByRole('button', { name: "They don't match" }))
    expect(mocks.pairing).toHaveBeenCalledWith({ kind: 'reject', id: 4 })
  })

  it('e · compact phone rows with the count, status and Remove', async () => {
    mocks.info.mockResolvedValue({ ...ON, devices: PHONES })
    mocks.revoke.mockResolvedValue({ ...ON, devices: [] })
    render(<RemoteV2Section />)

    expect(await screen.findByText('Work phone')).toBeInTheDocument()
    expect(screen.getByText('2')).toBeInTheDocument()
    expect(screen.getByText('SM-S911B · Android')).toBeInTheDocument()
    expect(screen.getByText('Connected now')).toBeInTheDocument()
    expect(screen.getByText(/^Seen Jan 3$/)).toBeInTheDocument()

    const [remove] = screen.getAllByRole('button', { name: 'Remove' })
    // The host forgets the phone, so the next poll agrees with the answer.
    mocks.info.mockResolvedValue({ ...ON, devices: [] })
    fireEvent.click(remove)

    expect(mocks.revoke).toHaveBeenCalledWith('ab12')
    expect(await screen.findByText('No phone paired.')).toBeInTheDocument()
  })

  it('e · Remove stays in the tab order and shows on keyboard focus', async () => {
    mocks.info.mockResolvedValue({ ...ON, devices: PHONES })
    render(<RemoteV2Section />)

    const [remove] = await screen.findAllByRole('button', { name: 'Remove' })
    expect(remove).not.toHaveAttribute('tabindex', '-1')
    remove.focus()
    expect(remove).toHaveFocus()
    // jsdom applies no stylesheet, so check the rule that reveals it on focus and on hover.
    const css = readFileSync(
      'src/components/modals/remote/RemoteV2/TrustedDevices.module.css',
      'utf8',
    )
    expect(css).toMatch(/\.phone:hover \.remove,\s*\.phone:focus-within \.remove/)
  })

  it('says when a removal is not saved yet, names apart', async () => {
    mocks.info.mockResolvedValue({ ...ON, unsavedRemovals: ['Work phone'] })
    render(<RemoteV2Section />)

    const status = await screen.findByRole('status')
    expect(status).toHaveTextContent('Removal not saved yet.')
    expect(within(status).getByRole('listitem')).toHaveTextContent('Work phone')
  })

  it('shows a failed action under the card', async () => {
    mocks.info.mockResolvedValue(ON)
    mocks.pairing.mockRejectedValue('no network')
    render(<RemoteV2Section />)

    fireEvent.click(await screen.findByRole('button', { name: 'Pair phone' }))
    expect(await screen.findByText("That didn't work: no network")).toBeInTheDocument()
  })
})
