import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { ChatConversation } from '../../lib/types'
import { useProjectsStore } from '../../stores/projectsStore'
import { ChatThreadStarter } from './ChatThreadStarter'

const enableOrchestratorFeature = vi.hoisted(() => vi.fn())
vi.mock('../../lib/orchestrator/orchestratorUsageAccess', () => ({ enableOrchestratorFeature }))

const conv = {
  id: 'c1',
  agent: 'claude',
  messages: [],
  starter: true,
} as unknown as ChatConversation

function setCodex(enabled: boolean) {
  const { preferences, setPreferences } = useProjectsStore.getState()
  setPreferences({ enabledAgents: { ...preferences.enabledAgents, codex: enabled } })
}

class Watcher {
  observe() {}
  disconnect() {}
}

describe('ChatThreadStarter', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.stubGlobal('IntersectionObserver', Watcher)
    vi.stubGlobal('ResizeObserver', Watcher)
    useProjectsStore.getState().setPreferences({ language: 'en' })
  })
  afterEach(() => {
    cleanup()
    vi.useRealTimers()
    vi.unstubAllGlobals()
    enableOrchestratorFeature.mockClear()
  })

  it('plays the demonstration over and over and changes nothing by itself', () => {
    const onWrite = vi.fn()
    render(<ChatThreadStarter conv={conv} onWrite={onWrite} />)
    const count = (done: number) => screen.queryByText(`${done}/4 done`, { exact: false })
    expect(count(0)).not.toBeNull()
    act(() => vi.advanceTimersByTime(17_000))
    expect(count(4)).not.toBeNull()
    act(() => vi.advanceTimersByTime(12_000))
    expect(count(0)).not.toBeNull()
    expect(onWrite).not.toHaveBeenCalled()
    expect(enableOrchestratorFeature).not.toHaveBeenCalled()
  })

  it('writes the request for two agents, without sending it, when asked to', () => {
    const onWrite = vi.fn()
    render(<ChatThreadStarter conv={conv} onWrite={onWrite} />)
    fireEvent.click(screen.getByRole('button', { name: 'Try it with two agents' }))
    expect(enableOrchestratorFeature).toHaveBeenCalledOnce()
    expect(onWrite).toHaveBeenCalledWith(expect.stringContaining('two Claude Code agents'))
    expect(screen.queryByRole('button')).toBeNull()
  })

  it('shows Codex as a helper only for someone who uses it', () => {
    setCodex(false)
    const { container, unmount } = render(<ChatThreadStarter conv={conv} onWrite={vi.fn()} />)
    expect(container.querySelectorAll('g[class*="tone_codex"]')).toHaveLength(0)
    unmount()
    setCodex(true)
    const next = render(<ChatThreadStarter conv={conv} onWrite={vi.fn()} />)
    expect(next.container.querySelectorAll('g[class*="tone_codex"]').length).toBeGreaterThan(0)
  })
})
