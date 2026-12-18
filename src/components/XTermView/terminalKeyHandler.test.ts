import { describe, expect, it, vi } from 'vitest'

import { createTerminalKeyHandler, type TerminalKeyHandlerDeps } from './terminalKeyHandler'

function setup(overrides: Partial<TerminalKeyHandlerDeps> = {}) {
  const deps: TerminalKeyHandlerDeps = {
    terminal: {
      hasSelection: () => false,
      getSelection: () => '',
      clearSelection: vi.fn(),
      write: vi.fn(),
    },
    command: 'claude',
    readOnly: false,
    ptyIdRef: { current: 'pty-1' },
    ctrlCStreakRef: { current: { firstAt: 0, count: 0 } },
    queueInput: vi.fn(),
    copySelection: vi.fn(),
    pasteClipboard: vi.fn(),
    killPty: vi.fn(),
    navigateHistory: vi.fn(),
    ...overrides,
  }
  return { deps, handle: createTerminalKeyHandler(deps) }
}

const keydown = (key: string, init: KeyboardEventInit = {}) =>
  new KeyboardEvent('keydown', { key, cancelable: true, ...init })

describe('terminal key handler', () => {
  it('never forwards a key the app already handled', () => {
    const { handle } = setup()
    const event = keydown('b', { ctrlKey: true, shiftKey: true })
    event.preventDefault()
    expect(handle(event)).toBe(false)
  })

  it('sends plain Ctrl+B, N, T, P and W to the program', () => {
    const { handle } = setup()
    for (const key of ['b', 'n', 't', 'p', 'w']) {
      expect(handle(keydown(key, { ctrlKey: true }))).toBe(true)
    }
  })

  it('keeps app Ctrl+Shift chords out of the program', () => {
    const { handle } = setup()
    for (const key of ['B', 'N', 'T', 'P', 'W', 'R', 'D']) {
      expect(handle(keydown(key, { ctrlKey: true, shiftKey: true }))).toBe(false)
    }
  })

  it('copies on Ctrl+Shift+C and never interrupts with it', () => {
    const { deps, handle } = setup()
    expect(handle(keydown('C', { ctrlKey: true, shiftKey: true }))).toBe(false)
    expect(deps.ctrlCStreakRef.current.count).toBe(0)

    const selected = setup({
      terminal: {
        hasSelection: () => true,
        getSelection: () => 'text',
        clearSelection: vi.fn(),
        write: vi.fn(),
      },
    })
    expect(selected.handle(keydown('C', { ctrlKey: true, shiftKey: true }))).toBe(false)
    expect(selected.deps.copySelection).toHaveBeenCalledWith('text')
  })

  it('pastes on Ctrl+V and Ctrl+Shift+V', () => {
    const { deps, handle } = setup()
    expect(handle(keydown('v', { ctrlKey: true }))).toBe(false)
    expect(handle(keydown('V', { ctrlKey: true, shiftKey: true }))).toBe(false)
    expect(deps.pasteClipboard).toHaveBeenCalledTimes(2)
  })
})

describe('Ctrl+C in the terminal', () => {
  it('interrupts twice with a hint, and force-kills on the third press', () => {
    const { deps, handle } = setup()
    expect(handle(keydown('c', { ctrlKey: true }))).toBe(true)
    expect(deps.terminal.write).not.toHaveBeenCalled()
    expect(handle(keydown('c', { ctrlKey: true }))).toBe(true)
    expect(deps.terminal.write).toHaveBeenCalledTimes(1)
    expect(deps.killPty).not.toHaveBeenCalled()
    expect(handle(keydown('c', { ctrlKey: true }))).toBe(false)
    expect(deps.killPty).toHaveBeenCalledWith('pty-1')
    // Below the dead program's frame, not over it.
    expect(deps.terminal.write).toHaveBeenLastCalledWith(expect.stringMatching(/^\x1b\[999;1H\r\n/))
  })
})
