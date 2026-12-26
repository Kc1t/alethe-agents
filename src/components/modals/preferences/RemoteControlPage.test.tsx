import { fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { resetCollapsedSectionsCache } from '../../../lib/settingsSections'
import type { RemoteControlInfo } from '../../../lib/tauri'

const mocks = vi.hoisted(() => ({
  info: vi.fn<() => Promise<RemoteControlInfo>>(),
  tailscale: vi.fn(async () => ({ available: false, ip: null })),
  revokeAll: vi.fn<() => Promise<RemoteControlInfo>>(),
}))

vi.mock('../../../lib/tauri', () => ({
  closeRemoteControlPairing: vi.fn(),
  openRemoteControlPairing: vi.fn(),
  remoteControlInfo: mocks.info,
  remoteControlRevoke: mocks.revokeAll,
  remoteControlTailscaleStatus: mocks.tailscale,
  revokeRemoteControlDevice: vi.fn(),
}))

// The phone app section has its own test (remote/RemoteV2/RemoteV2Section.test.tsx).
vi.mock('../remote/RemoteV2', () => ({ RemoteV2Section: () => null }))

vi.mock('../../../stores/projectsStore', () => ({
  useProjectsStore: (selector: (state: unknown) => unknown) =>
    selector({
      preferences: {
        remoteEnabled: true,
        remoteReadOnly: true,
        remoteAllowShellInput: false,
        remoteUseTailscale: false,
        remoteMaxDevices: 1,
        remoteSessionExpirySecs: 3600,
      },
      setPreferences: vi.fn(),
    }),
}))

import { RemoteControlPage } from './RemoteControlPage'

const info = (overrides: Partial<RemoteControlInfo> = {}): RemoteControlInfo => ({
  enabled: true,
  connected_devices: 0,
  online_devices: 0,
  max_devices: 1,
  session_expiry_secs: 3600,
  read_only: true,
  allow_shell_input: false,
  reach_mode: 'lan',
  pairing_open: true,
  pairing_expires_in: 120,
  devices: [],
  pairing_url: 'http://192.168.1.2:1420/pair/abc',
  qr_svg: '<svg></svg>',
  http_url: null,
  ws_url: null,
  ...overrides,
})

const fold = () => screen.getByRole('button', { name: /Browser access \(old\)/ })

const openFold = async () => {
  await screen.findByText('On')
  fireEvent.click(fold())
}

beforeEach(() => {
  window.localStorage.clear()
  resetCollapsedSectionsCache()
  mocks.info.mockResolvedValue(info())
  mocks.tailscale.mockResolvedValue({ available: false, ip: null })
})

describe('RemoteControlPage browser access (old)', () => {
  it('f · starts folded, says whether it is on, and opens', async () => {
    render(<RemoteControlPage />)

    expect(await screen.findByText('On')).toBeInTheDocument()
    expect(fold()).toHaveAttribute('aria-expanded', 'false')
    expect(screen.queryByRole('switch', { name: 'Browser access' })).not.toBeInTheDocument()

    fireEvent.click(fold())

    expect(fold()).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getByRole('switch', { name: 'Browser access' })).toHaveAttribute(
      'aria-checked',
      'true',
    )
    expect(screen.getByRole('button', { name: 'Close QR' })).toBeInTheDocument()
    expect(screen.getByRole('switch', { name: 'Read-only' })).toHaveAttribute(
      'aria-checked',
      'true',
    )
    // Shell input is greyed while read-only is on.
    expect(screen.getByRole('switch', { name: 'Commands in shell tabs' })).toBeDisabled()
    expect(screen.getByText("The local network isn't encrypted.")).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Revoke all' })).toBeDisabled()
    expect(
      screen.getByText('To show a terminal: right-click it › Show on remote devices.'),
    ).toBeInTheDocument()
  })

  it('shows the QR code and readable pairing address while pairing is active', async () => {
    render(<RemoteControlPage />)
    await openFold()

    expect(screen.getByRole('img', { name: 'Remote control pairing QR code' })).toHaveAttribute(
      'src',
      expect.stringContaining(encodeURIComponent('<svg></svg>')),
    )
    expect(screen.getByText('http://192.168.1.2:1420/pair/abc')).toBeInTheDocument()
  })

  it.each([
    ['closed pairing', { pairing_open: false }, 'Open QR'],
    ['missing pairing address', { pairing_url: null }, 'Close QR'],
  ])('hides credentials for %s', async (_, overrides, action) => {
    mocks.info.mockResolvedValue(info(overrides))
    render(<RemoteControlPage />)
    await openFold()

    expect(screen.getByRole('button', { name: action })).toBeInTheDocument()
    expect(
      screen.queryByRole('img', { name: 'Remote control pairing QR code' }),
    ).not.toBeInTheDocument()
    expect(screen.queryByText('http://192.168.1.2:1420/pair/abc')).not.toBeInTheDocument()
  })

  it('lists connected browsers and revokes them all', async () => {
    const device = {
      id: 1,
      name: 'Safari',
      address: '192.168.1.9',
      connected_at: 0,
      expires_at: 1,
      online: true,
    }
    mocks.info.mockResolvedValue(info({ devices: [device], connected_devices: 1 }))
    mocks.revokeAll.mockResolvedValue(info())
    render(<RemoteControlPage />)
    await openFold()

    expect(screen.getByText('Safari')).toBeInTheDocument()
    expect(screen.getByText('1 connected')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Revoke all' }))
    expect(mocks.revokeAll).toHaveBeenCalled()
  })
})
