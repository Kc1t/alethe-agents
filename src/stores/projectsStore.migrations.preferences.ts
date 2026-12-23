/** Normalization of the persisted preferences block, run by the projects-file migration. */

import { sanitizeCustomAgents } from '../lib/agents/customAgents'
import { normalizeExperimentalAgentPermissionMode } from '../lib/agents/experimentalAgentPolicy'
import { normalizeAppIconTheme } from '../lib/appearance/themeIcons'
import { normalizeThemeSync } from '../lib/appearance/themeSync'
import {
  legacyGitFeatureFlag,
  legacyTodosFeatureFlag,
  normalizeEnabledFeatures,
} from '../lib/features'
import { normalizeOrchestrationSettings } from '../lib/orchestrator/orchestrationSettings'
import {
  LEGACY_VOICE_PREFERENCE_KEYS,
  recordLegacyGitFlag,
  recordLegacyTodosFlag,
  recordLegacyVoicePreferences,
} from '../lib/plugins/legacyMigration'
import { normalizePort, normalizeRemoteUrl, normalizeRouter9Models } from '../lib/router9'
import {
  CHAT_FONT_SIZE_LIMITS,
  DEFAULT_PREFERENCES,
  DEFAULT_ROUTER9_PREFERENCES,
  DEFAULT_TERMINAL_FONT_FAMILY,
  type Preferences,
  type UsageProviderId,
} from '../lib/types'
import { clampSpawnConcurrency, clampUiZoom } from './projectsStore.constants'

export type LegacyPreferences = Partial<Preferences> & { showGitControl?: boolean }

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
const PROVIDERS_AFTER_CONSENT: readonly UsageProviderId[] = ['opencode', 'openrouter']

/**
 * A file saved before the usage consent existed belongs to someone who already had the meters
 * running, so every provider of that time stays on for them. Only a profile with no saved file
 * starts off.
 */
export function usageAccessOfSavedFile(rawPreferences: unknown): Preferences['usageAccess'] {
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
    paneOpensInProjectTab: raw?.paneOpensInProjectTab !== false,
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
    chatFontSize: clampChatFontSize(raw?.chatFontSize),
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

/** Whole pixels within the supported range; anything unreadable falls back to the default. */
export function clampChatFontSize(value: unknown): number {
  const num = typeof value === 'number' ? value : Number.NaN
  if (!Number.isFinite(num)) return CHAT_FONT_SIZE_LIMITS.default
  return Math.min(CHAT_FONT_SIZE_LIMITS.max, Math.max(CHAT_FONT_SIZE_LIMITS.min, Math.round(num)))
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
