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

describe('close pane shortcut', () => {
  it('closes the focused pane, not the first one, and selects its neighbour', () => {
    const project = store().createProject({ name: 'App' })
    const ids = ['One', 'Two', 'Three'].map((name) => {
      const terminal = shellTerminal(project.id, name)
      store().addTerminalToWorkspace(project.id, terminal.id)
      return terminal.id
    })
    useUiStore.getState().setActiveTerminal(project.id, ids[1])
    renderHook(() => useKeybindings())

    fireEvent.keyDown(document.body, { key: 'w', ctrlKey: true })

    const container = store().workspace.containers.find((item) => item.projectId === project.id)
    expect(container?.paneIds).toEqual([ids[0], ids[2]])
    expect(useUiStore.getState().activeTerminal).toEqual({
      projectId: project.id,
      terminalId: ids[2],
    })
    expect(useUiStore.getState().focusRequest?.terminalId).toBe(ids[2])
  })

  it('closes nothing when no pane is focused', () => {
    const project = store().createProject({ name: 'App' })
    const terminal = shellTerminal(project.id, 'One')
    store().addTerminalToWorkspace(project.id, terminal.id)
    useProjectsStore.setState((state) => ({
      workspace: { ...state.workspace, focusedTerminalId: null },
    }))
    renderHook(() => useKeybindings())

    fireEvent.keyDown(document.body, { key: 'w', ctrlKey: true })

    const container = store().workspace.containers.find((item) => item.projectId === project.id)
    expect(container?.paneIds).toEqual([terminal.id])
  })
})

describe('Escape', () => {
  afterEach(() => {
    document.body.innerHTML = ''
  })

  function fullscreen() {
    const { projectId } = workspaceWithTerminal()
    store().setFullscreenContainer(projectId)
    return projectId
  }

  it('leaves fullscreen from the UI but not from inside a terminal', () => {
    const projectId = fullscreen()
    const xterm = document.createElement('div')
    xterm.className = 'xterm'
    const textarea = document.createElement('textarea')
    xterm.append(textarea)
    document.body.append(xterm)
    renderHook(() => useKeybindings())

    const typed = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
    textarea.dispatchEvent(typed)
    expect(typed.defaultPrevented).toBe(false)
    expect(store().preferences.fullscreenContainerId).toBe(projectId)

    fireEvent.keyDown(document.body, { key: 'Escape' })
    expect(store().preferences.fullscreenContainerId).toBeNull()
  })

  it('lets an open dropdown menu close before the modal', () => {
    useUiStore.getState().openModal_('preferences')
    const menu = document.createElement('div')
    menu.setAttribute('data-alethe-dropdown-menu', '')
    document.body.append(menu)
    renderHook(() => useKeybindings())

    fireEvent.keyDown(document.body, { key: 'Escape' })
    expect(useUiStore.getState().openModal).toBe('preferences')

    menu.remove()
    fireEvent.keyDown(document.body, { key: 'Escape' })
    expect(useUiStore.getState().openModal).toBeNull()
  })
})
