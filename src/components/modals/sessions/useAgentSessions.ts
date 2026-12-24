import { useEffect, useState } from 'react'

import { intlLocale, type Locale, type TFunction } from '../../../lib/i18n'
import { listClaudeSessions, snapshotCodexSessions } from '../../../lib/tauri'

export type ResumableAgent = 'claude' | 'codex'

export type ChatEntry = {
  id: string
  title: string | null
  prompt: string | null
  modifiedAtMs: number
  messageCount: number | null
  sizeBytes: number
}

export type AgentSessionList = {
  entries: ChatEntry[] | null
  error: string | null
}

const MINUTE_MS = 60_000
const HOUR_MS = 3_600_000
const DAY_MS = 86_400_000
const RELATIVE_DAYS_LIMIT = 30

export function isResumableAgent(agent: string): agent is ResumableAgent {
  return agent === 'claude' || agent === 'codex'
}

async function loadEntries(agent: ResumableAgent, cwd: string): Promise<ChatEntry[]> {
  if (agent === 'claude') {
    const sessions = await listClaudeSessions(cwd)
    return sessions.map((session) => ({
      id: session.id,
      title: session.title,
      prompt: session.first_user_prompt,
      modifiedAtMs: session.modified_at_ms,
      messageCount: session.message_count,
      sizeBytes: session.size_bytes,
    }))
  }
  const sessions = await snapshotCodexSessions(cwd)
  return sessions.map((session) => ({
    id: session.id,
    title: null,
    prompt: null,
    modifiedAtMs: session.modified_at_ms,
    messageCount: null,
    sizeBytes: session.size_bytes,
  }))
}

/** Lists the agent's saved chats for a folder; `entries` is null while loading. */
export function useAgentSessions(
  agent: ResumableAgent,
  cwd: string,
  enabled: boolean,
): AgentSessionList {
  const [list, setList] = useState<AgentSessionList>({ entries: null, error: null })

  useEffect(() => {
    if (!enabled || !cwd) return
    let cancelled = false
    setList({ entries: null, error: null })
    loadEntries(agent, cwd)
      .then((entries) => {
        if (!cancelled) setList({ entries, error: null })
      })
      .catch((err: unknown) => {
        if (!cancelled) setList({ entries: [], error: String(err) })
      })
    return () => {
      cancelled = true
    }
  }, [agent, cwd, enabled])

  return list
}

export function matchesSessionFilter(entry: ChatEntry, filter: string): boolean {
  const needle = filter.trim().toLowerCase()
  if (!needle) return true
  return (
    (entry.title ?? '').toLowerCase().includes(needle) ||
    (entry.prompt ?? '').toLowerCase().includes(needle) ||
    entry.id.toLowerCase().includes(needle)
  )
}

export function sessionTitle(entry: ChatEntry, t: TFunction): string {
  return entry.title || entry.prompt || t('mod.sessionFallback', { id: entry.id.slice(0, 8) })
}

export function formatRelative(ms: number, t: TFunction, language: Locale): string {
  const diff = Date.now() - ms
  if (diff < MINUTE_MS) return t('mod.justNow')
  if (diff < HOUR_MS) return t('mod.minutesAgo', { count: Math.floor(diff / MINUTE_MS) })
  if (diff < DAY_MS) return t('mod.hoursAgo', { count: Math.floor(diff / HOUR_MS) })
  const days = Math.floor(diff / DAY_MS)
  if (days < RELATIVE_DAYS_LIMIT) return t('mod.daysAgo', { count: days })
  return new Date(ms).toLocaleDateString(intlLocale(language))
}

export function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`
}
