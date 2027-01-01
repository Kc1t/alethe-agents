import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { writeScopedStorage } from '../../../../lib/storageNamespace'
import {
  getClaudeUsage,
  getOpenCodeUsage,
  orchestratorPlaybooks,
  orchestratorSkillUsage,
} from '../../../../lib/tauri'
import { clearAllTtlCaches } from '../../../../lib/ttlCache'
import { EMPTY_PROJECTS_FILE } from '../../../../lib/types'
import { useProjectsStore } from '../../../../stores/projectsStore'
import { PlaybooksPage } from './PlaybooksPage'

vi.mock('../../../../lib/tauri', async (original) => ({
  ...(await original<typeof import('../../../../lib/tauri')>()),
  orchestratorPlaybooks: vi.fn(),
  getClaudeUsage: vi.fn(),
  getOpenCodeUsage: vi.fn(),
  orchestratorSkillUsage: vi.fn(),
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
  vi.mocked(orchestratorSkillUsage).mockResolvedValue({ providers: {} })
})

afterEach(() => vi.useRealTimers())

const MINUTE = 60_000
const fromNow = (minutes: number) => new Date(Date.now() + minutes * MINUTE).toISOString()

function saveReading(provider: string, ageMinutes: number, resetsInMinutes = 3 * 24 * 60) {
  vi.mocked(orchestratorSkillUsage).mockResolvedValue({
    providers: {
      [provider]: {
        observedAt: fromNow(-ageMinutes),
        windows: { week: { usedPercent: 4, resetsAt: fromNow(resetsInMinutes) } },
      },
    },
  })
}

function setAccess(access: { claude?: boolean; opencode?: boolean }) {
  const { preferences } = useProjectsStore.getState()
  useProjectsStore.setState({
    preferences: { ...preferences, usageAccess: { ...preferences.usageAccess, ...access } },
  })
}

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

  it('says how old a saved reading is once its pill is clicked', async () => {
    saveReading('opencode', 5)
    render(<PlaybooksPage />)

    const pill = await screen.findByRole('button', { name: 'OpenCode: week 4%' })
    expect(screen.queryByText(/by the alethe skill/)).toBeNull()
    fireEvent.click(pill)
    expect(screen.getByText('Read 5 min ago by the alethe skill')).toBeTruthy()
  })

  it.each([
    [29, null],
    [31, 'Old reading: taken 31 min ago by the alethe skill'],
    [125, 'Old reading: taken 2 h ago by the alethe skill'],
    [24 * 60 + 5, 'Old reading: taken 1 d ago by the alethe skill'],
  ])('warns about a reading of %i minutes only after a click', async (minutes, warning) => {
    saveReading('opencode', minutes)
    render(<PlaybooksPage />)

    const pill = await screen.findByRole('button', { name: 'OpenCode: week 4%' })
    expect(pill.textContent).toBe('4%')
    expect(pill.getAttribute('title')).toBe('OpenCode: week 4%')
    expect(pill.className).not.toContain('unread')
    expect(screen.queryByText(/Old reading/)).toBeNull()

    fireEvent.click(pill)
    expect(screen.queryByText(/Old reading/)?.textContent ?? null).toBe(warning)
    fireEvent.click(pill)
    expect(screen.queryByText(/Old reading/)).toBeNull()
  })

  it('turns into an old reading while the panel is open', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] })
    saveReading('opencode', 29)
    render(<PlaybooksPage />)
    const pill = await screen.findByRole('button', { name: 'OpenCode: week 4%' })
    fireEvent.click(pill)
    expect(screen.getByText('Read 29 min ago by the alethe skill')).toBeTruthy()

    act(() => void vi.advanceTimersByTime(3 * MINUTE))
    expect(screen.getByText(/^Old reading: taken 3\d min ago/)).toBeTruthy()
    expect(pill.textContent).toBe('4%')
  })

  it('drops the origin once a scenario or a slider replaces the saved values', async () => {
    saveReading('opencode', 125)
    render(<PlaybooksPage />)
    const pill = await screen.findByRole('button', { name: /^OpenCode: week 4%/ })
    fireEvent.click(pill)

    fireEvent.click(screen.getByRole('button', { name: 'plenty' }))
    expect(screen.queryByText(/by the alethe skill/)).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'now' }))
    expect(screen.getByText('Old reading: taken 2 h ago by the alethe skill')).toBeTruthy()

    const week = screen.getByRole('slider', { name: 'week' })
    fireEvent.change(week, { target: { value: '45' } })
    fireEvent.pointerUp(week)
    expect(pill.textContent).toBe('45%')
    expect(screen.queryByText(/by the alethe skill/)).toBeNull()
  })

  it('keeps the reading of the app over the saved one', async () => {
    saveReading('claude', 5)
    render(<PlaybooksPage />)

    const pill = await screen.findByRole('button', { name: /^Claude: 5h 41%/ })
    fireEvent.click(pill)
    expect(screen.queryByText(/by the alethe skill/)).toBeNull()
  })

  it('says the usage reading is off and ignores the saved reading', async () => {
    setAccess({ opencode: false })
    saveReading('opencode', 5)
    render(<PlaybooksPage />)

    expect((await screen.findByRole('button', { name: /^Claude: 5h 41%/ })).textContent).toBe('41%')
    fireEvent.click(screen.getByRole('button', { name: 'OpenCode: no quota reading' }))
    expect(screen.getByText(/Usage reading is off for this provider/)).toBeTruthy()
  })

  it('does not read the saved file when no provider could use it', async () => {
    setAccess({ claude: false, opencode: false })
    render(<PlaybooksPage />)

    fireEvent.click(await screen.findByRole('button', { name: 'Claude: no quota reading' }))
    expect(await screen.findByText(/Usage reading is off for this provider/)).toBeTruthy()
    expect(orchestratorSkillUsage).not.toHaveBeenCalled()
  })

  it('says the quota reset since the saved reading', async () => {
    saveReading('opencode', 600, -1)
    render(<PlaybooksPage />)

    await screen.findByRole('button', { name: /^Claude: 5h 41%/ })
    fireEvent.click(screen.getByRole('button', { name: 'OpenCode: no quota reading' }))
    expect(screen.getByText(/The quota reset since the last reading/)).toBeTruthy()
  })

  it('drops a saved window that resets while the editor is open', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] })
    saveReading('opencode', 5, 2)
    render(<PlaybooksPage />)
    await screen.findByRole('button', { name: /^OpenCode: week 4%/ })

    act(() => void vi.advanceTimersByTime(3 * MINUTE))
    expect(screen.getByRole('button', { name: 'OpenCode: no quota reading' })).toBeTruthy()
  })

  it('does not show 0% when only a side window still has a reading', async () => {
    setAccess({ claude: true })
    vi.mocked(getClaudeUsage).mockRejectedValue(new Error('offline'))
    vi.mocked(orchestratorSkillUsage).mockResolvedValue({
      providers: {
        claude: {
          observedAt: fromNow(-5),
          windows: {
            week: { usedPercent: 60, resetsAt: fromNow(-1) },
            opus: { usedPercent: 45, resetsAt: fromNow(60) },
          },
        },
      },
    })
    render(<PlaybooksPage />)

    const pill = await screen.findByRole('button', { name: 'Claude: no quota reading' })
    fireEvent.click(pill)
    expect(await screen.findByText('Read 5 min ago by the alethe skill')).toBeTruthy()
    expect(pill.textContent).toBe('no reading')
  })

  it('hides a saved reading once its switch goes off, even next to a simulated provider', async () => {
    saveReading('opencode', 5)
    render(<PlaybooksPage />)
    await screen.findByRole('button', { name: /^OpenCode: week 4%/ })
    fireEvent.click(screen.getByRole('button', { name: /^Claude: 5h 41%/ }))
    const slider = screen.getByRole('slider', { name: '5h' })
    fireEvent.change(slider, { target: { value: '60' } })
    fireEvent.pointerUp(slider)

    act(() => setAccess({ opencode: false }))
    expect(await screen.findByRole('button', { name: 'OpenCode: no quota reading' })).toBeTruthy()
    expect(screen.getByRole('button', { name: /^Claude: 5h 60%/ })).toBeTruthy()
  })
})
