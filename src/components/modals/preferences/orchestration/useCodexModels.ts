import { useEffect, useState } from 'react'

import { CODEX_EFFORTS } from '../../../../lib/orchestrator/orchestrationSettings'
import { type CodexModelOption, orchestratorCodexModels } from '../../../../lib/tauri/orchestrator'

type CodexModels = {
  models: CodexModelOption[] | null
  failed: boolean
  effortsOf: (model: string | null) => string[]
}

export function useCodexModels(): CodexModels {
  const [models, setModels] = useState<CodexModelOption[] | null>(null)
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    let live = true
    orchestratorCodexModels()
      .then((list) => live && setModels(list))
      .catch(() => live && setFailed(true))
    return () => {
      live = false
    }
  }, [])

  const effortsOf = (model: string | null): string[] => {
    const listed = models ?? []
    // Codex has not answered, or could not: its common efforts, instead of none at all.
    if (listed.length === 0) return [...CODEX_EFFORTS]
    const match = listed.find((option) => option.model === model)
    if (match) return match.efforts
    // The CLI's default model, or one Codex did not list: offer every effort Codex knows.
    return [...new Set(listed.flatMap((option) => option.efforts))]
  }

  return { models, failed, effortsOf }
}
