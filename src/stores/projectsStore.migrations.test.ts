import { describe, expect, it } from 'vitest'

import { DEFAULT_PREFERENCES, EMPTY_PROJECTS_FILE } from '../lib/types'
import { migrate, normalizePreferences, normalizeTodos } from './projectsStore.migrations'

describe('todos normalization', () => {
  it('backfills PR fields when present and drops them when absent', () => {
    const todos = normalizeTodos([
      {
        id: 'a',
        title: 'Review PR',
        completed: false,
        prUrl: 'https://x',
        prNumber: 12,
        prRepo: 'o/r',
      },
      { id: 'b', title: 'Plain task', completed: false },
    ])

    expect(todos.find((t) => t.id === 'a')).toMatchObject({
      prUrl: 'https://x',
      prNumber: 12,
      prRepo: 'o/r',
    })
    expect(todos.find((t) => t.id === 'b')).not.toHaveProperty('prUrl')
  })

  it('drops a legacy Spotify Client Secret while retaining the non-secret Client ID', () => {
    const sentinel = 'legacy-client-secret-sentinel'
    const preferences = normalizePreferences({
      ...DEFAULT_PREFERENCES,
      spotifyClientId: 'public-client-id',
      spotifyClientSecret: sentinel,
    })

    expect(preferences.spotifyClientId).toBe('public-client-id')
    expect(preferences.spotifyClientSecret).toBe('')
    expect(JSON.stringify(preferences)).not.toContain(sentinel)
  })
})

describe('projects file migration', () => {
  it('adds isolated layout histories when migrating v6 data', () => {
    const migrated = migrate({
      ...EMPTY_PROJECTS_FILE,
      version: 6,
      projects: [{ id: 'project', gridLayoutHistory: undefined }],
      groups: [{ id: 'group', gridLayoutHistory: undefined }],
      preferences: { ...DEFAULT_PREFERENCES, workspaceGridLayoutHistory: undefined },
    })

    expect(migrated.version).toBe(9)
    expect(migrated.projects[0].gridLayoutHistory).toEqual([])
    expect(migrated.groups[0].gridLayoutHistory).toEqual([])
    expect(migrated.preferences.workspaceGridLayoutHistory).toEqual([])
  })

  it('carries forward remote sharing when migrating v7 data to v8', () => {
    const migrated = migrate({
      ...EMPTY_PROJECTS_FILE,
      version: 7,
      projects: [
        {
          id: 'project',
          terminals: [
            { id: 'excluded', remoteExcluded: true },
            { id: 'shared', remoteExcluded: false },
            { id: 'untouched' },
          ],
        },
      ],
    })

    expect(migrated.version).toBe(9)
    const terminals = migrated.projects[0].terminals
    expect(terminals.find((t) => t.id === 'excluded')?.remoteShared).toBe(false)
    expect(terminals.find((t) => t.id === 'shared')?.remoteShared).toBe(true)
    expect(terminals.find((t) => t.id === 'untouched')?.remoteShared).toBe(true)
  })

  it('leaves an explicit remoteShared value untouched when migrating to v8', () => {
    const migrated = migrate({
      ...EMPTY_PROJECTS_FILE,
      version: 7,
      projects: [
        {
          id: 'project',
          terminals: [{ id: 'terminal', remoteExcluded: true, remoteShared: true }],
        },
      ],
    })

    expect(migrated.projects[0].terminals[0].remoteShared).toBe(true)
  })

  it('starts a profile with no saved file with every usage provider off', () => {
    const off = {
      claude: false,
      codex: false,
      antigravity: false,
      kimi: false,
      opencode: false,
      openrouter: false,
    }
    expect(EMPTY_PROJECTS_FILE.preferences.usageAccess).toEqual(off)
    expect(normalizePreferences(undefined).usageAccess).toEqual(off)
  })

  it('keeps every usage provider on for a file saved before the usage consent existed', () => {
    const { usageAccess: _usageAccess, ...savedBeforeConsent } = DEFAULT_PREFERENCES
    const on = {
      claude: true,
      codex: true,
      antigravity: true,
      kimi: true,
      opencode: false,
      openrouter: false,
    }

    for (const version of [6, 8, 9]) {
      const migrated = migrate({ ...EMPTY_PROJECTS_FILE, version, preferences: savedBeforeConsent })
      expect(migrated.preferences.usageAccess).toEqual(on)
    }
    const withoutPreferences = migrate({ ...EMPTY_PROJECTS_FILE, preferences: undefined })
    expect(withoutPreferences.preferences.usageAccess).toEqual(on)
  })

  it('keeps a saved usage choice, and leaves a provider it does not name off', () => {
    const saved = (usageAccess: unknown) =>
      migrate({
        ...EMPTY_PROJECTS_FILE,
        preferences: { ...DEFAULT_PREFERENCES, usageAccess },
      }).preferences.usageAccess

    expect(saved({ claude: false, codex: false, antigravity: false })).toEqual({
      claude: false,
      codex: false,
      antigravity: false,
      kimi: false,
      opencode: false,
      openrouter: false,
    })
    expect(saved({ claude: true, codex: false, antigravity: true })).toEqual({
      claude: true,
      codex: false,
      antigravity: true,
      kimi: false,
      opencode: false,
      openrouter: false,
    })
    expect(saved({ codex: true })).toEqual({
      claude: false,
      codex: true,
      antigravity: false,
      kimi: false,
      opencode: false,
      openrouter: false,
    })
  })

  it('does not turn usage back on when a migrated file is loaded again', () => {
    const { usageAccess: _usageAccess, ...savedBeforeConsent } = DEFAULT_PREFERENCES
    const first = migrate({ ...EMPTY_PROJECTS_FILE, version: 8, preferences: savedBeforeConsent })
    const turnedOff = {
      ...first,
      preferences: {
        ...first.preferences,
        usageAccess: { ...first.preferences.usageAccess, codex: false },
      },
    }

    const reloaded = migrate(JSON.parse(JSON.stringify(turnedOff)))
    expect(reloaded.preferences.usageAccess).toEqual({
      claude: true,
      codex: false,
      antigravity: true,
      kimi: true,
      opencode: false,
      openrouter: false,
    })
  })
})

describe('projects file migration chain', () => {
  const v1Project = {
    id: 'p1',
    name: 'Legacy',
    color: '#123456',
    terminals: [],
    activeTerminalIds: ['t1'],
  }

  it('brings a v1 file without a version up to the latest shape', () => {
    const migrated = migrate({
      projects: [v1Project, { ...v1Project, id: 'p2', activeTerminalIds: [] }],
    })

    expect(migrated.version).toBe(9)
    expect(migrated.ungroupedOrder).toEqual(['p1', 'p2'])
    expect(migrated.activeProjectId).toBe('p1')
    expect(migrated.groups).toEqual([])
    expect(migrated.todos).toEqual([])
    expect(migrated.projects[0]).toMatchObject({
      id: 'p1',
      name: 'Legacy',
      color: '#123456',
      groupId: null,
      layoutMode: 'auto',
      collapsed: false,
      worktreeMode: 'gitWorktree',
      validationCommands: [],
      gsdWatcherEnabled: false,
      conflictAgentProvider: 'claude',
      orphanWorktrees: [],
      gridLayoutHistory: [],
    })
    expect(migrated.workspace.recentProjectIds).toEqual(['p1'])
    expect(migrated.workspace.tabs).toHaveLength(1)
    expect(migrated.workspace.tabs[0]).toMatchObject({ kind: 'project', sourceId: 'p1' })
    expect(migrated.workspace.activeTabId).toBe(migrated.workspace.tabs[0].id)
    expect(migrated.workspace.history).toHaveLength(1)
  })

  it('makes old groups roots and normalizes todos when migrating v2 to v4 data', () => {
    for (const version of [2, 3, 4]) {
      const migrated = migrate({
        version,
        groups: [{ id: 'g1', name: 'Group', color: '#abcdef', projectIds: [] }],
        projects: [],
        todos: [
          { id: 'todo', title: ' Ship ', completed: false },
          { id: '', title: 'bad' },
        ],
      })

      expect(migrated.version).toBe(9)
      expect(migrated.groups[0]).toMatchObject({ parentGroupId: null, gridLayoutHistory: [] })
      expect(migrated.ungroupedOrder).toEqual([])
      expect(migrated.todos.map((todo) => todo.id)).toEqual(['todo'])
    }
  })

  it('tracks unfinished worktree cleanups when migrating v5 data', () => {
    const migrated = migrate({
      ...EMPTY_PROJECTS_FILE,
      version: 5,
      projects: [{ ...v1Project, orphanWorktrees: undefined }],
    })

    expect(migrated.version).toBe(9)
    expect(migrated.projects[0].orphanWorktrees).toEqual([])
  })

  it('keeps a tab name the user set and drops one that is blank or not text', () => {
    const tab = (id: string, customLabel: unknown) => ({
      id,
      kind: 'composition',
      label: 'Risk Engine + 1',
      customLabel,
      snapshot: { containers: [] },
      createdAt: 1,
      updatedAt: 1,
    })
    const migrated = migrate({
      ...EMPTY_PROJECTS_FILE,
      workspace: {
        ...EMPTY_PROJECTS_FILE.workspace,
        tabs: [tab('named', '  Order flow '), tab('blank', '   ')],
        closedTabs: [tab('broken', 42)],
      },
    })

    const names = [...migrated.workspace.tabs, ...(migrated.workspace.closedTabs ?? [])].map(
      (item) => [item.id, item.customLabel],
    )
    expect(names).toEqual([
      ['named', 'Order flow'],
      ['blank', undefined],
      ['broken', undefined],
    ])
  })

  it('drops the icon copies older versions kept in open and closed tabs', () => {
    const tab = (id: string) => ({
      id,
      kind: 'project',
      sourceId: 'p1',
      label: 'Risk Engine',
      iconUrl: 'data:image/png;base64,AAAA',
      snapshot: { containers: [] },
      createdAt: 1,
      updatedAt: 1,
    })
    const migrated = migrate({
      ...EMPTY_PROJECTS_FILE,
      workspace: {
        ...EMPTY_PROJECTS_FILE.workspace,
        tabs: [tab('open')],
        closedTabs: [tab('closed')],
      },
    })

    for (const item of [...migrated.workspace.tabs, ...(migrated.workspace.closedTabs ?? [])]) {
      expect(item).not.toHaveProperty('iconUrl')
      expect(item.label).toBe('Risk Engine')
    }
  })

  it('fails on a file that is not an object', () => {
    expect(() => migrate(null)).toThrow()
  })

  it('is stable when a migrated file is loaded again, from every version', () => {
    for (const version of [undefined, 2, 5, 6, 7, 8, 9]) {
      const first = migrate({
        ...(version === undefined ? {} : EMPTY_PROJECTS_FILE),
        ...(version === undefined ? {} : { version }),
        projects: version === undefined ? [v1Project] : [],
      })
      const reloaded = migrate(JSON.parse(JSON.stringify(first)))
      expect(reloaded).toEqual(JSON.parse(JSON.stringify(first)))
    }
  })
})
