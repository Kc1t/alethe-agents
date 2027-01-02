import { translate } from '../../../lib/i18n'
import {
  type OnboardingGoal,
  orchestrationForGoals,
  type RoutedAgents,
} from '../../../lib/onboarding/goals'
import { importAppProjects } from '../../../lib/onboarding/otherApps'
import { importedPreferences, mergedSettings } from '../../../lib/onboarding/otherAppSettings'
import type { StarterAgent } from '../../../lib/onboarding/starter'
import { copyMcps, type McpShare } from '../../../lib/onboarding/tools'
import { enableOrchestratorFeature } from '../../../lib/orchestrator/orchestratorUsageAccess'
import { folderName } from '../../../lib/projects/openFolder'
import { syncNow } from '../../../lib/sync'
import type { AppSetup } from '../../../lib/tauri'
import { useProjectsStore } from '../../../stores/projectsStore'
import { useUiStore } from '../../../stores/uiStore'
import { openDemo, openOwnFolder } from './openStarter'

/** Without a name the saved profile counts as not set up, and the setup would open again. */
const FALLBACK_NAME = 'Dev'

export type OnboardingChoices = {
  goals: readonly OnboardingGoal[]
  agents: RoutedAgents
  shares: readonly McpShare[]
  imports: readonly AppSetup[]
  /** The person's folder, or null for the sample project. */
  folder: string | null
  /** Who answers the first conversation. */
  starter: StarterAgent | null
}

type Person = { name: string; photoUrl?: string | null }

/** Nobody is asked for a name: without one to start from, it is the computer's own user. */
export function personName(home: string | null, known?: string | null): string {
  const saved = useProjectsStore.getState().preferences.displayName.trim()
  return saved || known || (home ? folderName(home) : '') || FALLBACK_NAME
}

function applyGoals(goals: readonly OnboardingGoal[], agents: RoutedAgents): void {
  if (goals.length === 0 || goals.includes('explore')) return
  enableOrchestratorFeature()
  const { preferences, setPreferences } = useProjectsStore.getState()
  setPreferences({ orchestration: orchestrationForGoals(preferences.orchestration, goals, agents) })
}

async function shareMcps(shares: readonly McpShare[]): Promise<void> {
  const { errors } = await copyMcps(shares)
  if (errors.length === 0) return
  const { language } = useProjectsStore.getState().preferences
  useUiStore.getState().pushToast({
    title: translate(language, 'onboarding.setup.mcpFailed'),
    body: errors.map((key) => translate(language, key)).join(' '),
  })
}

async function bringProjects(apps: readonly AppSetup[]): Promise<void> {
  const failed = await importAppProjects(apps)
  if (failed.length === 0) return
  const { language } = useProjectsStore.getState().preferences
  useUiStore.getState().pushToast({
    title: translate(language, 'onboarding.setup.importFailed'),
    body: failed.join(', '),
  })
}

/** Closes the setup. Without choices the person skipped it, and nothing else changes. */
export async function finishOnboarding(
  person: Person,
  choices: OnboardingChoices | null,
): Promise<void> {
  const { preferences, setPreferences } = useProjectsStore.getState()
  if (choices) applyGoals(choices.goals, choices.agents)
  setPreferences({
    ...(choices ? importedPreferences(mergedSettings(choices.imports)) : {}),
    accountCreated: true,
    onboardingDone: true,
    displayName: person.name,
    profileImageUrl: preferences.profileImageUrl || (person.photoUrl ?? ''),
  })
  useUiStore.getState().setActiveView('home')
  if (choices && choices.shares.length > 0) void shareMcps(choices.shares)
  if (choices) await bringProjects(choices.imports)
  if (choices?.folder) await openOwnFolder(choices.folder, choices.starter)
  else if (choices) await openDemo(choices.starter)
  // Does nothing for someone without an account, which is most people here.
  void syncNow().catch(() => undefined)
}
