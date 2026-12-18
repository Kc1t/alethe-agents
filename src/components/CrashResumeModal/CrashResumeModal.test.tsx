import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { act } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { resumeAgents } from '../../lib/crashResume/resumeAgents'
import type { WorkingAgentRef } from '../../lib/crashResume/workingAgents'
import { useCrashResumeStore } from '../../stores/crashResumeStore'
import { useUiStore } from '../../stores/uiStore'
import { CrashResumeModal } from '.'

vi.mock('../../lib/crashResume/resumeAgents', () => ({ resumeAgents: vi.fn() }))

const backend: WorkingAgentRef = { projectId: 'p1', terminalId: 't1', tabId: 'a' }
const docs: WorkingAgentRef = { projectId: 'p2', terminalId: 't2', tabId: 'b' }

beforeEach(() => {
  useUiStore.setState({ openModal: 'crashResume', toasts: [], notifications: [] })
  useCrashResumeStore.setState({
    phase: 'review',
    sent: 0,
    rows: [
      {
        ref: backend,
        agent: 'claude',
        name: 'Backend',
        projectName: 'Risk Engine',
        cwd: 'C:\\repo\\risk',
        status: 'queued',
      },
      {
        ref: docs,
        agent: 'codex',
        name: 'Docs',
        projectName: 'Vigia',
        cwd: 'C:\\repo\\vigia',
        status: 'queued',
      },
    ],
  })
})

afterEach(cleanup)

describe('CrashResumeModal', () => {
  it('lists every interrupted agent with its project and folder before anything is sent', () => {
    render(<CrashResumeModal />)
    const rows = screen.getAllByRole('listitem')
    expect(rows).toHaveLength(2)
    expect(within(rows[0]).getByText('Backend')).toBeTruthy()
    expect(within(rows[0]).getByText('Risk Engine')).toBeTruthy()
    expect(within(rows[0]).getByText('C:\\repo\\risk')).toBeTruthy()
    expect(within(rows[1]).getByText('Vigia')).toBeTruthy()
    expect(screen.queryByText('Queued')).toBeNull()
    expect(screen.getByRole('button', { name: 'Resume 2 agents' })).toBeTruthy()
  })

  it('names a single agent in the singular', () => {
    useCrashResumeStore.setState({ rows: useCrashResumeStore.getState().rows.slice(0, 1) })
    render(<CrashResumeModal />)
    expect(screen.getByRole('button', { name: 'Resume 1 agent' })).toBeTruthy()
  })

  it('shows each agent status while the messages go out one at a time, then the summary', async () => {
    let finishFirst: () => void = () => {}
    vi.mocked(resumeAgents).mockImplementation(async (targets, _message, _io, onProgress) => {
      onProgress?.(targets[0], 'sending')
      await new Promise<void>((resolve) => (finishFirst = resolve))
      onProgress?.(targets[0], 'sent')
      onProgress?.(targets[1], 'failed')
      return { sent: 1, failed: 1 }
    })
    render(<CrashResumeModal />)

    fireEvent.click(screen.getByRole('button', { name: 'Resume 2 agents' }))
    const rows = screen.getAllByRole('listitem')
    expect(within(rows[0]).getByText('Sending')).toBeTruthy()
    expect(within(rows[1]).getByText('Queued')).toBeTruthy()
    expect(screen.getByRole('status').textContent).toBe('Resuming agents: 0 of 2 done.')

    await act(async () => finishFirst())
    expect(within(rows[0]).getByText('Notified')).toBeTruthy()
    expect(within(rows[1]).getByText('Failed')).toBeTruthy()
    expect(screen.getByRole('status').textContent).toContain('1 of 2')
  })
})
