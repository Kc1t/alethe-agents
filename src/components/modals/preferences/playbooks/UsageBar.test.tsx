import { fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { writeScopedStorage } from '../../../../lib/storageNamespace'
import { getClaudeUsage, getOpenCodeUsage, orchestratorPlaybooks } from '../../../../lib/tauri'
import { clearAllTtlCaches } from '../../../../lib/ttlCache'
import { EMPTY_PROJECTS_FILE } from '../../../../lib/types'
import { useProjectsStore } from '../../../../stores/projectsStore'
import { PlaybooksPage } from './PlaybooksPage'

vi.mock('../../../../lib/tauri', async (original) => ({
  ...(await original<typeof import('../../../../lib/tauri')>()),
  orchestratorPlaybooks: vi.fn(),
  getClaudeUsage: vi.fn(),
  getOpenCodeUsage: vi.fn(),
}))

const PLAYBOOKS = `version: 1
providers: [claude, opencode]
playbooks:
  solo:
    name: Solo
    phases:
      - { id: build, role: writer, tier: cheap }
`

const NO_GO = { status: 'no_go' as const, workspace: 'Personal', windows: [] }

beforeEach(() => {
  vi.clearAllMocks()
  clearAllTtlCaches()
  writeScopedStorage('playbooks.mode', 'advanced')
  const file = structuredClone(EMPTY_PROJECTS_FILE)
  file.preferences.usageAccess = {
    ...file.preferences.usageAccess,
    claude: true,
    opencode: true,
  }
  useProjectsStore.setState({ ...file, hydrated: true })
  vi.mocked(orchestratorPlaybooks).mockResolvedValue({
    text: PLAYBOOKS,
    path: '/home/me/.config/alethe/alethe-playbooks.yaml',
    custom: true,
  })
  vi.mocked(getClaudeUsage).mockResolvedValue({
    five_hour: { utilization: 41, resets_at: '' },
    seven_day: { utilization: 33, resets_at: '' },
    seven_day_opus: { utilization: 0, resets_at: '' },
  })
  vi.mocked(getOpenCodeUsage).mockResolvedValue(NO_GO)
})

describe('UsageBar', { timeout: 20_000 }, () => {
  it('shows a real reading next to a provider without one', async () => {
    render(<PlaybooksPage />)

    expect((await screen.findByRole('button', { name: /^Claude: 5h 41%/ })).textContent).toBe('41%')
    const opencode = screen.getByRole('button', { name: 'OpenCode: no quota reading' })
    expect(opencode.textContent).toBe('no reading')
  })

  it('never shows sample values as real while the readings are on their way', async () => {
    vi.mocked(getClaudeUsage).mockReturnValue(new Promise(() => {}))
    render(<PlaybooksPage />)

    expect(await screen.findByRole('button', { name: 'Claude: no quota reading' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'OpenCode: no quota reading' })).toBeTruthy()
  })

  it('keeps no reading when a slider only gets focus', async () => {
    render(<PlaybooksPage />)
    const pill = await screen.findByRole('button', { name: 'OpenCode: no quota reading' })
    fireEvent.click(pill)
    const week = screen.getByRole('slider', { name: 'week' })
    fireEvent.keyUp(week, { key: 'Tab' })
    fireEvent.pointerUp(week)
    expect(pill.textContent).toBe('no reading')

    fireEvent.change(week, { target: { value: '45' } })
    fireEvent.pointerUp(week)
    expect(pill.textContent).toBe('45%')
  })

  it('still lets a scenario simulate the missing provider', async () => {
    render(<PlaybooksPage />)
    fireEvent.click(await screen.findByRole('button', { name: 'OpenCode: no quota reading' }))

    expect(screen.getByText(/There is no real reading for this provider/)).toBeTruthy()
    expect(screen.getAllByText('—')).toHaveLength(3)
    fireEvent.click(screen.getByRole('button', { name: 'all out' }))
    expect(screen.queryByText('no reading')).toBeNull()
  })
})
