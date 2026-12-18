import { cleanup, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { EMPTY_PROJECTS_FILE } from '../lib/types'
import { useProjectsStore } from '../stores/projectsStore'
import { useUiStore } from '../stores/uiStore'
import { useRefocusAfterPaneClose } from './useRefocusAfterPaneClose'

vi.mock('../lib/terminals/terminalLifecycle', () => ({ cleanupPtys: vi.fn() }))

const store = () => useProjectsStore.getState()
const nextFrame = () =>
  new Promise<void>((resolve) => window.requestAnimationFrame(() => resolve()))

function twoPanes() {
  const project = store().createProject({ name: 'App' })
  const ids = ['One', 'Two'].map((name) => {
    const terminal = store().createTerminal(project.id, {
      name,
      cwd: 'C:\\repo',
      firstTab: { type: 'shell', cwd: 'C:\\repo' },
    })
    store().addTerminalToWorkspace(project.id, terminal.id)
    return terminal.id
  })
  return { projectId: project.id, ids }
}

beforeEach(() => {
  useProjectsStore.setState({ ...structuredClone(EMPTY_PROJECTS_FILE), hydrated: false })
  useUiStore.setState({ focusRequest: null, activeTerminal: null, openModal: null })
})

afterEach(() => {
  cleanup()
  document.body.innerHTML = ''
})

describe('refocus after a pane closes', () => {
  it('moves focus to the remaining terminal when focus went down with the pane', async () => {
    const { projectId, ids } = twoPanes()
    renderHook(() => useRefocusAfterPaneClose())
    store().closePane(projectId, ids[0])
    await nextFrame()
    expect(useUiStore.getState().focusRequest?.terminalId).toBe(ids[1])
    expect(useUiStore.getState().activeTerminal).toEqual({ projectId, terminalId: ids[1] })
  })

  it('leaves focus alone when it sits somewhere else', async () => {
    const { projectId, ids } = twoPanes()
    const input = document.createElement('input')
    document.body.append(input)
    input.focus()
    renderHook(() => useRefocusAfterPaneClose())
    store().closePane(projectId, ids[0])
    await nextFrame()
    expect(useUiStore.getState().focusRequest).toBeNull()
    expect(document.activeElement).toBe(input)
  })
})
