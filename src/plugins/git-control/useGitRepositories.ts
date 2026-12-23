import { useCallback, useEffect, useState } from 'react'

import { type DiscoveredRepository, gitDiscoverRepositories, gitStatus } from '../../lib/tauri'

const COUNT_POLL_MS = 30_000
const MAX_COUNTED = 12

export type GitRepositories = {
  repositories: DiscoveredRepository[] | null
  selected: string | null
  counts: Record<string, number>
  select: (root: string) => void
  rediscover: () => void
}

function changeCount(status: Awaited<ReturnType<typeof gitStatus>>): number {
  return new Set(
    [...status.staged, ...status.changes, ...status.untracked, ...status.conflicts].map(
      (change) => change.path,
    ),
  ).size
}

export function useGitRepositories(cwd: string | null): GitRepositories {
  const [found, setFound] = useState<{ cwd: string; list: DiscoveredRepository[] } | null>(null)
  const [picked, setPicked] = useState<Record<string, string>>({})
  const [counts, setCounts] = useState<Record<string, number>>({})
  const [round, setRound] = useState(0)

  useEffect(() => {
    if (!cwd) return
    let cancelled = false
    gitDiscoverRepositories(cwd)
      .then((list) => !cancelled && setFound({ cwd, list }))
      .catch(() => !cancelled && setFound({ cwd, list: [] }))
    return () => {
      cancelled = true
    }
  }, [cwd, round])

  const repositories = found && found.cwd === cwd ? found.list : null
  const rootsKey = repositories?.map((repo) => repo.root).join('|') ?? ''

  useEffect(() => {
    if (!rootsKey) return
    const roots = rootsKey.split('|').slice(0, MAX_COUNTED)
    let cancelled = false
    const count = () => {
      if (document.visibilityState !== 'visible') return
      for (const root of roots) {
        gitStatus(root)
          .then((status) => {
            if (cancelled) return
            const next = changeCount(status)
            setCounts((prev) => (prev[root] === next ? prev : { ...prev, [root]: next }))
          })
          .catch(() => undefined)
      }
    }
    count()
    const interval = window.setInterval(count, COUNT_POLL_MS)
    return () => {
      cancelled = true
      window.clearInterval(interval)
    }
  }, [rootsKey])

  const wanted = cwd ? picked[cwd] : undefined
  const selected =
    repositories?.find((repo) => repo.root === wanted)?.root ?? repositories?.[0]?.root ?? null

  const select = useCallback(
    (root: string) => {
      if (cwd) setPicked((prev) => ({ ...prev, [cwd]: root }))
    },
    [cwd],
  )
  const rediscover = useCallback(() => setRound((value) => value + 1), [])

  return { repositories, selected, counts, select, rediscover }
}
