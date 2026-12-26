import {
  Bot,
  Compass,
  LayoutPanelTop,
  type LucideIcon,
  SearchCheck,
  Server,
  Users,
  Workflow,
} from 'lucide-react'

export const PLANNER_ICON: LucideIcon = Workflow

const AGENT_ICONS: Readonly<Record<string, LucideIcon>> = {
  general: Users,
  frontend: LayoutPanelTop,
  backend: Server,
  review: SearchCheck,
  research: Compass,
}

export function agentIcon(id: string): LucideIcon {
  return AGENT_ICONS[id] ?? Bot
}
