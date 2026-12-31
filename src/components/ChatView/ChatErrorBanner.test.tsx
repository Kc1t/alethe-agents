import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

const run = vi.hoisted(() => ({ status: 'idle' }))

vi.mock('../../hooks/useAgentInstall', () => ({
  useAgentInstall: () => ({ status: run.status, log: '', install: vi.fn(), reset: vi.fn() }),
  useAgentOperationBusy: () => null,
}))

vi.mock('../../lib/tauri', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../lib/tauri')>()),
  probeInstallToolchain: vi.fn(async () => ({
    node: '24.0.0',
    npm: true,
    winget: false,
    scoop: false,
    choco: false,
    bun: false,
    pnpm: false,
  })),
}))

import { ChatErrorBanner } from './ChatErrorBanner'

afterEach(() => {
  cleanup()
  run.status = 'idle'
})

describe('what stopped a chat', () => {
  it.each([
    ['opencode_not_found', 'Install', 'Install OpenCode'],
    ['opencode_guard_missing', 'Update', 'Update OpenCode'],
  ])('comes with the way out of %s, and then the chat goes on', async (error, button, title) => {
    const onInstalled = vi.fn()
    const banner = () => (
      <ChatErrorBanner error={error} agent="opencode" onInstalled={onInstalled} />
    )
    const { rerender } = render(banner())
    fireEvent.click(screen.getByRole('button', { name: button }))
    expect(await screen.findByRole('dialog', { name: title })).toBeVisible()
    expect(onInstalled).not.toHaveBeenCalled()

    run.status = 'success'
    rerender(banner())
    expect(onInstalled).toHaveBeenCalledOnce()
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it.each(['folder_not_found', 'claude_not_found', 'upstream is down'])(
    'has no installer for %s',
    (error) => {
      render(<ChatErrorBanner error={error} agent="opencode" onInstalled={vi.fn()} />)
      expect(screen.getByRole('alert')).toBeVisible()
      expect(screen.queryByRole('button')).not.toBeInTheDocument()
    },
  )
})
