import { beforeEach, describe, expect, it, vi } from 'vitest'

import { useProjectsStore } from '../../stores/projectsStore'
import { EMPTY_PROJECTS_FILE } from '../types'
import {
  focusedPaneOnScreen,
  isPaneOnScreen,
  paneAfterClose,
  panesLeftWorkspace,
} from './paneFocus'

vi.mock('../terminals/terminalLifecycle', () => ({ cleanupPtys: vi.fn() }))

const store = () => useProjectsStore.getState()

function threePanes() {
  const project = store().createProject({ name: 'App' })
  const ids = ['One', 'Two', 'Three'].map((name) => {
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
})

describe('pane focus after a close', () => {
  it('hands focus to the pane that slides into the closed slot', () => {
    const { projectId, ids } = threePanes()
    const before = store()
    before.closePane(projectId, ids[1])
    const after = store()
    expect(panesLeftWorkspace(before, after)).toEqual([{ projectId, terminalId: ids[1] }])
    expect(paneAfterClose(before, after, { projectId, terminalId: ids[1] })).toEqual({
      projectId,
      terminalId: ids[2],
    })
  })

  it('falls back to the pane before it when the last one closes', () => {
    const { projectId, ids } = threePanes()
    const before = store()
    before.closePane(projectId, ids[2])
    expect(paneAfterClose(before, store(), { projectId, terminalId: ids[2] })).toEqual({
      projectId,
      terminalId: ids[1],
    })
  })

  it('skips disabled terminals', () => {
    const { projectId, ids } = threePanes()
    store().setTerminalDisabled(projectId, ids[1], true)
    const before = store()
    before.closePane(projectId, ids[0])
    expect(paneAfterClose(before, store(), { projectId, terminalId: ids[0] })).toEqual({
      projectId,
      terminalId: ids[2],
    })
  })

  it('returns null when no terminal is left', () => {
    const project = store().createProject({ name: 'Solo' })
    const terminal = store().createTerminal(project.id, {
      name: 'Only',
      cwd: 'C:\\repo',
      firstTab: { type: 'shell', cwd: 'C:\\repo' },
    })
    store().addTerminalToWorkspace(project.id, terminal.id)
    const before = store()
    before.closePane(project.id, terminal.id)
    expect(
      paneAfterClose(before, store(), { projectId: project.id, terminalId: terminal.id }),
    ).toBe(null)
  })
})

describe('focused pane', () => {
  it('prefers the selected terminal when it is on screen', () => {
    const { projectId, ids } = threePanes()
    expect(focusedPaneOnScreen(store(), { projectId, terminalId: ids[2] })).toEqual({
      projectId,
      terminalId: ids[2],
    })
  })

  it('ignores a selected terminal that is not on screen', () => {
    const { projectId, ids } = threePanes()
    store().closePane(projectId, ids[2])
    expect(isPaneOnScreen(store(), { projectId, terminalId: ids[2] })).toBe(false)
    const fallback = focusedPaneOnScreen(store(), { projectId, terminalId: ids[2] })
    expect(fallback?.terminalId).not.toBe(ids[2])
  })
})
