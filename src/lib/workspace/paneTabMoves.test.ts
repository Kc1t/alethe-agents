import { describe, expect, it } from 'vitest'

import type { Project, WorkspaceContainer, WorkspaceTab, WorkspaceViewSnapshot } from '../types'
import {
  addPaneToSnapshot,
  adjacentTabId,
  findProjectTab,
  removePaneFromSnapshot,
  resolvePanePlacement,
  tabAfterPaneAdded,
  tabAfterPaneRemoved,
} from './paneTabMoves'

const NOW = 1_000

function container(projectId: string, paneIds: string[], gridId?: string): WorkspaceContainer {
  return { projectId, paneIds, gridId, size: 0, internalLayout: 'auto', collapsed: false }
}

function snapshot(containers: WorkspaceContainer[]): WorkspaceViewSnapshot {
  return {
    containers,
    activeProjectId: containers[0]?.projectId ?? null,
    activeGroupId: null,
    focusedTerminalId: null,
    workspaceFlat: false,
    fullscreenContainerId: null,
  }
}

function tab(id: string, kind: WorkspaceTab['kind'], sourceId?: string): WorkspaceTab {
  return {
    id,
    kind,
    sourceId,
    label: id,
    snapshot: snapshot([]),
    createdAt: 0,
    updatedAt: 0,
  }
}

function project(id: string, name: string): Project {
  return {
    id,
    name,
    groupId: null,
    terminals: [],
    layoutMode: 'auto',
    collapsed: false,
    createdAt: 0,
  }
}

const projects = [project('a', 'Alpha'), project('b', 'Beta')]

describe('resolvePanePlacement', () => {
  it('opens a pane of a project the open tab does not show in its own tab', () => {
    expect(
      resolvePanePlacement({
        containers: [container('a', ['a1'])],
        projectId: 'b',
        opensInProjectTab: true,
      }),
    ).toBe('projectTab')
  })

  it('joins the open tab when it already shows the project, even among others', () => {
    expect(
      resolvePanePlacement({
        containers: [container('a', ['a1']), container('b', ['b1'])],
        projectId: 'b',
        opensInProjectTab: true,
      }),
    ).toBe('live')
  })

  it('joins an empty workspace and keeps the old behaviour when the preference is off', () => {
    expect(resolvePanePlacement({ containers: [], projectId: 'b', opensInProjectTab: true })).toBe(
      'live',
    )
    expect(
      resolvePanePlacement({
        containers: [container('a', ['a1'])],
        projectId: 'b',
        opensInProjectTab: false,
      }),
    ).toBe('live')
  })
})

describe('addPaneToSnapshot', () => {
  it('appends the pane to its project container and focuses it', () => {
    const next = addPaneToSnapshot(
      snapshot([container('a', ['a1'])]),
      { projectId: 'a', paneId: 'a2' },
      container('a', ['a1', 'a2']),
      'compose',
    )
    expect(next.containers).toHaveLength(1)
    expect(next.containers[0].paneIds).toEqual(['a1', 'a2'])
    expect(next.focusedTerminalId).toBe('a2')
    expect(next.activeProjectId).toBe('a')
  })

  it('adds a container for a project the tab did not show and drops the workspace grid', () => {
    const base = {
      ...snapshot([container('a', ['a1'])]),
      fullscreenContainerId: 'a',
      workspaceGridLayout: { rows: 1, cols: 1, cells: {} },
    }
    const next = addPaneToSnapshot(
      base,
      { projectId: 'b', paneId: 'b1' },
      container('b', []),
      'compose',
    )
    expect(next.containers.map((item) => item.projectId)).toEqual(['a', 'b'])
    expect(next.containers[1].paneIds).toEqual(['b1'])
    expect(next.fullscreenContainerId).toBeNull()
    expect(next.workspaceGridLayout).toBeUndefined()
  })

  it('composes or replaces a container that shows another grid of the project', () => {
    const base = snapshot([container('a', ['a1'], 'grid-x')])
    const pane = { projectId: 'a', paneId: 'a9', gridId: 'grid-y' }
    const composed = addPaneToSnapshot(base, pane, container('a', ['a9'], 'grid-y'), 'compose')
    expect(composed.containers[0]).toMatchObject({ gridId: undefined, paneIds: ['a1', 'a9'] })
    const replaced = addPaneToSnapshot(base, pane, container('a', ['a9'], 'grid-y'), 'replace')
    expect(replaced.containers[0]).toMatchObject({ gridId: 'grid-y', paneIds: ['a9'] })
  })

  it('never lists a pane twice', () => {
    const next = addPaneToSnapshot(
      snapshot([container('a', ['a1'])]),
      { projectId: 'a', paneId: 'a1' },
      container('a', ['a1']),
      'compose',
    )
    expect(next.containers[0].paneIds).toEqual(['a1'])
  })
})

describe('removePaneFromSnapshot', () => {
  it('drops a container the pane leaves empty and moves the active project on', () => {
    const base = {
      ...snapshot([container('b', ['b1']), container('a', ['a1'])]),
      activeProjectId: 'b',
      focusedTerminalId: 'b1',
      fullscreenContainerId: 'b',
    }
    const next = removePaneFromSnapshot(base, 'b1')
    expect(next.containers.map((item) => item.projectId)).toEqual(['a'])
    expect(next.activeProjectId).toBe('a')
    expect(next.focusedTerminalId).toBeNull()
    expect(next.fullscreenContainerId).toBeNull()
  })

  it('keeps a container that still has panes', () => {
    const next = removePaneFromSnapshot(snapshot([container('a', ['a1', 'a2'])]), 'a1')
    expect(next.containers[0].paneIds).toEqual(['a2'])
    expect(next.activeProjectId).toBe('a')
  })
})

describe('tab identity after a move', () => {
  it('keeps the project tab of the pane project and composes any other tab', () => {
    const next = snapshot([container('a', ['a1']), container('b', ['b1'])])
    const args = { snapshot: next, projectId: 'b', paneId: 'b1', projects, now: NOW }
    expect(
      tabAfterPaneAdded({ ...args, tab: tab('t', 'project', 'b'), groupHasProject: false }).kind,
    ).toBe('project')
    const composed = tabAfterPaneAdded({
      ...args,
      tab: tab('t', 'project', 'a'),
      groupHasProject: false,
    })
    expect(composed).toMatchObject({ kind: 'composition', sourceId: undefined, label: 'Alpha + 1' })
    expect(
      tabAfterPaneAdded({ ...args, tab: tab('t', 'group', 'g'), groupHasProject: true }).kind,
    ).toBe('group')
    expect(
      tabAfterPaneAdded({ ...args, tab: tab('t', 'terminal', 'b1'), groupHasProject: false }).kind,
    ).toBe('terminal')
  })

  it('drops a tab left empty and composes a terminal tab that lost its pane', () => {
    expect(
      tabAfterPaneRemoved({
        tab: tab('t', 'project', 'a'),
        snapshot: snapshot([]),
        paneId: 'a1',
        projects,
        now: NOW,
      }),
    ).toBeNull()
    const left = tabAfterPaneRemoved({
      tab: tab('t', 'terminal', 'a1'),
      snapshot: snapshot([container('a', ['a2'])]),
      paneId: 'a1',
      projects,
      now: NOW,
    })
    expect(left).toMatchObject({ kind: 'composition', label: 'Alpha' })
    const kept = tabAfterPaneRemoved({
      tab: tab('t', 'project', 'a'),
      snapshot: snapshot([container('a', ['a2'])]),
      paneId: 'a1',
      projects,
      now: NOW,
    })
    expect(kept).toMatchObject({ kind: 'project', sourceId: 'a', updatedAt: NOW })
  })
})

describe('adjacentTabId', () => {
  const tabs = [tab('one', 'project'), tab('two', 'project'), tab('three', 'project')]

  it('steps forward and back, wrapping at both ends', () => {
    expect(adjacentTabId(tabs, 'one', 1)).toBe('two')
    expect(adjacentTabId(tabs, 'three', 1)).toBe('one')
    expect(adjacentTabId(tabs, 'one', -1)).toBe('three')
  })

  it('has nowhere to go with a single tab or no open tab', () => {
    expect(adjacentTabId([tabs[0]], 'one', 1)).toBeNull()
    expect(adjacentTabId(tabs, null, 1)).toBeNull()
  })
})

describe('findProjectTab', () => {
  it('prefers the project tab, then a composition showing only that project', () => {
    const own = tab('own', 'project', 'a')
    const solo = { ...tab('solo', 'composition'), snapshot: snapshot([container('a', ['a1'])]) }
    const mixed = {
      ...tab('mixed', 'composition'),
      snapshot: snapshot([container('a', ['a1']), container('b', ['b1'])]),
    }
    expect(findProjectTab([solo, own], 'a')?.id).toBe('own')
    expect(findProjectTab([mixed, solo], 'a')?.id).toBe('solo')
    expect(findProjectTab([mixed], 'a')).toBeUndefined()
  })
})
