import { useCallback, useEffect, useRef, useState } from 'react'

import type { DefaultRuleSetsStatus } from '../../../../lib/orchestrator/workerRules'
import { orchestratorDefaultRuleSets } from '../../../../lib/tauri'
import type { RuleSet } from '../../../../lib/types'

type DefaultRuleSets = {
  sets: RuleSet[]
  status: DefaultRuleSetsStatus
  reload: () => Promise<void>
}

export function useDefaultRuleSets(): DefaultRuleSets {
  const [sets, setSets] = useState<RuleSet[]>([])
  const [status, setStatus] = useState<DefaultRuleSetsStatus>('loading')
  // Only the newest attempt writes, so a slow stale failure cannot hide a fresh list
  const latest = useRef(0)
  const load = useCallback(async () => {
    const attempt = ++latest.current
    setStatus('loading')
    try {
      const loaded = await orchestratorDefaultRuleSets()
      if (latest.current !== attempt) return
      setSets(loaded)
      setStatus('ready')
    } catch (err) {
      if (latest.current !== attempt) return
      console.error('Failed to load Alethe’s rule sets:', err)
      setStatus('failed')
    }
  }, [])
  useEffect(() => {
    void load()
  }, [load])
  return { sets, status, reload: load }
}
