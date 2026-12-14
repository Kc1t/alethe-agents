import type { ClaudeSessionMeta } from '../../lib/tauri'
import type { ChatDraftTarget } from '../../stores/chatStore'
import { formatClock } from './format'

export function targetKey(target: ChatDraftTarget | null): string {
  if (!target) return ''
  return 'scratch' in target ? 'scratch' : target.cwd
}

export function sessionWhen(ms: number): string {
  const startOfToday = new Date().setHours(0, 0, 0, 0)
  return ms >= startOfToday
    ? formatClock(ms)
    : new Date(ms).toLocaleDateString([], { day: '2-digit', month: 'short' })
}

const PROMPT_NOISE = /^\s*(<[a-z-]+>|Caveat:)/i

export function sessionLabel(session: ClaudeSessionMeta): string | null {
  for (const candidate of [session.title, session.first_user_prompt]) {
    const text = candidate?.trim()
    if (text && !PROMPT_NOISE.test(text)) return text
  }
  return null
}
