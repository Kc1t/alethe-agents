import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

const tauri = vi.hoisted(() => ({
  listClaudeSessions: vi.fn(),
  snapshotCodexSessions: vi.fn(),
}))

vi.mock('../../../lib/tauri', () => tauri)

vi.mock('../../../stores/projectsStore', () => ({
  useProjectsStore: (selector: (state: unknown) => unknown) =>
    selector({
      preferences: { language: 'en' },
      projects: [
        {
          id: 'project-1',
          terminals: [
            { id: 'terminal-1', tabs: [{ id: 'tab-1', type: 'claude', sessionId: 'aaa-111' }] },
          ],
        },
      ],
    }),
}))

import { ResumeChatField } from './ResumeChatField'

function session(id: string, title: string | null, prompt: string | null) {
  return {
    id,
    title,
    first_user_prompt: prompt,
    modified_at_ms: Date.now(),
    message_count: 3,
    size_bytes: 10,
  }
}

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

describe('ResumeChatField', () => {
  it('loads nothing until the person asks to continue a chat', () => {
    render(<ResumeChatField agent="claude" cwd="/repo" value={null} onChange={vi.fn()} />)

    expect(tauri.listClaudeSessions).not.toHaveBeenCalled()
    expect(screen.queryByRole('listbox')).toBeNull()
  })

  it('finds a chat by its ID and hands the choice to the modal', async () => {
    tauri.listClaudeSessions.mockResolvedValue([
      session('aaa-111', 'Risk on AWS', null),
      session('bbb-222', null, 'Fix the backup export'),
    ])
    const onChange = vi.fn()
    render(<ResumeChatField agent="claude" cwd="/repo" value={null} onChange={onChange} />)

    fireEvent.click(screen.getByRole('button', { name: 'Continue an existing chat' }))
    await screen.findByText('Risk on AWS')
    fireEvent.change(
      screen.getByRole('textbox', { name: 'Search by name, first message, or ID' }),
      {
        target: { value: 'bbb' },
      },
    )

    expect(screen.queryByText('Risk on AWS')).toBeNull()
    fireEvent.click(screen.getByRole('option', { name: /Fix the backup export/ }))
    expect(tauri.listClaudeSessions).toHaveBeenCalledWith('/repo')
    expect(onChange).toHaveBeenCalledWith({
      agent: 'claude',
      cwd: '/repo',
      id: 'bbb-222',
      title: 'Fix the backup export',
    })
    expect(screen.queryByRole('listbox')).toBeNull()
  })

  it('marks a chat that is already open in a pane', async () => {
    tauri.listClaudeSessions.mockResolvedValue([
      session('aaa-111', 'Risk on AWS', null),
      session('bbb-222', 'Fix the backup export', null),
    ])
    render(<ResumeChatField agent="claude" cwd="/repo" value={null} onChange={vi.fn()} />)

    fireEvent.click(screen.getByRole('button', { name: 'Continue an existing chat' }))

    const open = await screen.findByRole('option', { name: /Risk on AWS/ })
    expect(open.textContent).toContain('Open in a pane')
    const closed = screen.getByRole('option', { name: /Fix the backup export/ })
    expect(closed.textContent).not.toContain('Open in a pane')
  })

  it('lists Codex chats from the Codex store', async () => {
    tauri.snapshotCodexSessions.mockResolvedValue([
      { id: '019abcde-0000', modified_at_ms: Date.now(), size_bytes: 10 },
    ])
    render(<ResumeChatField agent="codex" cwd="/repo" value={null} onChange={vi.fn()} />)

    fireEvent.click(screen.getByRole('button', { name: 'Continue an existing chat' }))

    expect(await screen.findByRole('option', { name: /Session 019abcde/ })).toBeTruthy()
    expect(tauri.snapshotCodexSessions).toHaveBeenCalledWith('/repo')
  })

  it('shows the chosen chat and lets the person start fresh instead', () => {
    const onChange = vi.fn()
    render(
      <ResumeChatField
        agent="claude"
        cwd="/repo"
        value={{ agent: 'claude', cwd: '/repo', id: 'aaa-111', title: 'Risk on AWS' }}
        onChange={onChange}
      />,
    )

    expect(screen.getByText('Risk on AWS')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Start fresh' }))
    expect(onChange).toHaveBeenCalledWith(null)
  })
})
