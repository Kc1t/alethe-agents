import './useXtermSession.testUtils'

import { act, renderHook, waitFor } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

import {
  beginCodexInitialPrompt,
  finishCodexInitialPrompt,
  markCodexInitialPromptPasted,
  pendingCodexInitialPrompt,
} from '../../lib/agents/agentPromptDelivery'
import * as tauri from '../../lib/tauri'
import { useTerminalsStore } from '../../stores/terminalsStore'
import { useXtermSession } from './useXtermSession'
import { exits, type MockTerminal, pane, paneTerminal, params } from './useXtermSession.testUtils'

describe('agent-only key bindings', () => {
  const shiftEnter = () =>
    new KeyboardEvent('keydown', { key: 'Enter', shiftKey: true, cancelable: true })

  it('sends ESC+CR for Shift+Enter in an agent that reads it as a newline', async () => {
    const input = params()
    input.command = 'codex'
    renderHook(() => useXtermSession(input))
    await waitFor(() => expect(input.setBootPhase).toHaveBeenCalledWith('ready'))
    expect(pane.keyHandler?.(shiftEnter())).toBe(false)
  })

  it('leaves Shift+Enter to xterm in a plain shell', async () => {
    const input = params()
    input.command = 'shell'
    input.sessionId = undefined
    renderHook(() => useXtermSession(input))
    await waitFor(() => expect(input.setBootPhase).toHaveBeenCalledWith('ready'))
    expect(pane.keyHandler?.(shiftEnter())).toBe(true)
  })
})

describe('Codex initial prompt after a remount', () => {
  function reattachingCodex(prompt: string) {
    useTerminalsStore.getState().registerPty('pty-0')
    const input = params()
    input.command = 'codex'
    input.sessionId = undefined
    input.initialInput = prompt
    pane.screen = ['› Ask Codex to do anything', '', '  ? for shortcuts']
    return input
  }

  it('resumes a prompt the unmounted pane never delivered', async () => {
    beginCodexInitialPrompt('pty-0')
    const input = reattachingCodex('Fix the failing build')
    renderHook(() => useXtermSession(input))

    await waitFor(() => expect(input.onInitialInputSentRef.current).toHaveBeenCalledTimes(1), {
      timeout: 10_000,
    })
    expect(pane.ptyWrites).toEqual(['Fix the failing build', '\r'])
    expect(pendingCodexInitialPrompt('pty-0')).toBeUndefined()
  }, 15_000)

  it('only presses Enter when the earlier mount already pasted the prompt', async () => {
    beginCodexInitialPrompt('pty-0')
    markCodexInitialPromptPasted('pty-0')
    const input = reattachingCodex('Fix the failing build')
    pane.screen = [...pane.screen, '› [Pasted Content 1200 chars]']
    renderHook(() => useXtermSession(input))

    await waitFor(() => expect(input.onInitialInputSentRef.current).toHaveBeenCalledTimes(1), {
      timeout: 10_000,
    })
    expect(pane.ptyWrites).toEqual(['\r'])
  }, 15_000)

  it('does not retype a prompt this launch already delivered', async () => {
    finishCodexInitialPrompt('pty-0')
    const input = reattachingCodex('Fix the failing build')
    renderHook(() => useXtermSession(input))
    await waitFor(() => expect(input.setBootPhase).toHaveBeenCalledWith('ready'))
    await new Promise((resolve) => setTimeout(resolve, 2_000))
    expect(pane.ptyWrites).toEqual([])
  }, 10_000)
})

describe('fullscreen terminal lifecycle', () => {
  it('frees a pane when a fullscreen session exits without undoing its modes', async () => {
    const input = params()
    renderHook(() => useXtermSession(input))
    await waitFor(() => expect(exits.has('pty-0')).toBe(true))

    // What Claude Code in fullscreen rendering leaves on the pane when it is killed.
    const terminal = paneTerminal(input)
    terminal.modes.mouseTrackingMode = 'vt200'
    // Past the early-exit window, so this is a real exit and not the start-up retry.
    input.spawnedAtRef.current = Date.now() - 30_000

    act(() => exits.get('pty-0')?.({ code: 0, reason: 'exited' }))

    await waitFor(() => expect(terminal.writes.join('')).toContain('\x1b[?1049l\x1b[?1000l'))
  })

  it.each([
    [1_000, true],
    [20_000, false],
  ])(
    'treats a Codex resume conflict %i ms after the first output as busy: %s',
    async (delay, opensFresh) => {
      const data = new Map<string, (chunk: string) => void>()
      vi.mocked(tauri.listenPtyData).mockImplementation(async (id, handler) => {
        data.set(id, handler as (chunk: string) => void)
        return () => {}
      })
      vi.mocked(tauri.snapshotCodexSessions).mockResolvedValueOnce([{ id: 'bananas' }] as never)
      const input = { ...params(), command: 'codex' }
      renderHook(() => useXtermSession(input))
      await waitFor(() => expect(data.has('pty-0') && input.usedResumeRef.current).toBe(true))
      const start = Date.now()
      const now = vi.spyOn(Date, 'now').mockReturnValue(start)
      try {
        act(() => data.get('pty-0')?.('codex booting'))
        now.mockReturnValue(start + delay)
        act(() => data.get('pty-0')?.('thread/resume failed'))
        expect(input.forceFreshRef.current).toBe(opensFresh)
      } finally {
        now.mockRestore()
      }
    },
  )

  it('frees a pane whose fullscreen modes were still queued when the session exited', async () => {
    const data = new Map<string, (chunk: string) => void>()
    vi.mocked(tauri.listenPtyData).mockImplementation(async (id, handler) => {
      data.set(id, handler as (chunk: string) => void)
      return () => {}
    })
    const input = params()
    renderHook(() => useXtermSession(input))
    await waitFor(() => expect(exits.has('pty-0') && data.has('pty-0')).toBe(true))
    const terminal = paneTerminal(input) as MockTerminal & {
      write: (chunk: string, callback?: () => void) => void
    }
    // The mock parses only what this needs: entering the alternate screen with the mouse on.
    const write = terminal.write.bind(terminal)
    terminal.write = (chunk, callback) => {
      if (chunk.includes('\x1b[?1049h')) {
        terminal.buffer.active.type = 'alternate'
        terminal.modes.mouseTrackingMode = 'vt200'
      }
      write(chunk, callback)
    }
    input.spawnedAtRef.current = Date.now() - 30_000

    // The renderer's last output is still in the pane's write queue when the exit arrives.
    act(() => {
      data.get('pty-0')?.('\x1b[?1049h\x1b[?1000h')
      exits.get('pty-0')?.({ code: 0, reason: 'exited' })
    })

    await waitFor(() => expect(terminal.writes.join('')).toContain('\x1b[?1049l\x1b[?1000l'))
  })

  it.each(['replay', 'backlog'])(
    'frees a dead pane again when %s restores the fullscreen it died in',
    async (source) => {
      const input = params()
      const view = renderHook(() => useXtermSession(input))
      await waitFor(() => expect(exits.has('pty-0')).toBe(true))
      const terminal = paneTerminal(input) as MockTerminal & {
        write: (chunk: string, callback?: () => void) => void
      }
      const write = terminal.write.bind(terminal)
      terminal.write = (chunk, callback) => {
        if (chunk.includes('\x1b[?1049h')) {
          terminal.buffer.active.type = 'alternate'
          terminal.modes.mouseTrackingMode = 'vt200'
        }
        write(chunk, callback)
      }
      input.spawnedAtRef.current = Date.now() - 30_000

      // Killed in fullscreen while the pane was hidden: its output never reached the screen.
      act(() => {
        useTerminalsStore.getState().recordIo('pty-0')
        exits.get('pty-0')?.({ code: 0, reason: 'exited' })
      })
      const fullscreen = '\x1b[?1049h\x1b[?1000hthe fullscreen UI'
      vi.mocked(tauri.attachPty).mockResolvedValue(fullscreen)
      if (source === 'backlog') vi.mocked(tauri.resumePtyOutput).mockResolvedValueOnce(fullscreen)
      terminal.writes.length = 0

      // Shown again, the pane rebuilds itself from the scrollback, fullscreen bytes included.
      pane.visible = true
      view.rerender()

      await waitFor(() => expect(terminal.writes.join('')).toContain('the fullscreen UI'))
      await waitFor(() => expect(terminal.writes.join('')).toContain('\x1b[?1049l\x1b[?1000l'))
    },
  )

  it('gives a dead pane its scrollback back on the wheel', async () => {
    const input = params()
    renderHook(() => useXtermSession(input))
    await waitFor(() => expect(exits.has('pty-0')).toBe(true))
    input.spawnedAtRef.current = Date.now() - 30_000
    act(() => exits.get('pty-0')?.({ code: 0, reason: 'exited' }))

    const terminal = paneTerminal(input)
    terminal.buffer.active.type = 'alternate'
    terminal.modes.mouseTrackingMode = 'vt200'
    terminal.writes.length = 0

    act(() => {
      input.containerRef.current.dispatchEvent(
        new WheelEvent('wheel', { deltaY: 40, bubbles: true, cancelable: true }),
      )
    })

    // The pane is stuck on a screen nobody owns: the modes come off, then the scroll happens.
    expect(terminal.writes.join('')).toContain('\x1b[?1049l')
    await waitFor(() => expect(terminal.scrollLines).toHaveBeenCalled())
  })

  it('leaves the wheel to a live fullscreen session', async () => {
    const input = params()
    renderHook(() => useXtermSession(input))
    await waitFor(() => expect(input.setBootPhase).toHaveBeenCalledWith('ready'))

    const terminal = paneTerminal(input)
    terminal.buffer.active.type = 'alternate'
    terminal.modes.mouseTrackingMode = 'vt200'
    terminal.writes.length = 0

    act(() => {
      input.containerRef.current.dispatchEvent(
        new WheelEvent('wheel', { deltaY: 40, bubbles: true, cancelable: true }),
      )
    })

    expect(terminal.scrollLines).not.toHaveBeenCalled()
    expect(terminal.writes.join('')).not.toContain('\x1b[?1049l')
  })
})
