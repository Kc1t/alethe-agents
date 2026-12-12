import { cleanup, fireEvent, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { suspendKeybindings } from '../lib/keybindingSuspension'
import { EMPTY_PROJECTS_FILE } from '../lib/types'
import { useProjectsStore } from '../stores/projectsStore'
import { useUiStore } from '../stores/uiStore'
import { useKeybindings } from './useKeybindings'

vi.mock('../lib/terminalLifecycle', () => ({ cleanupPtys: vi.fn() }))

const RESTART_EVENT = 'alethe:terminal-restart-request'

const store = () => useProjectsStore.getState()

function shellTerminal(projectId: string, name: string) {
  return store().createTerminal(projectId, {
    name,
    cwd: 'C:\\repo',
    firstTab: { type: 'shell', cwd: 'C:\\repo' },
  })
}

function workspaceWithTerminal() {
  const project = store().createProject({ name: 'App' })
  const terminal = shellTerminal(project.id, 'Shell')
  store().addTerminalToWorkspace(project.id, terminal.id)
  useUiStore.getState().setActiveTerminal(project.id, terminal.id)
  return { projectId: project.id, terminalId: terminal.id }
}

function listenForRestart(): { calls: string[]; stop: () => void } {
  const calls: string[] = []
  const onRestart = (event: Event) => {
    const detail = (event as CustomEvent<{ terminalId?: string }>).detail
    calls.push(detail?.terminalId ?? '')
  }
  window.addEventListener(RESTART_EVENT, onRestart)
  return { calls, stop: () => window.removeEventListener(RESTART_EVENT, onRestart) }
}

beforeEach(() => {
  useProjectsStore.setState({ ...structuredClone(EMPTY_PROJECTS_FILE), hydrated: false })
})

afterEach(() => {
  cleanup()
  useUiStore.getState().closeModal()
  useUiStore.setState({ activeTerminal: null })
})

describe('plugin keybinding suspension', () => {
  it('lets a shortcut recorder receive Escape and restores app shortcuts after release', () => {
    useUiStore.getState().openModal_('preferences')
    renderHook(() => useKeybindings())
    const release = suspendKeybindings()
    try {
      fireEvent.keyDown(window, { key: 'Escape' })
      expect(useUiStore.getState().openModal).toBe('preferences')
    } finally {
      release()
    }
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(useUiStore.getState().openModal).toBeNull()
  })
})

describe('restart shortcut', () => {
  it('ignores a bare R outside text fields', () => {
    workspaceWithTerminal()
    renderHook(() => useKeybindings())
    const restart = listenForRestart()
    try {
      const event = new KeyboardEvent('keydown', { key: 'r', bubbles: true, cancelable: true })
      document.body.dispatchEvent(event)
      fireEvent.keyDown(document.body, { key: 'R', shiftKey: true })
      expect(restart.calls).toEqual([])
      expect(event.defaultPrevented).toBe(false)
    } finally {
      restart.stop()
    }
  })

  it('restarts the active terminal on Ctrl+Shift+R and keeps the webview from reloading', () => {
    const { terminalId } = workspaceWithTerminal()
    renderHook(() => useKeybindings())
    const restart = listenForRestart()
    try {
      const event = new KeyboardEvent('keydown', {
        key: 'R',
        ctrlKey: true,
        shiftKey: true,
        bubbles: true,
        cancelable: true,
      })
      document.body.dispatchEvent(event)
      expect(restart.calls).toEqual([terminalId])
      expect(event.defaultPrevented).toBe(true)
    } finally {
      restart.stop()
    }
  })

  it('still blocks the webview reload when no terminal is selected', () => {
    renderHook(() => useKeybindings())
    const restart = listenForRestart()
    try {
      const event = new KeyboardEvent('keydown', {
        key: 'R',
        ctrlKey: true,
        shiftKey: true,
        bubbles: true,
        cancelable: true,
      })
      document.body.dispatchEvent(event)
      expect(restart.calls).toEqual([])
      expect(event.defaultPrevented).toBe(true)
    } finally {
      restart.stop()
    }
  })
})
