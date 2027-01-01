import { fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { useUiStore } from '../../stores/uiStore'
import { PluginAgentInstallButton, PluginModal } from './presentationComponents'

const run = vi.hoisted(() => ({ status: 'idle' }))

vi.mock('../../hooks/useAgentInstall', () => ({
  useAgentInstall: () => ({ status: run.status, log: '', install: vi.fn(), reset: vi.fn() }),
  useAgentOperationBusy: () => null,
}))

vi.mock('../tauri', () => ({
  openInBrowser: vi.fn(),
  probeInstallToolchain: vi.fn(async () => ({ npm: true })),
}))

describe('PluginModal', () => {
  beforeEach(() => useUiStore.setState({ openModal: 'acme.details' }))

  it('is a dialog named after its title', () => {
    render(<PluginModal title="Details">body</PluginModal>)
    expect(screen.getByRole('dialog', { name: 'Details' })).toHaveTextContent('body')
  })

  it('closes with Escape, with nothing for the plugin to wire', () => {
    render(<PluginModal title="Details">body</PluginModal>)
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' })
    expect(useUiStore.getState().openModal).toBeNull()
  })
})

describe('PluginAgentInstallButton', () => {
  beforeEach(() => {
    run.status = 'idle'
    useUiStore.setState({ openModal: null })
  })

  it('opens the window of the app, with the command of the app', async () => {
    render(<PluginAgentInstallButton agent="opencode" />)
    fireEvent.click(screen.getByRole('button', { name: 'Install OpenCode' }))

    expect(await screen.findByText(/npm install -g @opencode\/cli$/)).toBeInTheDocument()
    expect(screen.getByRole('dialog', { name: 'Install OpenCode' })).toBeInTheDocument()
  })

  it('names an update as one', () => {
    render(<PluginAgentInstallButton agent="opencode" isUpdate />)
    fireEvent.click(screen.getByRole('button', { name: 'Update OpenCode' }))
    expect(screen.getByRole('dialog', { name: 'Update OpenCode' })).toBeInTheDocument()
  })

  it('tells the plugin when the window opens and closes, and only then that the agent is in', () => {
    const told: string[] = []
    const button = () => (
      <PluginAgentInstallButton
        agent="opencode"
        onOpenChange={(open) => told.push(open ? 'open' : 'closed')}
        onInstalled={() => told.push('installed')}
      />
    )
    const { rerender } = render(button())
    fireEvent.click(screen.getByRole('button', { name: 'Install OpenCode' }))
    run.status = 'success'
    rerender(button())

    expect(told).toEqual(['open', 'closed', 'installed'])
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('opens again after an install, when the plugin keeps the button', () => {
    run.status = 'success'
    render(<PluginAgentInstallButton agent="opencode" />)
    fireEvent.click(screen.getByRole('button', { name: 'Install OpenCode' }))
    expect(screen.getByRole('dialog')).toBeInTheDocument()
  })
})
