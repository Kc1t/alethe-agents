import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { useProjectsStore } from '../../stores/projectsStore'
import { useUiStore } from '../../stores/uiStore'
import { scopedStorageKey } from '../storageNamespace'
import { EMPTY_PROJECTS_FILE } from '../types'
import { chooseStartViewOnHydration } from './startView'
import { readSavedUi, startViewFor, UI_RESTORE_STORAGE_KEY } from './uiRestore'

let stop: () => void = () => undefined

function hydrate(alwaysStartOnHome: boolean): void {
  const empty = structuredClone(EMPTY_PROJECTS_FILE)
  useProjectsStore.setState({ ...empty, hydrated: false })
  stop = chooseStartViewOnHydration()
  useProjectsStore.setState({
    hydrated: true,
    preferences: { ...empty.preferences, alwaysStartOnHome },
  })
}

const save = (value: unknown) =>
  localStorage.setItem(scopedStorageKey(UI_RESTORE_STORAGE_KEY), JSON.stringify(value))

beforeEach(() => {
  localStorage.clear()
  useUiStore.setState({
    activeView: 'workspace',
    rightSidebarMode: 'todos',
    leftSidebarTab: 'projects',
  })
})
afterEach(() => stop())

describe('start view', () => {
  it('reopens on the view and sidebar tabs the window was left on', () => {
    save({ view: 'home', rightSidebarMode: 'mcp', leftSidebarTab: 'files' })
    hydrate(false)
    const ui = useUiStore.getState()
    expect([ui.activeView, ui.rightSidebarMode, ui.leftSidebarTab]).toEqual([
      'home',
      'mcp',
      'files',
    ])
  })

  it('starts on Home when the preference says so, and on the workspace by default', () => {
    save({ view: 'chat' })
    hydrate(true)
    expect(useUiStore.getState().activeView).toBe('home')
    stop()
    localStorage.clear()
    hydrate(false)
    expect(useUiStore.getState().activeView).toBe('workspace')
  })

  it('saves later changes, keeping the last lasting right sidebar tab', () => {
    hydrate(false)
    useUiStore.getState().setRightSidebarMode('prs')
    useUiStore.getState().setActiveView('chat')
    useUiStore.getState().setRightSidebarMode('markdown')
    expect(readSavedUi()).toEqual({
      view: 'chat',
      rightSidebarMode: 'prs',
      leftSidebarTab: 'projects',
    })
  })

  it('ignores a damaged or unknown saved state', () => {
    localStorage.setItem(scopedStorageKey(UI_RESTORE_STORAGE_KEY), '{oops')
    expect(readSavedUi()).toEqual({})
    save({ view: 'nowhere', rightSidebarMode: 'markdown' })
    expect(readSavedUi()).toEqual({})
    expect(startViewFor(false, {})).toBe('workspace')
  })
})
