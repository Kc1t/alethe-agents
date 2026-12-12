import { describe, expect, it } from 'vitest'

import type { Group, Project, Terminal } from '../../../../lib/types'
import { previewWorkspace } from './previewWorkspace'

function terminal(id: string, name: string, type: Terminal['tabs'][number]['type']): Terminal {
  return {
    id,
    name,
    activeTabId: `${id}-tab`,
    tabs: [{ id: `${id}-tab`, name, type }],
  } as unknown as Terminal
}

function project(id: string, name: string, groupId: string | null, terminals: Terminal[] = []) {
  return { id, name, groupId, terminals } as unknown as Project
}

describe('previewWorkspace', () => {
  it('mirrors the sidebar order with groups, projects and their sessions', () => {
    const group = { id: 'g', name: 'Verzel', projectIds: ['p1'], parentGroupId: null } as Group
    const workspace = previewWorkspace({
      projects: [
        project('p1', 'Dev Elite', 'g', [terminal('t1', 'Fix login', 'codex')]),
        project('p2', 'Alethe', null, [terminal('t2', 'Sidebar order', 'claude')]),
      ],
      groups: [group],
      ungroupedOrder: ['p2'],
      rootOrder: ['project:p2', 'group:g'],
    })
    expect(workspace.rows.map((row) => `${row.kind}:${row.name}:${row.depth}`)).toEqual([
      'project:Alethe:0',
      'session:Sidebar order:1',
      'group:Verzel:0',
      'project:Dev Elite:1',
      'session:Fix login:2',
    ])
    expect(workspace.tabs.map((tab) => tab.name)).toEqual(['Alethe', 'Dev Elite'])
    expect(workspace.focus).toEqual({
      project: 'Alethe',
      session: 'Sidebar order',
      agent: 'claude',
    })
  })

  it('falls back to a sample when every project is archived', () => {
    const archived = { ...project('p', 'Old', null), archived: true } as Project
    const workspace = previewWorkspace({ projects: [archived], groups: [], ungroupedOrder: ['p'] })
    expect(workspace.tabs[0].name).toBe('my-app')
  })
})
