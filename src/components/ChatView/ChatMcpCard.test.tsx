import { fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import type { ClaudeCatalog } from '../../lib/tauri'
import { useChatStore } from '../../stores/chatStore'
import { ChatMcpCard } from './ChatMcpCard'

const CWD = 'C:\\repo'
const loadCatalog = vi.fn(async () => {})

const catalog: ClaudeCatalog = {
  commands: [],
  models: [],
  agents: [{ name: 'reviewer', description: 'Reviews diffs' }],
  mcpServers: [
    {
      name: 'github',
      status: 'connected',
      error: null,
      source: null,
      scope: 'user',
      transport: 'stdio',
    },
    {
      name: 'figma',
      status: 'failed',
      error: 'spawn npx ENOENT',
      source: null,
      scope: null,
      transport: null,
    },
  ],
}

beforeEach(() => {
  vi.clearAllMocks()
  useChatStore.setState({ catalogs: { [CWD]: catalog }, loadCatalog })
})

describe('ChatMcpCard', () => {
  it('lists the MCP servers with their status, errors and the subagents', () => {
    render(<ChatMcpCard agent="claude" cwd={CWD} onClose={vi.fn()} />)
    expect(screen.getByText('github')).toBeTruthy()
    expect(screen.getByText('connected')).toBeTruthy()
    expect(screen.getByText('spawn npx ENOENT')).toBeTruthy()
    expect(screen.getByText('reviewer')).toBeTruthy()
  })

  it('reloads the servers from Claude Code and closes on request', () => {
    const onClose = vi.fn()
    render(<ChatMcpCard agent="claude" cwd={CWD} onClose={onClose} />)
    fireEvent.click(screen.getByRole('button', { name: 'Reload from Claude Code' }))
    fireEvent.click(screen.getByRole('button', { name: 'Close' }))
    expect(loadCatalog).toHaveBeenCalledWith(CWD, true)
    expect(onClose).toHaveBeenCalled()
  })

  it('explains that Codex does not report MCP status', () => {
    render(<ChatMcpCard agent="codex" cwd={CWD} onClose={vi.fn()} />)
    expect(screen.queryByText('github')).toBeNull()
    expect(screen.getByText(/does not report their status/)).toBeTruthy()
  })
})
