import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

const RUNNING = {
  status: 'running',
  log: 'Do you agree to all the source agreements terms? [Y] Yes [N] No:',
}

const install = vi.hoisted(() => ({ reset: vi.fn(), run: {} }))

vi.mock('../../hooks/useAgentInstall', () => ({
  // The Node toolchain run is idle, so only the agent's own run can answer the Cancel click.
  useAgentInstall: (_agent: string, lockKey?: string) =>
    lockKey === 'node-toolchain'
      ? { status: 'idle', log: '', install: vi.fn(), reset: vi.fn() }
      : { ...install.run, install: vi.fn(), reset: install.reset },
  useAgentOperationBusy: () => null,
}))

vi.mock('../../lib/tauri', () => ({
  openInBrowser: vi.fn(),
  probeInstallToolchain: vi.fn(async () => ({
    node: null,
    npm: false,
    winget: true,
    scoop: false,
    choco: false,
    bun: false,
    pnpm: false,
  })),
}))

import { AgentInstallModal } from './AgentInstallModal'

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

describe('AgentInstallModal', () => {
  // An installer stuck on a prompt must not hold the modal and the app-wide lock forever (#235).
  it('cancels a running install instead of trapping the user in the modal', () => {
    install.run = RUNNING
    const onClose = vi.fn()
    render(<AgentInstallModal agent="copilot" label="Copilot" open onClose={onClose} />)

    // Opening the modal already resets once; only the reset done by Cancel counts.
    install.reset.mockClear()
    const cancel = screen.getByRole('button', { name: 'Cancel' })
    expect(cancel).toBeEnabled()
    fireEvent.click(cancel)

    expect(install.reset).toHaveBeenCalledTimes(1)
    expect(onClose).toHaveBeenCalled()
  })

  it('speaks of an update when the agent is there already', async () => {
    install.run = { status: 'idle', log: '' }
    render(<AgentInstallModal agent="opencode" label="OpenCode" isUpdate open onClose={vi.fn()} />)

    expect(await screen.findByRole('button', { name: 'Update' })).toBeEnabled()
    expect(screen.getByRole('dialog', { name: 'Update OpenCode' })).toHaveTextContent(
      'Choose how to update OpenCode on this machine.',
    )
  })

  it('asks to close the agent when Windows does not let go of it', () => {
    const log = 'npm error code EBUSY\r\nnpm error syscall rename\r\n'
    install.run = { status: 'failed', log }
    render(<AgentInstallModal agent="opencode" label="OpenCode" isUpdate open onClose={vi.fn()} />)

    expect(screen.getByRole('dialog')).toHaveTextContent(
      'OpenCode is in use. Close the terminals where it is open and try again.',
    )
  })

  it('says which copy is in the way when an update changes nothing', () => {
    install.run = {
      status: 'failed',
      log: '',
      shadowConflict: { path: 'C:\\scoop\\shims\\opencode.exe' },
    }
    render(<AgentInstallModal agent="opencode" label="OpenCode" isUpdate open onClose={vi.fn()} />)

    expect(screen.getByRole('dialog')).toHaveTextContent('C:\\scoop\\shims\\opencode.exe')
  })
})
