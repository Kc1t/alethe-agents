import { Bot, Gauge, type LucideIcon, Route, Workflow, Wrench, Zap } from 'lucide-react'

import type { MessageKey } from '../../../../lib/i18n/messages/en'
import type { OrchestrationStrategy } from '../../../../lib/types'

export const ORCHESTRATION_STRATEGIES: readonly OrchestrationStrategy[] = [
  'auto',
  'economy',
  'balanced',
  'quality',
  'research',
  'parallel',
  'rescue',
]

export function isOrchestrationStrategy(value: string): value is OrchestrationStrategy {
  return ORCHESTRATION_STRATEGIES.some((strategy) => strategy === value)
}

export type OrchestrationSectionId =
  'strategy' | 'agents' | 'tools' | 'workers' | 'routing' | 'shortcuts'

export type OrchestrationTabId = OrchestrationSectionId | 'preview'

type OrchestrationSectionMeta = {
  id: OrchestrationSectionId
  settingId: string
  tab: MessageKey
  title: MessageKey
  description: MessageKey
  icon: LucideIcon
}

export const ORCHESTRATION_PREVIEW_SETTING_ID = 'orchestration-preview'

export const ORCHESTRATION_SECTIONS: readonly OrchestrationSectionMeta[] = [
  {
    id: 'strategy',
    settingId: 'orchestration-strategy',
    tab: 'prefs.orchestrationTab.strategy',
    title: 'prefs.orchestrationSkill',
    description: 'prefs.orchestrationSkillDesc',
    icon: Workflow,
  },
  {
    id: 'agents',
    settingId: 'orchestration-agents',
    tab: 'prefs.orchestrationTab.agents',
    title: 'prefs.orchestrationAgents',
    description: 'prefs.orchestrationAgentsDesc',
    icon: Bot,
  },
  {
    id: 'tools',
    settingId: 'orchestration-tools',
    tab: 'prefs.orchestrationTab.tools',
    title: 'callable.title',
    description: 'callable.description',
    icon: Wrench,
  },
  {
    id: 'workers',
    settingId: 'orchestration-workers',
    tab: 'prefs.orchestrationTab.workers',
    title: 'prefs.orchestrationWorkers',
    description: 'prefs.orchestrationWorkersDesc',
    icon: Gauge,
  },
  {
    id: 'routing',
    settingId: 'orchestration-routing',
    tab: 'prefs.orchestrationTab.routing',
    title: 'prefs.orchestrationRouting',
    description: 'prefs.orchestrationRoutingDesc',
    icon: Route,
  },
  {
    id: 'shortcuts',
    settingId: 'orchestrator-shortcuts',
    tab: 'prefs.orchestrationTab.shortcuts',
    title: 'prefs.orchestratorShortcuts',
    description: 'prefs.orchestratorShortcutsDesc',
    icon: Zap,
  },
]

export function orchestrationTabFor(settingId: string | null): OrchestrationTabId | null {
  if (settingId === ORCHESTRATION_PREVIEW_SETTING_ID) return 'preview'
  return ORCHESTRATION_SECTIONS.find((section) => section.settingId === settingId)?.id ?? null
}
