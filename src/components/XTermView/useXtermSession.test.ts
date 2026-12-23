import './useXtermSession.testUtils'

import { act, renderHook, waitFor } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

import { plannerLabelFor } from '../../lib/mcp/claudeMcpConfigs'
import { trackCodexRollout } from '../../lib/sessions/codexSessionTracking'
import { registerSessionClaim } from '../../lib/sessions/sessionDiscovery'
import { peekSession, saveSession } from '../../lib/sessions/sessionResume'
import * as tauri from '../../lib/tauri'
import { useProjectsStore } from '../../stores/projectsStore'
import { useTerminalsStore } from '../../stores/terminalsStore'
import { useUiStore } from '../../stores/uiStore'
import { HIDDEN_PANE_RELEASE_MS } from './hiddenPaneRelease'
import { useXtermSession } from './useXtermSession'
import { emit, hooks, pane, params } from './useXtermSession.testUtils'

describe('plannerLabelFor', () => {
  // Only what the lookup reads: a project's terminals, their names and their tabs' ids.
  function withTerminal(name: string, tab: { id: string; ptyId: string | null }) {
    useProjectsStore.setState({ projects: [{ terminals: [{ name, tabs: [tab] }] }] } as never)
  }

  it('names a planner by its terminal before the first spawn has given the tab a pty (#264)', () => {
    // The pane spawns under `tab.ptyId ?? tab.id`; the tab only gets its ptyId after the spawn.
    withTerminal('Night planner', { id: 'tab-1', ptyId: null })
    expect(plannerLabelFor('tab-1')).toBe('Night planner')
  })

  it('still finds a terminal by the pty its tab already has', () => {
    withTerminal('Night planner', { id: 'tab-1', ptyId: 'pty-9' })
    expect(plannerLabelFor('pty-9')).toBe('Night planner')
  })

  it('falls back to the id when no terminal has it', () => {
    withTerminal('Night planner', { id: 'tab-1', ptyId: 'pty-9' })
    expect(plannerLabelFor('tab-1')).toBe('tab-1')
    expect(plannerLabelFor('elsewhere')).toBe('elsewhere')
  })
})

describe('Claude terminal session lifecycle', () => {
  it.each(['frontend', 'backend'])(
    'tracks /new after attaching a live PTY found in the %s',
    async (source) => {
      if (source === 'frontend') useTerminalsStore.getState().registerPty('pty-0')
      else vi.mocked(tauri.ptyExists).mockResolvedValueOnce(true)
      const input = params()
      const view = renderHook(() => useXtermSession(input))
      await waitFor(() => expect(input.setBootPhase).toHaveBeenCalledWith('ready'))
      act(() => emit('new-chat'))
      expect(peekSession('tab-0')?.claudeSessionId).toBe('new-chat')
      expect(input.onSessionIdRef.current).toHaveBeenLastCalledWith('new-chat')
      expect(tauri.spawnPty).not.toHaveBeenCalled()
      view.unmount()
      expect(hooks.size).toBe(0)
    },
  )

  it('does not overwrite a SessionStart received before spawn finishes', async () => {
    vi.mocked(tauri.spawnPty).mockImplementationOnce(async () => {
      emit('new-chat')
      return { id: 'pty-0' }
    })
    const input = params()
    renderHook(() => useXtermSession(input))
    await waitFor(() => expect(input.setBootPhase).toHaveBeenCalledWith('ready'))
    expect(input.onLaunchErrorRef.current).not.toHaveBeenCalled()
    expect(peekSession('tab-0')?.claudeSessionId).toBe('new-chat')
    expect(input.onSessionIdRef.current).toHaveBeenLastCalledWith('new-chat')
  })

  it('resumes the synchronous saved conversation when projects.json still has the old ID', async () => {
    saveSession('tab-0', {
      sessionId: 'pty-0',
      claudeSessionId: 'new-chat',
      agent: 'claude',
      cwd: 'D:/repo',
      timestamp: 1,
    })
    const input = params()
    renderHook(() => useXtermSession(input))
    await waitFor(() => expect(input.setBootPhase).toHaveBeenCalledWith('ready'))
    expect(tauri.spawnPty).toHaveBeenCalledWith(
      expect.objectContaining({
        extraArgs: expect.arrayContaining(['--resume', 'new-chat']),
      }),
    )
    expect(peekSession('tab-0')?.claudeSessionId).toBe('new-chat')
  })

  it('keeps the session callback tied to its tab and ignores other panes', async () => {
    useTerminalsStore.getState().registerPty('pty-0')
    const input = params()
    const original = input.onSessionIdRef.current
    renderHook(() => useXtermSession(input))
    await waitFor(() => expect(input.setBootPhase).toHaveBeenCalledWith('ready'))
    input.onSessionIdRef.current = vi.fn()
    act(() => {
      emit('neighbour', 'pty-1')
      emit('new-chat')
    })
    expect(original).toHaveBeenLastCalledWith('new-chat')
    expect(input.onSessionIdRef.current).not.toHaveBeenCalled()
    expect(peekSession('tab-0')?.claudeSessionId).toBe('new-chat')
  })

  it('reopens the earlier chat of the tab when another pane already holds the saved one', async () => {
    registerSessionClaim('claude', 'D:/repo', 'bananas', 'tab-other')
    registerSessionClaim('claude', 'D:/repo', 'held-too', 'tab-third')
    const input = params()
    input.previousSessionIdsRef.current = ['held-too', 'earlier-chat']
    renderHook(() => useXtermSession(input))
    await waitFor(() => expect(input.setBootPhase).toHaveBeenCalledWith('ready'))
    const args = vi.mocked(tauri.spawnPty).mock.calls[0][0].extraArgs ?? []
    expect(args).toEqual(expect.arrayContaining(['--resume', 'earlier-chat']))
    expect(input.onSessionIdRef.current).toHaveBeenCalledWith('earlier-chat')
    expect(peekSession('tab-0')?.claudeSessionId).toBe('earlier-chat')
  })

  it('starts a fresh chat when another pane holds the saved one and the tab has no other', async () => {
    registerSessionClaim('claude', 'D:/repo', 'bananas', 'tab-other')
    const input = params()
    renderHook(() => useXtermSession(input))
    await waitFor(() => expect(input.setBootPhase).toHaveBeenCalledWith('ready'))
    const args = vi.mocked(tauri.spawnPty).mock.calls[0][0].extraArgs ?? []
    expect(args).not.toContain('--resume')
    expect(input.onSessionIdRef.current).toHaveBeenCalledWith(undefined)
  })

  it('starts a fresh conversation only when the saved transcript no longer exists', async () => {
    vi.mocked(tauri.claudeSessionExists).mockResolvedValueOnce(false)
    const input = params()
    renderHook(() => useXtermSession(input))
    await waitFor(() => expect(input.setBootPhase).toHaveBeenCalledWith('ready'))
    const args = vi.mocked(tauri.spawnPty).mock.calls[0][0].extraArgs ?? []
    expect(tauri.claudeSessionExists).toHaveBeenCalledWith('D:/repo', 'bananas')
    expect(args).toContain('--session-id')
    expect(args).not.toContain('--resume')
  })

  it('resumes an Antigravity conversation its own index does not list yet', async () => {
    const input = { ...params(), command: 'antigravity' as const }
    renderHook(() => useXtermSession(input))
    await waitFor(() => expect(input.setBootPhase).toHaveBeenCalledWith('ready'))
    expect(tauri.antigravitySessionExists).toHaveBeenCalledWith('D:/repo', 'bananas')
    expect(tauri.spawnPty).toHaveBeenCalledWith(
      expect.objectContaining({
        extraArgs: expect.arrayContaining(['--conversation', 'bananas']),
      }),
    )
  })

  it('keeps the conversation when the transcript lookup itself fails', async () => {
    vi.mocked(tauri.claudeSessionExists).mockRejectedValueOnce(new Error('lookup failed'))
    const input = params()
    renderHook(() => useXtermSession(input))
    await waitFor(() => expect(input.setBootPhase).toHaveBeenCalledWith('ready'))
    expect(tauri.spawnPty).toHaveBeenCalledWith(
      expect.objectContaining({ extraArgs: expect.arrayContaining(['--resume', 'bananas']) }),
    )
  })

  it('keeps the saved conversation when the app shuts the PTY down', async () => {
    const input = params()
    renderHook(() => useXtermSession(input))
    await waitFor(() => expect(pane.onExit).not.toBeNull())
    act(() => pane.onExit?.({ code: null, reason: 'shutdown' }))
    expect(peekSession('tab-0')?.claudeSessionId).toBe('bananas')
    expect(input.onExitRef.current).not.toHaveBeenCalled()
    expect(input.onSessionIdRef.current).not.toHaveBeenCalledWith(undefined)

    act(() => pane.onExit?.({ code: 0, reason: 'exited' }))
    expect(peekSession('tab-0')).toBeNull()
  })
})

describe('Codex terminal session lifecycle', () => {
  function codexPane() {
    const state = useProjectsStore.getState()
    const project = state.createProject({ name: 'Codex' })
    const terminal = state.createTerminal(project.id, {
      name: 'Codex',
      cwd: 'D:/repo',
      firstTab: { type: 'codex', cwd: 'D:/repo' },
    })
    const tab = terminal.tabs[0]
    state.setSubTabPtyId(project.id, terminal.id, tab.id, 'pty-0')
    const input = params()
    input.command = 'codex'
    input.sessionId = undefined
    input.sessionPersistenceKey = tab.id
    return { input, tabId: tab.id }
  }

  it('waits for the session watcher instead of polling the rollout directory', async () => {
    const { input } = codexPane()
    renderHook(() => useXtermSession(input))
    await waitFor(() => expect(input.setBootPhase).toHaveBeenCalledWith('ready'))
    expect(vi.mocked(tauri.spawnPty).mock.calls[0][0].extraArgs ?? []).not.toContain('resume')
    expect(tauri.snapshotCodexSessions).not.toHaveBeenCalled()
  })

  it('adopts the conversation the watcher reports, then the one created by /new', async () => {
    const { input, tabId } = codexPane()
    renderHook(() => useXtermSession(input))
    await waitFor(() => expect(input.setBootPhase).toHaveBeenCalledWith('ready'))
    const rollout = (id: string) => ({
      id,
      cwd: 'D:\\repo',
      source: 'cli',
      started_at: new Date().toISOString(),
    })

    act(() => trackCodexRollout(rollout('first-chat')))
    expect(input.onSessionIdRef.current).toHaveBeenLastCalledWith('first-chat')
    expect(peekSession(tabId)?.codexSessionId).toBe('first-chat')

    act(() => trackCodexRollout({ ...rollout('exec-run'), source: 'exec' }))
    expect(peekSession(tabId)?.codexSessionId).toBe('first-chat')
  })
})

describe('OSC 8 hyperlinks', () => {
  it('opens the link actions menu instead of the webview default', async () => {
    const input = params()
    renderHook(() => useXtermSession(input))
    await waitFor(() => expect(input.setBootPhase).toHaveBeenCalledWith('ready'))
    const terminal = input.terminalRef.current as unknown as {
      linkHandler?: { activate: (event: MouseEvent, uri: string) => void }
    }
    const event = new MouseEvent('click')
    const uri = 'https://github.com/zaqueu-1/exonous/pull/90'

    terminal.linkHandler?.activate(event, uri)

    expect(input.showLinkActionsMenu).toHaveBeenCalledWith(
      event,
      expect.objectContaining({ text: uri, target: uri, kind: 'url' }),
    )
  })
})

describe('pane visibility', () => {
  async function hiddenLivePane() {
    useTerminalsStore.getState().registerPty('pty-0')
    const input = params()
    const view = renderHook(() => useXtermSession(input))
    await waitFor(() => expect(input.setBootPhase).toHaveBeenCalledWith('ready'))
    await waitFor(() => expect(pane.onData).not.toBeNull())
    return view
  }

  it('writes what was missed while hidden before any output that arrived meanwhile', async () => {
    const view = await hiddenLivePane()
    vi.mocked(tauri.resumePtyOutput).mockImplementationOnce(async () => {
      pane.onData?.('live')
      return 'missed '
    })
    pane.visible = true
    view.rerender()
    await waitFor(() => expect(pane.written.join('')).toContain('missed live'))
    expect(tauri.attachPty).not.toHaveBeenCalled()
  })

  it('drops a pane hidden for minutes and rebuilds it from the replay when shown', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    try {
      const view = await hiddenLivePane()
      // The backend has no backlog to hand back, so only a rebuild can fill the screen.
      vi.mocked(tauri.resumePtyOutput).mockResolvedValueOnce('')
      vi.mocked(tauri.attachPty).mockResolvedValueOnce('rebuilt history')
      act(() => vi.advanceTimersByTime(HIDDEN_PANE_RELEASE_MS))
      pane.visible = true
      view.rerender()
      await waitFor(() => expect(pane.written.join('')).toContain('rebuilt history'))
      expect(tauri.resumePtyOutput).toHaveBeenCalledWith('pty-0')
    } finally {
      vi.useRealTimers()
    }
  })

  it('restores the reading position after replay and live output have both been parsed', async () => {
    useTerminalsStore.getState().registerPty('pty-0')
    const input = params()
    const view = renderHook(() => useXtermSession(input))
    await waitFor(() => expect(input.setBootPhase).toHaveBeenCalledWith('ready'))
    const terminal = input.terminalRef.current!
    Object.assign(terminal.buffer.active, { baseY: 100, viewportY: 50 })
    const scroll = vi.spyOn(terminal, 'scrollToLine')
    const outputAtRestore: string[] = []
    scroll.mockImplementation(() => {
      outputAtRestore.push(pane.written.join(''))
    })
    vi.mocked(tauri.attachPty).mockImplementationOnce(async () => {
      pane.onData?.('live after replay')
      return 'replayed history '
    })

    pane.visible = true
    view.rerender()

    await waitFor(() => expect(scroll).toHaveBeenCalledWith(50))
    expect(outputAtRestore.at(-1)).toContain('replayed history live after replay')
  })

  it('keeps the current screen and live output when fetching a replay fails', async () => {
    useTerminalsStore.getState().registerPty('pty-0')
    const input = params()
    const view = renderHook(() => useXtermSession(input))
    await waitFor(() => expect(input.setBootPhase).toHaveBeenCalledWith('ready'))
    const reset = vi.spyOn(input.terminalRef.current!, 'reset')
    act(() => pane.onData?.('current screen '))
    await waitFor(() => expect(pane.written.join('')).toContain('current screen '))
    vi.mocked(tauri.attachPty).mockImplementationOnce(async () => {
      pane.onData?.('live despite failed replay')
      throw new Error('replay unavailable')
    })

    pane.visible = true
    view.rerender()

    await waitFor(() =>
      expect(pane.written.join('')).toContain('current screen live despite failed replay'),
    )
    expect(reset).not.toHaveBeenCalled()
  })

  it('falls back to a full replay when the backlog is incomplete', async () => {
    const view = await hiddenLivePane()
    vi.mocked(tauri.resumePtyOutput).mockResolvedValueOnce(null)
    pane.visible = true
    view.rerender()
    await waitFor(() => expect(tauri.attachPty).toHaveBeenCalledWith('pty-0'))
  })
})

describe('a project folder that is gone', () => {
  it('reports which folder is missing and never starts the agent', async () => {
    vi.mocked(tauri.spawnPty).mockRejectedValueOnce('cwd_unavailable:D:/missing-project')
    useUiStore.setState({ toasts: [] })

    const input = params()
    renderHook(() => useXtermSession(input))

    await waitFor(() => expect(input.setBootPhase).toHaveBeenCalledWith('ready'))

    expect(input.onLaunchErrorRef.current).toHaveBeenCalled()
    expect(useTerminalsStore.getState().byPtyId).toEqual({})

    const toast = useUiStore.getState().toasts.at(-1)
    expect(toast?.title).toBe('Project folder unavailable')
    expect(toast?.body).toContain('D:/missing-project')
    expect(toast?.body).toContain('was not started')
    expect(pane.writelnText.join('')).toContain('D:/missing-project')
  })
})
