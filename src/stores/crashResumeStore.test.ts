import { beforeEach, describe, expect, it, vi } from 'vitest'

import { resumeAgents } from '../lib/crashResume/resumeAgents'
import { EMPTY_PROJECTS_FILE } from '../lib/types'
import { useCrashResumeStore } from './crashResumeStore'
import { useProjectsStore } from './projectsStore'
import { useUiStore } from './uiStore'

vi.mock('../lib/crashResume/resumeAgents', () => ({ resumeAgents: vi.fn() }))

const store = () => useCrashResumeStore.getState()

function seedAgent(sessionId: string | null = 'session-1') {
  const project = useProjectsStore.getState().createProject({ name: 'Risk Engine' })
  const terminal = useProjectsStore.getState().createTerminal(project.id, {
    name: 'Backend',
    cwd: 'C:\\repo\\risk',
    firstTab: { type: 'claude', cwd: 'C:\\repo\\risk' },
  })
  useProjectsStore
    .getState()
    .setSubTabSessionId(project.id, terminal.id, terminal.activeTabId, sessionId ?? undefined)
  return { projectId: project.id, terminalId: terminal.id, tabId: terminal.activeTabId }
}

beforeEach(() => {
  useProjectsStore.setState({ ...structuredClone(EMPTY_PROJECTS_FILE), hydrated: false })
  useCrashResumeStore.setState({ rows: [], phase: 'review', sent: 0 })
  useUiStore.setState({ openModal: null, toasts: [], notifications: [] })
  vi.mocked(resumeAgents).mockReset()
})

describe('crash resume store', () => {
  it('lists each interrupted agent with its project and folder, and opens the review', () => {
    const ref = seedAgent()
    store().offer([ref, { projectId: 'gone', terminalId: 'gone', tabId: 'gone' }])
    expect(store().rows).toEqual([
      {
        ref,
        agent: 'claude',
        name: 'Backend',
        projectName: 'Risk Engine',
        cwd: 'C:\\repo\\risk',
        status: 'queued',
      },
    ])
    expect(useUiStore.getState().openModal).toBe('crashResume')
  })

  it('does not open anything when no interrupted agent is still open', () => {
    store().offer([{ projectId: 'gone', terminalId: 'gone', tabId: 'gone' }])
    expect(useUiStore.getState().openModal).toBeNull()
  })

  it('leaves out an agent with no saved conversation, which would restart empty', () => {
    store().offer([seedAgent(null)])
    expect(store().rows).toEqual([])
    expect(useUiStore.getState().openModal).toBeNull()
  })

  it('finishes and marks unsent agents as failed when the resume run throws', async () => {
    const ref = seedAgent()
    store().offer([ref])
    vi.mocked(resumeAgents).mockRejectedValue(new Error('focus failed'))
    await store().start()
    expect(store().phase).toBe('done')
    expect(store().rows[0].status).toBe('failed')
    expect(store().sent).toBe(0)
  })

  it('tracks each row while sending and reports the result when done', async () => {
    const ref = seedAgent()
    store().offer([ref])
    vi.mocked(resumeAgents).mockImplementation(async (targets, _message, _io, onProgress) => {
      onProgress?.(targets[0], 'sending')
      expect(store().phase).toBe('running')
      expect(store().rows[0].status).toBe('sending')
      onProgress?.(targets[0], 'sent')
      return { sent: 1, failed: 0 }
    })
    await store().start()
    expect(store().rows[0].status).toBe('sent')
    expect(store().phase).toBe('done')
    expect(store().sent).toBe(1)
    expect(useUiStore.getState().toasts).toHaveLength(1)
  })
})
