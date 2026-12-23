import type { LucideIcon } from 'lucide-react'

export type CategoryId =
  | 'account'
  | 'appearance'
  | 'features'
  | 'aiMemory'
  | 'plugins'
  | 'voice'
  | 'terminal'
  | 'shortcuts'
  | 'integrations'
  | 'multiagent'
  | 'orchestration'
  | 'playbooks'
  | 'organization'
  | 'tutorials'
  | 'about'
  | 'remoteControl'

export type Category = {
  id: CategoryId
  label: string
  description: string
  Icon: LucideIcon
}

export type SearchItem = {
  category: CategoryId
  target: string
  label: string
  description: string
  keywords: string
}
