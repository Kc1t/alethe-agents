import { useCallback, useEffect, useState } from 'react'

import { liveMcpStatus, reconnectMcp, toggleMcp } from '../../lib/chat/chatMcp'
import type { ClaudeCatalogMcp } from '../../lib/tauri'

const PENDING_POLL_MS = 1500
const MAX_PENDING_POLLS = 8

export type LiveMcp = {
  servers: ClaudeCatalogMcp[] | null
  working: string | null
  error: string | null
  refresh: () => void
  reconnect: (name: string) => void
  toggle: (name: string, enabled: boolean) => void
}

export function useLiveMcp(conversationId: string | null): LiveMcp {
  const [servers, setServers] = useState<ClaudeCatalogMcp[] | null>(null)
  const [working, setWorking] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [round, setRound] = useState(0)

  useEffect(() => {
    if (!conversationId) return
    let cancelled = false
    let timer: ReturnType<typeof setTimeout> | undefined
    const poll = async (left: number) => {
      const next = await liveMcpStatus(conversationId)
      if (cancelled) return
      setServers(next)
      if (next?.some((server) => server.status === 'pending') && left > 0)
        timer = setTimeout(() => void poll(left - 1), PENDING_POLL_MS)
    }
    void poll(MAX_PENDING_POLLS)
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [conversationId, round])

  const refresh = useCallback(() => setRound((value) => value + 1), [])

  const run = useCallback(
    (name: string, action: (id: string) => ReturnType<typeof reconnectMcp>) => {
      if (!conversationId) return
      setWorking(name)
      setError(null)
      void action(conversationId).then((result) => {
        setWorking(null)
        if (result.status === 'failed') setError(result.reason || name)
        setRound((value) => value + 1)
      })
    },
    [conversationId],
  )

  return {
    servers: conversationId ? servers : null,
    working,
    error,
    refresh,
    reconnect: (name) => run(name, (id) => reconnectMcp(id, name)),
    toggle: (name, enabled) => run(name, (id) => toggleMcp(id, name, enabled)),
  }
}
