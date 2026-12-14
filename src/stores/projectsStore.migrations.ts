import { nanoid } from 'nanoid'

import { sanitizeCustomAgents } from '../lib/agents/customAgents'
import { normalizeExperimentalAgentPermissionMode } from '../lib/agents/experimentalAgentPolicy'
import { normalizeAppIconTheme } from '../lib/appearance/themeIcons'
import { normalizeThemeSync } from '../lib/appearance/themeSync'
import {
  legacyGitFeatureFlag,
  legacyTodosFeatureFlag,
  normalizeEnabledFeatures,
} from '../lib/features'
import { normalizeProjectGrids, projectGridContainer } from '../lib/layout/projectGrids'
import { normalizeOrchestrationSettings } from '../lib/orchestrator/orchestrationSettings'
import {
  LEGACY_VOICE_PREFERENCE_KEYS,
  recordLegacyGitFlag,
  recordLegacyTodosFlag,
  recordLegacyVoicePreferences,
} from '../lib/plugins/legacyMigration'
import { normalizePort, normalizeRemoteUrl, normalizeRouter9Models } from '../lib/router9'
import { normalizeTodoTags, normalizeTodoTitle } from '../lib/todos'
import {
  DEFAULT_PREFERENCES,
  DEFAULT_ROUTER9_PREFERENCES,
  DEFAULT_TERMINAL_FONT_FAMILY,
  EMPTY_PROJECTS_FILE,
  type Group,
  GROUP_COLORS,
  type Preferences,
  type Project,
  type ProjectsFile,
  type TodoItem,
  type UsageProviderId,
  type WorkspaceContainer,
  type WorkspaceRecentTab,
  type WorkspaceTab,
} from '../lib/types'
import {
  captureWorkspaceSnapshot,
  cloneWorkspaceSnapshot,
  MAX_WORKSPACE_TABS,
  sanitizeWorkspaceSnapshot,
} from '../lib/workspace/workspaceNavigation'
import {
  clampSpawnConcurrency,
  clampUiZoom,
  MAX_RECENT_PROJECT_TABS,
} from './projectsStore.constants'

type LegacyPreferences = Partial<Preferences> & { showGitControl?: boolean }
type LegacyProject = Partial<Project> & { activeTerminalIds?: string[] }
type V1Project = Pick<Project, 'id' | 'name' | 'color'> & LegacyProject
type LegacyGroup = Partial<Group>
type LegacyHistoryEntry = Partial<ProjectsFile['workspace']['history'][number]>
type LegacyWorkspace = Partial<Omit<ProjectsFile['workspace'], 'history'>> & {
  history?: LegacyHistoryEntry[]
}
type LegacyProjectsFile = Partial<
  Omit<ProjectsFile, 'version' | 'projects' | 'groups' | 'preferences' | 'workspace'>
> & {
  version?: number
  projects?: LegacyProject[]
  groups?: LegacyGroup[]
  preferences?: LegacyPreferences
  workspace?: LegacyWorkspace
}
type MigratedProjectsFile = Omit<ProjectsFile, 'version'> & { version: number }

function asLegacyProjectsFile(value: unknown): LegacyProjectsFile {
  if (typeof value !== 'object' || value === null) {
    throw new TypeError('projects file must be an object')
  }
  return value as LegacyProjectsFile
}

function normalizeStoredAccent(value: unknown, fallback?: string): string | undefined {
  if (typeof value !== 'string') return fallback
  return /^#(?:[\da-f]{3,4}|[\da-f]{6}|[\da-f]{8})$/i.test(value) ? value : fallback
}

function normalizeStoredAccents(file: MigratedProjectsFile): MigratedProjectsFile {
  const normalizeTab = (tab: WorkspaceTab): WorkspaceTab => ({
    ...tab,
    color: normalizeStoredAccent(tab.color),
  })

  return {
    ...file,
    groups: file.groups.map((group) => ({
      ...group,
      color: normalizeStoredAccent(group.color, GROUP_COLORS[0])!,
    })),
    projects: file.projects.map((project) => ({
      ...project,
      color: normalizeStoredAccent(project.color),
    })),
    workspace: {
      ...file.workspace,
      tabs: file.workspace.tabs.map(normalizeTab),
      closedTabs: file.workspace.closedTabs?.map(normalizeTab),
    },
  }
}

/**
 * Placement used to be a single Git-only setting. It is a per-view override
 * now, so the old value is folded in once and then ignored.
 */
function normalizeViewPlacements(
  preferences: Preferences & { gitControlPlacement?: 'left' | 'right' },
): Record<string, 'left' | 'right'> {
  const stored = preferences.viewPlacements
  const placements: Record<string, 'left' | 'right'> = {}
  for (const [id, side] of Object.entries(stored ?? {})) {
    if (side === 'left' || side === 'right') placements[id] = side
  }
  if (placements.git === undefined && preferences.gitControlPlacement === 'right') {
    placements.git = 'right'
  }
  return placements
}

const USAGE_PROVIDER_IDS = Object.keys(DEFAULT_PREFERENCES.usageAccess) as UsageProviderId[]

function isUsageAccessRecord(value: unknown): value is Partial<Record<UsageProviderId, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** A provider the saved choice does not name stays off: reading it was never agreed to. */
function normalizeUsageAccess(raw: unknown): Preferences['usageAccess'] {
  const saved = isUsageAccessRecord(raw) ? raw : {}
  return Object.fromEntries(
    USAGE_PROVIDER_IDS.map((id) => [id, saved[id] === true]),
  ) as Preferences['usageAccess']
}

/** Providers added after the usage consent; a file from before it never ran their meters. */
const PROVIDERS_AFTER_CONSENT: readonly UsageProviderId[] = ['openrouter']

/**
 * A file saved before the usage consent existed belongs to someone who already had the meters
 * running, so every provider of that time stays on for them. Only a profile with no saved file
 * starts off.
 */
function usageAccessOfSavedFile(rawPreferences: unknown): Preferences['usageAccess'] {
  const raw = (rawPreferences as LegacyPreferences | undefined)?.usageAccess
  if (isUsageAccessRecord(raw)) return normalizeUsageAccess(raw)
  return Object.fromEntries(
    USAGE_PROVIDER_IDS.map((id) => [id, !PROVIDERS_AFTER_CONSENT.includes(id)]),
  ) as Preferences['usageAccess']
}

export function normalizePreferences(raw: LegacyPreferences | undefined): Preferences {
  // Git Control became a plugin; its old toggle is handed to the plugin host.
  recordLegacyGitFlag(legacyGitFeatureFlag(raw))
  recordLegacyTodosFlag(legacyTodosFeatureFlag(raw))
  // Voice settings moved to the Jev plugin, which receives them through its own storage.
  recordLegacyVoicePreferences(raw as Record<string, unknown> | undefined)
  const preferences = {
    ...DEFAULT_PREFERENCES,
    ...(raw ?? {}),
  } as Preferences & { showGitControl?: boolean }
  delete preferences.showGitControl
  for (const key of LEGACY_VOICE_PREFERENCE_KEYS) {
    delete (preferences as Record<string, unknown>)[key]
  }
  const rawResourcePolicy = raw?.resourcePolicy
  const resourcePolicy = {
    ...DEFAULT_PREFERENCES.resourcePolicy,
    ...(rawResourcePolicy ?? {}),
  }
  const memoryBudgetMb = Math.min(8192, Math.max(768, Math.round(resourcePolicy.memoryBudgetMb)))
  const warningThresholdMb = Math.min(
    memoryBudgetMb - 64,
    Math.max(512, Math.round(resourcePolicy.warningThresholdMb)),
  )
  const recoveryTargetMb = Math.min(
    warningThresholdMb - 64,
    Math.max(384, Math.round(resourcePolicy.recoveryTargetMb)),
  )
  const legacyAccountCreated =
    raw?.accountCreated ??
    Boolean(raw?.onboardingDone && raw?.displayName && raw.displayName.trim().length > 0)
  const rawRouter9 = raw?.router9
  const router9 = { ...DEFAULT_ROUTER9_PREFERENCES, ...(rawRouter9 ?? {}) }
  const rawWindowOpacity = Number(raw?.windowOpacity ?? 1)
  return {
    ...preferences,
    themeSync: normalizeThemeSync(raw?.themeSync),
    windowOpacity: Number.isFinite(rawWindowOpacity)
      ? Math.min(1, Math.max(0.6, rawWindowOpacity))
      : 1,

    enabledAgents: { ...DEFAULT_PREFERENCES.enabledAgents, ...preferences.enabledAgents },
    customAgents: sanitizeCustomAgents((raw as { customAgents?: unknown })?.customAgents ?? []),
    enabledFeatures: normalizeEnabledFeatures(raw),
    usageAccess: normalizeUsageAccess(raw?.usageAccess),
    orchestration: normalizeOrchestrationSettings(preferences.orchestration),
    workersOnScreen: raw?.workersOnScreen === true,
    expandFocusedPane: raw?.expandFocusedPane === true,
    leftSidebarVisible: raw?.leftSidebarVisible ?? true,
    rightSidebarVisible: raw?.rightSidebarVisible ?? true,
    leftSidebarWidth: Math.min(
      380,
      Math.max(220, Math.round(raw?.leftSidebarWidth ?? DEFAULT_PREFERENCES.leftSidebarWidth)),
    ),
    rightSidebarWidth: Math.min(
      420,
      Math.max(260, Math.round(raw?.rightSidebarWidth ?? DEFAULT_PREFERENCES.rightSidebarWidth)),
    ),
    language:
      preferences.language === 'pt-BR' || preferences.language === 'zh-CN'
        ? preferences.language
        : 'en',
    visualStyle:
      raw?.visualStyle === 'clean' || raw?.visualStyle === 'normal'
        ? raw.visualStyle
        : DEFAULT_PREFERENCES.visualStyle,
    motionPreference:
      raw?.motionPreference === 'reduced' || raw?.motionPreference === 'animated'
        ? raw.motionPreference
        : DEFAULT_PREFERENCES.motionPreference,
    accountCreated: legacyAccountCreated,
    topbarStyle: preferences.topbarStyle === 'three-areas' ? 'three-areas' : 'classic',
    viewPlacements: normalizeViewPlacements(preferences),
    mcpDefaultScope: preferences.mcpDefaultScope === 'project' ? 'project' : 'global',
    handoffScope: normalizeHandoffScope(raw?.handoffScope),
    experimentalAgentPermissionMode: normalizeExperimentalAgentPermissionMode(
      raw?.experimentalAgentPermissionMode,
    ),
    mcpOnboardingSeen: Boolean(preferences.mcpOnboardingSeen),
    setupWalkthrough: {
      ...DEFAULT_PREFERENCES.setupWalkthrough,
      ...(raw?.setupWalkthrough ?? {}),
    },
    setupWalkthroughHidden:
      raw?.setupWalkthroughHidden ?? Boolean(raw?.onboardingDone && !raw?.setupWalkthrough),
    displayName: preferences.displayName.trim(),
    profileImageUrl: preferences.profileImageUrl.trim(),
    todoStoragePath: preferences.todoStoragePath.trim(),
    spotifyClientId: preferences.spotifyClientId.trim(),
    // The backend migrates a legacy value before hydration. Keep this field runtime-only.
    spotifyClientSecret: '',
    uiZoom: clampUiZoom(preferences.uiZoom),
    appIconTheme: normalizeAppIconTheme(preferences.appIconTheme),
    spawnConcurrency: clampSpawnConcurrency(preferences.spawnConcurrency),
    resourcePolicy: {
      // Automatic parking was removed. Keep the legacy shape for file
      // compatibility, but normalize every installation to monitoring only.
      mode: 'manual',
      automaticParkingOptIn: false,
      memoryBudgetMb,
      warningThresholdMb,
      recoveryTargetMb,
      hiddenAgentIdleMinutes: Math.min(
        240,
        Math.max(5, Math.round(resourcePolicy.hiddenAgentIdleMinutes)),
      ),
      hiddenShellIdleMinutes: Math.min(
        480,
        Math.max(5, Math.round(resourcePolicy.hiddenShellIdleMinutes)),
      ),
      spawnGraceSeconds: Math.min(900, Math.max(30, Math.round(resourcePolicy.spawnGraceSeconds))),
    },
    router9: {
      ...router9,
      enabled: Boolean(router9.enabled),
      autoStart: Boolean(router9.autoStart),
      defaultForNewAgents: Boolean(router9.defaultForNewAgents),
      mode: router9.mode === 'remote' ? 'remote' : 'local',
      source: router9.source === 'external' ? 'external' : 'managed',
      port: normalizePort(Number(router9.port)),
      apiKey: String(router9.apiKey ?? '').trim(),
      remoteUrl: normalizeRemoteUrl(String(router9.remoteUrl ?? '')),
      models: normalizeRouter9Models(router9.models),
    },
    pomodoroWorkMinutes: clampPomodoroMinutes(
      preferences.pomodoroWorkMinutes,
      DEFAULT_PREFERENCES.pomodoroWorkMinutes,
    ),
    pomodoroShortBreakMinutes: clampPomodoroMinutes(
      preferences.pomodoroShortBreakMinutes,
      DEFAULT_PREFERENCES.pomodoroShortBreakMinutes,
    ),
    pomodoroLongBreakMinutes: clampPomodoroMinutes(
      preferences.pomodoroLongBreakMinutes,
      DEFAULT_PREFERENCES.pomodoroLongBreakMinutes,
    ),
    pomodoroSession: normalizePomodoroSession(raw?.pomodoroSession),
    shellPath: normalizeNonEmptyString(raw?.shellPath),
    terminalFontFamily:
      normalizeNonEmptyString(raw?.terminalFontFamily) ?? DEFAULT_TERMINAL_FONT_FAMILY,
    claudeFullscreen: Boolean(raw?.claudeFullscreen),
  }
}

/**
 * A file saved before the choice existed keeps the full conversation. A value this build does
 * not recognize is narrowed instead, matching what the backend does with one.
 */
function normalizeHandoffScope(value: unknown): Preferences['handoffScope'] {
  if (value === undefined || value === null) return DEFAULT_PREFERENCES.handoffScope
  return value === 'full' ? 'full' : 'user-only'
}

/** A cleared input persists as `''`; it must fall back instead of spawning an empty binary. */
function normalizeNonEmptyString(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  return trimmed.length > 0 ? trimmed : null
}

function clampPomodoroMinutes(value: unknown, fallback: number): number {
  const num = Number(value)
  return Number.isFinite(num) ? Math.min(120, Math.max(1, Math.round(num))) : fallback
}

function normalizePomodoroSession(raw: unknown): Preferences['pomodoroSession'] {
  if (!raw || typeof raw !== 'object') return null
  const value = raw as Partial<import('../lib/types').PomodoroSessionSnapshot>
  const phase =
    value.phase === 'work' || value.phase === 'shortBreak' || value.phase === 'longBreak'
      ? value.phase
      : 'idle'
  const status =
    value.status === 'running' || value.status === 'paused' || value.status === 'finished'
      ? value.status
      : 'idle'
  if (phase === 'idle' || status === 'idle') return null
  const endsAt =
    typeof value.endsAt === 'number' && Number.isFinite(value.endsAt) ? value.endsAt : null
  // The phase's real end time already passed while the app was closed — surface it as
  // finished (waiting for a manual "start next") instead of a stale "running" with negative
  // remaining time. Normalized here, not just in pomodoroStore, so every reader of persisted
  // preferences (not only the store's own hydration) sees a consistent, already-sane session.
  const resolvedStatus =
    status === 'running' && endsAt !== null && endsAt <= Date.now() ? 'finished' : status
  return {
    phase,
    status: resolvedStatus,
    endsAt: resolvedStatus === 'finished' ? null : endsAt,
    remainingMsAtPause:
      typeof value.remainingMsAtPause === 'number' && Number.isFinite(value.remainingMsAtPause)
        ? value.remainingMsAtPause
        : null,
    cyclesCompleted:
      typeof value.cyclesCompleted === 'number' && Number.isFinite(value.cyclesCompleted)
        ? Math.max(0, Math.round(value.cyclesCompleted))
        : 0,
    focusTodoId:
      typeof value.focusTodoId === 'string' && value.focusTodoId ? value.focusTodoId : null,
  }
}

export function normalizeTodos(raw: unknown): TodoItem[] {
  if (!Array.isArray(raw)) return []
  const seen = new Set<string>()
  const result: TodoItem[] = []
  for (const item of raw) {
    const id = typeof item?.id === 'string' ? item.id : ''
    const title = normalizeTodoTitle(item?.title)
    if (!id || !title || seen.has(id)) continue
    seen.add(id)
    result.push({
      id,
      title,
      completed: Boolean(item?.completed),
      tags: normalizeTodoTags(item?.tags),
      ...(typeof item?.projectId === 'string' && item.projectId
        ? { projectId: item.projectId }
        : {}),
      ...(typeof item?.prUrl === 'string' && item.prUrl ? { prUrl: item.prUrl } : {}),
      ...(typeof item?.prNumber === 'number' && Number.isFinite(item.prNumber)
        ? { prNumber: item.prNumber }
        : {}),
      ...(typeof item?.prRepo === 'string' && item.prRepo ? { prRepo: item.prRepo } : {}),
    })
  }
  return [...result.filter((item) => !item.completed), ...result.filter((item) => item.completed)]
}

export function migrateWorkspaceNavigation(base: {
  workspace?: LegacyWorkspace
  projects: Project[]
  groups: Group[]
  activeProjectId: string | null
  preferences: Preferences
}) {
  const rawWorkspace: LegacyWorkspace = base.workspace ?? {}
  const containers = rawWorkspace.containers ?? []
  const currentSnapshot = sanitizeWorkspaceSnapshot(
    captureWorkspaceSnapshot({
      containers,
      activeProjectId: base.activeProjectId,
      activeGroupId: rawWorkspace.activeGroupId ?? null,
      focusedTerminalId: rawWorkspace.focusedTerminalId ?? null,
      preferences: base.preferences,
    }),
    base.projects,
  )

  if (Array.isArray(rawWorkspace.tabs)) {
    const tabs: WorkspaceTab[] = rawWorkspace.tabs
      .slice(0, MAX_WORKSPACE_TABS)
      .map((tab: WorkspaceTab) => ({
        ...tab,
        snapshot: sanitizeWorkspaceSnapshot(tab.snapshot ?? currentSnapshot, base.projects),
      }))
    const tabIds = new Set<unknown>(tabs.map((tab) => tab.id))
    const history = (rawWorkspace.history ?? [])
      .filter((entry): entry is LegacyHistoryEntry & Pick<WorkspaceTab, 'snapshot'> =>
        Boolean(entry?.snapshot),
      )
      .map((entry) => ({
        ...entry,
        snapshot: sanitizeWorkspaceSnapshot(entry.snapshot, base.projects),
      }))
      .slice(-50)
    return {
      ...rawWorkspace,
      containers: currentSnapshot.containers,
      tabs,
      closedTabs: Array.isArray(rawWorkspace.closedTabs)
        ? rawWorkspace.closedTabs
            .map((tab: WorkspaceTab) => ({
              ...tab,
              snapshot: sanitizeWorkspaceSnapshot(tab.snapshot ?? currentSnapshot, base.projects),
            }))
            .slice(0, MAX_WORKSPACE_TABS)
        : [],
      activeTabId: tabIds.has(rawWorkspace.activeTabId)
        ? rawWorkspace.activeTabId
        : (tabs[0]?.id ?? null),
      activeGroupId: rawWorkspace.activeGroupId ?? null,
      focusedTerminalId: rawWorkspace.focusedTerminalId ?? null,
      history,
      historyIndex: Math.min(rawWorkspace.historyIndex ?? history.length - 1, history.length - 1),
    }
  }

  const recentTabs: WorkspaceRecentTab[] =
    rawWorkspace.recentTabs ??
    (rawWorkspace.recentProjectIds ?? []).map((id: string) => ({ kind: 'project', id }))
  const now = Date.now()
  const tabs = recentTabs
    .map<WorkspaceTab | null>((recent, index) => {
      if (recent.kind === 'group') {
        const group = base.groups.find((item) => item.id === recent.id)
        if (!group) return null
        return {
          id: nanoid(),
          kind: 'group' as const,
          sourceId: group.id,
          label: group.name,
          color: group.color,
          iconUrl: group.iconUrl,
          snapshot: cloneWorkspaceSnapshot(currentSnapshot),
          createdAt: now + index,
          updatedAt: now + index,
        }
      }
      const project = base.projects.find((item) => item.id === recent.id)
      if (!project) return null
      const container = containers.find((item: WorkspaceContainer) => item.projectId === project.id)
      const snapshot = container
        ? {
            ...cloneWorkspaceSnapshot(currentSnapshot),
            containers: [{ ...container, paneIds: [...container.paneIds] }],
            activeProjectId: project.id,
            activeGroupId: null,
          }
        : currentSnapshot
      return {
        id: nanoid(),
        kind: 'project' as const,
        sourceId: project.id,
        label: project.name,
        color: project.color,
        iconUrl: project.iconUrl,
        snapshot,
        createdAt: now + index,
        updatedAt: now + index,
      }
    })
    .filter((tab): tab is WorkspaceTab => tab !== null)
    .slice(0, MAX_WORKSPACE_TABS)
  const activeTab = tabs.find((tab) => tab.sourceId === base.activeProjectId) ?? tabs[0] ?? null
  const history = activeTab
    ? [
        {
          id: nanoid(),
          tabId: activeTab.id,
          label: activeTab.label,
          snapshot: cloneWorkspaceSnapshot(currentSnapshot),
          visitedAt: now,
        },
      ]
    : []
  return {
    ...rawWorkspace,
    containers: currentSnapshot.containers,
    recentProjectIds: (rawWorkspace.recentProjectIds ?? []).slice(0, MAX_RECENT_PROJECT_TABS),
    recentTabs: recentTabs.slice(0, MAX_RECENT_PROJECT_TABS),
    tabs,
    closedTabs: [],
    activeTabId: activeTab?.id ?? null,
    activeGroupId: activeTab?.snapshot.activeGroupId ?? null,
    focusedTerminalId: activeTab?.snapshot.focusedTerminalId ?? null,
    history,
    historyIndex: history.length - 1,
  }
}

function migrateToV7(parsed: LegacyProjectsFile): MigratedProjectsFile {
  return normalizeStoredAccents({
    ...parsed,
    version: 7,
    projects: (parsed.projects ?? []).map((project) => ({
      ...project,
      gridLayoutHistory: project.gridLayoutHistory ?? [],
    })),
    groups: (parsed.groups ?? []).map((group) => ({
      ...group,
      gridLayoutHistory: group.gridLayoutHistory ?? [],
    })),
    preferences: {
      ...normalizePreferences(parsed.preferences),
      workspaceGridLayoutHistory: parsed.preferences?.workspaceGridLayoutHistory ?? [],
    },
  } as MigratedProjectsFile)
}

/**
 * Migrates v7 -> v8: terminal remote-sharing flips from opt-out
 * (`remoteExcluded`) to opt-in (`remoteShared`). A terminal that was already
 * exposed (not explicitly `remoteExcluded: true`) keeps working after the
 * upgrade; only terminals created from here on default to unshared.
 */
function migrateToV8(parsed: LegacyProjectsFile): MigratedProjectsFile {
  const v7 = migrateToV7(parsed)
  return {
    ...v7,
    version: 8,
    projects: v7.projects.map((project: Project) => ({
      ...project,
      terminals: (project.terminals ?? []).map((terminal) => ({
        ...terminal,
        remoteShared: terminal.remoteShared ?? terminal.remoteExcluded !== true,
      })),
    })),
  }
}

// Worker panes are transient views of live jobs, so a restart starts without them.
function withoutWorkerPanes(project: Project): Project {
  const terminals = project.terminals ?? []
  const workerIds = new Set(
    terminals.filter((terminal) => terminal.kind === 'worker').map((terminal) => terminal.id),
  )
  if (workerIds.size === 0) return project
  const paneGroups = (project.paneGroups ?? [])
    .map((group) => ({ ...group, paneIds: group.paneIds.filter((id) => !workerIds.has(id)) }))
    .filter((group) => group.paneIds.length > 1)
  return {
    ...project,
    terminals: terminals.filter((terminal) => !workerIds.has(terminal.id)),
    paneGroups: paneGroups.length > 0 ? paneGroups : undefined,
  }
}

/** Migrates older files and normalizes restorable snapshots. */
export function migrate(raw: unknown): ProjectsFile {
  const parsed = asLegacyProjectsFile(raw)
  const base = migrateLegacy(parsed.version === 9 ? { ...parsed, version: 8 } : parsed)
  const projects = base.projects.map((project: Project) =>
    normalizeProjectGrids(withoutWorkerPanes(project)),
  )
  const migrateSnapshot = (snapshot: WorkspaceTab['snapshot'], scoped: boolean) =>
    sanitizeWorkspaceSnapshot(
      {
        ...snapshot,
        containers: snapshot.containers.map((container) => {
          const project = projects.find((item: Project) => item.id === container.projectId)
          if (!project || project.mode === 'agentSandbox' || !scoped || container.gridId)
            return container
          return { ...container, gridId: projectGridContainer(project).gridId }
        }),
      },
      projects,
    )
  const activeTab = base.workspace.tabs.find(
    (tab: WorkspaceTab) => tab.id === base.workspace.activeTabId,
  )
  const scoped = (tab?: WorkspaceTab) => tab?.kind === 'project' || tab?.kind === 'group'
  return {
    ...base,
    version: 9,
    projects,
    rootOrder: rootOrderOf(raw),
    preferences: { ...base.preferences, usageAccess: usageAccessOfSavedFile(parsed.preferences) },
    workspace: {
      ...base.workspace,
      containers: migrateSnapshot(
        {
          ...captureWorkspaceSnapshot({
            containers: base.workspace.containers,
            activeProjectId: base.activeProjectId,
            activeGroupId: base.workspace.activeGroupId,
            focusedTerminalId: base.workspace.focusedTerminalId,
            preferences: base.preferences,
          }),
        },
        scoped(activeTab),
      ).containers,
      tabs: base.workspace.tabs.map((tab: WorkspaceTab) => ({
        ...tab,
        snapshot: migrateSnapshot(tab.snapshot, scoped(tab)),
      })),
      closedTabs: (base.workspace.closedTabs ?? []).map((tab: WorkspaceTab) => ({
        ...tab,
        snapshot: migrateSnapshot(tab.snapshot, scoped(tab)),
      })),
      history: base.workspace.history.map(
        (entry: ProjectsFile['workspace']['history'][number]) => ({
          ...entry,
          snapshot: migrateSnapshot(
            entry.snapshot,
            scoped(base.workspace.tabs.find((tab: WorkspaceTab) => tab.id === entry.tabId)),
          ),
        }),
      ),
    },
  }
}

function rootOrderOf(raw: unknown): string[] | undefined {
  const value = raw && typeof raw === 'object' ? (raw as { rootOrder?: unknown }).rootOrder : null
  if (!Array.isArray(value)) return undefined
  return value.filter((token): token is string => typeof token === 'string')
}

function migrateLegacy(parsed: LegacyProjectsFile): MigratedProjectsFile {
  if (parsed.version === 8) return migrateToV8(parsed)
  if (parsed.version === 7) return migrateToV8(parsed)
  if (parsed.version === 6) return migrateToV8(parsed)

  const v5Result = parsed.version === 5 ? parsed : migrateToV5(parsed)

  // Migrate v5 -> v6: track worktrees whose cleanup did not finish.
  const v6Projects = (v5Result.projects ?? []).map((p) => ({
    ...p,
    orphanWorktrees: p.orphanWorktrees ?? [],
  }))

  return migrateToV8({
    ...v5Result,
    version: 6,
    projects: v6Projects,
    preferences: normalizePreferences(v5Result.preferences),
  })
}

function migrateToV5(parsed: LegacyProjectsFile): LegacyProjectsFile {
  let v4Result: LegacyProjectsFile
  if (parsed.version === 2 || parsed.version === 3 || parsed.version === 4) {
    // Backfill parentGroupId (v2.1): old groups become roots.
    const groups = (parsed.groups ?? []).map((g) => ({
      ...g,
      parentGroupId: g.parentGroupId ?? null,
    }))
    const preferences = normalizePreferences(parsed.preferences)
    const base = {
      ...EMPTY_PROJECTS_FILE,
      ...parsed,
      version: 6 as const,
      preferences,
      groups,
      ungroupedOrder: parsed.ungroupedOrder ?? [],
      todos: normalizeTodos(parsed.todos),
    }
    v4Result = {
      ...base,
      workspace: migrateWorkspaceNavigation({
        workspace: parsed.workspace,
        projects: base.projects as Project[],
        groups: groups as Group[],
        activeProjectId: base.activeProjectId,
        preferences,
      }),
    }
  } else {
    // legacy v1 -> v4
    const oldProjects = (parsed.projects ?? []) as V1Project[]
    const projects: Project[] = oldProjects.map((p) => ({
      id: p.id,
      name: p.name,
      color: p.color,
      groupId: null,
      terminals: p.terminals ?? [],
      layoutMode: p.layoutMode ?? 'auto',
      collapsed: p.collapsed ?? false,
      createdAt: p.createdAt ?? Date.now(),
    }))

    const containers: WorkspaceContainer[] = oldProjects
      .filter(
        (p): p is V1Project & { activeTerminalIds: string[] } =>
          Array.isArray(p.activeTerminalIds) && p.activeTerminalIds.length > 0,
      )
      .map((p) => ({
        projectId: p.id,
        paneIds: p.activeTerminalIds,
        size: 0,
        internalLayout: p.layoutMode ?? 'auto',
        collapsed: false,
      }))

    v4Result = {
      version: 4,
      groups: [],
      ungroupedOrder: projects.map((p) => p.id),
      projects,
      todos: [],
      activeProjectId: parsed.activeProjectId ?? projects[0]?.id ?? null,
      workspace: migrateWorkspaceNavigation({
        workspace: {
          containers,
          recentProjectIds: containers.map((c) => c.projectId).slice(0, MAX_RECENT_PROJECT_TABS),
          recentTabs: containers
            .map((c) => ({ kind: 'project' as const, id: c.projectId }))
            .slice(0, MAX_RECENT_PROJECT_TABS),
        },
        projects,
        groups: [],
        activeProjectId: parsed.activeProjectId ?? projects[0]?.id ?? null,
        preferences: normalizePreferences(parsed.preferences),
      }),
      preferences: normalizePreferences(parsed.preferences),
      cliPaths: parsed.cliPaths ?? {},
    }
  }

  // Migrate v4 -> v5
  const projects = (v4Result.projects ?? []).map((p) => ({
    ...p,
    worktreeMode: p.worktreeMode ?? 'gitWorktree',
    validationCommands: p.validationCommands ?? [],
    gsdWatcherEnabled: p.gsdWatcherEnabled ?? false,
    conflictAgentProvider: p.conflictAgentProvider ?? 'claude',
  }))

  return {
    ...v4Result,
    version: 5,
    projects,
  }
}

export function collectGroupProjectIds(groupId: string, groups: Group[]): Set<string> {
  const result = new Set<string>()
  const queue = [groupId]
  while (queue.length > 0) {
    const cur = queue.shift()!
    const g = groups.find((gr) => gr.id === cur)
    if (!g) continue
    for (const pid of g.projectIds) result.add(pid)
    for (const sg of groups) {
      if (sg.parentGroupId === cur) queue.push(sg.id)
    }
  }
  return result
}
