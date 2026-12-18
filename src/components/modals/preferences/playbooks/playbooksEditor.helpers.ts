import {
  ChevronsDown,
  Coins,
  Compass,
  Flame,
  Gauge,
  GitBranch,
  LifeBuoy,
  ListChecks,
  ListOrdered,
  type LucideIcon,
  Network,
  PiggyBank,
  Route,
  Scale,
  ShieldCheck,
  Trophy,
  User,
} from 'lucide-react'

import { type MessageKey, useT } from '../../../../lib/i18n'
import { type Invalid } from '../../../../lib/playbooks/validate'
import { readScopedStorage } from '../../../../lib/storageNamespace'

export const WORKFLOW_ICONS: Record<string, LucideIcon> = {
  complete: Route,
  direct: User,
  cascade: ChevronsDown,
  'scout-then-build': Compass,
  'plan-big-execute-small': Network,
  'audit-at-scale': ListChecks,
  'parallel-worktrees': GitBranch,
  'plan-execute': ListOrdered,
  'advisor-escalation': LifeBuoy,
  'best-of-n': Trophy,
  'review-gate': ShieldCheck,
  economy: Coins,
  balanced: Scale,
  performance: Gauge,
}

export const PROFILE_ICONS: Record<string, LucideIcon> = {
  base: Scale,
  savings: PiggyBank,
  aggressive: Flame,
}

export const MODE_KEY = 'playbooks.mode'

export function savedSimple(): boolean {
  try {
    return readScopedStorage(MODE_KEY) !== 'advanced'
  } catch {
    return true
  }
}

export const invalidBook = (invalid: Invalid) =>
  /^playbooks\.([^.]+)/.exec(invalid.path)?.[1] ?? null

export function invalidText(t: ReturnType<typeof useT>, invalid: Invalid) {
  return t(`playbooks.invalid.${invalid.code}` as MessageKey, {
    path: invalid.path,
    choices: invalid.choices ?? '',
    max: invalid.max ?? 0,
  })
}
