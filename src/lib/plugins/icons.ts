import {
  Boxes,
  Check,
  createLucideIcon,
  FileText,
  GitBranch,
  GitCommitHorizontal,
  ListTodo,
  type LucideIcon,
  Mic,
  Play,
  Plug,
  Puzzle,
  Search,
  Settings,
  Sparkles,
  Terminal,
  Users,
  Volume2,
  VolumeX,
} from 'lucide-react'

/** Lucide has no road. Filled, because outlined lane marks vanish at the size of a tab. */
const Road = createLucideIcon('Road', [
  [
    'path',
    {
      d: 'M8.2 3h7.6a1.5 1.5 0 0 1 1.45 1.1l4.2 15A1.5 1.5 0 0 1 20 21H4a1.5 1.5 0 0 1-1.45-1.9l4.2-15A1.5 1.5 0 0 1 8.2 3Zm3 2.5v3h1.6v-3Zm-.1 5.2v3.4h1.8v-3.4Zm-.2 5.6v4h2.2v-4Z',
      fill: 'currentColor',
      fillRule: 'evenodd',
      stroke: 'none',
      key: 'road',
    },
  ],
])

/**
 * Icons a manifest may name. Curated on purpose: a manifest names an icon, it
 * never supplies a component.
 */
const PLUGIN_ICONS: Record<string, LucideIcon> = {
  boxes: Boxes,
  check: Check,
  'file-text': FileText,
  'git-branch': GitBranch,
  'git-commit': GitCommitHorizontal,
  'list-todo': ListTodo,
  mic: Mic,
  play: Play,
  plug: Plug,
  puzzle: Puzzle,
  road: Road,
  search: Search,
  settings: Settings,
  sparkles: Sparkles,
  terminal: Terminal,
  users: Users,
  'volume-2': Volume2,
  'volume-x': VolumeX,
}

export function pluginIcon(name?: string | null): LucideIcon {
  return (name && PLUGIN_ICONS[name]) || Puzzle
}

export function isKnownPluginIcon(name: string): boolean {
  return name in PLUGIN_ICONS
}
