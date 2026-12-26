import { useEffect, useState } from 'react'

import { onPlaybooksChanged } from '../../../../lib/playbooks/changes'
import { type PlaybookPick, playbookPicks } from '../../../../lib/playbooks/picks'
import { parsePlaybooksYaml } from '../../../../lib/playbooks/yaml'
import { orchestratorPlaybooks } from '../../../../lib/tauri'

type PlaybookPicks = {
  picks: PlaybookPick[]
  status: 'loading' | 'ready' | 'failed'
}

export function usePlaybookPicks(): PlaybookPicks {
  const [state, setState] = useState<PlaybookPicks>({ picks: [], status: 'loading' })

  useEffect(() => {
    let attempt = 0
    const load = () => {
      const current = ++attempt
      orchestratorPlaybooks()
        .then((file) => {
          if (current !== attempt) return
          setState({ picks: playbookPicks(parsePlaybooksYaml(file.text)), status: 'ready' })
        })
        .catch((error: unknown) => {
          if (current !== attempt) return
          console.error('Failed to read the playbooks:', error)
          setState({ picks: [], status: 'failed' })
        })
    }
    load()
    const unsubscribe = onPlaybooksChanged(load)
    return () => {
      attempt += 1
      unsubscribe()
    }
  }, [])

  return state
}
