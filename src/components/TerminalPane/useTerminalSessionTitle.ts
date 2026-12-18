import { useEffect, useState } from 'react'

import { startVisibleInterval } from '../../hooks/usePolling'
import { getClaudeSessionTitle, getCodexSessionTitle } from '../../lib/tauri'
import type { AgentType } from '../../lib/types'

/** Polls the agent's own session title until it is known, for a tab not renamed by hand. */
export function useTerminalSessionTitle(
  sessionTitleAgentType: AgentType | null,
  sessionTitleId: string | undefined,
  cwd: string,
): string | null {
  const [sessionTitle, setSessionTitle] = useState<string | null>(null)
  useEffect(() => {
    setSessionTitle(null)
    if (!sessionTitleAgentType || !sessionTitleId) return
    if (sessionTitleAgentType === 'claude' && !cwd) return
    const agentType = sessionTitleAgentType
    const sessionId = sessionTitleId
    let cancelled = false
    const fetchTitle = () => {
      const request =
        agentType === 'claude'
          ? getClaudeSessionTitle(cwd, sessionId)
          : getCodexSessionTitle(sessionId)
      request
        .then((title) => {
          if (cancelled || !title) return
          setSessionTitle(title)
          // Promise callbacks run after the interval below is assigned.
          stopPolling()
        })
        .catch(() => {})
    }
    fetchTitle()
    const stopPolling = startVisibleInterval(fetchTitle, 6000)
    return () => {
      cancelled = true
      stopPolling()
    }
  }, [sessionTitleAgentType, sessionTitleId, cwd])
  return sessionTitle
}
