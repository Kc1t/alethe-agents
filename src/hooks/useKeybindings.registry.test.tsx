import { cleanup, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { type ShortcutChord, type ShortcutId, SHORTCUTS } from '../lib/keyboard/shortcutRegistry'
import { EMPTY_PROJECTS_FILE } from '../lib/types'
import { useProjectsStore } from '../stores/projectsStore'
import { useUiStore } from '../stores/uiStore'
import { useKeybindings } from './useKeybindings'

vi.mock('../lib/terminals/terminalLifecycle', () => ({ cleanupPtys: vi.fn() }))

/** Handlers that only act in a state this test does not build; each says why. */
const CONDITIONAL: Partial<Record<ShortcutId, string>> = {
  closeDialog: 'needs an open dialog or fullscreen pane, covered in useKeybindings.test.tsx',
  expandPane: 'only applies with several panes on screen',
}

function chordEvent(chord: ShortcutChord): KeyboardEvent {
  return new KeyboardEvent('keydown', {
    key: chord.key,
    code: chord.code,
    ctrlKey: chord.mods.includes('ctrl'),
    altKey: chord.mods.includes('alt'),
    shiftKey: chord.mods.includes('shift'),
    bubbles: true,
    cancelable: true,
  })
}

function workspaceWithTerminal(): void {
  const store = useProjectsStore.getState()
  const project = store.createProject({ name: 'App' })
  const terminal = store.createTerminal(project.id, {
    name: 'Shell',
    cwd: 'C:\\repo',
    firstTab: { type: 'shell', cwd: 'C:\\repo' },
  })
  store.addTerminalToWorkspace(project.id, terminal.id)
  useUiStore.getState().setActiveTerminal(project.id, terminal.id)
}

const cases = SHORTCUTS.flatMap((shortcut) =>
  CONDITIONAL[shortcut.id] ? [] : shortcut.chords.map((chord) => ({ id: shortcut.id, chord })),
)

beforeEach(() => {
  useProjectsStore.setState({ ...structuredClone(EMPTY_PROJECTS_FILE), hydrated: false })
  workspaceWithTerminal()
})

afterEach(() => {
  cleanup()
  useUiStore.getState().closeModal()
  useUiStore.setState({ activeTerminal: null, activeView: 'workspace' })
})

describe('registry and keyboard handlers agree', () => {
  it.each(cases)('$id handles $chord.mods + $chord.key', ({ chord }) => {
    renderHook(() => useKeybindings())
    const event = chordEvent(chord)
    document.body.dispatchEvent(event)
    expect(event.defaultPrevented).toBe(true)
  })

  it('leaves outside-terminal chords to a focused terminal', () => {
    renderHook(() => useKeybindings())
    const terminal = document.createElement('div')
    terminal.className = 'xterm'
    document.body.append(terminal)
    try {
      for (const shortcut of SHORTCUTS) {
        for (const chord of shortcut.chords) {
          if (chord.scope !== 'outsideTerminal') continue
          const event = chordEvent(chord)
          terminal.dispatchEvent(event)
          expect(event.defaultPrevented, shortcut.id).toBe(false)
        }
      }
    } finally {
      terminal.remove()
    }
  })
})
