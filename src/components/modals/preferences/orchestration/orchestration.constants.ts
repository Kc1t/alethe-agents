import { IdCard, type LucideIcon, Route, Users, Workflow } from 'lucide-react'

import type { MessageKey } from '../../../../lib/i18n/messages/en'

export type OrchestrationSectionId = 'workers' | 'strategy' | 'roles' | 'routing'

type OrchestrationSectionMeta = {
  id: OrchestrationSectionId
  settingId: string
  title: MessageKey
  description: MessageKey
  icon: LucideIcon
}

export const ORCHESTRATION_SECTIONS: readonly OrchestrationSectionMeta[] = [
  {
    id: 'workers',
    settingId: 'orchestration-workers',
    title: 'prefs.orchestrationWorkers',
    description: 'prefs.orchestrationWorkersDesc',
    icon: Users,
  },
  {
    id: 'strategy',
    settingId: 'orchestration-strategy',
    title: 'prefs.orchestrationSkill',
    description: 'prefs.orchestrationSkillDesc',
    icon: Workflow,
  },
  {
    id: 'roles',
    settingId: 'orchestration-roles',
    title: 'prefs.orchestrationRoles',
    description: 'prefs.orchestrationRolesDesc',
    icon: IdCard,
  },
  {
    id: 'routing',
    settingId: 'orchestration-routing',
    title: 'prefs.orchestrationRouting',
    description: 'prefs.orchestrationRoutingDesc',
    icon: Route,
  },
]
