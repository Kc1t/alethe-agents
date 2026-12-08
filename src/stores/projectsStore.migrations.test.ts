import { describe, expect, it } from 'vitest'

import {
  DEFAULT_PREFERENCES,
  DEFAULT_TERMINAL_FONT_FAMILY,
  EMPTY_PROJECTS_FILE,
} from '../lib/types'
import { migrate, normalizePreferences, normalizeTodos } from './projectsStore.migrations'

describe('preference normalization', () => {
  it('preserves persisted sidebar visibility and widths', () => {
    const preferences = normalizePreferences({
      ...DEFAULT_PREFERENCES,
      leftSidebarVisible: false,
      rightSidebarVisible: true,
      leftSidebarWidth: 337,
      rightSidebarWidth: 391,
    })

    expect(preferences).toMatchObject({
      leftSidebarVisible: false,
      rightSidebarVisible: true,
      leftSidebarWidth: 337,
      rightSidebarWidth: 391,
    })
  })

  it('starts experimental agent workers in ask mode for new and existing profiles', () => {
    expect(DEFAULT_PREFERENCES.experimentalAgentPermissionMode).toBe('ask')
    expect(normalizePreferences({}).experimentalAgentPermissionMode).toBe('ask')
    expect(
      normalizePreferences({
        ...DEFAULT_PREFERENCES,
        experimentalAgentPermissionMode: 'yolo' as never,
      }).experimentalAgentPermissionMode,
    ).toBe('ask')
  })

  it('keeps a chosen bypass mode for experimental agent workers', () => {
    expect(
      normalizePreferences({ ...DEFAULT_PREFERENCES, experimentalAgentPermissionMode: 'bypass' })
        .experimentalAgentPermissionMode,
    ).toBe('bypass')
  })

  it('backfills the shell and terminal font of a file saved before they existed', () => {
    const preferences = normalizePreferences({})

    expect(preferences.shellPath).toBeNull()
    expect(preferences.terminalFontFamily).toBe(DEFAULT_TERMINAL_FONT_FAMILY)
  })

  it('launches Claude in the classic renderer unless the profile asked for fullscreen', () => {
    expect(DEFAULT_PREFERENCES.claudeFullscreen).toBe(false)
    expect(normalizePreferences({}).claudeFullscreen).toBe(false)
    expect(
      normalizePreferences({ ...DEFAULT_PREFERENCES, claudeFullscreen: true }).claudeFullscreen,
    ).toBe(true)
  })

  it('keeps a configured shell and trims it', () => {
    const preferences = normalizePreferences({
      ...DEFAULT_PREFERENCES,
      shellPath: '  C:\\Program Files\\PowerShell\\7\\pwsh.exe  ',
      terminalFontFamily: '  CaskaydiaCove Nerd Font  ',
    })

    expect(preferences.shellPath).toBe('C:\\Program Files\\PowerShell\\7\\pwsh.exe')
    expect(preferences.terminalFontFamily).toBe('CaskaydiaCove Nerd Font')
  })

  it('falls back when the shell or the font was cleared to a blank string', () => {
    const preferences = normalizePreferences({
      ...DEFAULT_PREFERENCES,
      shellPath: '   ',
      terminalFontFamily: '',
    })

    expect(preferences.shellPath).toBeNull()
    expect(preferences.terminalFontFamily).toBe(DEFAULT_TERMINAL_FONT_FAMILY)
  })

  it('disables legacy automatic parking preferences', () => {
    const preferences = normalizePreferences({
      ...DEFAULT_PREFERENCES,
      resourcePolicy: {
        ...DEFAULT_PREFERENCES.resourcePolicy,
        mode: 'smart-lru',
        automaticParkingOptIn: true,
      },
    })

    expect(preferences.resourcePolicy).toMatchObject({
      mode: 'manual',
      automaticParkingOptIn: false,
    })
  })

  // Orchestration settings (#254).
  it('gives a file saved before orchestration settings the defaults', () => {
    const { orchestration: _older, ...saved } = DEFAULT_PREFERENCES

    expect(normalizePreferences(saved as typeof DEFAULT_PREFERENCES).orchestration).toEqual({
      roles: [],
      maxConcurrent: 4,
      defaultTimeoutSeconds: 900,
      workerDisabledPlugins: [],
      routing: DEFAULT_PREFERENCES.orchestration.routing,
      skill: DEFAULT_PREFERENCES.orchestration.skill,
    })
  })

  // Codex plugins turned off in worker threads (#266).
  it('keeps the plugin ids a worker starts without and drops what Codex could not take', () => {
    const preferences = normalizePreferences({
      ...DEFAULT_PREFERENCES,
      orchestration: {
        ...DEFAULT_PREFERENCES.orchestration,
        workerDisabledPlugins: ['ecc@ecc', 'ponytail@ponytail', 'ecc@ecc', 'two words', '', 7],
      } as unknown as typeof DEFAULT_PREFERENCES.orchestration,
    })

    expect(preferences.orchestration.workerDisabledPlugins).toEqual([
      'ecc@ecc',
      'ponytail@ponytail',
    ])
  })

  it('keeps valid local skill preferences and repairs unsupported values', () => {
    const preferences = normalizePreferences({
      ...DEFAULT_PREFERENCES,
      orchestration: {
        ...DEFAULT_PREFERENCES.orchestration,
        skill: {
          backend: 'skill',
          defaultStrategy: 'economy',
          providerSwitch: 'automatic',
          conserveProvider: 'claude',
          preferredProvider: 'kimi',
        },
      },
    })
    expect(preferences.orchestration.skill).toEqual({
      backend: 'skill',
      defaultStrategy: 'economy',
      providerSwitch: 'automatic',
      conserveProvider: 'claude',
      preferredProvider: 'kimi',
    })

    const repaired = normalizePreferences({
      ...DEFAULT_PREFERENCES,
      orchestration: {
        ...DEFAULT_PREFERENCES.orchestration,
        skill: {
          backend: 'remote',
          defaultStrategy: 'swarm',
          providerSwitch: 'silent',
          conserveProvider: 'unknown',
          preferredProvider: 7,
        },
      } as unknown as typeof DEFAULT_PREFERENCES.orchestration,
    })
    expect(repaired.orchestration.skill).toEqual(DEFAULT_PREFERENCES.orchestration.skill)
  })

  // A role's fallback while its provider is running out (#268).
  it('keeps a fallback only when it names another role the role may run as', () => {
    const role = (
      name: string,
      agent: 'codex' | 'claude',
      readOnly: boolean,
      fallback?: unknown,
    ) => ({
      name,
      agent,
      model: null,
      effort: null,
      readOnly,
      timeoutSeconds: null,
      ...(fallback === undefined ? {} : { fallback }),
    })
    const preferences = normalizePreferences({
      ...DEFAULT_PREFERENCES,
      orchestration: {
        ...DEFAULT_PREFERENCES.orchestration,
        roles: [
          role('executor', 'claude', false, 'executor-codex'),
          role('executor-codex', 'codex', false),
          // A read-only role must not fall back to a writable one.
          role('reviewer', 'codex', true, 'executor'),
          role('self', 'codex', false, 'self'),
          role('missing', 'codex', false, 'nobody'),
          role('odd', 'codex', false, 42),
        ],
      } as unknown as typeof DEFAULT_PREFERENCES.orchestration,
    })

    expect(preferences.orchestration.roles.map((entry) => [entry.name, entry.fallback])).toEqual([
      ['executor', 'executor-codex'],
      ['executor-codex', undefined],
      ['reviewer', undefined],
      ['self', undefined],
      ['missing', undefined],
      ['odd', undefined],
    ])
  })

  // A role row for one orchestrator (#276).
  it('keeps one row per name and orchestrator, and the orchestrator across a save', () => {
    const row = (name: string, orchestrator?: unknown, model: string | null = null) => ({
      name,
      agent: 'codex' as const,
      model,
      effort: null,
      readOnly: false,
      timeoutSeconds: null,
      ...(orchestrator === undefined ? {} : { orchestrator }),
    })
    const preferences = normalizePreferences({
      ...DEFAULT_PREFERENCES,
      orchestration: {
        ...DEFAULT_PREFERENCES.orchestration,
        roles: [
          row('executor', 'claude', 'first'),
          row('executor', 'codex'),
          row('executor'),
          row('executor', 'claude', 'second'),
          // null is the row for any orchestrator, already taken above.
          row('executor', null, 'second'),
          row('odd', 'gemini'),
        ],
      } as unknown as typeof DEFAULT_PREFERENCES.orchestration,
    })

    const { roles } = preferences.orchestration
    expect(roles.map((role) => [role.name, role.orchestrator, role.model])).toEqual([
      ['executor', 'claude', 'first'],
      ['executor', 'codex', null],
      ['executor', undefined, null],
    ])
    const saved = JSON.parse(JSON.stringify(preferences))
    expect(normalizePreferences(saved).orchestration.roles).toEqual(roles)
  })

  it('keeps a fallback the row reaches for its own orchestrator', () => {
    const row = (
      name: string,
      orchestrator: 'claude' | 'codex' | undefined,
      fallback?: string,
    ) => ({
      name,
      agent: 'codex' as const,
      model: null,
      effort: null,
      readOnly: false,
      timeoutSeconds: null,
      ...(orchestrator ? { orchestrator } : {}),
      ...(fallback ? { fallback } : {}),
    })
    const preferences = normalizePreferences({
      ...DEFAULT_PREFERENCES,
      orchestration: {
        ...DEFAULT_PREFERENCES.orchestration,
        roles: [
          row('spare', 'claude'),
          row('from-claude', 'claude', 'spare'),
          // A Codex planner never reaches the Claude row of spare.
          row('from-codex', 'codex', 'spare'),
          // A row for any orchestrator serves a Claude planner too.
          row('from-any', undefined, 'spare'),
        ],
      },
    })

    expect(preferences.orchestration.roles.map((role) => [role.name, role.fallback])).toEqual([
      ['spare', undefined],
      ['from-claude', 'spare'],
      ['from-codex', undefined],
      ['from-any', 'spare'],
    ])
  })

  it('keeps valid roles and drops the ones the orchestrator would refuse', () => {
    const reviewer = {
      name: 'reviewer',
      agent: 'codex' as const,
      model: 'gpt-6.1-sol',
      effort: 'medium',
      readOnly: true,
      timeoutSeconds: 600,
    }
    const writer = {
      name: 'writer',
      agent: 'claude' as const,
      model: 'opus',
      effort: null,
      readOnly: false,
      timeoutSeconds: null,
    }
    const preferences = normalizePreferences({
      ...DEFAULT_PREFERENCES,
      orchestration: {
        maxConcurrent: 40,
        defaultTimeoutSeconds: 1e20,
        roles: [
          reviewer,
          writer,
          // Claude takes an effort (`claude --effort`), so this one is kept.
          { ...writer, name: 'thinker', effort: 'high' },
          // Repairing this would change what it means: a read-only Claude role made writable.
          { ...writer, name: 'reader', readOnly: true },
          { ...reviewer, model: null },
          { ...reviewer, name: '-flag' },
          { ...reviewer, name: 'odd', agent: 'grok' as 'codex' },
          { ...reviewer, name: 'spaced', model: 'gpt 6' },
          // Past what the orchestrator can hold, so the whole settings would be refused.
          { ...reviewer, name: 'endless', timeoutSeconds: 1e20 },
        ],
      },
    })

    expect(preferences.orchestration).toEqual({
      maxConcurrent: 16,
      defaultTimeoutSeconds: 900,
      roles: [reviewer, writer, { ...writer, name: 'thinker', effort: 'high' }],
      workerDisabledPlugins: [],
      routing: DEFAULT_PREFERENCES.orchestration.routing,
      skill: DEFAULT_PREFERENCES.orchestration.skill,
    })
  })

  it('hands off the full conversation by default and narrows an unknown scope', () => {
    expect(normalizePreferences(undefined).handoffScope).toBe('full')
    expect(normalizePreferences({}).handoffScope).toBe('full')
    expect(normalizePreferences({ ...DEFAULT_PREFERENCES }).handoffScope).toBe('full')
    expect(
      normalizePreferences({ ...DEFAULT_PREFERENCES, handoffScope: 'user-only' }).handoffScope,
    ).toBe('user-only')
    expect(
      normalizePreferences({ ...DEFAULT_PREFERENCES, handoffScope: 'everything' as 'full' })
        .handoffScope,
    ).toBe('user-only')
  })

  it('keeps Discord Rich Presence opt-in while preserving an existing choice', () => {
    expect(normalizePreferences(undefined).discordRichPresenceEnabled).toBe(false)
    expect(
      normalizePreferences({
        ...DEFAULT_PREFERENCES,
        discordRichPresenceEnabled: true,
      }).discordRichPresenceEnabled,
    ).toBe(true)
    expect(
      normalizePreferences({
        ...DEFAULT_PREFERENCES,
        discordRichPresenceEnabled: false,
      }).discordRichPresenceEnabled,
    ).toBe(false)
  })

  it('defaults motion to reduced and preserves an animated choice', () => {
    expect(normalizePreferences(undefined).motionPreference).toBe('reduced')
    expect(
      normalizePreferences({
        ...DEFAULT_PREFERENCES,
        motionPreference: 'animated',
      }).motionPreference,
    ).toBe('animated')
    expect(
      normalizePreferences({
        ...DEFAULT_PREFERENCES,
        motionPreference: 'unsupported' as 'reduced',
      }).motionPreference,
    ).toBe('reduced')
  })

  it('starts a fresh install on the default look and keeps a saved one', () => {
    const fresh = normalizePreferences(undefined)
    expect(fresh.uiTheme).toBe('elite-pure-black')
    expect(fresh.visualStyle).toBe('clean')
    expect(fresh.uiZoom).toBe(0.9)
    expect(fresh.terminalTheme).toBe('dark-lemon')
    expect(fresh.leftSidebarWidth).toBe(380)
    expect(fresh.rightSidebarWidth).toBe(420)

    const saved = normalizePreferences({
      ...DEFAULT_PREFERENCES,
      uiTheme: 'nord',
      visualStyle: 'normal',
      uiZoom: 1,
      terminalTheme: null,
    })
    expect(saved.uiTheme).toBe('nord')
    expect(saved.visualStyle).toBe('normal')
    expect(saved.uiZoom).toBe(1)
    expect(saved.terminalTheme).toBeNull()
  })

  it('clamps Pomodoro durations to a sane range and falls back on invalid input', () => {
    expect(
      normalizePreferences({
        ...DEFAULT_PREFERENCES,
        pomodoroWorkMinutes: 0,
        pomodoroShortBreakMinutes: 999,
        pomodoroLongBreakMinutes: Number.NaN,
      }),
    ).toMatchObject({
      pomodoroWorkMinutes: 1,
      pomodoroShortBreakMinutes: 120,
      pomodoroLongBreakMinutes: DEFAULT_PREFERENCES.pomodoroLongBreakMinutes,
    })
  })

  it('discards a running Pomodoro session that already ended', () => {
    const preferences = normalizePreferences({
      ...DEFAULT_PREFERENCES,
      pomodoroSession: {
        phase: 'work',
        status: 'running',
        endsAt: Date.now() - 60_000,
        remainingMsAtPause: null,
        cyclesCompleted: 1,
        focusTodoId: null,
      },
    })

    expect(preferences.pomodoroSession).toMatchObject({ status: 'finished', endsAt: null })
  })
})

describe('router9 preference normalization', () => {
  it('backfills remote-mode fields for preferences saved before they existed', () => {
    const { router9 } = normalizePreferences({
      router9: { enabled: true, source: 'managed', port: 20128, apiKey: 'k' },
    } as never)
    expect(router9.mode).toBe('local')
    expect(router9.remoteUrl).toBe('')
    expect(router9.models).toEqual({ opus: '', sonnet: '', haiku: '', codex: '' })
  })

  it('keeps a remote gateway and trims its URL down to the base', () => {
    const { router9 } = normalizePreferences({
      router9: {
        mode: 'remote',
        remoteUrl: 'https://gw.example.com/v1/',
        models: { opus: 'cc/opus', codex: 'cx/sol' },
      },
    } as never)
    expect(router9.mode).toBe('remote')
    expect(router9.remoteUrl).toBe('https://gw.example.com')
    expect(router9.models).toEqual({ opus: 'cc/opus', sonnet: '', haiku: '', codex: 'cx/sol' })
  })
})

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
      openrouter: false,
    }
    expect(EMPTY_PROJECTS_FILE.preferences.usageAccess).toEqual(off)
    expect(normalizePreferences(undefined).usageAccess).toEqual(off)
  })

  it('keeps every usage provider on for a file saved before the usage consent existed', () => {
    const { usageAccess: _usageAccess, ...savedBeforeConsent } = DEFAULT_PREFERENCES
    const on = { claude: true, codex: true, antigravity: true, kimi: true, openrouter: false }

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
      openrouter: false,
    })
    expect(saved({ claude: true, codex: false, antigravity: true })).toEqual({
      claude: true,
      codex: false,
      antigravity: true,
      kimi: false,
      openrouter: false,
    })
    expect(saved({ codex: true })).toEqual({
      claude: false,
      codex: true,
      antigravity: false,
      kimi: false,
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
