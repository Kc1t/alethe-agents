import { useEffect, useState } from 'react'

import { type ClaudeSessionMeta, listClaudeSessions } from '../../lib/tauri'
import { sessionLabel } from './chatPane.helpers'

const RECENT_SESSIONS = 4

export function useRecentSessions(
  cwd: string | null,
  known: ReadonlySet<string>,
): ClaudeSessionMeta[] {
  const [sessions, setSessions] = useState<ClaudeSessionMeta[]>([])
  useEffect(() => {
    if (!cwd) {
      setSessions([])
      return
    }
    let cancelled = false
    listClaudeSessions(cwd)
      .then((list) => {
        if (!cancelled) setSessions(list)
      })
      .catch(() => {
        if (!cancelled) setSessions([])
      })
    return () => {
      cancelled = true
    }
  }, [cwd])
  return sessions
    .filter((session) => !known.has(session.id) && sessionLabel(session) !== null)
    .slice(0, RECENT_SESSIONS)
}
